const { activeLogin } = require("../modules/auth/loginSession");
const jwt = require("jsonwebtoken");
const { env } = require("../config/env");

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

   

    // Hardening: allow-list algorithms (matches your HS* secrets model)
    const payload = jwt.verify(token, env.JWT_ACCESS_SECRET, {
      algorithms: ["HS256"],
      clockTolerance: 5, // seconds (minor skew tolerance)
    });

    if (!payload?.sub || typeof payload.sub !== "string") {
      const err = new Error("Invalid token subject");
      err.status = 401;
      err.code = "AUTH_INVALID";
      throw err;
    }

    let active;
    try {
      active = await activeLogin(payload);
    } catch {
      return next(Object.assign(new Error("Session validation unavailable"), { status: 503 }));
    }
    if (!active) {
      return next(Object.assign(new Error("Inactive login"), { status: 401, code: "AUTH_INACTIVE" }));
    }

    const role = typeof payload.role === "string" ? payload.role.toLowerCase() : "user";
    req.auth = {
      userId: payload.sub,
      sessionId: payload.sid,
      role,
      roles: [role],
      isAdmin: role === "admin",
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
    next(e);
  }
}

module.exports = {authJwt} ;
