const { parseCents, MAX_CENTS } = require("../wallet/money");

const error = (status, message) => Object.assign(new Error(message), { status });
const SCALE = 10n ** 24n; // 18 quantity + 8 price - 2 cash places
const MAX_UNITS = 10n ** 36n - 1n;

function decimal(text, places, whole, inputPlaces = places) {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(String(text).trim());
  if (!match || match[1].length > whole || (match[2] || "").length > inputPlaces) {
    throw error(400, "Invalid decimal precision");
  }
  return BigInt(match[1] + (match[2] || "").padEnd(places, "0"));
}

const units = value => decimal(value, 18, 18);
const inputUnits = value => decimal(value, 18, 18, 10);
const price = value => decimal(value, 8, 10);
const round = (n, d) => (n + d / 2n) / d; // nonnegative, half up
const gross = (qty, px) => round(qty * px, SCALE);

function format(n, places) {
  const digits = n.toString().padStart(places + 1, "0");
  return digits.slice(0, -places) + "." + digits.slice(-places);
}

function cash(value) {
  const n = parseCents(value);
  if (n === null) throw error(400, "Invalid cash amount");
  return n;
}

function move(position, side, qty, px) {
  const { amount, average } = position;
  if (side === "SELL") {
    if (qty > amount) throw error(400, "Insufficient holdings quantity");
    return { amount: amount - qty, average: amount === qty ? 0n : average };
  }
  const total = amount + qty;
  if (total > MAX_UNITS) throw error(409, "Holding capacity exceeded");
  return { amount: total, average: round(amount * average + qty * px, total) };
}

function checkPrice(input, px) {
  if (!px) throw error(400, "Invalid execution price");
  const buy = input.side === "BUY";
  const limit = input.limitPrice && price(input.limitPrice);
  const stop = input.stopPrice && price(input.stopPrice);
  const expected = input.expectedPrice && price(input.expectedPrice);
  const bps = BigInt(input.maxSlippageBps);
  const allowed = 10000n + (buy ? bps : -bps);
  const outside = (limit && (buy ? px > limit : px < limit)) || (stop && px > stop) ||
    (expected && (buy ? px * 10000n > expected * allowed : px * 10000n < expected * allowed));
  if (outside) throw Object.assign(error(409, "Price condition not met"), { code: "PRICE_PENDING" });
}

module.exports = { error, units, inputUnits, price, format, cash, gross, move, checkPrice, MAX_CENTS };
