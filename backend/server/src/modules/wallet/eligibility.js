const { pool } = require("../../config/mysql");

// Use a locking read when a write transaction is already in progress.
// Internal executors have a service identity but must still check the owner.
async function assertEligible(userId, connection = pool) {
  const [rows] = await connection.execute(
    `SELECT u.is_active, k.status AS kyc, w.status AS wallet
       FROM users u
       JOIN kyc_applications k ON k.user_id = u.id
       JOIN wallets w ON w.user_id = u.id
      WHERE u.id = ?${connection === pool ? "" : " FOR UPDATE"}`,
    [userId]
  );
  const owner = rows[0];
  if (!owner?.is_active || owner.kyc !== "APPROVED" || owner.wallet !== "ACTIVE") {
    throw Object.assign(new Error("Active account, approved KYC and active wallet required"), { status: 403 });
  }
}

async function requireEligible(req, _res, next) {
  try {
    await assertEligible(req.auth.userId);
    next();
  } catch (error) {
    next(error);
  }
}

module.exports = { assertEligible, requireEligible };
