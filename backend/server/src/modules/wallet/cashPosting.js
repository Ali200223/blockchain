const { MAX_CENTS, parseCents, formatCents } = require("./money");

// Caller owns the transaction and has locked this wallet. Never commit here.
async function postCash(conn, {
  userId, balance, currency, deltaCents, type, description, referenceId, requestId, meta = {},
}) {
  if (typeof deltaCents !== "bigint" || !currency) throw new Error("Invalid cash posting");
  const delta = formatCents(deltaCents);
  const opening = parseCents(balance);
  if (opening === null) throw new Error("Invalid stored wallet balance");
  const closing = opening + deltaCents;
  if (closing < 0n) {
    throw Object.assign(new Error("Insufficient funds"), { status: 409 });
  }
  if (closing > MAX_CENTS) {
    throw Object.assign(new Error("Wallet balance limit exceeded"), { status: 409 });
  }
  const newBal = formatCents(closing);

  const [updated] = await conn.execute(
    `UPDATE wallets
     SET balance = :newBal
     WHERE user_id = :userId`,
    { userId, newBal }
  );

  if (updated.affectedRows !== 1) throw new Error("Wallet update failed");

  const actorUserId = meta?.actorUserId ? String(meta.actorUserId) : null;
  const actorRole = meta?.actorRole ? String(meta.actorRole) : null;
  const actorIp = meta?.ip ? String(meta.ip) : null;
  const actorUserAgent = meta?.userAgent ? String(meta.userAgent) : null;
  const actorDeviceId = meta?.deviceId ? String(meta.deviceId) : null;

  // Insert tx (amount stored as signed delta)
  const [ins] = await conn.execute(
    `INSERT INTO wallet_transactions
      (user_id, type, amount, balance_after, currency, description, reference_id, request_id,
       actor_user_id, actor_role, actor_ip, actor_user_agent, actor_device_id, status)
     VALUES
      (:userId, :type, :amount, :balanceAfter, :currency, :desc, :refId, :requestId,
       :actorUserId, :actorRole, :actorIp, :actorUserAgent, :actorDeviceId, 'CONFIRMED')`,
    {
      userId,
      type,
      amount: delta,
      balanceAfter: newBal,
      currency,
      desc: description,
      refId: referenceId,
      requestId: requestId || null,
      actorUserId,
      actorRole,
      actorIp,
      actorUserAgent,
      actorDeviceId,
    }
  );

  if (ins.affectedRows !== 1 || !ins.insertId) throw new Error("Wallet header insert failed");
  const walletTxId = ins.insertId;

  // Both legs are mandatory. Any error must reach the transaction rollback.
  const [lines] = await conn.execute(
    `INSERT INTO wallet_transaction_lines (tx_id, account, user_id, currency, delta)
     VALUES
       (:txId, 'USER_WALLET', :userId, :currency, :delta),
       (:txId, 'SYSTEM_CASH', NULL, :currency, :deltaOpp)`,
    { txId: walletTxId, userId, currency, delta, deltaOpp: formatCents(-deltaCents) }
  );
  if (lines.affectedRows !== 2) throw new Error("Incomplete wallet accounting");

  return { balance: newBal, walletTxId, idempotent: false, status: "CONFIRMED" };
}

module.exports = { postCash };
