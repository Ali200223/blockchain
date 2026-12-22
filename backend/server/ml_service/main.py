from __future__ import annotations

import math
import re
from datetime import datetime
import httpx
import time
from typing import Any, Dict, List, Optional, Union

from fastapi import FastAPI, Header, HTTPException
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from settings import settings
from data_client import DataClient
from forecast_registry import registry, HorizonModel, forecast_points
from model import SimpleGraphReturnModel
from propagation import (
    build_adjacency,
    diffuse_feature,
    top_neighbor_contributions,
    indirect_contributions_2hop,
    indirect_contributions_3hop,  
)
from security_anomaly import SecurityAnomalyModel


app = FastAPI(title="Crypto ML Service", version="0.2.1")


@app.exception_handler(RequestValidationError)
async def validation_error(_request, _error):
    # FastAPI normally echoes rejected input, including security event fields.
    return JSONResponse(status_code=422, content={"detail": "Invalid request"})



model = SimpleGraphReturnModel()
security_model = SecurityAnomalyModel.from_path(getattr(settings, "SECURITY_MODEL_PATH", ""))


def _to_bool(v: Any) -> bool:
    """Parse env-like values safely. (bool('false') is True, so parse strings explicitly.)"""
    if isinstance(v, bool):
        return v
    if v is None:
        return False
    if isinstance(v, (int, float)):
        return v != 0
    if isinstance(v, str):
        return v.strip().lower() in ("1", "true", "yes", "y", "on")
    return False


# ML-service-side debug injection gate (defense in depth).
ALLOW_DEBUG_INJECTION: bool = _to_bool(getattr(settings, "ALLOW_DEBUG_INJECTION", False))

# Optional Person C data service client (may be None)
data_client: Optional[DataClient] = None


@app.on_event("startup")
async def _startup():
    """Initialize DataClient on startup (safer than import-time init)."""
    global data_client

    market_url = getattr(settings, "MARKET_DATA_SERVICE_URL", "") or ""
    if not market_url:
        data_client = None
        return

    api_key = getattr(settings, "MARKET_DATA_SERVICE_API_KEY", "") or ""
    timeout_s = float(getattr(settings, "MARKET_DATA_TIMEOUT_S", 3.0) or 3.0)
    api_key_header = getattr(settings, "MARKET_DATA_API_KEY_HEADER", "x-api-key") or "x-api-key"

    # Support both DataClient signatures
    try:
        data_client = DataClient(
            market_url,
            api_key,
            timeout_s=timeout_s,
            api_key_header=api_key_header,
        )
    except TypeError:
        data_client = DataClient(
            market_url,
            api_key,
            timeout_s=timeout_s,
        )


@app.on_event("shutdown")
async def _shutdown():
    """Cleanly close httpx client if present (supports both .aclose() styles)."""
    global data_client
    if data_client is None:
        return

    try:
        if hasattr(data_client, "aclose"):
            await data_client.aclose()  # type: ignore[attr-defined]
        elif hasattr(data_client, "client") and hasattr(data_client.client, "aclose"):
            await data_client.client.aclose()
    except Exception:
        pass
    finally:
        data_client = None


class PredictRequest(BaseModel):
    forecastVersion: Optional[str] = Field(default=None, pattern=r"^[a-f0-9]{64}$")
    # Core fields
    symbols: List[str] = Field(min_length=1, max_length=50)
    interval: str = Field(default=getattr(settings, "DEFAULT_INTERVAL", "1h"))

    # Canonical fields (current implementation)
    horizon: int = Field(default=getattr(settings, "DEFAULT_HORIZON", 24), ge=1, le=240)
    asOf: Optional[Union[int, str]] = None

    includePropagation: bool = True

    # Plan/UI naming compatibility
    horizonSteps: Optional[int] = Field(default=None, ge=1, le=240)
    asOfTime: Optional[Union[int, str]] = None

    # Debug injection (only allowed when ALLOW_DEBUG_INJECTION=true on ML service)
    debugFeatures: Optional[Dict[str, Dict[str, float]]] = None
    debugEdges: Optional[List[Dict[str, Any]]] = None


def check_service_key(x_service_key: Optional[str]) -> None:
    expected = getattr(settings, "SERVICE_KEY", "") or ""
    if not expected.strip():
        raise HTTPException(status_code=503, detail="Service key unavailable")
    if (x_service_key or "") != expected:
        raise HTTPException(status_code=401, detail="Invalid service key")


def sigmoid(z: float) -> float:
    if z < 0:
        return math.exp(z) / (1.0 + math.exp(z))
    return 1.0 / (1.0 + math.exp(-z))


def normalize_edges(edges: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    out: List[Dict[str, Any]] = []
    for e in edges or []:
        src = str(e.get("src", "")).strip().upper()
        dst = str(e.get("dst", "")).strip().upper()
        if not src or not dst:
            continue

        w = float(e.get("weight", 0.0) or 0.0)
        if w == 0.0:
            continue

        out.append(
            {
                "src": src,
                "dst": dst,
                "weight": w,
                "lag": int(e.get("lag", 0) or 0),
            }
        )
    return out


class SecurityAnomalyRequest(BaseModel):
    """
    Accepts BOTH:
      A) canonical schema: { stats, drift, flags, extra }
      B) nested features: { features: { ... } }
      C) flat features at root: { login_fail_15m: 12, ipDrift: 1, ... }
    """
    stats: Dict[str, Any] = Field(default_factory=dict)
    drift: Dict[str, Any] = Field(default_factory=dict)
    flags: Dict[str, Any] = Field(default_factory=dict)
    extra: Dict[str, Any] = Field(default_factory=dict)

    features: Optional[Dict[str, Any]] = None
    userId: Optional[str] = None
    intent: Optional[str] = None
    sessionId: Optional[str] = None

    # allow flat feature keys at root
    model_config = {"extra": "allow"}


def _coerce_dict(v: Any) -> Dict[str, Any]:
    return v if isinstance(v, dict) else {}


def _extract_features_payload(body: Dict[str, Any]) -> Dict[str, Any]:
    stats = _coerce_dict(body.get("stats"))
    drift = _coerce_dict(body.get("drift"))
    flags = _coerce_dict(body.get("flags"))
    extra = _coerce_dict(body.get("extra"))

    nested = body.get("features")
    nested_features = nested if isinstance(nested, dict) else {}

    known = {"stats", "drift", "flags", "extra", "features", "userId", "intent", "sessionId"}
    flat_features: Dict[str, Any] = {}
    for k, v in (body or {}).items():
        if k in known:
            continue
        flat_features[k] = v

    features: Dict[str, Any] = {}
    if nested_features:
        features.update(nested_features)
    if flat_features:
        features.update(flat_features)

    aliases = {"ipdrift": "ipDrift", "uadrift": "uaDrift"}
    for section in (stats, drift, flags, features):
        for key, value in list(section.items()):
            flag = aliases.get(key.lower().replace("_", ""))
            if flag:
                text = str(value).strip().lower()
                if text not in {"0", "0.0", "1", "1.0", "true", "false"}:
                    raise HTTPException(422, "Invalid drift flag")
                flags[flag] = text in {"1", "1.0", "true"}
            elif key in ("distinct_ip_7d", "distinct_device_30d"):
                drift[key] = value
            elif key.startswith(("login_", "distinct_")):
                stats[key] = value
    for group in (stats, drift):
        for key, value in group.items():
            if not key.startswith(("login_", "distinct_")):
                continue
            try:
                count = float(value)
                if not math.isfinite(count) or count < 0 or not count.is_integer():
                    raise ValueError()
            except (ValueError, TypeError, OverflowError):
                raise HTTPException(422, "Invalid security count") from None

    return {"stats": stats, "drift": drift, "flags": flags, "extra": extra}


@app.get("/security/anomaly-model")
async def security_model_info(x_service_key: Optional[str] = Header(default=None, alias="x-service-key")):
    check_service_key(x_service_key)
    return {
        "ok": True,
        "model": {
            "name": "security_anomaly",
            "version": security_model.model_version,
            "loadedArtifact": bool(security_model.loaded),
        },
    }


@app.post("/security/anomaly-score")
async def security_anomaly_score(
    req: SecurityAnomalyRequest,
    x_service_key: Optional[str] = Header(default=None, alias="x-service-key"),
):
    check_service_key(x_service_key)

    body = req.model_dump() or {}
    payload = _extract_features_payload(body)

    try:
        out = security_model.score(payload)
    except Exception:
        raise HTTPException(503, "Security score unavailable") from None
    return {"ok": True, "anomaly": out}


def adapt_features(x: Dict[str, Any]) -> Dict[str, float]:
    """
    Accept Person C schema + our internal schema.
    Normalizes to internal feature names used by the model.
    """

    def pick(*keys: str, default: float = 0.0) -> float:
        for k in keys:
            if k in x and x[k] is not None:
                try:
                    return float(x[k])
                except Exception:
                    pass
        return default

    ret_1 = pick("ret_1", "return", default=0.0)

    ma_short = pick("ma_short", default=0.0)
    ma_long = pick("ma_long", default=0.0)
    trend = (ma_short / ma_long - 1.0) if (ma_short > 0 and ma_long > 0) else 0.0

    mom_raw = pick("momentum_5", "momentum", default=0.0)
    momentum_5 = (mom_raw / ma_long) if (abs(mom_raw) > 5.0 and ma_long > 0) else mom_raw

    return {
        "ret_1": float(ret_1),
        "momentum_5": float(momentum_5),
        "volatility": float(pick("volatility", default=0.0)),
        "volume_ratio": float(pick("volume_ratio", default=1.0)),
        "ma_short": float(ma_short),
        "ma_long": float(ma_long),
        "trend": float(trend),
    }


def prediction_cutoff(value, interval):
    now = time.time_ns() // 1_000_000
    try:
        if value is None:
            cutoff = now
        elif str(value).isdigit():
            cutoff = int(value)
        else:
            dt = datetime.fromisoformat(str(value))
            if dt.tzinfo is None:
                raise ValueError()
            cutoff = int(dt.timestamp() * 1000)
        if not 1_000_000_000_000 <= cutoff <= now:
            raise ValueError()
    except (ValueError, OverflowError, OSError):
        raise HTTPException(422, "Invalid historical cutoff") from None
    span = {"1h": 3600000, "1d": 86400000}[interval]
    return cutoff, ((cutoff + 1) // span - 1) * span


def check_snapshot(data, interval, expected):
    if not isinstance(data, dict) or data.get("ok") is not True or data.get("interval") != interval:
        raise HTTPException(502, "Invalid market response")
    if data.get("asOfTime") != expected:
        raise HTTPException(422, "No complete market data at this time")


def validated_features(data, symbols):
    rows = data.get("features")
    if not isinstance(rows, list):
        raise HTTPException(502, "Invalid feature list")
    result = {}
    required = ("return", "ma_short", "ma_long", "volatility", "momentum", "volume_ratio")
    for row in rows:
        symbol = row.get("symbol") if isinstance(row, dict) else None
        if symbol not in symbols or symbol in result:
            raise HTTPException(502, "Invalid market symbol")
        x = row.get("x")
        if (not isinstance(x, dict)
                or any(type(x.get(k)) not in (int, float) or not math.isfinite(x[k]) for k in required)
                or min(x["ma_short"], x["ma_long"]) <= 0 or x["return"] < -1
                or min(x["volume_ratio"], x["volatility"]) < 0):
            raise HTTPException(502, "Invalid market features")
        result[symbol] = adapt_features({k: x[k] for k in required})
    if set(result) != set(symbols):
        raise HTTPException(422, "Incomplete market coverage")
    return result


@app.get("/health")
async def health():
    if model.load_error:
        raise HTTPException(503, "Price weights unavailable")
    return {"ok": True, "model": {"name": model.info.name, "version": model.info.version}}


@app.post("/forecast-models")
async def forecast_models(x_service_key: Optional[str] = Header(default=None, alias="x-service-key")):
    check_service_key(x_service_key)
    release = registry()
    if release is None:
        return {"version": None, "horizons": [24]}
    return {"version": release["version"], "horizons": release["horizons"]}


@app.post("/predict")
async def predict(req: PredictRequest, x_service_key: Optional[str] = Header(default=None, alias="x-service-key")):
    check_service_key(x_service_key)

    # Canonicalize aliases from plan/UI
    release = None
    selected = model
    if req.forecastVersion is not None:
        release = registry()
        if (not release or req.forecastVersion != release["version"]
                or req.interval != "1h" or req.horizon not in release["horizons"]
                or req.horizonSteps not in (None, req.horizon)
                or req.debugFeatures is not None or req.debugEdges is not None):
            raise HTTPException(422, "Unsupported forecast configuration")
        models = {h: HorizonModel(release, h, req.includePropagation) for h in release["horizons"]}
        selected = models[req.horizon]
    elif model.load_error:
        raise HTTPException(503, "Price weights unavailable")
    elif req.interval != "1h" or req.horizon != 24 or req.horizonSteps not in (24, None):
        raise HTTPException(422, "Legacy predictions support 24 hourly steps only")
    if req.asOf is not None and req.asOfTime is not None and str(req.asOf) != str(req.asOfTime):
        raise HTTPException(422, "Conflicting historical cutoffs")
    horizon_eff = req.horizon
    asof_eff = req.asOfTime if req.asOfTime is not None else req.asOf

    # Defense-in-depth: block debug injection at ML service level too
    if (req.debugFeatures or req.debugEdges) and not ALLOW_DEBUG_INJECTION:
        raise HTTPException(status_code=403, detail="Debug injection disabled")

    symbols = [s.strip().upper() for s in (req.symbols or []) if s and s.strip()]
    symbols = list(dict.fromkeys(symbols))  # unique, preserve order
    if not symbols or any(not re.fullmatch(r"[A-Z0-9]{1,16}USDT", s) for s in symbols):
        raise HTTPException(status_code=400, detail="Invalid market symbols")

    # Tunables (env-configurable via settings.py)
    graph_top_k = int(getattr(settings, "GRAPH_TOP_K", 8) or 8)
    prop_steps = int(getattr(settings, "PROP_STEPS", 3) or 3)
    prop_decay = float(getattr(settings, "PROP_DECAY", 0.6) or 0.6)
    drivers_top_n = int(getattr(settings, "DRIVERS_TOP_N", 3) or 3)

    universe = release["symbols"] if release else symbols
    if release:
        if not set(symbols) <= set(universe):
            raise HTTPException(422, "Unknown forecast asset")
        if (graph_top_k, prop_steps, prop_decay) != (8, 3, 0.6):
            raise HTTPException(503, "Incompatible graph settings")
    features_by_symbol: Dict[str, Dict[str, float]] = {s: {} for s in universe}
    edges: List[dict] = []
    as_of_time: Any = asof_eff
    debug_used = bool(req.debugFeatures or req.debugEdges)

    # 1) debug overrides first
    if req.debugFeatures:
        for sym, feats in (req.debugFeatures or {}).items():
            s = str(sym).strip().upper()
            if s in features_by_symbol and isinstance(feats, dict):
                features_by_symbol[s] = adapt_features(feats)

    if req.debugEdges:
        edges = normalize_edges(req.debugEdges)

    # Pin both calls to the same instant even across an interval boundary.
    cutoff, expected = prediction_cutoff(asof_eff, req.interval)
    need_graph = req.includePropagation and not req.debugEdges
    if data_client is None and (not req.debugFeatures or need_graph):
        raise HTTPException(503, "Market service unavailable")
    try:
        if not req.debugFeatures:
            feat = await data_client.get_features_latest(universe, req.interval, lookback=480, as_of=cutoff)
            check_snapshot(feat, req.interval, expected)
            if release:
                records = feat.get("features")
                if not isinstance(records, list) or not all(isinstance(r, dict) and
                        r.get("observations") == 480 for r in records):
                    raise HTTPException(422, "Incomplete hourly panel")
                prices = {r["symbol"]: r.get("close") for r in records if isinstance(r.get("symbol"), str)}
                feat = {"features": [dict(r, x=r.get("raw")) for r in records]}
            features_by_symbol = validated_features(feat, universe)
            as_of_time = expected
        elif not all(features_by_symbol.values()):
            raise HTTPException(422, "Incomplete debug features")
        if need_graph:
            g = await data_client.get_influence_graph(
                interval=req.interval, window=240, as_of=cutoff, method="corr", symbols=universe
            )
            check_snapshot(g, req.interval, expected)
            if not isinstance(g.get("edges"), list):
                raise HTTPException(502, "Invalid market graph")
            for edge in g["edges"]:
                if (not isinstance(edge, dict) or not isinstance(edge.get("src"), str)
                        or not isinstance(edge.get("dst"), str) or edge.get("lag") not in (0, 1)
                        or type(edge.get("weight")) not in (int, float) or not 0 < abs(edge["weight"]) <= 1):
                    raise HTTPException(502, "Invalid graph edge")
            edges = normalize_edges(g["edges"])
    except httpx.TimeoutException:
        raise HTTPException(504, "Market request timed out") from None
    except httpx.HTTPStatusError as exc:
        if exc.response.status_code in (400, 422):
            raise HTTPException(422, "Unavailable symbols or observations") from None
        raise HTTPException(502, "Market service failed") from None
    except (httpx.HTTPError, ValueError, RuntimeError, OverflowError):
        raise HTTPException(502, "Market service failed") from None

    # 3) graph + rows
    adj = build_adjacency(edges, universe, top_k=graph_top_k)

    rows: List[Dict[str, Any]] = []
    drivers: Dict[str, List[dict]] = {}

    for sym in symbols:
        x = features_by_symbol.get(sym, {}) or {}

        nbr_ret_1 = (
            diffuse_feature(sym, "ret_1", features_by_symbol, adj, steps=prop_steps, decay=prop_decay)
            if req.includePropagation
            else 0.0
        )

        row = {
            "symbol": sym,
            "ret_1": float(x.get("ret_1", 0.0) or 0.0),
            "momentum_5": float(x.get("momentum_5", 0.0) or 0.0),
            "nbr_ret_1": float(nbr_ret_1),
            "volatility": float(x.get("volatility", 0.0) or 0.0),
            "volume_ratio": float(x["volume_ratio"]),
            "trend": float(x.get("trend", 0.0) or 0.0),
        }
        rows.append(row)

        d: List[dict] = []
        if req.includePropagation and sym in adj:
            for item in top_neighbor_contributions(sym, "ret_1", features_by_symbol, adj, top_n=drivers_top_n):
                d.append({"type": "neighbor", **item})

            for item in indirect_contributions_2hop(
                sym, "ret_1", features_by_symbol, adj, decay=prop_decay, top_n=drivers_top_n
            ):
                d.append({"type": "indirect", **item})

            if prop_steps >= 3:
                for item in indirect_contributions_3hop(
                    sym, "ret_1", features_by_symbol, adj, decay=prop_decay, top_n=drivers_top_n
                ):
                    d.append({"type": "indirect", **item})

        expl = selected.explain(row) or {}
        d += [
            {"type": "self", "feature": "ret_1", "impact": float(expl.get("ret_1", 0.0))},
            {"type": "self", "feature": "nbr_ret_1", "impact": float(expl.get("nbr_ret_1", 0.0))},
            {"type": "self", "feature": "momentum_5", "impact": float(expl.get("momentum_5", 0.0))},
            {"type": "self", "feature": "trend", "impact": float(expl.get("trend", 0.0))},
            {"type": "self", "feature": "volatility", "impact": float(expl.get("volatility", 0.0))},
            {"type": "self", "feature": "volume_ratio", "impact": float(expl.get("volume_ratio", 0.0))},
        ]
        drivers[sym] = d

    # 4) predict
    y = selected.predict_many(rows)

    preds = []
    for i, sym in enumerate(symbols):
        exp_ret = float(y[i])
        if not math.isfinite(exp_ret):
            raise HTTPException(502, "Invalid prediction")
        p_up = sigmoid(exp_ret * 35.0)
        conf = float(min(1.0, max(0.0, abs(p_up - 0.5) * 2)))

        preds.append(
            {
                "symbol": sym,
                "p_up": float(p_up),
                "exp_return": exp_ret,
                "confidence": conf,
                "drivers": drivers.get(sym, []),
                **(forecast_points(models, rows[i], prices[sym], expected, sigmoid) if release else {}),
            }
        )

    return {
        # Compatibility: return both names (safe for UI + backend)
        "asOfTime": as_of_time,
        "asOf": as_of_time,

        "interval": req.interval,

        "horizon": horizon_eff,
        "horizonSteps": horizon_eff,

        "debugUsed": debug_used,
        "predictions": preds,
        "model": {"name": selected.info.name, "version": selected.info.version},
        **({"forecastVersion": release["version"], "horizons": release["horizons"]} if release else {}),
        "createdAtMs": int(time.time() * 1000),
    }
@app.post("/admin/reload")
async def admin_reload_models(x_service_key: Optional[str] = Header(default=None, alias="x-service-key")):
    """
    Reload model weights + security anomaly artifact from disk
    without restarting the ML service process.
    """
    check_service_key(x_service_key)

    global model, security_model

    candidate = SimpleGraphReturnModel()
    if candidate.load_error:
        raise HTTPException(503, "Invalid price weights, keeping previous models")
    try:
        security_candidate = SecurityAnomalyModel.from_path(settings.SECURITY_MODEL_PATH)
        if security_model.loaded and not security_candidate.loaded:
            raise ValueError("Missing security model")
    except Exception:
        raise HTTPException(503, "Security model unavailable, keeping previous models") from None
    model, security_model = candidate, security_candidate

    return {
        "ok": True,
        "priceModel": {"name": model.info.name, "version": model.info.version},
        "securityModel": {"version": security_model.model_version, "loadedArtifact": bool(security_model.loaded)},
    }
