const { randomUUID } = require("crypto");

function requestContext(req, res, next) {
  const inbound = req.headers["x-request-id"];
  const requestId =
    (typeof inbound === "string" && inbound.trim().slice(0, 64)) || randomUUID();

  const ip = req.ip; // Express applies the configured proxy trust policy.

  const ua = req.headers["user-agent"] || null;

  const raw = req.headers["x-device-id"];
  const deviceId = typeof raw === "string" && raw.trim() ? raw.trim().slice(0, 128) : null;

  req.ctx = { requestId, ip, ua, deviceId };
  res.setHeader("x-request-id", requestId);

  next();
}

module.exports = { requestContext };
