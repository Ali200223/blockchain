"""Offline release, API parity, preview download and insert guard tests."""
from io import BytesIO
import json
from pathlib import Path
import runpy
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, Mock, patch
from urllib.parse import parse_qs, urlparse

import httpx
import numpy as np
from fastapi import HTTPException

import forecast_demo as demo
import seed_forecast as seed
import main as api

release = demo.registry()
symbols = release["symbols"]
fetch = runpy.run_path(str(Path(__file__).with_name("fetch-history.py")))


class ReleaseChecks(unittest.TestCase):
    def test_release(self):
        self.assertEqual(release["horizons"], [1, 6, 12, 24, 48])
        self.assertEqual(set(symbols), set(fetch["PAIRS"]))
        with tempfile.TemporaryDirectory() as path:
            root = Path(path)
            self.assertIsNone(demo.registry(root))
            (root/"forecast-active").write_text(release["version"])
            (root/f"forecast-{release['version']}.json").write_text("{}")
            with self.assertRaises(HTTPException) as ctx:
                demo.registry(root)
            self.assertEqual(ctx.exception.status_code, 503)

    def test_preview(self):
        def fake(url, timeout):
            query = parse_qs(urlparse(url).query)
            start = int(query["startTime"][0])
            self.assertEqual(int(query["limit"][0]), 505)
            self.assertEqual(start + 505*demo.STEP, seed.END)
            return BytesIO(json.dumps([[t, "2", "3", "1", "2", "5", t+demo.STEP-1, "10", 2]
                                      for t in range(start, seed.END, demo.STEP)]).encode())

        with tempfile.TemporaryDirectory() as path:
            out = Path(path)/"panel"
            with patch.dict(fetch["main"].__globals__, urlopen=fake), patch("time.sleep"), \
                    patch("time.time", return_value=seed.END/1000), \
                    patch("sys.argv", ["fetch-history.py", "--preview", str(out)]):
                fetch["main"]()
                with self.assertRaises(FileExistsError):
                    fetch["main"]()
                self.assertFalse((out/"later.json").exists())
                self.assertEqual(len(json.loads((out/"sources.json").read_bytes())), 28)
                payload = json.loads((out/"input.json").read_bytes())
                rows = seed.prepare(payload)
                self.assertEqual(len(rows), 7070)
                self.assertEqual(rows[-1]["timestamp"], seed.END-demo.STEP)
                payload["items"].pop()
                with self.assertRaises(ValueError):
                    seed.prepare(payload)

    def test_unsafe_targets(self):
        with patch.dict("os.environ", PROFILE="standard"), self.assertRaises(ValueError):
            seed.isolated_uri()
        collection = Mock()
        collection.list_indexes.return_value = []
        with self.assertRaises(ValueError):
            seed.insert_preview(collection, [{}])
        collection.list_indexes.return_value = [{"unique": True, "key": dict(seed.INDEX)}]
        collection.find_one.return_value = {}
        with self.assertRaises(ValueError):
            seed.insert_preview(collection, [{}])
        collection.insert_many.assert_not_called()
        collection.find_one.return_value = None
        collection.insert_many.return_value = SimpleNamespace(acknowledged=True, inserted_ids=[1])
        collection.count_documents.return_value = 1
        seed.insert_preview(collection, [{}])
        collection.insert_many.assert_called_once_with([{}], ordered=True)

    def test_bound_database(self):
        with tempfile.TemporaryDirectory() as path:
            box = Path(path).resolve()
            (box/"profile").write_text("isolated")
            (box/"ready").touch()
            (box/"mongo.pid").write_text("123")
            (box/"private.json").write_text(json.dumps({"market": "a"*48}))
            server = box/"backend/server/Server_3"
            server.mkdir(parents=True)
            uri = "mongodb://localuser:" + "a"*48 + "@127.0.0.1:37017/Crypto_data?authSource=Crypto_data&directConnection=true"
            (server/".env").write_text("SERVER3_MONGO_URI="+uri)
            listener = "p123\nn127.0.0.1:37017"
            marker = "n"+str(box/"mongo/WiredTiger.wt")
            with patch.dict("os.environ", BOX=str(box), PROFILE="isolated", clear=True), \
                    patch.object(seed, "ROOT", box), patch.object(seed.subprocess, "check_output") as run:
                run.side_effect = [listener, marker]
                self.assertEqual(seed.isolated_uri(), uri)
                for bad in ([listener, "n/other/data"], ["p456\nn127.0.0.1:37017", marker]):
                    run.side_effect = bad
                    with self.assertRaises(ValueError):
                        seed.isolated_uri()
                (server/".env").write_text("SERVER3_MONGO_URI="+uri.replace("37017", "27017"))
                run.side_effect = [listener, marker]
                with self.assertRaises(ValueError):
                    seed.isolated_uri()

    def test_reject_bad_inputs(self):
        data = demo.synthetic(symbols)
        with self.assertRaises(ValueError):
            demo.forecast(release, data, "UNKNOWN")
        data["items"].append(data["items"][-1])
        with self.assertRaises(ValueError):
            demo.forecast(release, data, symbols[0])


def fake_market(data):
    """Expose the synthetic panel through the two market API response shapes."""
    rows, returns = [], []
    for symbol in symbols:
        bars = [b for b in data["items"] if b["symbol"] == symbol]
        c = np.array([b["close"] for b in bars])
        v = np.array([b["volume"] for b in bars])
        x = demo.B.compute_features(c, v, 480)
        returns.append(x["ret_1"][-241:])
        raw = {"return": float(returns[-1][-1]), "ma_short": float(c[-97:-1].mean()),
               "ma_long": float(c[-241:-1].mean()), "momentum": float(c[-1]-c[-97]),
               "volatility": float(x["volatility"][-1]), "volume_ratio": float(x["volume_ratio"][-1])}
        rows.append(dict(symbol=symbol, close=float(c[-1]), observations=480, raw=raw))
    edges = demo.B.rolling_edges(np.column_stack(returns), symbols)
    meta = dict(ok=True, interval="1h", asOfTime=data["items"][-1]["openTime"])
    return SimpleNamespace(get_features_latest=AsyncMock(return_value=dict(**meta, features=rows)),
                           get_influence_graph=AsyncMock(return_value=dict(**meta, edges=edges)))


class EndpointChecks(unittest.IsolatedAsyncioTestCase):
    async def test_api_forecasts(self):
        data = demo.synthetic(symbols)
        headers = {"x-service-key": "fixture"}
        with patch.object(api, "settings", SimpleNamespace(SERVICE_KEY="fixture")), \
                patch.object(api, "data_client", fake_market(data)):
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=api.app),
                                         base_url="http://test") as client:
                self.assertEqual((await client.post("/forecast-models")).status_code, 401)
                result = await client.post("/forecast-models", headers=headers)
                self.assertEqual(result.json(), dict(version=release["version"], horizons=demo.HOURS))
                query = dict(symbols=symbols, interval="1h", horizon=24, forecastVersion=release["version"],
                             asOf=data["items"][-1]["closeTime"])
                for override in (dict(horizon=72), dict(forecastVersion="0"*64)):
                    invalid = await client.post("/predict", headers=headers, json={**query, **override})
                    self.assertEqual(invalid.status_code, 422)
                for graph in (True, False):
                    response = await client.post("/predict", headers=headers,
                                                 json=dict(query, includePropagation=graph))
                    self.assertEqual(response.status_code, 200, response.text[:150])
                    results = response.json()["predictions"]
                    self.assertEqual([r["symbol"] for r in results], symbols)
                    for row in results:
                        cutoff, price, points = demo.forecast(release, data, row["symbol"])
                        self.assertEqual(len(row["forecast"]), 5)
                        for point, (h, propagated, plain) in zip(row["forecast"], points):
                            value = propagated if graph else plain
                            self.assertEqual(point["horizon"], h)
                            self.assertEqual(point["targetTime"], cutoff+h*demo.STEP)
                            self.assertAlmostEqual(point["exp_return"], value, places=12)
                            self.assertAlmostEqual(point["estimatedPrice"], price*(1+value), places=9)


if __name__ == "__main__":
    unittest.main()
