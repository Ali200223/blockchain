const crypto = require("node:crypto");
const jwt = require("jsonwebtoken");
const { pool } = require("../../config/mysql");
const { env } = require("../../config/env");
const { logSecurityEvent } = require("../security/securityLog.service");

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const { trackDeviceAndIp } = require("../security/securityTracking.service");
const ttl = Number(env.JWT_REFRESH_TTL_SECONDS);
const invalid = () => Object.assign(new Error("Invalid refresh token"), { status: 401 });

// A session ID is a non-secret lookup prefix. Only the digest of the complete,
// high-entropy signed refresh credential is persisted. Keep password bcrypt separate.
function fingerprint(sid, token) {
  return `v1:${sid}:${crypto.createHash("sha256").update(token).digest("hex")}`;
}

async function transaction(work) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await work(conn);
    await conn.commit();
    return result;
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}

async function issue(conn, user, sid) {
  const common = { sub: user.id, sid };
  const access = jwt.sign({ ...common, role: user.role, type: "access" }, env.JWT_ACCESS_SECRET, {
    algorithm: "HS256", jwtid: crypto.randomUUID(), expiresIn: Number(env.JWT_ACCESS_TTL_SECONDS),
  });
  const refresh = jwt.sign({ ...common, type: "refresh" }, env.JWT_REFRESH_SECRET, {
    algorithm: "HS256", jwtid: crypto.randomUUID(), expiresIn: ttl,
  });
  await conn.execute(
    `INSERT INTO refresh_tokens (user_id, token_hash, expires_at)
     VALUES (?, ?, DATE_ADD(NOW(), INTERVAL ? SECOND))`,
    [user.id, fingerprint(sid, refresh), ttl]
  );
  return { access, refresh };
}

// Login sessions are keyed by signed sid. A NULL device_id keeps them separate
// from the existing per-device risk sessions and their unique active-device key.
// The existing device tracker still records the actual device at login.
async function openLogin(user, ctx) {
  const sid = crypto.randomUUID();
  return transaction(async (conn) => {
    await conn.execute(
      `INSERT INTO auth_sessions (id, user_id, device_id, ip, user_agent, expires_at)
       VALUES (?, ?, NULL, ?, ?, DATE_ADD(NOW(), INTERVAL ? SECOND))`,
      [sid, user.id, ctx.ip, ctx.ua, ttl]
    );
    return issue(conn, user, sid);
  });
}

function hasIdentifiers(payload) {
  return typeof payload?.sub === "string" && payload.sub.length === 36
    && typeof payload.sid === "string" && uuid.test(payload.sid)
    && typeof payload.jti === "string" && uuid.test(payload.jti)
    && Number.isInteger(payload.exp);
}

async function activeLogin(payload) {
  if (!hasIdentifiers(payload) || payload.type !== "access") return false;
  const [rows] = await pool.execute(
    `SELECT 1 FROM auth_sessions s JOIN users u ON u.id = s.user_id
     WHERE s.id = ? AND s.user_id = ? AND s.device_id IS NULL
       AND s.is_active = 1 AND s.ended_at IS NULL AND s.expires_at > NOW()
       AND u.is_active = 1 AND u.role = ?`,
    [payload.sid, payload.sub, payload.role]
  );
  return rows.length === 1;
}

// All paths lock the account and session in the same order before examining
// token state. Only the login family selected by sid can be terminated.
async function lockLogin(conn, userId, sid) {
  const [[user]] = await conn.execute(
    "SELECT id, role, is_active FROM users WHERE id = ? FOR UPDATE", [userId]
  );
  const [[session]] = await conn.execute(
    `SELECT is_active, ended_at, expires_at > NOW() AS fresh FROM auth_sessions
     WHERE id = ? AND user_id = ? AND device_id IS NULL FOR UPDATE`, [sid, userId]
  );
  return { user, session };
}

async function closeLogin(conn, userId, sid, reason) {
  await conn.execute(
    `UPDATE auth_sessions SET is_active = 0, ended_at = NOW(), ended_reason = ?
     WHERE id = ? AND user_id = ? AND is_active = 1`, [reason, sid, userId]
  );
  await conn.execute(
    "UPDATE refresh_tokens SET revoked = 1 WHERE user_id = ? AND revoked = 0 AND token_hash LIKE ?",
    [userId, `v1:${sid}:%`]
  );
}

async function endLogin(userId, sid, ctx) {
  return transaction(async (conn) => {
    const { session } = await lockLogin(conn, userId, sid);
    if (!session?.is_active) return { ok: true, ended: false };
    await closeLogin(conn, userId, sid, "user_logout");
    await logSecurityEvent({ userId, eventType: "SESSION_ENDED", ctx }, conn);
    return { ok: true, ended: true, sessionId: sid };
  });
}

async function consume(refresh, ctx, logout = false) {
  const event = logout ? "LOGOUT" : "REFRESH";
  let payload;
  try {
    payload = jwt.verify(refresh, env.JWT_REFRESH_SECRET, { algorithms: ["HS256"] });
    if (!hasIdentifiers(payload) || payload.type !== "refresh") throw invalid();
  } catch {
    await logSecurityEvent({ eventType: event + "_FAIL_INVALID_JWT", ctx });
    throw invalid();
  }

  const { sub: userId, sid } = payload;
  const result = await transaction(async (conn) => {
    const { user, session } = await lockLogin(conn, userId, sid);
    if (!user || !session) return null;
    const [[token]] = await conn.execute(
      `SELECT id, revoked, expires_at > NOW() AS fresh FROM refresh_tokens
       WHERE user_id = ? AND token_hash = ? FOR UPDATE`,
      [userId, fingerprint(sid, refresh)]
    );
    if (!token?.fresh) return null;

    // Logout wins a race with rotation, including when the supplied credential
    // has just been consumed. A repeat logout of a known login is idempotent.
    if (logout) {
      if (session.is_active) await closeLogin(conn, userId, sid, "user_logout");
      await logSecurityEvent({ userId, eventType: "LOGOUT_SUCCESS", ctx }, conn);
      return { ok: true };
    }
    if (!session.is_active || session.ended_at || !session.fresh || !user.is_active) return null;
    if (token.revoked) {
      await closeLogin(conn, userId, sid, "refresh_replay");
      await logSecurityEvent({ userId, eventType: "REFRESH_REPLAY", ctx }, conn);
      // Commit the revocation and security event before returning the rejection.
      return { replay: true };
    }
    const [used] = await conn.execute(
      "UPDATE refresh_tokens SET revoked = 1 WHERE id = ? AND revoked = 0 AND expires_at > NOW()",
      [token.id]
    );
    if (used.affectedRows !== 1) return null;
    await conn.execute(
      "UPDATE auth_sessions SET last_seen = NOW(), expires_at = DATE_ADD(NOW(), INTERVAL ? SECOND) WHERE id = ?",
      [ttl, sid]
    );
    const pair = await issue(conn, user, sid);
    await logSecurityEvent({ userId, eventType: "REFRESH_SUCCESS", ctx }, conn);
    return pair;
  });

  if (!result) {
    await logSecurityEvent({ userId, eventType: event + "_FAIL_NOT_FOUND", ctx });
    throw invalid();
  }
  if (result.replay) throw invalid();
  await trackDeviceAndIp(userId, ctx);
  return result;
}

module.exports = { openLogin, activeLogin, consume, endLogin };

