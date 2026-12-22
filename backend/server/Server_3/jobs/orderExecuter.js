const Order = require("../models/order");
const { getPrice } = require("../services/livePrice.service");
const { executeInternalTrade, getFillByReferenceInternal } = require("../services/personA.gateway");
const { project, matchesOrder } = require("../services/tradeProjection");
const { price } = require("../../src/modules/trade/arithmetic");

function triggered(order) {
  try {
    const market = price(getPrice(order.symbol));
    const at = price(order.price);
    if (!market || !at) return false;
    if (order.orderType === "STOP") return order.side === "SELL" && market <= at;
    return order.side === "BUY" ? market <= at : market >= at;
  } catch { return false; }
}

async function complete(order,fill) {
  if (!matchesOrder(fill,order)) {
    throw new Error("Unconfirmed execution");
  }
  await Order.updateOne({ _id:order._id, status:"PROCESSING" }, { $set:{
    status:"EXECUTED", fillId:fill.id, executedAt:new Date(fill.created_at), failureReason:null,
  } });
  if (order.ocoGroupId) {
    await Order.updateMany({ userId:order.userId, ocoGroupId:order.ocoGroupId,
      status:"PENDING", _id:{ $ne:order._id } },
    { $set:{ status:"CANCELLED", failureReason:"oco_sibling_executed" } });
  }
  // Projection delivery is independent. A failed upsert never requeues cash execution.
  try { await project(fill, order._id); }
  catch { console.warn("Order filled. Trade projection pending reconciliation."); }
}

async function processOrder(row) {
  const uncertain = row.failureReason === "OUTCOME_UNKNOWN";
  if (!uncertain && !triggered(row)) return;
  const order = await Order.findOneAndUpdate({
    _id:row._id, status:"PENDING", referenceId:row.referenceId, price:row.price, qty:row.qty,
  }, { $set:{ status:"PROCESSING" } }, { new:true });
  if (!order) return;

  const { userId,symbol,side,qty,referenceId,orderType,expectedPrice,maxSlippageBps } = order;
  try {
    if (uncertain) {
      try {
        const prior = await getFillByReferenceInternal({ userId,referenceId });
        await complete(order,prior.fill);
        return;
      } catch (e) { if (e.response?.status !== 404) throw e; }
    }
    const response = await executeInternalTrade({
      userId, symbol, side, qty, referenceId, orderType,
      limitPrice:orderType === "LIMIT" ? order.price : undefined,
      stopPrice:orderType === "STOP" ? order.price : undefined,
      expectedPrice:expectedPrice || undefined, maxSlippageBps:maxSlippageBps ?? 50,
    });
    await complete(order,response.trade);
  } catch (e) {
    const pending = e.response?.data?.code === "PRICE_PENDING";
    const failed = !pending && [400,401,403,404,409].includes(e.response?.status);
    await Order.updateOne({ _id:order._id,status:"PROCESSING" }, { $set:{
      status:failed ? "FAILED" : "PENDING",
      failureReason:failed ? "EXECUTION_DENIED" : pending ? "PRICE_PENDING" : "OUTCOME_UNKNOWN",
    } });
  }
}

module.exports = function startOrderExecuter(jobs) {
  jobs.interval(async () => {
    await Order.updateMany({ status:"PROCESSING",createdAt:{ $lt:new Date(Date.now()-600000) } },
      { $set:{ status:"PENDING", failureReason:"OUTCOME_UNKNOWN" } });
    const orders = await Order.find({ status:"PENDING" }).sort({ createdAt:1 }).limit(100).lean();
    for (const order of orders) await processOrder(order);
  },15000);
};
