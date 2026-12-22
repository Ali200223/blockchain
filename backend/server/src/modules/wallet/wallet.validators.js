const { z } = require("zod");
const { parseCents } = require("./money");

const amountInput = z.union([z.string(), z.number()]);
const nonZeroAmount = amountInput.refine(value => {
  const cents = parseCents(value);
  return cents !== null && cents !== 0n;
}, "Use a nonzero amount with at most two decimals");

const positiveAmount = amountInput.refine(value => {
  const cents = parseCents(value);
  return cents !== null && cents > 0n;
}, "Use a positive amount with at most two decimals");

const adminAdjustSchema = z.object({
  userId: z.string().uuid(),
  type: z.enum(["DEPOSIT", "WITHDRAW", "ADJUST"]),
  amount: nonZeroAmount,
  description: z.string().trim().min(1).max(255),
  referenceId: z.string().uuid(),
}).refine(data => data.type === "ADJUST" || parseCents(data.amount) > 0n, {
  message: "Deposits and withdrawals must be positive", path: ["amount"],
});

const listTxQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

// User deposit / withdraw (idempotency: referenceId optional; requestId preferred via x-request-id)
const depositSchema = z.object({
  amount: positiveAmount,
  source: z.string().trim().max(80).optional(),
  referenceId: z.string().uuid().optional(),
});

const withdrawSchema = z.object({
  amount: positiveAmount,
  referenceId: z.string().uuid().optional(),
});

// Bank details (withdrawal account)
// We accept either IBAN/BIC (EU) or IFSC (India), but do not require either.
const strRequired = (min, max) =>
  z.preprocess(
    (v) => (v == null ? "" : String(v).trim()),
    z.string().min(min).max(max)
  );

const strOptional = (min, max) =>
  z.preprocess((v) => {
    if (v == null) return undefined;
    const s = String(v).trim();
    return s.length ? s : undefined;
  }, z.string().min(min).max(max)).optional();

const bankSchema = z.object({
  bankName: strRequired(2, 100),
  accountNumber: strRequired(3, 50),
  iban: strOptional(8, 34),
  bic: strOptional(6, 11),
  ifscCode: strOptional(5, 20),
});

module.exports = {
  adminAdjustSchema,
  listTxQuerySchema,
  depositSchema,
  withdrawSchema,
  bankSchema,
};
