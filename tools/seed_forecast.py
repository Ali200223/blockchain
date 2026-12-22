"""Insert one historical preview into a fresh isolated macOS profile."""
import argparse
import json
import os
from pathlib import Path
import re
import subprocess
import time

from dotenv import dotenv_values
from forecast_demo import B, HOURS, ROOT, STEP, WINDOW, registry

END = 1796083200000  # exclusive, 2026-12-01 00:00 UTC
INDEX = [("symbol", 1), ("interval", 1), ("timestamp", 1)]


def prepare(payload):
    release = registry()
    if not release or release["horizons"] != HOURS:
        raise ValueError("Restore the five bundled forecast horizons.")
    symbols = release["symbols"]
    times, bars = B.aligned_bars(payload, symbols, "1h", min(END-1, int(time.time()*1000)))
    if len(times) != WINDOW or times[-1] + STEP != END:
        raise ValueError("Expected the 505-hour --preview panel.")
    fields = ("open", "high", "low", "close", "volume")
    return [dict(symbol=s, interval="1h", timestamp=t, **{k: bars[s][t][k] for k in fields})
            for s in symbols for t in times]


def isolated_uri():
    if os.getenv("PROFILE") != "isolated" or not os.getenv("BOX"):
        raise ValueError("Set BOX and PROFILE for a new isolated setup.")
    box = Path(os.environ["BOX"]).resolve(strict=True)
    if (box.stat().st_uid != os.getuid() or box.stat().st_mode & 0o077
            or (box/"profile").read_text() != "isolated" or not (box/"ready").is_file()):
        raise ValueError("Expected a private, provisioned isolated profile.")
    pid = (box/"mongo.pid").read_text().strip()
    if not pid.isdecimal():
        raise ValueError("Invalid MongoDB process marker.")
    listeners = subprocess.check_output(
        ["/usr/sbin/lsof", "-nP", "-iTCP:37017", "-sTCP:LISTEN", "-Fpn"], text=True)
    files = subprocess.check_output(["/usr/sbin/lsof", "-p", pid, "-Fn"], text=True)
    if ({line for line in listeners.splitlines() if not line.startswith("f")}
            != {"p"+pid, "n127.0.0.1:37017"}
            or "n"+str(box/"mongo/WiredTiger.wt") not in files.splitlines()):
        raise ValueError("MongoDB listener or data directory mismatch.")
    key = json.loads((box/"private.json").read_text())["market"]
    if not re.fullmatch(r"[a-f0-9]{48}", key):
        raise ValueError("Unexpected isolated credentials.")
    uri = f"mongodb://localuser:{key}@127.0.0.1:37017/Crypto_data?authSource=Crypto_data&directConnection=true"
    server = ROOT/"backend/server/Server_3"
    if ("SERVER3_MONGO_URI" in os.environ or "DOTENV_CONFIG_PATH" in os.environ
            or (server/".env.local").exists()
            or dotenv_values(server/".env", interpolate=False).get("SERVER3_MONGO_URI") != uri):
        raise ValueError("Expected the generated isolated Server_3 configuration.")
    return uri


def insert_preview(collection, rows):
    if not any(i.get("unique") and list(i["key"].items()) == INDEX
               and not i.get("partialFilterExpression") for i in collection.list_indexes()):
        raise ValueError("Missing unique candle index.")
    if collection.find_one({}) is not None:
        raise ValueError("Refusing to seed a nonempty candle collection.")
    result = collection.insert_many(rows, ordered=True)
    if (not result.acknowledged or len(result.inserted_ids) != len(rows)
            or collection.count_documents({}) != len(rows)):
        raise ValueError("Unconfirmed insert. Inspect the isolated database before proceeding.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path, help="input.json from fetch-history.py --preview")
    args = parser.parse_args()
    uri = isolated_uri()
    rows = prepare(json.loads(args.input.read_bytes()))
    from pymongo import MongoClient
    from pymongo.errors import PyMongoError
    try:
        with MongoClient(uri, serverSelectionTimeoutMS=4000) as client:
            insert_preview(client["Crypto_data"]["candles"], rows)
    except PyMongoError:
        raise SystemExit("MongoDB error. Check for partial inserts in the isolated store.") from None
    print(f"Inserted {len(rows)} candles. Use 2026-11-30T23:59:59.999 UTC in ML Insights.")


if __name__ == "__main__":
    try:
        main()
    except (OSError, KeyError, TypeError, subprocess.SubprocessError, json.JSONDecodeError):
        raise SystemExit("Check the isolated setup, its running database and preview input.") from None
    except ValueError as err:
        raise SystemExit(str(err)) from None
