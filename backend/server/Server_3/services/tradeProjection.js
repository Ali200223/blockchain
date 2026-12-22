const Trade = require("../models/trade");
const { units, price } = require("../../src/modules/trade/arithmetic");

// A fill is authoritative. Never project a freshly fetched ticker or downgrade
// a terminal reversal if an earlier HTTP response arrives late.
function document(fill) {
  return {
    userId: fill.user_id, referenceId: fill.reference_id, fillId: fill.id,
    walletTxId: fill.wallet_tx_id, symbol: fill.symbol, side: fill.side,
    qty: fill.qty, price: fill.price, grossQuote: fill.gross_quote,
    feeQuote: fill.fee_quote, netQuote: fill.net_quote, status: fill.status,
    executedAt: new Date(fill.created_at),
  };
}

async function project(fill, orderId) {
  const row = document(fill);
  if (!row.userId || !row.referenceId || !Number.isSafeInteger(row.fillId)) {
    throw new Error("Unverified projection identity");
  }
  const key = { userId: row.userId, referenceId: row.referenceId };
  const filter = { ...key, fillId: { $in: [null, row.fillId] } };
  const { status, ...fields } = row;
  const initial = {};
  if (fill.order_type === "STOP" || fill.order_type === "LIMIT") fields.source = "ORDER_EXECUTOR";
  if (orderId) Object.assign(fields, { orderId, source: "ORDER_EXECUTOR" });
  if (status === "REVERSED") fields.status = status;
  else initial.status = "FILLED";
  if (fill.ledger_block_height != null) {
    Object.assign(fields, {
      ledgerBlockHeight: fill.ledger_block_height, ledgerItemIdx: fill.ledger_item_idx,
      ledgerCommitKey: fill.ledger_commit_key, ledgerCommittedAt: fill.ledger_committed_at,
    });
  }
  const update = { $set: fields, $setOnInsert: initial };
  try {
    await Trade.updateOne(filter,update,{ upsert:true });
  } catch (e) {
    if (e.code !== 11000) throw e;
    // Concurrent insert or a genuine identity collision.
    const result = await Trade.updateOne(filter,update);
    if (!result.matchedCount) throw new Error("Conflicting projection identity");
  }
  return Trade.findOne({ ...key, fillId:row.fillId }).lean();
}


function matchesOrder(fill, order) {
  if (fill?.user_id !== order.userId || fill.reference_id !== order.referenceId ||
      fill.order_type !== order.orderType || fill.symbol !== order.symbol ||
      fill.side !== order.side || units(fill.qty) !== units(order.qty)) return false;
  const px = price(fill.price);
  const at = price(order.price);
  return order.orderType === "STOP" || order.side === "BUY" ? px <= at : px >= at;
}

module.exports = { document, project, matchesOrder };
