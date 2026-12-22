const { validateLogin } = require("../services/personA.gateway");
const jwt = require("jsonwebtoken");
// Use gateway credentials only. Never load the parent database or refresh secrets.

async function authJwt(req, _res, next) {
  try {
    const header = req.headers.authorization;

    if (!header || !header.startsWith("Bearer ")) {
      const err = new Error("Missing Authorization Bearer token");
      err.status = 401;
      err.code = "AUTH_MISSING";
      throw err;
    }

    const token = header.slice("Bearer ".length).trim();

    const payload = jwt.verify(token, process.env.JWT_ACCESS_SECRET, {
      algorithms: ["HS256"],
      clockTolerance: 5,
    });

    if (!payload?.sub || typeof payload.sub !== "string") {
      const err = new Error("Invalid token subject");
      err.status = 401;
      err.code = "AUTH_INVALID";
      throw err;
    }

    if (payload.type !== "access" || !payload.sid || !payload.jti || !payload.exp) {
      return next(Object.assign(new Error("Invalid access token"), { status: 401 }));
    }
    let valid;
    try {
      valid = await validateLogin(token, payload.sub, payload.role);
    } catch (error) {
      // Never pass the Axios error (which includes request headers) to logging.
      const denied = [401, 403].includes(error.response?.status);
      return next(Object.assign(new Error(denied ? "Inactive login" : "Session validation unavailable"), {
        status: denied ? 401 : 503,
      }));
    }
    if (!valid) return next(Object.assign(new Error("Inactive login"), { status: 401 }));

    // Keep the original bearer for the wallet and trade gateway.
    req.auth = {
      userId: payload.sub,
      role: payload.role || "user",
      token, // <-- FIX (was token.access)
    };

    next();
  } catch (e) {
    const name = String(e?.name || "");

    if (name === "TokenExpiredError") {
      const err = new Error("Access token expired");
      err.status = 401;
      err.code = "AUTH_EXPIRED";
      return next(err);
    }

    if (!e.status) e.status = 401;
    if (!e.code) e.code = "AUTH_FAILED";
    return next(e);
  }
}

module.exports = authJwt ;
