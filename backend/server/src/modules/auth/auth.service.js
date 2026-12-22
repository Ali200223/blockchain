const bcrypt = require("bcrypt");
const { openLogin, consume } = require("./loginSession");
const crypto = require("crypto");
const { pool } = require("../../config/mysql");
const { env } = require("../../config/env");
const { logSecurityEvent } = require("../security/securityLog.service");
const { trackDeviceAndIp, isNewDevice, isNewIp } = require("../security/securityTracking.service");

function normalizeCtx(ctx) {
  return {
    ip: ctx?.ip || null,
    ua: ctx?.ua || null,
    deviceId: ctx?.deviceId || null,
  };
}

function deriveDeviceId(ctx) {
  if (ctx.deviceId) return { deviceId: ctx.deviceId, source: "header" };

  const basis = `${ctx.ua || ""}|${ctx.ip || ""}`.trim();
  if (!basis) return { deviceId: null, source: "none" };

  const hash = crypto.createHash("sha256").update(basis).digest("hex").slice(0, 32);
  return { deviceId: `fp_${hash}`, source: "fingerprint" };
}

async function logEvent({ userId = null, eventType, ctx, metadata = {} }) {
  const meta = { ...(metadata || {}) };
  if (ctx?.deviceId && meta.deviceId == null) meta.deviceId = ctx.deviceId;

  await logSecurityEvent({
    userId,
    eventType,
    ctx,
    metadata: meta,
  });
}

async function register({ email, password, phone }, ctxRaw) {
  const ctx0 = normalizeCtx(ctxRaw);
  const d = deriveDeviceId(ctx0);
  const ctx = { ...ctx0, deviceId: d.deviceId, deviceIdSource: d.source };

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [exists] = await conn.execute(
      `SELECT id
       FROM users
       WHERE email = :email OR phone = :phone
       LIMIT 1`,
      { email, phone }
    );

    if (exists.length) {
      await logEvent({
        userId: null,
        eventType: "REGISTER_FAIL_EXISTS",
        ctx,
        metadata: { email },
      });
      throw Object.assign(new Error("Account already exists"), { status: 409 });
    }

    const id = crypto.randomUUID();
    const password_hash = await bcrypt.hash(password, 12);

    await conn.execute(
      `INSERT INTO users (id, email, phone, password_hash)
       VALUES (:id, :email, :phone, :password_hash)`,
      { id, email, phone, password_hash }
    );

    await conn.execute(
      `INSERT INTO kyc_applications (user_id) VALUES (:userId)`,
      { userId: id }
    );

    // ✅ NEW: Ensure every user has exactly one wallet at registration (LOCKED until KYC APPROVED)
    // Requires: wallets.user_id UNIQUE
    await conn.execute(
      `INSERT IGNORE INTO wallets (user_id, balance, currency, status)
       VALUES (:userId, 0.00, :currency, 'LOCKED')`,

       { userId: id, currency: env.WALLET_CURRENCY }

    );

    await conn.commit();

    await trackDeviceAndIp(id, ctx);

    await logEvent({
      userId: id,
      eventType: "REGISTER_SUCCESS",
      ctx,
    });

    return { id, email, phone };
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}

async function login({ email, password }, ctxRaw) {
  const ctx0 = normalizeCtx(ctxRaw);
  const d = deriveDeviceId(ctx0);
  const ctx = { ...ctx0, deviceId: d.deviceId, deviceIdSource: d.source };

  const [rows] = await pool.execute(
    `SELECT id, email, role, password_hash, is_active
     FROM users
     WHERE email = :email
     LIMIT 1`,
    { email }
  );

  if (!rows.length) {
    await logEvent({
      userId: null,
      eventType: "LOGIN_FAIL_NOUSER",
      ctx,
      metadata: { email },
    });
    throw Object.assign(new Error("Invalid credentials"), { status: 401 });
  }

  const user = rows[0];

  if (!user.is_active) {
    await logEvent({
      userId: user.id,
      eventType: "LOGIN_FAIL_INACTIVE",
      ctx,
    });
    throw Object.assign(new Error("Account disabled"), { status: 403 });
  }

  const ok = await bcrypt.compare(password, user.password_hash);
  if (!ok) {
    await logEvent({
      userId: user.id,
      eventType: "LOGIN_FAIL_BADPASS",
      ctx,
    });
    throw Object.assign(new Error("Invalid credentials"), { status: 401 });
  }

  const deviceNew = await isNewDevice(user.id, ctx.deviceId || null);
  const ipNew = await isNewIp(user.id, ctx.ip || null);

  await trackDeviceAndIp(user.id, ctx);

  const tokens = await openLogin(user, ctx);

  await logEvent({
    userId: user.id,
    eventType: "LOGIN_SUCCESS",
    ctx,
    metadata: { deviceNew, ipNew },
  });

  return tokens;
}

async function getMe(userId) {
  const [rows] = await pool.execute(
    `SELECT id, email, phone, role, is_active, email_verified, phone_verified, created_at
     FROM users
     WHERE id = :id
     LIMIT 1`,
    { id: userId }
  );

  if (!rows.length) throw Object.assign(new Error("User not found"), { status: 404 });
  return rows[0];
}

async function refreshSession({ refresh }, ctxRaw) {
  const ctx = normalizeCtx(ctxRaw);
  ctx.deviceId = deriveDeviceId(ctx).deviceId;
  const tokens = await consume(refresh, ctx);
  return tokens;
}

async function logoutSession({ refresh }, ctxRaw) {
  const ctx = normalizeCtx(ctxRaw);
  ctx.deviceId = deriveDeviceId(ctx).deviceId;
  return consume(refresh, ctx, true);
}

module.exports = {
  register,
  login,
  getMe,
  refreshSession,
  logoutSession,
};
