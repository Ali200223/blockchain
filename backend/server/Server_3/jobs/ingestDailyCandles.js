const ingestCandles = require("../services/ingestCandles");

module.exports = function ingestDaily(symbol, limit = 1) {
  return ingestCandles(symbol, "1d", limit);
};
