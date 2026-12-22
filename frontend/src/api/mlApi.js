
import apiClient from "./apiClient";

// Daily bars remain available in saved history only.
export const PREDICTION_INTERVALS = ["1h"];

export const mlApi = {
  forecastModels: async signal => {
    const { data } = await apiClient.core.get(`/api/ml/forecast-models`, { signal }).catch(error => {
      // A server from before registry support can run only the original 24-step contract.
      if (error.response?.status === 404) return { data: { version: null, horizons: [24] } };
      throw error;
    });
    if (!Array.isArray(data?.horizons) || !data.horizons.length ||
        !data.horizons.every(h => Number.isInteger(h) && h > 0) ||
        !(data.version === null || /^[a-f0-9]{64}$/.test(data.version))) {
      throw new Error("Invalid forecast registry");
    }
    return data;
  },
  // 1. Generate ML predictions
  predictPrice: async ({
    symbols,
    interval = "1h",
    horizon = 24,
    forecastVersion,
    includePropagation = false,
    asOf,
  } = {}) => {
    if (!PREDICTION_INTERVALS.includes(interval) || (!forecastVersion && horizon !== 24)) {
      return { ok: false, error: "Unsupported forecast interval or horizon." };
    }

    if (asOf != null && (!Number.isSafeInteger(asOf) || asOf < 1e12 || asOf > Date.now())) {
      return { ok: false, error: "Invalid historical reference time." };
    }
    const payload = {
      ...(asOf == null ? {} : { asOf }),
      symbols: Array.isArray(symbols)
        ? symbols
        : [symbols].filter(Boolean),

      interval,
      forecastVersion,
      horizon,
      includePropagation,
    };

    try {
      const { data } = await apiClient.core.post(
        "/api/ml/price-prediction",
        payload
      );

      if (
        data?.ok !== true ||
        !Array.isArray(data?.result?.predictions) || !data.result.predictions.length
      ) {
        return {
          ok: false,
          error: data?.error || "Invalid prediction response",
          requestId: data?.requestId,
        };
      }

      return {
        ok: true,
        result: data.result,
        requestId: data.requestId,
      };
    } catch (e) {
      return {
        ok: false,
        error:
          e?.response?.data?.error ||
          e?.message ||
          "ML prediction failed",

        status: e?.response?.status,
        requestId: e?.response?.data?.requestId,
      };
    }
  },

  // 2. Retrieve saved predictions
  getPredictions: async () => {
    const { data } = await apiClient.core.get(
      "/api/ml/predictions"
    );

    if (
      data?.ok !== true ||
      !Array.isArray(data?.items)
    ) {
      throw new Error(
        data?.error || "Invalid prediction history response"
      );
    }

    return data.items;
  },

  // 3. Retrieve complete history response
  // Preserves pagination metadata
  getPredictionHistory: async (params = {}, signal) => {
    const { data } = await apiClient.core.get(
      "/api/ml/predictions",
      { params, signal }
    );

    if (
      data?.ok !== true ||
      !Array.isArray(data?.items)
    ) {
      throw new Error(
        data?.error || "Invalid prediction history response"
      );
    }

    return {
      items: data.items,
      nextCursor: data.nextCursor ?? null,
      requestId: data.requestId,
    };
  },
};
