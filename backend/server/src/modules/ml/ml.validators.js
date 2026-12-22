const { z } = require("zod");


const symbolSchema = z.string().trim().toUpperCase().regex(/^[A-Z0-9]{1,16}USDT$/);
const cutoff = z.union([z.number(), z.string().trim().max(40)]).transform(value => {
  if (/^\d+$/.test(String(value))) return Number(value);
  return /^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d\d:\d\d)$/.test(value) ? Date.parse(value) : NaN;
}).refine(value => Number.isSafeInteger(value) && value >= 1e12 && value <= Date.now());

const horizons = [1, 6, 12, 24, 48, 72, 168];
const horizon = z.union([z.number(), z.string().regex(/^[1-9]\d*$/)])
  .transform(Number).refine(value => horizons.includes(value));
const pricePredictionSchema = z.object({
  symbols: z.array(symbolSchema).min(1).max(50),
  interval: z.literal("1h").default("1h"),
  horizon: horizon.default(24),
  forecastVersion: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  horizonSteps: horizon.optional(),
  asOf: cutoff.optional(),
  asOfTime: cutoff.optional(),
  includePropagation: z.boolean().default(true),
  debugFeatures: z.record(z.string(), z.record(z.string(), z.number())).optional(),
  debugEdges: z.array(z.record(z.string(), z.any())).optional(),
}).refine(input => input.asOf == null || input.asOfTime == null || input.asOf === input.asOfTime)
  .refine(input => input.horizonSteps == null || input.horizonSteps === input.horizon)
  .refine(input => input.forecastVersion
    ? input.interval === "1h" && !input.debugFeatures && !input.debugEdges
    : input.horizon === 24)
  .transform(({ asOfTime, ...input }) => ({ ...input, asOf: input.asOf ?? asOfTime }));

const listPredictionsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  beforeId: z
    .string()
    .trim()
    .regex(/^[a-fA-F0-9]{24}$/)
    .optional(),
});

module.exports = { horizons, pricePredictionSchema,listPredictionsQuerySchema  };
