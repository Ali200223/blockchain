const MarketSymbol = require("../models/marketSymbol");
const configured = require("../../src/modules/trade/symbols");

const HOUR = 3600000;
const DAY = 24 * HOUR;
const periods = {
  "1m": 60000, "3m": 180000, "5m": 300000, "15m": 900000, "30m": 1800000,
  "1h": HOUR, "4h": 4 * HOUR, "6h": 6 * HOUR, "8h": 8 * HOUR, "12h": 12 * HOUR,
  "1d": DAY, "3d": 3 * DAY, "1w": 7 * DAY, "1M": "calendar",
};
const invalid = message => Object.assign(new Error(message), { status: 400 });

async function pair(value) {
  const symbol = typeof value === "string" ? value.trim().toUpperCase() : "";
  if (!/^[A-Z0-9]{1,16}USDT$/.test(symbol)) return null;
  if (configured.includes(symbol)) return symbol;
  return await MarketSymbol.exists({ symbol, quoteAsset: "USDT" }) ? symbol : null;
}

function integer(value, min, max) {
  if (!/^[0-9]+$/.test(String(value)) || Array.isArray(value)) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) && n >= min && n <= max ? n : null;
}

function timestamp(value) {
  if (value == null) return undefined;
  const n = integer(value, 0, 8640000000000000);
  if (n == null) throw invalid("Invalid millisecond timestamp");
  return n;
}

function aligned(t, interval) {
  if (!Number.isSafeInteger(t) || t < 1000000000000) return false;
  const date = new Date(t);
  if (interval === "1M") return date.getUTCDate() === 1 && t % DAY === 0;
  if (interval === "1w") return date.getUTCDay() === 1 && t % DAY === 0;
  return t % periods[interval] === 0;
}

function closedAt(t, interval) {
  if (interval !== "1M") return t + periods[interval];
  const d = new Date(t);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
}

function validBar(row, interval) {
  const { timestamp: t, open, high, low, close, volume } = row;
  return aligned(t, interval) && [open, high, low, close, volume].every(Number.isFinite)
    && low > 0 && volume >= 0 && low <= Math.min(open, close) && high >= Math.max(open, close);
}

function parseBars(rows, interval, until = Date.now()) {
  if (!Array.isArray(rows)) throw invalid("Expected candle array");
  const byTime = new Map();
  for (const raw of rows) {
    if (!Array.isArray(raw) || raw.length < 6 ||
        !raw.slice(0,6).every(v => typeof v === "number" || (typeof v === "string" && /^\d+(?:\.\d+)?$/.test(v)))) {
      throw invalid("Malformed candle");
    }
    const [timestamp, open, high, low, close, volume] = raw.slice(0, 6).map(Number);
    const bar = { timestamp, open, high, low, close, volume };
    if (!validBar(bar, interval)) throw invalid("Invalid candle range or time");
    if (closedAt(timestamp, interval) > until) continue;
    const existing = byTime.get(timestamp);
    if (existing && JSON.stringify(existing) !== JSON.stringify(bar)) throw invalid("Conflicting candles");
    byTime.set(timestamp, bar);
  }
  return [...byTime.values()].sort((a,b) => a.timestamp - b.timestamp);
}

function contiguous(rows, interval) {
  return rows.every((row, i) => validBar(row, interval) &&
    (!i || row.timestamp === closedAt(rows[i - 1].timestamp, interval)));
}

module.exports = { contiguous, pair, integer, timestamp, validBar, parseBars, periods, closedAt, DAY, HOUR };
