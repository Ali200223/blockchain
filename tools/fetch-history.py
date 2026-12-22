"""Optional public hourly research input. Never opens a database or deploys a fit."""
import argparse
import hashlib
import json
import math
from pathlib import Path
import time
from urllib.request import urlopen
from urllib.parse import urlencode

PAIRS = [s + "USDT" for s in "BTC ETH ADA ATOM AVAX BNB DOGE DOT LINK LTC SOL TRX UNI XRP".split()]
HOUR = 3600000
BOUNDARY = 1796083200000
HOSTS = ("api.binance.com", "data-api.binance.vision")


def normalize(symbol, data, start, count):
    if not isinstance(data, list) or len(data) != count:
        raise ValueError(f"{symbol} missing bars at {start}")
    for i, row in enumerate(data):
        t = start + i * HOUR
        if row[0] != t or row[6] != t + HOUR - 1 or row[8] <= 0:
            raise ValueError(f"{symbol} invalid hour {t}")
        values = list(map(float, row[1:6]))
        o, high, low, c, volume = values
        if not (all(map(math.isfinite, values)) and 0 < low <= min(o,c) <= max(o,c) <= high and volume > 0):
            raise ValueError(f"{symbol} invalid bar {t}")
        yield dict(symbol=symbol, openTime=t, closeTime=t+HOUR-1, open=o, high=high,
                   low=low, close=c, volume=volume)


def collect(symbol, start, hours, manifest):
    for offset in range(0, hours, 1000):
        t, n = start + offset*HOUR, min(1000, hours-offset)
        params = urlencode(dict(symbol=symbol, interval="1h", startTime=t, endTime=t+n*HOUR-1, limit=n))
        responses = []
        for host in HOSTS:
            url = f"https://{host}/api/v3/klines?{params}"
            with urlopen(url, timeout=30) as response:
                raw = response.read()
            manifest.append(dict(url=url, sha256=hashlib.sha256(raw).hexdigest()))
            responses.append(json.loads(raw))
            time.sleep(1)
        if responses[0] != responses[1]:
            raise ValueError(f"Provider endpoints disagree for {symbol} at {t}")
        yield from normalize(symbol, responses[0], t, n)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path, help="New private output directory")
    parser.add_argument("--preview", action="store_true",
                        help="Fetch just the last 505 hours per asset for a forecast replay")
    args = parser.parse_args()
    folder = args.directory
    hours, extension = (505, 0) if args.preview else (9000, 456)
    if time.time()*1000 < BOUNDARY + extension*HOUR:
        raise SystemExit("Required period is incomplete")
    folder.mkdir(mode=0o700)
    log, bars, later = [], [], []
    for symbol in PAIRS:
        bars.extend(collect(symbol, BOUNDARY-hours*HOUR, hours, log))
        if extension:
            later.extend(collect(symbol, BOUNDARY, extension, log))
    for filename, value in [("plan.json", dict(pairs=PAIRS)), ("sources.json", log),
                            ("input.json", dict(ok=True, interval="1h", items=bars)),
                            ("later.json", later)]:
        if args.preview and filename == "later.json":
            continue
        with (folder/filename).open("x") as f:
            json.dump(value, f, allow_nan=False)


if __name__ == "__main__":
    main()
