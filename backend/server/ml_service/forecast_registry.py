"""Immutable hourly Ridge releases. One atomic pointer read per request."""
import hashlib
import json
import math
from pathlib import Path
import re

from fastapi import HTTPException

from model import SimpleGraphReturnModel, ModelInfo

ROOT = Path(__file__).parent / "models"
HORIZONS = (1, 6, 12, 24, 48, 72, 168)
FEATURES = {"bias", "ret_1", "nbr_ret_1", "momentum_5", "trend", "volatility", "volume_ratio"}


def registry(root=ROOT):
    pointer = root / "forecast-active"
    try:
        try:
            digest = pointer.read_text().strip()
        except FileNotFoundError:
            return None
        if not re.fullmatch("[a-f0-9]{64}", digest):
            raise ValueError()
        data = (root / f"forecast-{digest}.json").read_bytes()
        if hashlib.sha256(data).hexdigest() != digest:
            raise ValueError()
        release = json.loads(data)
        models = release["models"]
        symbols = release["symbols"]
        if (release["format"] != 1 or release["interval"] != "1h" or not models
                or len(symbols) != 14 or len(set(symbols)) != 14
                or not all(re.fullmatch("[A-Z0-9]+USDT", s) for s in symbols)):
            raise ValueError()
        for hour, pair in models.items():
            if hour not in map(str, HORIZONS) or set(pair) != {"graph", "plain"}:
                raise ValueError()
            for weights in pair.values():
                if (set(weights) != FEATURES or
                        not all(type(v) in (float, int) and math.isfinite(v) for v in weights.values())):
                    raise ValueError()
            if pair["plain"]["nbr_ret_1"] != 0:
                raise ValueError()
        return dict(version=digest, horizons=sorted(map(int, models)), **release)
    except (OSError, KeyError, TypeError, AttributeError, ValueError, OverflowError):
        raise HTTPException(503, "Forecast registry unavailable") from None


class HorizonModel(SimpleGraphReturnModel):
    # Reuse the contributor's dot product and exact driver decomposition.
    def __init__(self, release, hour, graph):
        variant = "graph" if graph else "plain"
        self.weights = release["models"][str(hour)][variant]
        version = f"{release['version'][:16]}-{hour}h-{variant}"
        self.info = ModelInfo("hourly_ridge", version)
        self.load_error = False


def forecast_points(models, row, price, opened, sigmoid):
    if type(price) not in (int, float) or not math.isfinite(price) or price <= 0:
        raise HTTPException(502, "Invalid reference price")
    points = []
    for h, candidate in models.items():
        ret = candidate.predict_one(row)
        estimate = price * (1 + ret)
        if not math.isfinite(estimate) or estimate <= 0:
            raise HTTPException(502, "Invalid price forecast")
        points.append(dict(horizon=h, modelVersion=candidate.info.version,
                           targetTime=opened+(h+1)*3600000-1, exp_return=ret,
                           estimatedPrice=estimate, p_up=sigmoid(ret*35.0)))
    return dict(referencePrice=price, referenceTime=opened+3599999, forecast=points)
