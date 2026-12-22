// Never forward Axios request headers, response bodies, stack traces or SQL errors.
const messages = new Map([
  [400, "Invalid request"],
  [401, "Authentication required"],
  [403, "Operation not permitted"],
  [404, "Resource not found"],
  [409, "Request conflicts with current state"],
  [422, "Validation failed"],
  [429, "Too many requests"],
  [503, "Service temporarily unavailable"],
  [504, "Upstream request timed out"],
]);

function sendGatewayError(res, error) {
  const status = error?.response?.status;
  if (messages.has(status)) return res.status(status).json({ message: messages.get(status) });
  if (["ECONNABORTED", "ETIMEDOUT"].includes(error?.code)) {
    return res.status(504).json({ message: messages.get(504) });
  }
  return res.status(502).json({ message: "Upstream request failed" });
}

module.exports = { sendGatewayError };
