"""Deterministic regression cases only. All bars here are synthetic, never model inputs for fitting."""
import copy
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np

import build_price_dataset as build
import train_price_weights as train

SYMBOLS = ["BTCUSDT", "ETHUSDT", "SOLUSDT"]


def fixture(n=1152, interval="1h"):
    rng = np.random.default_rng(411)
    step = build.PERIOD[interval]
    changes = rng.normal(0, .003, (n, 3))
    changes[:, 1] = .7 * changes[:, 0] + .3 * changes[:, 1]
    changes[1:, 2] = changes[:-1, 0]
    closes = 100 * np.cumprod(1 + changes, axis=0)
    items = []
    for i, prices in enumerate(closes):
        t = 1577836800000 + step * i  # 2020-01-01 UTC synthetic origin
        for symbol, c in zip(SYMBOLS, prices):
            items.append(dict(symbol=symbol, openTime=t, closeTime=t+step-1,
                              open=float(c), close=float(c), high=float(c)+1,
                              low=float(c)-1, volume=100+i))
    return dict(ok=True, interval=interval, items=items)


def generate(payload):
    return list(build.dataset_rows(payload, SYMBOLS, payload["interval"], 2_000_000_000_000))


class TestTemporalTraining(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.raw = fixture()
        cls.rows = generate(cls.raw)

    def test_future_changes_never_reach_earlier_features(self):
        later = copy.deepcopy(self.raw)
        cutoff = later["items"][3*700]["closeTime"]
        for item in later["items"]:
            if item["closeTime"] > cutoff:
                item["volume"] *= 2
                for field in ("open", "close", "high", "low"):
                    item[field] *= 1.5 if item["symbol"] == SYMBOLS[1] else .75
        changed = generate(later)
        self.assertNotEqual(self.rows, changed)
        for old, new in zip(self.rows, changed):
            if old["ts"] <= cutoff:
                for key in build.FEATURES:
                    self.assertEqual(old[key], new[key])
            if old["target_ts"] <= cutoff:
                self.assertEqual(old, new)
        self.assertNotEqual(self.rows[660]["y_exp_return"], changed[660]["y_exp_return"])

    def test_prefix_and_shuffled_data(self):
        shorter = {**self.raw, "items": list(reversed(self.raw["items"][:3*650]))}
        rows = generate(shorter)
        self.assertEqual(len(rows), 3*(650-480-24))
        self.assertEqual(rows, self.rows[:len(rows)])

    def test_returns_and_lags(self):
        close = np.array([b["close"] for b in self.raw["items"]]).reshape(-1, 3)
        returns = np.diff(close, axis=0)/close[:-1]
        edges = build.rolling_edges(returns[239:480], SYMBOLS)
        self.assertIn(dict(src=SYMBOLS[0], dst=SYMBOLS[2], lag=1, weight=1), edges)
        self.assertEqual(build.rolling_edges(np.ones((241, 3)), SYMBOLS), [])
        with self.assertRaises(ValueError):
            build.rolling_edges(returns[:240], SYMBOLS)

    def test_last_label_and_time(self):
        for interval in build.PERIOD:
            payload = fixture(505, interval)
            rows = generate(payload)
            self.assertEqual(len(rows), 3)
            for i, r in enumerate(rows):
                start, end = payload["items"][3*480+i], payload["items"][-3+i]
                self.assertEqual((r["ts"], r["target_ts"]), (start["closeTime"], end["closeTime"]))
                self.assertEqual(r["target_ts"]-r["ts"], 24*build.PERIOD[interval])
                self.assertAlmostEqual(r["y_exp_return"], end["close"]/start["close"]-1)

    def test_bad_panels(self):
        for mutation in ("duplicate", "gap", "one_missing", "bad_open", "bad_close", "unknown",
                         "nonfinite", "zero_volume", "no_time", "bad_price", "interval"):
            with self.subTest(mutation=mutation), self.assertRaises(ValueError):
                data = fixture(550)
                bars = data["items"]
                if mutation == "duplicate": bars.append(bars[0])
                if mutation == "gap": del bars[300:303]
                if mutation == "one_missing": del bars[45]
                if mutation == "bad_open": bars[0]["openTime"] += 1
                if mutation == "bad_close": bars[1]["closeTime"] -= 1
                if mutation == "unknown": bars[2]["symbol"] = "UNKNOWN"
                if mutation == "nonfinite": bars[0]["close"] = float("nan")
                if mutation == "zero_volume": bars[0]["volume"] = 0
                if mutation == "no_time": del bars[0]["openTime"]
                if mutation == "bad_price": bars[0]["low"] = -1
                if mutation == "interval": data["interval"] = "1d"
                generate(data)

    def test_unclosed_bar(self):
        with self.assertRaises(ValueError):
            build.aligned_bars(self.raw, SYMBOLS, "1h", self.raw["items"][-1]["closeTime"]-1)

    def test_source_replay(self):
        self.assertEqual(train.verify_rows(self.rows, self.raw), (SYMBOLS, "1h"))
        for changes in ({"nbr_ret_1": .5}, {"target_ts": 0}, {"symbol": SYMBOLS[2]}):
            with self.assertRaises(ValueError):
                train.verify_rows([{**self.rows[0], **changes}, *self.rows[1:]], self.raw)

    def test_legacy_and_invalid_matrices(self):
        for key in ("ts", *build.FEATURES, "y_exp_return"):
            row = self.rows[0].copy()
            del row[key]
            with self.assertRaises(ValueError):
                train.to_matrix([row])
        with self.assertRaises(ValueError):
            train.to_matrix([{**self.rows[0], "ret_1": float("inf")}])

    def test_grouped_purged_partitions(self):
        X, y, ts = train.to_matrix(self.rows)
        end = np.array([r["target_ts"] for r in self.rows])
        parts = train.temporal_split(ts, end, "1h")
        tr, va, te = parts.values()
        self.assertEqual([len(x) for x in parts.values()], [1080, 360, 360])
        self.assertLess(max(end[tr]), min(ts[va]))
        self.assertLess(max(end[va]), min(ts[te]))
        for ix in parts.values():
            self.assertTrue(np.all(np.unique(ts[ix], return_counts=True)[1] == 3))
        # Spy on fit arguments without fitting anything to synthetic candles.
        with patch.object(train, "Ridge") as ctor:
            model = ctor.return_value
            model.coef_, model.intercept_ = np.zeros(6), 0.
            model.predict.side_effect = lambda x: np.zeros(len(x))
            _, report = train.evaluate(X, y, ts, end, parts, 1., None)
            model.fit.assert_called_once()
            inputs, labels = model.fit.call_args.args
            np.testing.assert_array_equal(inputs, X[tr])
            np.testing.assert_array_equal(labels, y[tr])
            self.assertEqual(report["test"]["metrics"]["training_mean"],
                             train.metrics(y[te], np.full(len(te), y[tr].mean())))
        for t, e in [(ts[:-3], end[:-3]), (ts, end+1), (ts[::-1], end[::-1])]:
            with self.assertRaises(ValueError):
                train.temporal_split(t, e, "1h")

    def test_cli_candidate_with_fit_spy(self):
        with tempfile.TemporaryDirectory() as d:
            data = Path(d)/"panel.jsonl"
            out = Path(d)/"research.json"
            data.write_text("".join(json.dumps(r)+"\n" for r in self.rows))
            args = ["trainer", "--in", str(data), "--out", str(out)]
            with patch("sys.argv", args), patch.object(train, "Ridge") as ctor, patch("builtins.print"):
                with self.assertRaises(FileNotFoundError):
                    train.main()
                ctor.assert_not_called()
                self.assertFalse(out.exists())
                Path(str(data)+".candles.json").write_text(json.dumps(self.raw))
                model = ctor.return_value
                model.coef_, model.intercept_ = np.zeros(6), 0.
                model.predict.side_effect = lambda x: np.zeros(len(x))
                train.main()
                model.fit.assert_called_once()
                metadata = json.loads(out.read_text())["training"]
                self.assertEqual(metadata["partitions"]["test"]["anchors"], 120)
                self.assertEqual(metadata["partitions"]["train"]["anchors"], 360)

    def test_output_is_create_only(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d)/"candidate"
            build.write_new(p, "prior")
            with self.assertRaises(FileExistsError):
                build.write_new(p, "overwrite")
            self.assertEqual(p.read_text(), "prior")


if __name__ == "__main__":
    unittest.main()
