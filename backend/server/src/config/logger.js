const pino = require("pino");

const logger = pino({
  level: process.env.LOG_LEVEL || "info",
  timestamp: pino.stdTimeFunctions.isoTime,
  base: undefined,

  // Retain operational counters only, including for child loggers.
  formatters: {
    bindings: () => ({}),
    log(fields) {
      const safe = {};
      for (const key of ["statusCode", "status", "responseTime", "latencyMs", "attempt", "committed"]) {
        if (typeof fields[key] === "boolean" || Number.isFinite(fields[key])) safe[key] = fields[key];
      }
      return safe;
    },
  },

  // Prevent sensitive data leaks in logs (industrial baseline)
  redact: {
    paths: [
      "req.headers.authorization",
      "req.headers['x-internal-key']",
      "req.headers['x-service-key']",
      "req.headers['x-api-key']",
      "req.headers['x-health-key']",
      "req.headers.cookie",
      "req.headers['set-cookie']",
      "req.body.password",
      "req.body.confirmPassword",
      "req.body.refreshToken",
      "req.body.accessToken",
      "res.headers['set-cookie']",
      "*.password",
      "*.token",
      "*.access",
      "*.refresh",
    ],
    censor: "[REDACTED]",
    remove: false,
  },

  transport:
    process.env.NODE_ENV !== "production"
      ? { target: "pino-pretty", options: { colorize: true } }
      : undefined,
});

// Restore local terminal startup details without raising request log verbosity.
const startupLogger = process.stdout.isTTY && process.env.NODE_ENV !== "production"
  ? logger.child({}, { level: "info" })
  : logger;

module.exports = { logger, startupLogger };
