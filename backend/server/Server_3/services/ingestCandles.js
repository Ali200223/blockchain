const Candle = require("../models/candle");
const fetchKlines = require("./binance.service");
const { periods, parseBars, pair } = require("./marketData");

// Full mode needs more than 1,152 closed hourly bars for purged training splits.
const hourlyDays = process.env.HOURLY_RETENTION_DAYS === "60" ? 60 : 30;

module.exports = async function ingestCandles(value, interval, limit) {
  const symbol = await pair(value);
  const max = interval === "1h" ? hourlyDays * 24 : 365;
  if (!symbol || !Number.isInteger(limit) || limit < 1 || limit > max) {
    throw new Error("Invalid ingestion request");
  }
  const span = periods[interval];
  const boundary = Math.floor(Date.now() / span) * span;
  const latest = await Candle.findOne({ symbol, interval, timestamp: { $lt: boundary } })
    .sort({ timestamp: -1 }).lean();
  const elapsed = latest ? (boundary - latest.timestamp) / span - 1 : 0;
  const size = Math.min(max, Math.max(limit, elapsed));
  // Binance accepts at most 1,000 per request. Keep pages disjoint and closed.
  const raw = [];
  for (let offset = 0; offset < size; offset += 1000) {
    const endTime = boundary - offset * span - 1;
    const page = await fetchKlines(symbol, interval, Math.min(1000, size - offset), { endTime });
    if (!Array.isArray(page)) throw new Error("Invalid candle response");
    raw.push(...page);
  }
  const candles = parseBars(raw, interval, boundary);
  const ops = candles.map(bar => ({
    updateOne: {
      filter: { symbol, interval, timestamp: bar.timestamp },
      update: { $set: { ...bar, symbol, interval, source: "binance" } },
      upsert: true,
    },
  }));
  if (ops.length) await Candle.collection.bulkWrite(ops, { ordered: false });
};

module.exports.hourlyDays = hourlyDays;
