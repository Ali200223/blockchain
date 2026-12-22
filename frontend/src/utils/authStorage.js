// src/utils/authStorage.js
export const STORAGE_KEYS = {
  ACCESS: "accessToken",
  REFRESH: "refreshToken",
  DEVICE_ID: "deviceId",
};

export const clearAuthTokens = () => {
  localStorage.removeItem(STORAGE_KEYS.ACCESS);
  localStorage.removeItem(STORAGE_KEYS.REFRESH);
  localStorage.removeItem(SESSION_KEY);
  pageGeneration = null;
  // IMPORTANT: do NOT remove DEVICE_ID
};

//  Even if a user logs out, you might want to remember which computer they are using.
//  Servers often use a DEVICE_ID to detect "suspicious logins" (e.g., "You are logging in from a new device").
//  It helps track if a single person is creating multiple accounts from the same machine.

// Coordinate writes to the shared pair. A login marker changes only on account
// boundaries, so a delayed 401 can distinguish rotation from a new session.
export const SESSION_KEY = "authGeneration";
export const generation = () => localStorage.getItem(SESSION_KEY);
let pageGeneration = generation();
export const sameSession = marker => marker === generation() && marker === pageGeneration;

export function withSessionLock(action, requireLock = false) {
  if (navigator.locks?.request) return navigator.locks.request("blockchain-auth", action);
  // Without origin-wide serialization do not risk consuming a token twice.
  if (requireLock) return Promise.reject(new Error("Please sign in again"));
  return action();
}

export function startSession(access, refresh) {
  if (!access || !refresh) throw new Error("Missing session credentials");
  const marker = crypto.randomUUID();
  localStorage.setItem(SESSION_KEY, marker);
  pageGeneration = marker;
  localStorage.setItem(STORAGE_KEYS.REFRESH, refresh);
  localStorage.setItem(STORAGE_KEYS.ACCESS, access);
  return marker;
}
