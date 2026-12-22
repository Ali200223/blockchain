const { sendGatewayError } = require("../services/gatewayError");
const Trade = require("../models/trade");
const { executeUserTrade } = require("../services/personA.gateway");
const { project, document } = require("../services/tradeProjection");
const { executeSchema } = require("../../src/modules/trade/trade.validators");

exports.posttrade = async (req, res) => {
  const body = req.body || {};
  const parsed = executeSchema.safeParse({
    ...body, side: String(body.side || "").toUpperCase(), qty: body.qty ?? body.quantity,
    expectedPrice: body.expectedPrice ?? body.price,
  });
  if (!parsed.success || parsed.data.orderType !== "MARKET") {
    return res.status(400).json({ message: "Invalid market intent" });
  }
  let result;
  try {
    result = await executeUserTrade({ token: req.auth.token, ...parsed.data });
  } catch (err) { return sendGatewayError(res,err); }
  const fill = result?.trade;
  if (!result?.ok || fill?.user_id !== req.auth.userId || fill.reference_id !== parsed.data.referenceId) {
    return res.status(502).json({ message:"Unconfirmed execution outcome" });
  }
  try {
    const saved = await project(fill);
    if (!saved) throw new Error("Missing projection");
    return res.status(201).json(saved);
  } catch {
    // SQL already committed. Recovery only needs an authoritative read.
    return res.status(201).json({ ...document(fill), projectionPending:true });
  }
};

exports.gettrades = async (req, res) => {
  try {
    const requesterId = req.auth.userId;
    if (!requesterId) return res.status(401).json({ message: "Unauthorized" });

    const targetUserId = req.query.userId || requesterId;
    if (typeof targetUserId !== "string") {
      return res.status(400).json({ message: "Invalid user ID" });
    }
    if (targetUserId !== requesterId && req.auth.role !== "admin") {
      return res.status(403).json({ message: "Forbidden" });
    }

    const trades = await Trade.find({ userId: targetUserId })
      .sort({ executedAt: -1 })
      .limit(500);

    res.json(trades);
  } catch (err) {

    res.status(500).json({ message: "Failed to fetch trades" });
  }
};
