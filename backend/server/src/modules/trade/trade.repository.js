const { pool } = require("../../config/mysql");
const { assertEligible } = require("../wallet/eligibility");
const { units, price, move, format, error } = require("./arithmetic");

// Compensation is an additional confirmed wallet entry, never an UPDATE of a
// previously hashed source. Support the legacy reversal columns on reads.
const joined = `FROM trade_fills f
  LEFT JOIN wallet_transactions w ON w.id=f.wallet_tx_id AND w.user_id=f.user_id
  LEFT JOIN wallet_transactions r ON r.user_id=f.user_id
    AND r.reference_id=CONCAT('REV:', f.reference_id)
    AND r.type='ADJUST' AND r.status='CONFIRMED'`;
const output = `SELECT f.id,f.user_id,f.side,f.symbol,f.qty,f.price,f.gross_quote,
  f.fee_quote,f.net_quote,f.reference_id,f.request_id,f.wallet_tx_id,f.created_at,
  f.ledger_block_height,f.ledger_item_idx,f.ledger_commit_key,f.ledger_committed_at,f.ledger_block_hash,
  CASE WHEN w.description LIKE '% LIMIT limit=%' THEN 'LIMIT'
       WHEN w.description LIKE '% STOP limit=%' THEN 'STOP'
       WHEN w.description LIKE '% MARKET limit=%' THEN 'MARKET' END AS order_type,
  IF(r.id IS NULL,f.status,'REVERSED') AS status,
  COALESCE(r.id,f.reversal_wallet_tx_id) AS reversal_wallet_tx_id`;

async function findFill(db, owner, referenceId) {
  const [rows] = await db.execute(`${output}, w.description, w.amount AS movement,
    w.balance_after, w.currency, w.reference_id AS cash_ref, w.status AS cash_status,
    r.request_id AS reversal_key, r.description AS reversal_description
    ${joined} WHERE f.user_id=? AND f.reference_id=?`, [owner, referenceId]);
  return rows[0];
}

async function listFills({ userId, cursorId, limit, symbol, side, allOwners = false }) {
  const where = [], values = [];
  if (!allOwners) { where.push("f.user_id=?"); values.push(userId); }
  if (cursorId != null) {
    if (!/^[0-9]{1,19}$/.test(String(cursorId))) throw error(400, "Invalid cursor");
    where.push("f.id < ?");
    values.push(cursorId);
  }
  if (symbol) { where.push("f.symbol=?"); values.push(symbol); }
  if (side) { where.push("f.side=?"); values.push(side); }
  const size = Math.min(500, Math.max(1, Math.trunc(Number(limit)) || 50));
  const [rows] = await pool.query(`${output} ${joined}
    ${where.length ? "WHERE " + where.join(" AND ") : ""}
    ORDER BY f.id DESC LIMIT ${size}`, values);
  return { rows, nextCursorId: rows.length === size ? rows[rows.length - 1].id : null };
}

async function withWallet(userId, work) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await assertEligible(userId, conn);
    const [[wallet]] = await conn.execute(
      "SELECT balance,currency,status FROM wallets WHERE user_id=? FOR UPDATE", [userId]);
    if (wallet?.currency !== "USDT") throw error(400, "Unsupported wallet denomination");
    const result = await work(conn, wallet);
    await conn.commit();
    return result;
  } catch (e) {
    await conn.rollback();
    if (e.code === "ER_DUP_ENTRY") throw error(409, "Reference already used");
    if (["ER_LOCK_DEADLOCK","ER_LOCK_WAIT_TIMEOUT"].includes(e.code)) throw error(503, "Trade temporarily unavailable");
    throw e;
  } finally { conn.release(); }
}

async function lockPosition(conn, owner, symbol) {
  const [[row]] = await conn.execute(
    "SELECT id,quantity,avg_cost FROM portfolio_holdings WHERE user_id=? AND symbol=? FOR UPDATE",
    [owner, symbol]);
  return row ? { id: row.id, amount: units(row.quantity), average: price(row.avg_cost) }
    : { amount: 0n, average: 0n };
}

async function savePosition(conn, owner, symbol, current, next) {
  const params = [format(next.amount, 18), format(next.average, 8)];
  const [write] = current.id
    ? await conn.execute("UPDATE portfolio_holdings SET quantity=?, avg_cost=? WHERE id=?", [...params,current.id])
    : await conn.execute("INSERT INTO portfolio_holdings (quantity,avg_cost,user_id,symbol) VALUES (?,?,?,?)",
        [...params,owner,symbol]);
  if (write.affectedRows !== 1) throw new Error("Holding update incomplete");
}

// Fold only economic movements still effective at the requested receipt.
// The wallet lock serializes changes for this owner. Never invert a rounded average.
async function history(conn, owner, symbol, through = null) {
  const [rows] = await conn.execute(`SELECT f.id,f.side,f.qty,f.price,f.status,
    f.wallet_tx_id, w.currency,w.status AS cash_status, r.id AS correction_id,
    w.amount=f.net_quote AND w.type=f.side AND w.reference_id=CONCAT('TRD:',f.reference_id) AS valid_header,
    (SELECT COUNT(*)=2
      AND SUM(l.currency=w.currency AND l.account='USER_WALLET' AND l.user_id=f.user_id AND l.delta=w.amount)=1
      AND SUM(l.currency=w.currency AND l.account='SYSTEM_CASH' AND l.user_id IS NULL AND l.delta=-w.amount)=1
     FROM wallet_transaction_lines l WHERE l.tx_id=w.id) AS valid_lines
    ${joined} WHERE f.user_id=? AND f.symbol=? ORDER BY f.id`, [owner,symbol]);
  let current = { amount: 0n, average: 0n }, prior, last;
  for (const row of rows) {
    if (through && row.wallet_tx_id > through) continue;
    if (row.status === "REVERSED" || (row.correction_id && (!through || row.correction_id <= through))) continue;
    if (!row.valid_header || !row.valid_lines || row.currency !== "USDT" || row.cash_status !== "CONFIRMED") throw error(409, "Unverified history");
    prior = current;
    try { current = move(current,row.side,units(row.qty),price(row.price)); }
    catch { throw error(409, "Incomplete position history"); }
    last = row.id;
  }
  return { current, prior, last };
}

module.exports = { findFill, listFills, withWallet, lockPosition, savePosition, history };
