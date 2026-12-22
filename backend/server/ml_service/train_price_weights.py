"""Evaluate the original Ridge on purged time splits. Write only a new candidate."""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import time
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
from sklearn.linear_model import Ridge
from sklearn.metrics import mean_absolute_error, mean_squared_error

from build_price_dataset import (FEATURES, HORIZON, LOOKBACK, PERIOD, WINDOW,
                                 dataset_rows, write_new)


def read_jsonl(path):
    with path.open(encoding="utf-8") as stream:
        return [json.loads(line) for line in stream if line.strip()]


def to_matrix(rows):
    if not rows:
        raise ValueError("Empty price dataset")
    columns = [*FEATURES, "y_exp_return"]
    for row in rows:
        if not isinstance(row, dict) or type(row.get("ts")) is not int:
            raise ValueError("Missing real candle close timestamps. Rebuild from aligned raw candles.")
        if any(type(row.get(k)) not in (int, float) or not math.isfinite(row[k]) for k in columns):
            raise ValueError("Invalid feature or target")
    return (np.array([[row[f] for f in FEATURES] for row in rows], dtype=float),
            np.array([row["y_exp_return"] for row in rows], dtype=float),
            np.array([row["ts"] for row in rows], dtype=np.int64))


def verify_rows(rows, payload):
    """The sidecar proves consistency, not vendor provenance."""
    symbols = list(dict.fromkeys(r["symbol"] for r in rows))
    interval = rows[0]["interval"]
    expected = dataset_rows(payload, symbols, interval, time.time_ns() // 1_000_000)
    for row in rows:
        if next(expected, None) != row:
            raise ValueError("Price dataset disagrees with raw candles or panel order")
    if next(expected, None) is not None:
        raise ValueError("Truncated price dataset")
    return symbols, interval


def temporal_split(ts, target_ts, interval):
    """Split unique timestamps 60/20/20 after reserving two full label horizons."""
    times = np.unique(ts)
    step = PERIOD[interval]
    if (np.any(np.diff(ts) < 0) or not np.all(np.diff(times) == step)
            or not np.array_equal(target_ts, ts + HORIZON * step)):
        raise ValueError("Wrong time grid or label horizon")
    usable = len(times) - 2 * HORIZON
    # Guard against evaluating on only one or two overlapping return windows.
    if usable < 25 * HORIZON:
        raise ValueError("Need at least 1152 consecutive verified candles per asset")
    valid_start = 3 * usable // 5 + HORIZON
    test_start = 4 * usable // 5 + 2 * HORIZON
    train = np.flatnonzero(target_ts < times[valid_start])
    valid = np.flatnonzero((ts >= times[valid_start]) & (target_ts < times[test_start]))
    test = np.flatnonzero(ts >= times[test_start])
    return {"train": train, "validation": valid, "test": test}


def metrics(actual, predicted):
    return {"mae": float(mean_absolute_error(actual, predicted)),
            "rmse": float(np.sqrt(mean_squared_error(actual, predicted)))}


def evaluate(X, y, ts, target_ts, partitions, alpha, reference):
    train = partitions["train"]
    ridge = Ridge(alpha=alpha, fit_intercept=True, random_state=42)
    ridge.fit(X[train], y[train])
    mean = float(y[train].mean())
    report = {}
    for name, ix in partitions.items():
        report[name] = dict(rows=len(ix), anchors=len(np.unique(ts[ix])),
                            first_ts=int(ts[ix[0]]), last_ts=int(ts[ix[-1]]),
                            last_target_ts=int(target_ts[ix[-1]]))
        if name == "train":
            continue
        forecasts = {"ridge": ridge.predict(X[ix]), "zero": np.zeros(len(ix)),
                     "training_mean": np.full(len(ix), mean)}
        if reference is not None:
            # Frozen coefficients only. Never reuse the latest graph for past features.
            forecasts["saved_weights_diagnostic"] = (
                reference["bias"] + X[ix] @ np.array([reference[k] for k in FEATURES]))
        report[name]["metrics"] = {k: metrics(y[ix], p) for k, p in forecasts.items()}
    return {"bias": float(ridge.intercept_),
            **dict(zip(FEATURES, map(float, ridge.coef_)))}, report


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--in", dest="inp", required=True, type=Path)
    ap.add_argument("--out", required=True, type=Path, help="New candidate outside the model folder")
    ap.add_argument("--alpha", type=float, default=1.0)
    args = ap.parse_args()
    models = Path(__file__).resolve().parent / "models"
    if args.out.exists() or models in args.out.resolve().parents:
        ap.error("Refusing to overwrite an existing file or publish a model")
    if not math.isfinite(args.alpha) or args.alpha <= 0:
        ap.error("Ridge alpha must be positive and finite")
    rows = read_jsonl(args.inp)
    X, y, ts = to_matrix(rows)
    raw = Path(str(args.inp) + ".candles.json").read_bytes()
    symbols, interval = verify_rows(rows, json.loads(raw))
    end = np.array([r["target_ts"] for r in rows], dtype=np.int64)
    splits = temporal_split(ts, end, interval)
    saved = models / "weights.json"
    reference = json.loads(saved.read_bytes()) if saved.is_file() else None
    weights, results = evaluate(X, y, ts, end, splits, args.alpha, reference)
    now = datetime.now(timezone.utc).isoformat(timespec="seconds")
    candidate = dict(version=now, **weights, training={
        "trainedAt": now, "features": FEATURES, "symbols": symbols, "interval": interval,
        "horizon": HORIZON, "lookback": LOOKBACK, "graphWindow": WINDOW,
        "input": {"n": len(rows), "candlesSha256": hashlib.sha256(raw).hexdigest()},
        "model": {"type": "Ridge", "alpha": args.alpha},
        "referenceVersion": reference["version"] if reference else None,
        "partitions": results,
    })
    write_new(args.out, json.dumps(candidate, indent=2, allow_nan=False))
    print(json.dumps(results, indent=2))


if __name__ == "__main__":
    try:
        main()
    except (ValueError, KeyError, OSError) as exc:
        raise SystemExit(f"Training stopped: {exc}") from None
