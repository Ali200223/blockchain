const mongoose = require("mongoose");
const Order = require("../models/order");
const { scanFills } = require("../services/personA.gateway");
const { project, matchesOrder } = require("../services/tradeProjection");

const interval = Number(process.env.TRADE_RESYNC_INTERVAL_MS || 120000);
const limit = Math.max(1, Math.min(500, Number(process.env.TRADE_RESYNC_LIMIT || 200)));
let running = false;

// Revisit the entire SQL history on each pass. No persisted high-water mark
// can hide a late lower-ID commit, an old compensation or an unknown owner.
async function runOnce() {
  if (running || mongoose.connection.readyState !== 1) return;
  running = true;
  try {
    let cursorId;
    do {
      const page = await scanFills({ limit, cursorId });
      if (!page.ok || !Array.isArray(page.rows)) throw new Error("Invalid fill page");
      for (const fill of page.rows) {
        const key = { userId:fill.user_id, referenceId:fill.reference_id };
        const candidate = await Order.findOne(key).lean();
        const order = candidate && matchesOrder(fill,candidate) ? candidate : null;
        await project(fill, order?._id);
        if (order && ["PENDING","PROCESSING","FAILED"].includes(order.status)) {
          await Order.updateOne({ _id:order._id, status:order.status },
            { $set:{ status:"EXECUTED", fillId:fill.id, executedAt:new Date(fill.created_at), failureReason:null } });
        }
      }
      if (page.nextCursorId != null && cursorId != null && page.nextCursorId >= cursorId) {
        throw new Error("Non-advancing fill cursor");
      }
      cursorId = page.nextCursorId;
    } while (cursorId != null);
  } finally { running = false; }
}

function startTradeResyncJob(jobs, { intervalMs = interval } = {}) {
  jobs.timeout(runOnce,5000);
  jobs.interval(runOnce,intervalMs);
}

module.exports = { startTradeResyncJob };
