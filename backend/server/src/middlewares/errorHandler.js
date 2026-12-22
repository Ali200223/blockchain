const { logger } = require("../config/logger");
const { ZodError } = require("zod");

function isZodError(err) {
  return (
    !!err &&
    (err instanceof ZodError ||
      err.name === "ZodError" ||
      Array.isArray(err.issues) ||
      Array.isArray(err.errors))
  );
}

function toHttpStatus(err, fallback = 500) {
  const raw = err?.status ?? err?.statusCode;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 100 || n > 599) return fallback;
  return n;
}

function errorHandler(err, req, res, _next) {
  const isZod = isZodError(err);
  const status = isZod ? 400 : toHttpStatus(err, 500);
  if (res.headersSent) return res.end();
  if (status >= 500) logger.error({ status }, "request_error");
  else logger.warn({ status }, "request_rejected");

  // Only deliberately public, static contract messages cross this boundary.
  const allowed = new Set([
    "Account already exists", "Invalid credentials", "Account disabled",
    "KYC already submitted", "Document already used", "KYC application not found",
    "A verified passport front is required for this application",
    "File content does not match document type", "Invalid docSide", "Missing file",
    "Active account, approved KYC and active wallet required", "Insufficient balance",
    "Complete market data unavailable for this request", "Debug injection disabled",
  ]);
  const fallback = {
    400: "Invalid request", 401: "Authentication required", 403: "Forbidden",
    404: "Not found", 409: "Request conflicts with current state",
    413: "Request too large", 422: "Validation failed", 429: "Too many requests",
  };
  const error = status >= 500 ? "Internal Server Error"
    : isZod ? "Validation error" : allowed.has(err?.message) ? err.message
    : fallback[status] || "Request failed";
  return res.status(status).json({ ok: false, requestId: req.ctx?.requestId, error });
}

module.exports = { errorHandler };
