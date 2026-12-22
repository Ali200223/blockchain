const { pool } = require("../../config/mysql");
const { getSpotPrice } = require("../../services/binancePrice.service");
const { postCash } = require("../wallet/cashPosting");
const { formatCents } = require("../wallet/money");
const { error, units, inputUnits, price, cash, format, gross, move, checkPrice, MAX_CENTS } = require("./arithmetic");
const { findFill, listFills, withWallet, lockPosition, savePosition, history } = require("./trade.repository");

// Keep the existing readable wallet description. Include normalized price
// conditions so the two identifiers cannot replay a different order.
function description(order, executionPrice) {
  const hint = value => value ? format(price(value),8) : "-";
  return `${order.side} ${order.symbol} qty=${format(inputUnits(order.qty),18)} price=${executionPrice}` +
    ` fee=${formatCents(cash(order.fee))} ${order.orderType} limit=${hint(order.limitPrice)}` +
    ` stop=${hint(order.stopPrice)} expected=${hint(order.expectedPrice)} bps=${order.maxSlippageBps}`;
}

function receipt(row, position, idempotent) {
  const { description: memo, movement, balance_after, currency, cash_ref, cash_status,
    reversal_key, reversal_description, ...trade } = row;
  return {
    trade, idempotent, tradeId: trade.id, executionPrice: trade.price,
    walletTxId: trade.wallet_tx_id, txId: trade.wallet_tx_id, newBalance: balance_after,
    wallet: { balance: balance_after, status: "ACTIVE", currency },
    position: position ? { symbol: trade.symbol, quantity: format(position.amount,18), avg_cost: format(position.average,8) } : null,
  };
}

async function replay(conn, order, row) {
  if (row.symbol !== order.symbol || row.side !== order.side || units(row.qty) !== inputUnits(order.qty) ||
      cash(row.fee_quote) !== cash(order.fee) || row.description !== description(order,row.price) ||
      row.cash_ref !== "TRD:" + order.referenceId || row.currency !== "USDT" ||
      row.cash_status !== "CONFIRMED" || row.movement !== row.net_quote) {
    throw error(409, "Conflicting or unverifiable trade reference");
  }
  // Only include a historical position if the available fill history can
  // explain today's holding. Imported opening quantities may be unverifiable.
  const actual = await lockPosition(conn,order.userId,order.symbol);
  let snapshot = null;
  try {
    const { current } = await history(conn,order.userId,order.symbol);
    if (actual.id && actual.amount === current.amount && actual.average === current.average) {
      snapshot = (await history(conn,order.userId,order.symbol,row.wallet_tx_id)).current;
    }
  } catch (e) {
    if (e.status !== 409) throw e;
  }
  return receipt(row, snapshot, true);
}

async function execute(order) {
  const { userId, symbol, side, referenceId, requestId } = order;
  // Avoid network I/O under SQL locks. Repeat the lookup after acquiring the
  // owner lock so competing submissions cannot post twice.
  const prior = await findFill(pool,userId,referenceId);
  const quote = prior ? null : await getSpotPrice(symbol);
  return withWallet(userId, async (conn, wallet) => {
    const row = await findFill(conn,userId,referenceId);
    if (row) return replay(conn,order,row);
    const px = price(quote);
    checkPrice(order,px);
    const qty = inputUnits(order.qty);
    const fee = cash(order.fee);
    const consideration = gross(qty,px);
    if (consideration === 0n) throw error(400, "Consideration rounds to zero");
    if (consideration > MAX_CENTS || (side === "BUY" && consideration + fee > MAX_CENTS)) {
      throw error(409, "Cash capacity exceeded");
    }
    if (side === "SELL" && fee > consideration) throw error(400, "Fee exceeds gross");
    const delta = side === "BUY" ? -consideration - fee : consideration - fee;
    if (cash(wallet.balance) + delta < 0n) throw error(400, "Insufficient wallet balance");
    const position = await lockPosition(conn,userId,symbol);
    const next = move(position,side,qty,px);
    const executionPrice = format(px,8);
    const posting = await postCash(conn,{
      userId, currency: wallet.currency, balance: wallet.balance, deltaCents: delta, type: side,
      description: description(order,executionPrice), referenceId: "TRD:" + referenceId,
      requestId: null, meta: { actorUserId: userId },
    });
    await savePosition(conn,userId,symbol,position,next);
    const [insert] = await conn.execute(
      `INSERT INTO trade_fills
        (user_id,side,symbol,qty,price,gross_quote,fee_quote,net_quote,wallet_tx_id,reference_id,request_id,status)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,'FILLED')`,
      [userId,side,symbol,format(qty,18),executionPrice,formatCents(consideration),
        formatCents(fee),formatCents(delta),posting.walletTxId,referenceId,requestId]);
    if (insert.affectedRows !== 1 || !insert.insertId) throw new Error("Fill insertion incomplete");
    return receipt(await findFill(conn,userId,referenceId),next,false);
  });
}

async function getFillByReference({ userId, referenceId }) {
  const row = await findFill(pool,userId,referenceId);
  if (!row) return null;
  const { description, movement, balance_after, currency, cash_ref, cash_status,
    reversal_key, reversal_description, ...fill } = row;
  return fill;
}

async function getFillById({ userId, id }) {
  const [[row]] = await pool.execute("SELECT reference_id FROM trade_fills WHERE user_id=? AND id=?", [userId,id]);
  return row ? getFillByReference({userId,referenceId:row.reference_id}) : null;
}

async function positions(userId) {
  const [rows] = await pool.execute(
    "SELECT symbol,quantity,avg_cost FROM portfolio_holdings WHERE user_id=? AND quantity>0 ORDER BY symbol", [userId]);
  return rows;
}

module.exports = { tradeService: {
  execute, getFillByReference, getFillById, listFills, positions,
  getFillByReferenceInternal: getFillByReference, listFillsInternal: listFills,
} };
