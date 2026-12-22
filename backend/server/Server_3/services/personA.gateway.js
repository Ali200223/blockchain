// core_files/services/personA.gateway.js
const axios = require("axios");

function baseUrl() {
  const u = String(process.env.PERSON_A_BASE_URL || "").trim();
  if (!u) throw new Error("PERSON_A_BASE_URL not set");
  return u.replace(/\/+$/, "");
}

function internalKey() {
  const k = String(process.env.INTERNAL_EXECUTOR_KEY || "").trim();
  if (!k) throw new Error("INTERNAL_EXECUTOR_KEY not set");
  return k;
}

const http = axios.create({ timeout: 15000, maxRedirects: 0 });

function bearer(token) {
  const t = String(token || "").trim();
  return t.startsWith("Bearer ") ? t : `Bearer ${t}`;
}

/**
 * Trades (existing)
 */
async function executeUserTrade({ token, symbol, side, qty, referenceId, expectedPrice, maxSlippageBps, fee, orderType, limitPrice, stopPrice }) {
  const { data } = await http.post(
    `${baseUrl()}/api/trade/execute`,
    { symbol, side, qty, referenceId, expectedPrice, maxSlippageBps, fee, orderType, limitPrice, stopPrice },
    { headers: { Authorization: bearer(token) } }
  );
  return data;
}

async function executeInternalTrade({ userId, symbol, side, qty, referenceId, expectedPrice, maxSlippageBps, fee, orderType, limitPrice, stopPrice }) {
  const { data } = await http.post(
    `${baseUrl()}/api/internal/trade/execute`,
    { userId, symbol, side, qty, referenceId, expectedPrice, maxSlippageBps, fee, orderType, limitPrice, stopPrice },
    { headers: { "x-internal-key": internalKey() } }
  );
  return data;
}

async function getFillByReferenceInternal({ userId, referenceId }) {
  const { data } = await http.get(`${baseUrl()}/api/internal/trade/fills/by-reference/${referenceId}`, {
    headers: { "x-internal-key": internalKey() },
    params: { userId },
  });
  return data;
}

async function listFillsInternal({ userId, limit = 200, cursorId = null }) {
  const params = { userId, limit };
  if (cursorId != null) params.cursorId = cursorId;

  const { data } = await http.get(`${baseUrl()}/api/internal/trade/fills`, {
    headers: { "x-internal-key": internalKey() },
    params,
  });
  return data;
}

/**
 * Wallet (NEW): proxy to Person A to keep wallet authority + idempotency + ledger pointers centralized.
 */
async function walletKycStatus({ token }) {
  const { data } = await http.get(baseUrl() + "/api/kyc/status", {
    headers: { Authorization: bearer(token) },
  });
  return data;
}

async function walletBalance({ token }) {
  const { data } = await http.get(`${baseUrl()}/api/wallet/balance`, {
    headers: { Authorization: bearer(token) },
  });
  return data;
}

async function walletTransactions({ token, limit = 200 }) {
  const { data } = await http.get(`${baseUrl()}/api/wallet/transactions`, {
    headers: { Authorization: bearer(token) },
    params: { limit },
  });
  return data;
}

async function walletDeposit({ token, requestId, amount, source, referenceId }) {
  const { data } = await http.post(
    `${baseUrl()}/api/wallet/deposit`,
    { amount, source, referenceId },
    { headers: { Authorization: bearer(token), "x-request-id": requestId } }
  );
  return data;
}

async function walletWithdraw({ token, requestId, amount, referenceId }) {
  const { data } = await http.post(
    `${baseUrl()}/api/wallet/withdraw`,
    { amount, referenceId },
    { headers: { Authorization: bearer(token), "x-request-id": requestId } }
  );
  return data;
}

async function walletGetBank({ token }) {
  const { data } = await http.get(`${baseUrl()}/api/wallet/bank`, {
    headers: { Authorization: bearer(token) },
  });
  return data;
}

async function walletSaveBank({ token, bankName, accountNumber, iban, bic, ifscCode }) {
  const { data } = await http.post(
    `${baseUrl()}/api/wallet/bank`,
    { bankName, accountNumber, iban, bic, ifscCode },
    { headers: { Authorization: bearer(token) } }
  );
  return data;
}

// Reuse the core session check without granting this service SQL access.
// Do not cache authorization or follow redirects with a bearer credential.
async function validateLogin(token, subject, role) {
  const { data } = await http.get(baseUrl() + "/api/auth/me", {
    headers: { Authorization: bearer(token) },
    timeout: 4000,
    maxRedirects: 0,
  });
  return data?.ok === true && data.user?.id === subject && data.user?.role === role;
}

async function scanFills({ cursorId, limit }) {
  const { data } = await http.get(baseUrl() + "/api/internal/trade/projection-page", {
    params: { cursorId, limit }, headers: { "x-internal-key": internalKey() }, maxRedirects: 0,
  });
  return data;
}

async function positions(token) {
  const { data } = await http.get(baseUrl() + "/api/trade/positions", {
    headers: { Authorization: bearer(token) }, maxRedirects: 0,
  });
  return data;
}

module.exports = {
  scanFills, positions,
  walletKycStatus,
  validateLogin,
  executeUserTrade,
  executeInternalTrade,
  getFillByReferenceInternal,
  listFillsInternal,

  walletBalance,
  walletTransactions,
  walletDeposit,
  walletWithdraw,
  walletGetBank,
  walletSaveBank,
};
