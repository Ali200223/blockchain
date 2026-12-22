const { z } = require("zod");
const symbols = require("./symbols");
const { price, inputUnits, cash } = require("./arithmetic");

function decimal(parse, zero = false) {
  return z.union([z.string().trim(), z.number().int().safe()]).transform(String).refine(value => {
    try {
      const n = parse(value);
      return zero ? n >= 0n : n > 0n;
    } catch { return false; }
  }, "Invalid amount or precision. Use decimal text.");
}

const positivePrice = decimal(price);
const qty = decimal(inputUnits);
const execute = z.object({
  symbol: z.string().trim().toUpperCase().refine(value => symbols.includes(value), "Unsupported pair"),
  side: z.enum(["BUY", "SELL"]),
  qty,
  fee: decimal(cash, true).default("0"),
  referenceId: z.string().uuid().toLowerCase(),
  expectedPrice: positivePrice.optional(),
  maxSlippageBps: z.number().int().min(0).max(5000).default(50),
  orderType: z.enum(["MARKET","LIMIT","STOP"]).default("MARKET"),
  limitPrice: positivePrice.optional(),
  stopPrice: positivePrice.optional(),
});

function compatible(input) {
  if (input.orderType === "LIMIT") return !!input.limitPrice && !input.stopPrice;
  if (input.orderType === "STOP") return input.side === "SELL" && !!input.stopPrice && !input.limitPrice;
  return !input.stopPrice && !input.limitPrice;
}

const executeSchema = execute.refine(compatible, "Invalid order price fields");
const executeInternalSchema = execute.extend({ userId: z.string().uuid() }).refine(compatible, "Invalid order price fields");

module.exports = { executeSchema, executeInternalSchema, positivePrice, qty };
