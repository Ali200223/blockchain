const { positions } = require("../services/personA.gateway");
const { getPrice } = require("../services/livePrice.service");
const { units, price, gross, format } = require("../../src/modules/trade/arithmetic");
const { formatCents } = require("../../src/modules/wallet/money");

module.exports = async function portfolioSnapshot(token) {
  const result = await positions(token);
  if (!result.ok || !Array.isArray(result.rows)) throw new Error("Position read failed");
  let total = 0n, pnl = 0n, incomplete = false;
  const rows = result.rows.map(({ symbol,quantity,avg_cost }) => {
    const qty = units(quantity);
    const cost = price(avg_cost);
    const position = { symbol, quantity, avgBuyPrice:avg_cost };
    let mark;
    try { mark = price(getPrice(symbol)); } catch { mark = 0n; }
    if (!mark) {
      incomplete = true;
      return { ...position, currentPrice:null, marketValue:null, unrealizedPnL:null };
    }
    const value = gross(qty,mark);
    const gain = value - gross(qty,cost);
    total += value;
    pnl += gain;
    return { ...position, currentPrice:format(mark,8), marketValue:formatCents(value), unrealizedPnL:formatCents(gain) };
  });
  return { positions:rows, totalValue:formatCents(total), totalPnL:formatCents(pnl), incomplete };
};
