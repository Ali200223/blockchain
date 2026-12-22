const Order = require("../models/order");
const { executeSchema, positivePrice, qty } = require("../../src/modules/trade/trade.validators");
const { price, inputUnits, cash, format } = require("../../src/modules/trade/arithmetic");

const priceText = value => format(price(value),8);
const qtyText = value => format(inputUnits(value) / 100000000n,10);

exports.postorder = async (req,res) => {
  const b = req.body || {};
  const orderType = String(b.orderType || "").toUpperCase();
  const parsed = executeSchema.safeParse({
    ...b, side:String(b.side || "").toUpperCase(), qty:b.qty ?? b.quantity, orderType,
    limitPrice:orderType === "LIMIT" ? b.price : undefined,
    stopPrice:orderType === "STOP" ? b.price : undefined,
  });
  if (!parsed.success || orderType === "MARKET" || cash(parsed.data.fee) !== 0n) {
    return res.status(400).json({ message:"Invalid order" });
  }
  const input = parsed.data;
  const key = { userId:req.auth.userId, referenceId:input.referenceId };
  const expected = input.expectedPrice ?? input.limitPrice;
  const intent = { symbol:input.symbol, side:input.side, orderType, qty:qtyText(input.qty),
    price:priceText(b.price), expectedPrice:expected ? priceText(expected) : null,
    maxSlippageBps:input.maxSlippageBps };
  try {
    let order;
    try {
      order = await Order.findOneAndUpdate(key,{ $setOnInsert:{ ...key, ...intent } },
        { upsert:true, new:true, setDefaultsOnInsert:true });
    } catch (e) {
      if (e.code !== 11000) throw e;
      order = await Order.findOne(key);
    }
    if (!order || Object.entries(intent).some(([field,value]) => order[field] !== value)) {
      return res.status(409).json({ message:"Conflicting order reference" });
    }
    res.status(201).json(order);
  } catch { res.status(503).json({ message:"Order outcome unknown. Retry with the same reference." }); }
};

exports.getorders = async (req,res) => {
  try {
    const orders = await Order.find({ userId:req.auth.userId, status:"PENDING" }).sort({ createdAt:-1 }).limit(500);
    res.json(orders);
  } catch { res.status(500).json({ message:"Order read failed" }); }
};

async function change(req,res,cancel) {
  try {
    const filter = { _id:req.params.id, userId:req.auth.userId, status:"PENDING" };
    const previous = await Order.findOne(filter);
    if (!previous) return res.status(404).json({ message:"Order not available" });
    if (previous.failureReason && !["PRICE_PENDING"].includes(previous.failureReason)) {
      return res.status(409).json({ message:"Resolve the original execution before changing this order" });
    }
    const fields = {};
    if (cancel) Object.assign(fields,{ status:"CANCELLED", failureReason:"cancelled_by_user" });
    else {
      const amount = req.body.qty ?? req.body.quantity;
      if (amount !== undefined) fields.qty = qtyText(qty.parse(amount));
      if (req.body.price !== undefined) {
        fields.price = priceText(positivePrice.parse(req.body.price));
        if (previous.orderType === "LIMIT") fields.expectedPrice = fields.price;
      }
      if (!Object.keys(fields).length) return res.status(400).json({ message:"Missing order changes" });
    }
    const updated = await Order.findOneAndUpdate(
      { ...filter, qty:previous.qty, price:previous.price, failureReason:previous.failureReason },
      { $set:fields }, { new:true });
    if (!updated) return res.status(409).json({ message:"Order changed during request" });
    res.json(cancel ? { message:"Order cancelled" } : updated);
  } catch (e) {
    const invalid = ["ZodError","CastError"].includes(e.name);
    res.status(invalid ? 400 : 503).json({ message:"Order update failed" });
  }
}

exports.updateorder = (req,res) => change(req,res,false);
exports.deleteorder = (req,res) => change(req,res,true);
