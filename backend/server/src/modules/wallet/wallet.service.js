function transactionError(error) {
  if (error.code === "ER_LOCK_DEADLOCK" || error.code === "ER_LOCK_WAIT_TIMEOUT") {
    return Object.assign(new Error("Wallet temporarily unavailable"), { status: 503 });
  }
  return error;
}

const { assertEligible } = require("./eligibility");
const { pool } = require("../../config/mysql");

const { parseCents } = require("./money");
const { postCash } = require("./cashPosting");

function computeDelta(type, amount) {
  const cents = parseCents(amount);
  if (cents === null || cents === 0n || (type !== "ADJUST" && cents < 0n)) {
    throw Object.assign(new Error("Invalid amount"), { status: 400 });
  }
  if (type === "WITHDRAW") return -cents;
  if (type === "DEPOSIT" || type === "ADJUST") return cents;
  throw Object.assign(new Error("Invalid transaction type"), { status: 400 });
}

async function getWallet(userId) {
  const [rows] = await pool.execute(
    `SELECT user_id, balance, currency, status, updated_at
     FROM wallets
     WHERE user_id = :userId
     LIMIT 1`,
    { userId }
  );

  if (!rows.length) return null;
  return rows[0];
}

async function listMyTransactions(userId, limit = 50) {
  const lim = Math.max(1, Math.min(200, Number(limit) || 50));
  const [rows] = await pool.execute(
    `
    SELECT
      id,
      type,
      amount,
      balance_after,
      currency,
      description,
      reference_id,
      request_id,
      status,
      ledger_block_height,
      ledger_block_hash,
      ledger_commit_key,
      ledger_item_idx,
      ledger_committed_at,
      created_at
    FROM wallet_transactions
    WHERE user_id = :userId
    ORDER BY created_at DESC
    LIMIT ${lim}
    `,
    { userId }
  );
  return { limit: lim, items: rows };
}

async function getWithdrawalAccount(userId) {
  const [rows] = await pool.execute(
    `
    SELECT bank_name, account_number, iban, bic, ifsc_code, updated_at
    FROM withdrawal_accounts
    WHERE user_id = :userId
    LIMIT 1
    `,
    { userId }
  );
  return rows[0] || null;
}

async function upsertWithdrawalAccount({ userId, bankName, accountNumber, iban = null, bic = null, ifscCode = null }) {
  const bank = String(bankName || "").trim();
  const acct = String(accountNumber || "").trim();
  const ibanN = iban == null ? null : String(iban).trim() || null;
  const bicN = bic == null ? null : String(bic).trim() || null;
  const ifscN = ifscCode == null ? null : String(ifscCode).trim() || null;

  if (!bank || !acct) throw Object.assign(new Error("Invalid bank details"), { status: 400 });

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await assertEligible(userId, conn);
    await conn.execute(
      `
      INSERT INTO withdrawal_accounts (user_id, bank_name, account_number, iban, bic, ifsc_code)
      VALUES (:userId, :bank, :acct, :iban, :bic, :ifsc)
      ON DUPLICATE KEY UPDATE
        bank_name = VALUES(bank_name),
        account_number = VALUES(account_number),
        iban = VALUES(iban),
        bic = VALUES(bic),
        ifsc_code = VALUES(ifsc_code),
        updated_at = CURRENT_TIMESTAMP
      `,
      { userId, bank, acct, iban: ibanN, bic: bicN, ifsc: ifscN }
    );
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw transactionError(err);
  } finally {
    conn.release();
  }
  return getWithdrawalAccount(userId);
}

function conflict() {
  return Object.assign(new Error("Conflicting transaction reference"), { status: 409 });
}

// Read only after locking the owner. Requests are globally unique, references
// are owner-scoped. A match on one key must not hide a conflict on the other.
async function findExistingTx(conn, { requestId, userId, referenceId }) {
  if (!requestId && !referenceId) return null;
  if (requestId) {
    const [foreign] = await conn.execute(
      "SELECT 1 FROM wallet_transactions WHERE request_id = ? AND user_id <> ? LIMIT 1",
      [requestId, userId]
    );
    if (foreign.length) throw conflict();
  }

  const [rows] = await conn.execute(
    `SELECT id, balance_after, type, amount, reference_id, status, description, actor_user_id
       FROM wallet_transactions
      WHERE user_id = :userId AND (request_id = :requestId OR reference_id = :referenceId)
      LIMIT 2`,
    { userId, requestId, referenceId }
  );
  if (rows.length > 1) throw conflict();
  return rows[0] || null;
}

async function applyWalletTx(
  conn,
  {
    userId,
    type,
    amount,
    description,
    referenceId = null,
    meta = {},
  }
) {
  // Normalize inputs defensively
  const typeNorm = String(type || "").toUpperCase();
  const descNorm = String(description || "").trim();
  const refNorm =
    referenceId == null ? null : String(referenceId).trim() === "" ? null : String(referenceId).trim();

  const requestId = meta?.requestId ? String(meta.requestId).trim() : null;

  await assertEligible(userId, conn);

  const deltaCents = computeDelta(typeNorm, amount);
  const existing = await findExistingTx(conn, {
    requestId: requestId || null,
    userId,
    referenceId: refNorm || null,
  });

  if (existing) {
    if (
      existing.type !== typeNorm ||
      parseCents(existing.amount) !== deltaCents ||
      existing.reference_id !== refNorm ||
      existing.description !== descNorm ||
      existing.actor_user_id !== (meta?.actorUserId || null)
    ) throw conflict();

    return {
      balance: existing.balance_after,
      walletTxId: existing.id,
      idempotent: true,
      status: existing.status,
      note: "already_applied",
    };
  }

  // lock wallet row
  const [wRows] = await conn.execute(
    `SELECT balance, currency, status
     FROM wallets
     WHERE user_id = :userId
     FOR UPDATE`,
    { userId }
  );

  if (!wRows.length) throw Object.assign(new Error("Wallet not found"), { status: 404 });

  if (wRows[0].status !== "ACTIVE") {
    throw Object.assign(new Error("Wallet locked (KYC not approved)"), { status: 403 });
  }

  const currency = String(wRows[0].currency || "USDT");

  return postCash(conn, { userId, balance: wRows[0].balance, currency, deltaCents,
    type: typeNorm, description: descNorm, referenceId: refNorm, requestId, meta });
}

async function adjustWalletAtomic({ userId, type, amount, description, referenceId = null, meta = {} }) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const out = await applyWalletTx(conn, {
      userId,
      type,
      amount,
      description,
      referenceId,
      meta,
    });

    await conn.commit();
    return out;
  } catch (e) {
    await conn.rollback();
    throw transactionError(e);
  } finally {
    conn.release();
  }
}

async function depositAtomic({ userId, amount, source = "Unknown", referenceId = null, meta = {} }) {
  const desc = `Deposited via ${String(source || "Unknown").trim()}`;
  return adjustWalletAtomic({
    userId,
    type: "DEPOSIT",
    amount,
    description: desc,
    referenceId,
    meta,
  });
}

async function withdrawAtomic({ userId, amount, referenceId = null, meta = {} }) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    // Take the same owner locks as bank updates before reading the bank.
    // Avoid a REPEATABLE READ snapshot predating a concurrent debit.
    await assertEligible(userId, conn);
    const [rows] = await conn.execute(
      `SELECT bank_name FROM withdrawal_accounts WHERE user_id = :userId LIMIT 1 FOR UPDATE`,
      { userId }
    );
    if (!rows.length) throw Object.assign(new Error("No withdrawal bank account configured"), { status: 409 });

    const bankName = rows[0].bank_name;

    const out = await applyWalletTx(conn, {
      userId,
      type: "WITHDRAW",
      amount,
      description: `Withdrawn to ${bankName}`,
      referenceId,
      meta,
    });

    await conn.commit();
    return out;
  } catch (e) {
    await conn.rollback();
    throw transactionError(e);
  } finally {
    conn.release();
  }
}

module.exports = {
  getWallet,
  listMyTransactions,
  getWithdrawalAccount,
  upsertWithdrawalAccount,
  applyWalletTx,
  adjustWalletAtomic,
  depositAtomic,
  withdrawAtomic,
};
