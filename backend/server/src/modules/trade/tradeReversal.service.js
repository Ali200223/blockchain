const { pool } = require("../../config/mysql");
const { postCash } = require("../wallet/cashPosting");
const { error, cash, gross, units, price } = require("./arithmetic");
const { findFill, withWallet, lockPosition, savePosition, history } = require("./trade.repository");

async function reverseTradeFill({ tradeFillId, referenceId, reason, actor }) {
  if (!actor?.isAdmin || actor.role !== "admin") throw error(403,"Administrator required");
  // Resolve the owner without a lock, then follow the same lock order as execution.
  const [[identity]] = await pool.execute("SELECT user_id,reference_id FROM trade_fills WHERE id=?", [tradeFillId]);
  if (!identity) throw error(404,"Fill not found");
  const userId = identity.user_id;
  return withWallet(userId, async (conn,wallet) => {
    const [[locked]] = await conn.execute(
      "SELECT id FROM trade_fills WHERE id=? AND user_id=? FOR UPDATE", [tradeFillId,userId]);
    const fill = await findFill(conn,userId,identity.reference_id);
    if (!locked || !fill || fill.id !== locked.id) throw error(409,"Cannot confirm original trade");
    const description = `Trade reversal: fill=${fill.id} side=${fill.side} reason=${reason}`;
    if (fill.status === "REVERSED") {
      if (fill.reversal_key === referenceId && fill.reversal_description !== description) {
        throw error(409,"Conflicting reversal reason");
      }
      return { tradeFillId: fill.id, status: "REVERSED", note: "already_reversed",
        existingAdjustmentId: fill.reversal_wallet_tx_id };
    }

    const grossCents = gross(units(fill.qty),price(fill.price));
    const delta = (fill.side === "BUY" ? -grossCents : grossCents) - cash(fill.fee_quote);
    if (fill.currency !== wallet.currency || fill.cash_ref !== "TRD:" + fill.reference_id ||
        fill.cash_status !== "CONFIRMED" || !grossCents || grossCents !== cash(fill.gross_quote) ||
        delta !== cash(fill.net_quote) || delta !== cash(fill.movement)) {
      throw error(409,"Cannot reconcile original cash movement");
    }
    const position = await lockPosition(conn,userId,fill.symbol);
    const { prior, current, last } = await history(conn,userId,fill.symbol);
    if (!position.id || !prior || last !== fill.id || current.amount !== position.amount ||
        current.average !== position.average) {
      throw error(409,"Newer trade or incomplete position history");
    }

    // One deterministic, owner-unique adjustment per source. Keep the original
    // fill, its wallet header, status, and any sealed receipt completely intact.
    const result = await postCash(conn,{
      userId, balance: wallet.balance, currency: wallet.currency, deltaCents: -delta,
      type: "ADJUST", description, referenceId: "REV:" + fill.reference_id,
      requestId: referenceId, meta: { actorUserId: actor.userId, actorRole: "admin" },
    });
    await savePosition(conn,userId,fill.symbol,position,prior);
    return { tradeFillId: fill.id, status: "REVERSED", reversalWalletTxId: result.walletTxId };
  });
}

module.exports = { reverseTradeFill };
