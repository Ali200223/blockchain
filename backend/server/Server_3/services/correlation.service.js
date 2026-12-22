const Candle = require("../models/candle");
const { calculateDailyReturns } = require("../utils/riskEngine");
const { pearsonCorrelation } = require("../utils/correlation");

const { DAY } = require("./marketData");

async function computeCorrelationMatrix(symbols, lookbackDays = 90) {
  const returns = {};
  for (const symbol of symbols) {
    const rows = await Candle.find({ symbol, interval: "1d", timestamp: { $lte: Date.now() - DAY } })
      .sort({ timestamp: -1 }).limit(lookbackDays + 1).lean();
    const series = new Map();
    for (let i = 1; i < rows.length; i++) {
      const [r] = calculateDailyReturns([rows[i], rows[i - 1]]);
      if (Number.isFinite(r)) series.set(rows[i - 1].timestamp, r);
    }
    returns[symbol] = series;
  }
  const matrix = {};
  for (const a of symbols) {
    matrix[a] = {};
    for (const b of symbols) {
      if (a === b) continue;
      const x = [], y = [];
      for (const [t, r] of returns[a]) {
        if (!returns[b].has(t)) continue;
        x.push(r);
        y.push(returns[b].get(t));
      }
      matrix[a][b] = new Set(x).size < 2 || new Set(y).size < 2
        ? null : Number(pearsonCorrelation(x, y).toFixed(3));
    }
  }
  return matrix;
}

module.exports = { computeCorrelationMatrix };
