const ingestCandles = require("../services/ingestCandles");

module.exports = function ingestHourly(symbol, limit = 1) {
  return ingestCandles(symbol, "1h", limit);
};
