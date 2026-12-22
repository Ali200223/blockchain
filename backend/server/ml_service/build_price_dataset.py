"""Build timestamped, synchronized price panels from closed Server_3 bars."""
import argparse
import json
import math
import os
import time
from pathlib import Path

import httpx
import numpy as np

from propagation import build_adjacency, diffuse_feature

PERIOD = {"1h": 3_600_000, "1d": 86_400_000}
LOOKBACK, HORIZON, WINDOW = 480, 24, 240
FEATURES = ["ret_1", "nbr_ret_1", "momentum_5", "trend", "volatility", "volume_ratio"]
# Server_3/controllers/mlData.controller.js order also resolves equal-weight ties.
UNIVERSE = (
    "BTCUSDT", "ETHUSDT", "BNBUSDT", "SOLUSDT", "XRPUSDT", "ADAUSDT",
    "DOGEUSDT", "AVAXUSDT", "DOTUSDT", "LINKUSDT", "MATICUSDT", "LTCUSDT",
    "TRXUSDT", "ATOMUSDT", "UNIUSDT",
)


def rolling_mean_prev(x, w):
    # mean of previous window: out[i] uses x[i-w:i]
    out = np.full_like(x, np.nan, dtype=float)
    n = len(x)
    if w <= 0 or n <= w:
        return out

    c = np.cumsum(np.insert(x.astype(float), 0, 0.0))  # length n+1
    # for i = w..n-1: sum(x[i-w:i]) = c[i] - c[i-w]
    sums = c[w:n] - c[: n - w]  # length n-w
    out[w:] = sums / w
    return out


def rolling_std_prev(x, w):
    out = np.full_like(x, np.nan, dtype=float)
    n = len(x)
    if w <= 1 or n <= w:
        return out

    for i in range(w, n):
        window = x[i - w : i]
        if np.any(np.isnan(window)):
            continue
        out[i] = float(np.std(window))
    return out


def compute_features(close, volume, L):
    # match Person C window ratios
    clamp = lambda v, m=5: max(int(np.floor(v)), m)
    short_w = clamp(L * 0.2)
    long_w  = clamp(L * 0.5)
    vol_w   = clamp(L * 0.3)
    mom_w   = clamp(L * 0.2)
    volr_w  = clamp(L * 0.3)

    ret = np.full_like(close, np.nan, dtype=float)
    ret[1:] = (close[1:] - close[:-1]) / close[:-1]

    ma_short = rolling_mean_prev(close, short_w)
    ma_long  = rolling_mean_prev(close, long_w)

    volatility = rolling_std_prev(ret, vol_w)
    momentum = np.full_like(close, np.nan, dtype=float)
    if mom_w < len(close):
        momentum[mom_w:] = close[mom_w:] - close[:-mom_w]

    vol_mean = rolling_mean_prev(volume, volr_w)
    volume_ratio = np.full_like(close, np.nan, dtype=float)
    ok = (vol_mean > 0) & ~np.isnan(vol_mean)
    volume_ratio[ok] = volume[ok] / vol_mean[ok]

    trend = np.full_like(close, 0.0, dtype=float)
    ok2 = (ma_short > 0) & (ma_long > 0) & ~np.isnan(ma_short) & ~np.isnan(ma_long)
    trend[ok2] = (ma_short[ok2] / ma_long[ok2]) - 1.0

    # momentum scaling logic similar to ML service (keep name momentum_5 for training compatibility)
    momentum_5 = momentum.copy()
    ok3 = (~np.isnan(momentum_5)) & (np.abs(momentum_5) > 5.0) & (ma_long > 0) & ~np.isnan(ma_long)
    momentum_5[ok3] = momentum_5[ok3] / ma_long[ok3]

    return {
        "ret_1": ret,
        "ma_short": ma_short,
        "ma_long": ma_long,
        "trend": trend,
        "momentum_5": momentum_5,
        "volatility": volatility,
        "volume_ratio": volume_ratio,
    }


def aligned_bars(payload, symbols, interval, cutoff):
    """Reject missing panels rather than joining assets by position or compressing gaps."""
    if (interval not in PERIOD or not isinstance(payload, dict)
            or payload.get("ok") is not True or payload.get("interval") != interval
            or not isinstance(payload.get("items"), list)):
        raise ValueError("Invalid candle response or interval")
    if len(set(symbols)) != len(symbols) or len(symbols) < 2 or not set(symbols) <= set(UNIVERSE):
        raise ValueError("Select distinct assets in the Server_3 graph universe")
    step = PERIOD[interval]
    bars = {s: {} for s in symbols}
    for item in payload["items"]:
        if not isinstance(item, dict) or item.get("symbol") not in bars:
            raise ValueError("Unexpected candle or symbol")
        symbol = item["symbol"]
        t, end = item.get("openTime"), item.get("closeTime")
        if (type(t) is not int or t < 10**12 or t % step or type(end) is not int
                or end != t + step - 1 or end > cutoff or t in bars[symbol]):
            raise ValueError("Missing, duplicate, off-grid or incomplete candle timestamp")
        values = [item.get(k) for k in ("open", "high", "low", "close", "volume")]
        if not all(type(v) in (float, int) and math.isfinite(v) for v in values):
            raise ValueError("Invalid candle value")
        o, high, low, c, volume = values
        if not (0 < low <= min(o, c) <= max(o, c) <= high and volume > 0):
            raise ValueError("Invalid OHLC or missing positive volume")
        bars[symbol][t] = item
    times = sorted(bars[symbols[0]])
    if any(bars[s].keys() != bars[symbols[0]].keys() for s in symbols):
        raise ValueError("Asset timestamps differ")
    if any(b - a != step for a, b in zip(times, times[1:])):
        raise ValueError("Gaps in candle history")
    if len(times) <= LOOKBACK + HORIZON:
        raise ValueError("Insufficient aligned candles for a labeled panel")
    return times, bars


def correlations(x, y):
    x = x - x.mean(axis=0)
    y = y - y.mean(axis=0)
    denominator = np.sqrt(np.outer((x*x).sum(axis=0), (y*y).sum(axis=0)))
    return np.divide(x.T @ y, denominator, out=np.zeros_like(denominator),
                     where=denominator > 0).clip(-1, 1)


def rolling_edges(history, symbols):
    """history ends at the anchor, in chronological order, one column per symbol."""
    if history.shape != (WINDOW + 1, len(symbols)) or not np.isfinite(history).all():
        raise ValueError("Graph requires exactly 241 finite returns per asset")
    same = correlations(history, history)
    lead = correlations(history[:-1], history[1:])
    edges = []
    order = sorted(range(len(symbols)), key=lambda j: UNIVERSE.index(symbols[j]))
    for j in order:
        for k in order:
            if j == k:
                continue
            for lag, matrix, threshold in ((0, same, 0.20), (1, lead, 0.08)):
                weight = float(matrix[j, k])
                if abs(weight) >= threshold:
                    edges.append(dict(src=symbols[j], dst=symbols[k], lag=lag,
                                      weight=round(weight, 3)))
    return edges


def dataset_rows(payload, symbols, interval, cutoff):
    times, bars = aligned_bars(payload, symbols, interval, cutoff)
    close, features = {}, {}
    for symbol in symbols:
        ordered = [bars[symbol][t] for t in times]
        close[symbol] = np.array([b["close"] for b in ordered], dtype=float)
        volume = np.array([b["volume"] for b in ordered], dtype=float)
        features[symbol] = compute_features(close[symbol], volume, LOOKBACK)

    returns = np.column_stack([features[s]["ret_1"] for s in symbols])
    for i in range(LOOKBACK, len(times) - HORIZON):
        edges = rolling_edges(returns[i-WINDOW:i+1], symbols)
        adj = build_adjacency(edges, symbols, top_k=8)
        panel = {s: {k: float(features[s][k][i]) for k in FEATURES if k != "nbr_ret_1"}
                 for s in symbols}
        for s in symbols:
            neighbor = diffuse_feature(s, "ret_1", panel, adj, steps=3, decay=0.6)
            # Only the supervised target and its end time read beyond the feature cutoff.
            target = float((close[s][i+HORIZON] - close[s][i]) / close[s][i])
            if not all(map(math.isfinite, [neighbor, target, *panel[s].values()])):
                raise ValueError("Nonfinite feature or target")
            yield dict(symbol=s, interval=interval, openTime=times[i],
                       ts=bars[s][times[i]]["closeTime"],
                       target_ts=bars[s][times[i+HORIZON]]["closeTime"],
                       nbr_ret_1=neighbor, **panel[s], y_exp_return=target)


def write_new(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("x", encoding="utf-8") as stream:
        stream.write(text)


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    source = ap.add_mutually_exclusive_group(required=True)
    source.add_argument("--base-url", help="Server_3 origin")
    source.add_argument("--candles", type=Path, help="Saved /v1/ml/candles response")
    ap.add_argument("--symbols", required=True, help="Comma-separated fixed asset basket")
    ap.add_argument("--interval", choices=PERIOD, default="1h")
    ap.add_argument("--limit", type=int, default=2000)
    ap.add_argument("--lookback", type=int, choices=[LOOKBACK], default=LOOKBACK)
    ap.add_argument("--horizon", type=int, choices=[HORIZON], default=HORIZON)
    ap.add_argument("--top-k", type=int, choices=[8], default=8)
    ap.add_argument("--steps", type=int, choices=[3], default=3)
    ap.add_argument("--decay", type=float, choices=[0.6], default=0.6)
    ap.add_argument("--out", type=Path, required=True, help="New research JSONL path")
    ap.add_argument("--api-key", default=os.environ.get("MARKET_DATA_SERVICE_API_KEY", ""))
    ap.add_argument("--api-key-header", default=os.environ.get("MARKET_DATA_API_KEY_HEADER", "x-api-key"))
    args = ap.parse_args()
    if args.out.exists() or Path(str(args.out) + ".candles.json").exists():
        ap.error("Choose a new dataset output path")
    symbols = [s.strip().upper() for s in args.symbols.split(",")]
    cutoff = time.time_ns() // 1_000_000
    if args.candles:
        payload = json.loads(args.candles.read_bytes())
    else:
        if not 1 <= args.limit <= 10000:
            ap.error("Server_3 accepts limit 1 through 10000")
        headers = {args.api_key_header: args.api_key} if args.api_key else {}
        response = httpx.get(args.base_url.rstrip("/") + "/v1/ml/candles", headers=headers,
                             params=dict(symbols=",".join(symbols), interval=args.interval,
                                         limit=args.limit, to=cutoff), timeout=30)
        response.raise_for_status()
        payload = response.json()
    text = "".join(json.dumps(row, allow_nan=False) + "\n"
                   for row in dataset_rows(payload, symbols, args.interval, cutoff))
    # Keep the exact numerical input for replay and pre-fit verification.
    write_new(Path(str(args.out) + ".candles.json"), json.dumps(payload, allow_nan=False))
    write_new(args.out, text)
    print(f"Wrote {text.count(chr(10))} timestamped rows with candle sidecar")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, httpx.HTTPError) as exc:
        raise SystemExit(f"Dataset generation failed: {exc}") from None
