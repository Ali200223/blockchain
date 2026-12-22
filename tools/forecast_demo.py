"""Run the bundled hourly models without starting services or loading a database."""
import argparse
from datetime import datetime, timezone
import json
from pathlib import Path
import sys
import time

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
ML = ROOT / "backend/server/ml_service"
sys.path.insert(0, str(ML))
from forecast_registry import HorizonModel, registry
from train_horizons import B, feature_panel

HOURS = [1, 6, 12, 24, 48]
WINDOW = 505
STEP = B.PERIOD["1h"]


def synthetic(symbols):
    """Fixed artificial prices with a shared component. Never used for fitting."""
    rng = np.random.default_rng(42)
    common = rng.normal(0, .002, WINDOW)
    items = []
    for symbol in symbols:
        price = 100.
        for i, change in enumerate(common + rng.normal(0, .0015, WINDOW)):
            t = 1577836800000 + i * STEP
            close = float(price * (1 + change))
            items.append(dict(symbol=symbol, openTime=t, closeTime=t+STEP-1,
                              open=price, high=max(price, close), low=min(price, close),
                              close=close, volume=float(rng.uniform(100, 200))))
            price = close
    return dict(ok=True, interval="1h", items=items)


def forecast(release, payload, symbol):
    symbols = release["symbols"]
    if release["horizons"] != HOURS or symbol not in symbols:
        raise ValueError("Check the bundled release and the selected USDT pair.")
    times, bars = B.aligned_bars(payload, symbols, "1h", int(time.time()*1000))
    times = times[-WINDOW:]

    def matrix(field):
        return np.array([[bars[s][t][field] for s in symbols] for t in times], dtype=float)

    close = matrix("close")
    idx = symbols.index(symbol)
    values = feature_panel(close, matrix("volume"), symbols, [WINDOW-1])[0, idx]
    features = dict(zip(B.FEATURES, values))
    price = float(close[-1, idx])
    points = []
    for hour in HOURS:
        returns = [HorizonModel(release, hour, graph).predict_one(features) for graph in (True, False)]
        if any(not np.isfinite(r) or r <= -1 for r in returns):
            raise ValueError("Invalid model output")
        points.append((hour, *returns))
    return times[-1]+STEP-1, price, points


def utc(ms):
    return datetime.fromtimestamp(ms/1000, timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--symbol", default="BTCUSDT", type=str.upper, help="e.g. ETHUSDT")
    parser.add_argument("--input", type=Path, help="input.json from fetch-history.py")
    args = parser.parse_args()
    release = registry()
    if release is None:
        raise SystemExit("Missing models/forecast-active. Restore the bundled release.")
    if args.input:
        payload = json.loads(args.input.read_bytes())
        label = "Historical replay from local input"
    else:
        payload = synthetic(release["symbols"])
        label = "SYNTHETIC EXAMPLE | fictional inputs, no market observations"
    cutoff, price, points = forecast(release, payload, args.symbol)
    print(label)
    print(f"{args.symbol} | reference {price:.8f} USDT at {utc(cutoff)}")
    print(f"Release {release['version'][:16]} | research estimates only")
    print("Horizon   Graph return   Plain return   Graph price (USDT)   Target (UTC)")
    for hour, graph, plain in points:
        print(f"{hour:>4}h {graph:>15.4%} {plain:>14.4%} {price*(1+graph):>20.8f}   {utc(cutoff+hour*STEP)}")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, KeyError) as err:
        raise SystemExit(f"Cannot run forecast: {err}") from None
