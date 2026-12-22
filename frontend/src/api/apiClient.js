// src/api/apiClient.js
import axios from "axios";
import { clearAuthTokens, generation, sameSession, withSessionLock } from "../utils/authStorage";

// --- 1) CONFIG ---
const CORE_BASE_URL = import.meta.env.VITE_API_A_BASE_URL?.replace(/\/+$/, "");
export const TRADE_BASE_URL = import.meta.env.VITE_API_C_BASE_URL?.replace(/\/+$/, "");

if (!CORE_BASE_URL || !TRADE_BASE_URL) {
  throw new Error("Configure VITE_API_A_BASE_URL and VITE_API_C_BASE_URL before starting the frontend.");
}

const STORAGE_KEYS = {
  ACCESS: "accessToken",
  REFRESH: "refreshToken",
  DEVICE_ID: "deviceId",
};

// --- 2) HELPERS ---
const getDeviceId = () => {
  let id = localStorage.getItem(STORAGE_KEYS.DEVICE_ID);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(STORAGE_KEYS.DEVICE_ID, id);
  }
  return id;
};

const getAccessToken = () => localStorage.getItem(STORAGE_KEYS.ACCESS);
const getRefreshToken = () => localStorage.getItem(STORAGE_KEYS.REFRESH);

const forceLogout = () => {
  console.warn("⛔ Session expired. Forcing logout.");
  clearAuthTokens();
  window.location.href = "/login";
};

// --- 3) AXIOS INSTANCES ---
const coreClient = axios.create({ baseURL: CORE_BASE_URL });
const tradeClient = axios.create({ baseURL: TRADE_BASE_URL });

// Tag requests so we know which client to retry with
const tagClient = (clientName) => (config) => {
  config.__clientName = clientName; // custom marker
  return config;
};

coreClient.interceptors.request.use(tagClient("core"));
tradeClient.interceptors.request.use(tagClient("trade"));

// Attach auth + device headers
const attachAuth = (config) => {
  if (!config._retry) config.__generation = generation();
  if (!sameSession(config.__generation)) throw new Error("Session changed. Reload this tab.");
  const publicForm = ["/api/auth/login", "/api/auth/register"].includes(config.url);
  const token = publicForm ? null : getAccessToken();
  if (token) config.headers.Authorization = `Bearer ${token}`;
  else delete config.headers.Authorization;
  config.headers["x-device-id"] = getDeviceId();
  return config;
};

coreClient.interceptors.request.use(attachAuth);
tradeClient.interceptors.request.use(attachAuth);

const retryWithSameClient = (req) => {
  const name = req.__clientName;
  if (name === "trade") return tradeClient(req);
  return coreClient(req);
};

// --- 4) REFRESH LOGIC (401) ---
// A 401 arriving after another tab rotated must reuse the newly issued access
// token. Requests are never replayed under a different login.
async function errorInterceptor(error) {
  const request = error.config;
  if (error.response?.status !== 401 || !request || request._retry ||
      !request.headers?.Authorization || request.url?.startsWith("/api/auth/") &&
      request.url !== "/api/auth/me") throw error;
  request._retry = true;
  await withSessionLock(async () => {
    if (!sameSession(request.__generation)) throw error;
    const access = getAccessToken();
    const refresh = getRefreshToken();
    if (!access || !refresh) throw error;
    if (request.headers.Authorization !== `Bearer ${access}`) return;
    try {
      // Plain Axios avoids recursively entering the interceptor under the lock.
      const { data } = await axios.post(`${CORE_BASE_URL}/api/auth/refresh`,
        { refresh }, { timeout: 15000 });
      const tokens = data?.tokens;
      if (!tokens?.access || !tokens?.refresh || !sameSession(request.__generation) ||
          getRefreshToken() !== refresh) throw new Error("Session changed during refresh");
      localStorage.setItem(STORAGE_KEYS.REFRESH, tokens.refresh);
      localStorage.setItem(STORAGE_KEYS.ACCESS, tokens.access);
    } catch (failure) {
      if (sameSession(request.__generation) && getRefreshToken() === refresh) forceLogout();
      throw failure;
    }
  }, true);
  if (!sameSession(request.__generation)) throw error;
  return retryWithSameClient(request);
}

// Apply response interceptors
coreClient.interceptors.response.use((r) => r, errorInterceptor);
tradeClient.interceptors.response.use((r) => r, errorInterceptor);

// --- 5) EXPORT ---
const apiClient = {
  core: coreClient,
  trade: tradeClient,
};

export default apiClient;
