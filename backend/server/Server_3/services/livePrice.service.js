// A stream that stops updating must not keep valuing positions indefinitely.
const MAX_AGE_MS = 60000;
const ticks = new Map();

function setPrice(symbol, price, at = Date.now()) {
  if (typeof symbol !== "string" || !/^[A-Z0-9]+USDT$/.test(symbol) ||
      !/^\d{1,10}(?:\.\d{1,8})?$/.test(String(price)) || !/[1-9]/.test(String(price)) ||
      !Number.isSafeInteger(at) || at > Date.now() || at < Date.now() - MAX_AGE_MS ||
      at < ticks.get(symbol)?.at) return;
  ticks.set(symbol, { price: String(price), at });
}

function getPrice(symbol) {
  const tick = ticks.get(symbol);
  return tick && Date.now() - tick.at <= MAX_AGE_MS ? tick.price : undefined;
}

function getAllPrices() {
  const prices = {};
  for (const [symbol] of ticks) {
    const price = getPrice(symbol);
    if (price) prices[symbol] = price;
  }
  return prices;
}

function latestTime() {
  let latest = 0;
  for (const [symbol, tick] of ticks) if (getPrice(symbol)) latest = Math.max(latest, tick.at);
  return latest ? new Date(latest) : null;
}

module.exports = { setPrice, getPrice, getAllPrices, latestTime };
