const { pair, integer, timestamp, periods, validBar, parseBars } = require("../services/marketData");
const { sendGatewayError } = require("../services/gatewayError");
const candle = require("../models/candle");
const MarketSymbol = require("../models/marketSymbol");
const ingestDailyCandles = require("../jobs/ingestDailyCandles");
const ingestHourlyCandles = require("../jobs/ingestHourlyCandles");
const { getAllPrices, latestTime } = require("../services/livePrice.service");
const fetchKlines = require("../services/binance.service");

exports.getlivedata = (req, res) => {
  const prices = getAllPrices();

  const response = Object.keys(prices).map(symbol => ({
    symbol,
    price: prices[symbol]
  }));

  res.json({
    source: "binance-websocket",
    updatedAt: latestTime(),
    data: response
  });
};


exports.activateSymbol = async (req, res) => {
  if (process.env.CONTROLLED_STARTUP === "true") {
    return res.status(403).json({ message: "Market ingestion disabled during controlled startup" });
  }
  try {
    const symbol = await pair(req.body?.symbol);

    if (!symbol) {
      return res.status(400).json({ message: "symbol is required" });
    }

    // Check if symbol exists in MarketSymbol
    const marketSymbol = await MarketSymbol.findOne({ symbol });

    if (!marketSymbol) {
      return res.status(404).json({
        message: "Symbol not found in market symbols"
      });
    }

    // If already enabled → do nothing
    if (marketSymbol.enabled) {
      return res.json({
        message: `${symbol} already active`,
        alreadyActive: true
      });
    }

    // Enable symbol
    marketSymbol.enabled = true;
    await marketSymbol.save();

    // IMMEDIATE candle bootstrap
    await ingestDailyCandles(symbol, 365);
    await ingestHourlyCandles(symbol, 720);
    console.log(`Activated symbol ${symbol} and bootstrapped candles`);
    return res.json({
      message: `${symbol} activated and candles ready`,
      alreadyActive: false
    });

  } catch (err) {
    console.error("Market activation failed");
    res.status(500).json({
      message: "Failed to activate symbol"
    });
  }
};

exports.getMarketSymbols = async (req, res) => {
  const symbols = await MarketSymbol.find({})
    .sort({ symbol: 1 });

  res.json(symbols);
};

exports.getCandles = async (req, res) => {
  try {
    const symbol = await pair(req.query.symbol);
    const interval = req.query.interval;
    const limit = integer(req.query.limit ?? 500, 1, 1000);
    const from = timestamp(req.query.from);
    const to = timestamp(req.query.to);
    if (!symbol || !limit || typeof interval !== "string" ||
        !Object.hasOwn(periods, interval) || from > to) {
      return res.status(400).json({ message: "Invalid candle request" });
    }
    const now = Date.now();
    if ((interval === "1h" && limit <= 720) || (interval === "1d" && limit <= 365)) {
      const range = { $lte: Math.min(to ?? now, now - periods[interval]) };
      if (from != null) range.$gte = from;
      const rows = await candle.find({ symbol, interval, timestamp: range })
        .sort({ timestamp: from == null ? -1 : 1 }).limit(limit).lean();
      const page = rows.filter(row => validBar(row, interval));
      return res.json(from == null ? page.reverse() : page);
    }
    const rows = await fetchKlines(symbol, interval, limit, { startTime: from, endTime: to });
    let bars;
    try {
      bars = parseBars(rows, interval, now);
    } catch {
      return res.status(502).json({ message: "Invalid upstream candle data" });
    }
    const page = bars.filter(b => !(b.timestamp < from || b.timestamp > to));
    return res.json(from == null ? page.slice(-limit) : page.slice(0, limit));
  } catch (err) {
    if (err.status === 400 && !err.response) return res.status(400).json({ message: "Invalid candle request" });
    return sendGatewayError(res, err);
  }
};

const axios = require("axios");

function summary(item) {
  const { symbol, openPrice, highPrice, lowPrice, lastPrice, priceChangePercent } = item;
  const [open, high, low, close, changePercent, volume] =
    [openPrice, highPrice, lowPrice, lastPrice, priceChangePercent, item.volume]
      .map(value => value == null || String(value).trim() === "" ? NaN : Number(value));
  if (![open, high, low, close, changePercent, volume].every(Number.isFinite) ||
      low <= 0 || volume < 0 || low > Math.min(open, close) || high < Math.max(open, close)) {
    throw new Error("Invalid market summary");
  }
  return { symbol, open, high, low, close, changePercent, volume };
}

exports.getSummary = async (req, res) => {
  try {
    const symbol = await pair(req.query.symbol);
    if (!symbol) return res.status(400).json({ message: "Invalid symbol" });
    const { data } = await axios.get("https://api.binance.com/api/v3/ticker/24hr", {
      params: { symbol }, timeout: 5000,
    });
    if (data.symbol !== symbol) throw new Error("Unexpected symbol");
    return res.json(summary(data));
  } catch (err) {
    return sendGatewayError(res, err);
  }
};

exports.getAllSummaries = async (req, res) => {
  try {
    const { data } = await axios.get("https://api.binance.com/api/v3/ticker/24hr", { timeout: 8000 });
    const summaries = [];
    for (const item of data) {
      if (!item?.symbol?.endsWith("USDT")) continue;
      try { summaries.push(summary(item)); } catch { /* Skip invalid quotes. */ }
    }
    return res.json(summaries);
  } catch (err) {
    return sendGatewayError(res, err);
  }
};
