from __future__ import annotations
from dataclasses import dataclass
from typing import Dict, List, Any
import json
import math
from settings import settings


@dataclass
class ModelInfo:
    name: str
    version: str


class SimpleGraphReturnModel:
    """
    Still simple (linear baseline) but:
    - uses more features (trend/volatility/volume_ratio)
    - can load weights from JSON to become "trainable" later
    """

    def __init__(self):
        self.info = ModelInfo(name="simple_graph_baseline", version="v2")

        self.weights = {
            "bias": 0.0,
            "ret_1": 0.65,
            "nbr_ret_1": 0.35,
            "momentum_5": 0.10,
            "trend": 0.20,
            "volatility": -0.15,
            "volume_ratio": 0.05,
        }

        # A partial or unreadable configured model must not masquerade as trained.
        self.load_error = False
        path = settings.MODEL_WEIGHTS_PATH
        if path:
            try:
                with open(path, encoding="utf-8") as f:
                    data = json.load(f)
                keys = set(self.weights)
                if (not isinstance(data, dict) or not isinstance(data.get("version"), str)
                        or not data["version"].strip()
                        or any(type(data.get(k)) not in (int, float)
                               or not math.isfinite(data[k]) for k in keys)):
                    raise ValueError("Invalid weight file")
                self.weights = {k: float(data[k]) for k in self.weights}
                self.info = ModelInfo(name="simple_graph_trained", version=data["version"])
            except (OSError, ValueError, OverflowError):
                self.load_error = True

    def _get(self, row: Dict[str, Any], k: str, default: float = 0.0) -> float:
        try:
            return float(row.get(k, default) or default)
        except Exception:
            return default

    def predict_one(self, row: Dict[str, Any]) -> float:
        b = float(self.weights["bias"])
        y = b
        for k in ("ret_1", "nbr_ret_1", "momentum_5", "trend", "volatility", "volume_ratio"):
            y += float(self.weights.get(k, 0.0)) * self._get(row, k, 0.0)
        return float(y)

    def predict_many(self, rows: List[Dict[str, Any]]) -> List[float]:
        return [self.predict_one(r) for r in rows]

    def explain(self, row: Dict[str, Any]) -> Dict[str, float]:
        out = {}
        for k in ("ret_1", "nbr_ret_1", "momentum_5", "trend", "volatility", "volume_ratio"):
            out[k] = float(self.weights.get(k, 0.0)) * self._get(row, k, 0.0)
        return out
