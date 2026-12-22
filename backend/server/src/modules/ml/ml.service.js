const { horizons } = require("./ml.validators");
const crypto = require("crypto");
const http = require("http");
const https = require("https");
const { URL } = require("url");
const { ObjectId } = require("mongodb");


const { getMongoDb } = require("../../config/mongo");
const { env } = require("../../config/env");
const { logger } = require("../../config/logger");
const { logSecurityEvent } = require("../security/securityLog.service");

function postJson(urlStr, bodyObj, headers = {}, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const url = new URL(urlStr);
    const isHttps = url.protocol === "https:";
    const lib = isHttps ? https : http;

    const body = Buffer.from(JSON.stringify(bodyObj), "utf8");

    const req = lib.request(
      {
        method: "POST",
        hostname: url.hostname,
        port: url.port || (isHttps ? 443 : 80),
        path: url.pathname + url.search,
        headers: {
          "content-type": "application/json",
          "content-length": body.length,
          ...headers,
        },
        timeout: timeoutMs,
      },
      (res) => {
        let data = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => (data += chunk));
        res.on("end", () => {
          let json = null;
          try {
            json = data ? JSON.parse(data) : null;
          } catch {
            json = { raw: data };
          }

          if (res.statusCode < 200 || res.statusCode >= 300) {
            const invalid = res.statusCode === 422;
            const err = new Error(invalid ? "Complete market data unavailable for this request" : "ML service failed");
            err.status = [422, 503, 504].includes(res.statusCode) ? res.statusCode : 502;
            err.httpStatus = res.statusCode;
            return reject(err);
          }

          resolve(json);
        });
      }
    );

    req.on("timeout", () => req.destroy(new Error("ML service timeout")));

    req.on("error", (e) => {
      const timeout = e.message === "ML service timeout";
      const err = new Error(timeout ? "ML service timeout" : "ML service unavailable");
      err.status = timeout ? 504 : 502;
      reject(err);
    });

    req.write(body);
    req.end();
  });
}

function normalizeBaseUrl(u) {
  return String(u || "").replace(/\/+$/, "");
}

function sanitizeMlOutputForStorage(json) {
  
  if (!json || typeof json !== "object") return json;

  const shallow = { ...json };

  const heavyKeys = [
    "debug",

    "debugFeatures",
    "debugEdges",
    "features",
    "edges",
    "adjacency",
    "graph",
    "contributions",
    "topContributions",
    "indirectContributions",
    "nodeFeatures",
  ];

  for (const k of heavyKeys) {
    if (k in shallow) delete shallow[k];
  }

  
  return shallow;
}

function summarizePredictionsForSignal(json) {
  const preds = Array.isArray(json?.predictions) ? json.predictions : [];

  const items = preds.map((p) => {
    const symbol = String(p?.symbol || p?.asset || "").toUpperCase() || "UNKNOWN";

    
    const pUpRaw = p?.p_up ?? p?.prob_up ?? p?.probability_up ?? p?.up_prob;
    const expRetRaw = p?.exp_return ?? p?.expected_return ?? p?.predicted_return ?? p?.return;
    const confRaw = p?.confidence ?? p?.conf ?? p?.score ?? null;

    const pUp = Number.isFinite(Number(pUpRaw)) ? Math.max(0, Math.min(1, Number(pUpRaw))) : null;
    const expReturn = Number.isFinite(Number(expRetRaw)) ? Number(expRetRaw) : null;
    const confidence = Number.isFinite(Number(confRaw)) ? Math.max(0, Math.min(1, Number(confRaw))) : 0.5;

    
    let direction = "NEUTRAL";
    if (expReturn !== null) direction = expReturn > 0 ? "BULLISH" : expReturn < 0 ? "BEARISH" : "NEUTRAL";
    else if (pUp !== null) direction = pUp >= 0.55 ? "BULLISH" : pUp <= 0.45 ? "BEARISH" : "NEUTRAL";

    
    const severityScore100 = Math.max(0, Math.min(100, Math.round(confidence * 100)));

    return { symbol, direction, severityScore100, confidence, pUp, expReturn };
  });

  const maxSeverityScore100 = items.reduce((m, x) => Math.max(m, x.severityScore100 || 0), 0);
  return { items, maxSeverityScore100 };
}


function validHours(list) {
  return Array.isArray(list) && list.length > 0 &&
    list.every((h, i) => horizons.includes(h) && (!i || h > list[i - 1]));
}

async function forecastModels() {
  const url = normalizeBaseUrl(env.ML_SERVICE_URL) + "/forecast-models";
  const meta = await postJson(url, {}, { "x-service-key": env.ML_SERVICE_API_KEY });
  const legacy = meta?.version === null;
  if (!validHours(meta?.horizons) || (legacy
    ? meta.horizons.length !== 1 || meta.horizons[0] !== 24
    : !/^[a-f0-9]{64}$/.test(meta.version))) {
    throw Object.assign(new Error("Invalid forecast metadata"), { status: 502 });
  }
  return { version: meta.version, horizons: meta.horizons };
}

function validForecast(data, input) {
  if (!input.forecastVersion) return !data.forecastVersion && !data.predictions.some(p => p.forecast);
  const { forecastVersion, horizons: hours, predictions } = data;
  if (forecastVersion !== input.forecastVersion || !validHours(hours) ||
      !hours.includes(input.horizon) || data.model.name !== "hourly_ridge") return false;
  const variant = input.includePropagation ? "graph" : "plain";
  const version = h => `${forecastVersion.slice(0, 16)}-${h}h-${variant}`;
  return data.model.version === version(input.horizon) && predictions.every(p => {
    if (!Number.isFinite(p.referencePrice) || p.referencePrice <= 0 ||
        p.referenceTime !== data.asOfTime + 3599999 ||
        !Array.isArray(p.forecast) || p.forecast.length !== hours.length) return false;
    return p.forecast.every((point, i) => {
      const h = hours[i];
      return point?.horizon === h && point.modelVersion === version(h) &&
        point.targetTime === p.referenceTime + h * 3600000 &&
        Number.isFinite(point.exp_return) && point.exp_return > -1 &&
        Number.isFinite(point.estimatedPrice) && point.estimatedPrice > 0 &&
        point.estimatedPrice === p.referencePrice * (1 + point.exp_return) &&
        Number.isFinite(point.p_up) && point.p_up >= 0 && point.p_up <= 1 &&
        Math.abs(point.p_up - 1 / (1 + Math.exp(-35 * point.exp_return))) < 1e-12 &&
        (h !== input.horizon || (point.p_up === p.p_up && point.exp_return === p.exp_return));
    });
  });
}

// Validate before logging success or creating prediction and signal records.
function validatePrediction(data, input, started) {
  const span = input.interval === "1h" ? 3600000 : 86400000;
  const lastClosed = t => (Math.floor((t + 1) / span) - 1) * span;
  const time = data?.asOfTime;
  const debug = Boolean(input.debugFeatures || input.debugEdges);
  const items = data?.predictions;
  const unit = n => Number.isFinite(n) && n >= 0 && n <= 1;
  if (data?.interval !== input.interval || data.horizon !== input.horizon ||
      data.horizonSteps !== input.horizon || data.debugUsed !== debug ||
      !data.model?.name || !data.model?.version ||
      (!debug && (!Number.isSafeInteger(time) || time % span !== 0 ||
        time < lastClosed(input.asOf ?? started) || time > lastClosed(input.asOf ?? Date.now()))) ||
      !Array.isArray(items) || items.length !== input.symbols.length ||
      items.some((p, i) => p?.symbol !== input.symbols[i] || !unit(p.p_up) ||
        !unit(p.confidence) || !Number.isFinite(p.exp_return) || !Array.isArray(p.drivers)) || !validForecast(data, input)) {
    throw Object.assign(new Error("Invalid ML response"), { status: 502 });
  }
}

async function pricePrediction({ userId, ctx, input }) {
  const baseUrl = normalizeBaseUrl(env.ML_SERVICE_URL);
  if (!baseUrl) {
    const err = new Error("ML_SERVICE_URL is not configured");
    err.status = 500;
    throw err;
  }

  const requestId = crypto.randomUUID();
  const started = Date.now();

  await logSecurityEvent({
    userId,
    eventType: "ML_PRICE_PREDICTION_REQUEST",
    ctx,
    metadata: {
      requestId,
      interval: input.interval,
      horizon: input.horizon,
      symbolsCount: input.symbols.length,
      debugRequested: Boolean(input.debugFeatures || input.debugEdges),
    },
  });

  const headers = { "x-request-id": requestId };
  if (env.ML_SERVICE_API_KEY) headers["x-service-key"] = env.ML_SERVICE_API_KEY;

  const timeoutMs = Number(env.ML_SERVICE_TIMEOUT_MS || 8000);
  const maxRetries = Number(env.ML_SERVICE_RETRIES || 0);

  logger.info({ requestId, baseUrl, userId, timeoutMs, maxRetries }, "ml_predict_start");

  let lastErr = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const json = await postJson(`${baseUrl}/predict`, input, headers, timeoutMs);
      validatePrediction(json, input, started);
      const latencyMs = Date.now() - started;

      await logSecurityEvent({
        userId,
        eventType: "ML_PRICE_PREDICTION_RESPONSE",
        ctx,
        metadata: {
          requestId,
          latencyMs,
          attempt,
          model: json?.model,
          predictionsCount: json?.predictions?.length || 0,
          debugUsed: json?.debugUsed ?? null,
        },
      });


          
      try {
        const db = getMongoDb();
        const createdAt = new Date();

        const sanitizedInput = {
          symbols: input?.symbols,
          interval: input?.interval,
          horizon: input?.horizon,
          ...(input.forecastVersion ? { forecastVersion: input.forecastVersion } : {}),
          asOf: input?.asOf ?? null,
          includePropagation: Boolean(input?.includePropagation),
          debugRequested: Boolean(input?.debugFeatures || input?.debugEdges),
        };

        const durableOutput = sanitizeMlOutputForStorage(json);

       
        const ins = await db.collection("ml_predictions").insertOne({
          userId,
          createdAt,
          requestId,
          latencyMs,
          input: sanitizedInput,
          model: durableOutput?.model ?? json?.model ?? null,
          asOfTime: durableOutput?.asOfTime ?? json?.asOfTime ?? null,
          interval: durableOutput?.interval ?? json?.interval ?? sanitizedInput.interval ?? null,
          horizon: durableOutput?.horizon ?? json?.horizon ?? sanitizedInput.horizon ?? null,
          output: durableOutput,
        });

        const predictionId = ins.insertedId;

        
        const { items, maxSeverityScore100 } = summarizePredictionsForSignal(json);

        await db.collection("signals_ml").insertOne({
          userId,
          createdAt,
          signalType: "PRICE_PREDICTION",
          predictionId,
          requestId,
          model: json?.model ?? null,
          asOfTime: json?.asOfTime ?? null,
          interval: json?.interval ?? sanitizedInput.interval ?? null,
          horizon: json?.horizon ?? sanitizedInput.horizon ?? null,
          maxSeverityScore100,
          items,
        });
      } catch (e) {
        logger.warn({ requestId, err: String(e?.message || e) }, "ml_predict_persist_failed");
        await logSecurityEvent({
          userId,
          eventType: "ML_PREDICTION_PERSIST_FAILED",
          ctx,
          metadata: { requestId, message: "Prediction persistence failed" },
        });
      }


      logger.info({ requestId, latencyMs, attempt }, "ml_predict_ok");
      return { ...json, requestId, latencyMs };
    } catch (e) {
      lastErr = e;
      const isTimeout = String(e?.message || "").toLowerCase().includes("timeout");
      const isRetryable = isTimeout || e?.status === 502;

      logger.warn({ requestId, attempt, err: e?.message }, "ml_predict_attempt_failed");

      if (attempt >= maxRetries || !isRetryable) break;

      const backoffMs = 150 * Math.pow(2, attempt);
      await new Promise((r) => setTimeout(r, backoffMs));
    }
  }

  const latencyMs = Date.now() - started;

  await logSecurityEvent({
    userId,
    eventType: "ML_PRICE_PREDICTION_ERROR",
    ctx,
    metadata: {
      requestId,
      latencyMs,
      message: "Prediction request failed",
    },
  });

  logger.error({ requestId, err: lastErr }, "ml_predict_failed");
  throw lastErr;
}

async function listPredictions({ userId, limit = 50, beforeId = null }) {
  const db = getMongoDb();

  const filter = { userId: String(userId) };
  if (beforeId) filter._id = { $lt: new ObjectId(beforeId) };

  const rows = await db
    .collection("ml_predictions")
    .find(filter, {
      projection: {
        userId: 0, // never return userId in API response
      },
    })
    .sort({ _id: -1 })
    .limit(Number(limit))
    .toArray();

  const items = rows.map((d) => ({
    id: String(d._id),
    createdAt: d.createdAt,
    requestId: d.requestId,
    latencyMs: d.latencyMs,
    input: d.input,
    model: d.model,
    asOfTime: d.asOfTime,
    interval: d.interval,
    horizon: d.horizon,
    output: d.output, // already sanitized at write-time
  }));

  const nextCursor = items.length === Number(limit) ? items[items.length - 1].id : null;
  return { items, nextCursor };
}


module.exports = { forecastModels, pricePrediction,listPredictions};
