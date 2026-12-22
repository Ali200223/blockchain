const axios = require("axios");

async function fetchKlines(symbol, interval, limit, range = {}) {
  const res = await axios.get("https://api.binance.com/api/v3/klines", {
    params: { symbol, interval, limit, ...range },
    timeout: 8000,
  });
  return res.data;
}

module.exports = fetchKlines;
