// src/api/tradeApi.js
import { orderAmount } from "../utils/tradeAmounts";
import apiClient from "./apiClient";

// ✅ HELPER: Strict Financial Parser
const normalizeRow = (item) => {
  const qtyRaw = item.qty ?? item.quantity;
  const priceRaw = item.price ?? item.expectedPrice ?? item.expected_price;

  return {
    ...item,
    id: item.id || item.fillId || item._id,
    price: priceRaw != null ? String(priceRaw) : 0,
    qty: qtyRaw != null ? String(qtyRaw) : 0,
    quantity: qtyRaw != null ? String(qtyRaw) : 0, // keep for UI compatibility
    timestamp: item.executedAt || item.createdAt || item.created_at || item.createdAt || Date.now(),
  };
};


// Keep only an opaque intent digest and a UUID in this tab. A timeout,
// refresh or lost acknowledgement must never silently turn a retry into a new order.
async function submit(owner, route, payload) {
  if (!owner) throw new Error("Sign in before placing a trade.");
  const bytes = new TextEncoder().encode(JSON.stringify([owner,route,payload]));
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256",bytes));
  const key = "pending-trade:" + Array.from(hash, b => b.toString(16).padStart(2,"0")).join("");
  const referenceId = sessionStorage.getItem(key) || crypto.randomUUID();
  sessionStorage.setItem(key, referenceId);
  const { data } = await apiClient.trade.post(route, { ...payload, referenceId });
  if (data?.referenceId !== referenceId) throw new Error("Unconfirmed trade. Check history before retrying.");
  sessionStorage.removeItem(key);
  return data;
}

export const tradeApi = {
  // --- 1. PORTFOLIO ---
  getUserHoldings: async () => {
    try {
      const { data } = await apiClient.trade.get("/api/portfolio");
      return {
        positions: Array.isArray(data.positions) ? data.positions : [],
        totalValue: data.totalValue || 0,
        totalPnL: data.totalPnL || 0,
      };
    } catch {
      return { positions: [], totalValue: 0, totalPnL: 0 };
    }
  },

  // --- 2. MARKET DATA ---
  getPrice: async (symbol) => {
    try {
      const { data } = await apiClient.trade.get("/api/market/summary/allcoins");
      const coin = Array.isArray(data) ? data.find((c) => c.symbol === symbol) : null;
      return { price: coin ? String(coin.current_price) : 0 };
    } catch {
      return { price: 0 };
    }
  },

  // --- 3. TRADE HISTORY ---
  getTradeHistory: async () => {
    try {
      const { data } = await apiClient.trade.get("/api/trades/get_trades");
      const rawList = Array.isArray(data) ? data : data.trades || data.rows || [];
      return rawList.map(normalizeRow).filter((t) => t.status === "FILLED" || t.status === "REVERSED");
    } catch {
      console.error("History fetch failed:");
      return [];
    }
  },

  // --- 4. OPEN ORDERS ---
  getOpenOrders: async () => {
    try {
      const { data } = await apiClient.trade.get("/api/orders");
      const rawList = Array.isArray(data) ? data : data.orders || [];
      return rawList.map(normalizeRow);
    } catch {
      return [];
    }
  },

  // --- 5. EXECUTE TRADE ---
  execute: async ({ owner, type, symbol, side, quantity, price }) => {
    const intent = { symbol:String(symbol).toUpperCase(), side:String(side).toUpperCase(),
      qty:orderAmount(quantity,10) };
    if (type === "MARKET") {
      if (price != null && price !== "") intent.expectedPrice = orderAmount(price,8);
      return submit(owner,"/api/trades/execute_trade",intent);
    }
    if (type !== "LIMIT" && type !== "STOP") throw new Error("Unsupported order type");
    if (type === "STOP" && intent.side !== "SELL") throw new Error("Stop orders are sell only.");
    intent.orderType = type;
    intent.price = orderAmount(price,8);
    if (type === "LIMIT") intent.expectedPrice = intent.price;
    return submit(owner,"/api/orders",intent);
  },

  // --- 6. UTILS ---
  cancelOrder: async (id) => {
    const { data } = await apiClient.trade.delete(`/api/orders/${id}`);
    return data;
  },

  getTradesForUser: async (userId) => {
    try {
      const { data } = await apiClient.trade.get(`/api/trades/get_trades?userId=${userId}`);
      return (data.trades || []).map(normalizeRow);
    } catch {
      return [];
    }
  },

  reverseTrade: async (fillId, reason) => {
    const referenceId =
      typeof crypto !== "undefined" && crypto.randomUUID
        ? crypto.randomUUID()
        : `rev-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;

    const { data } = await apiClient.core.post(`/api/trade/fills/${fillId}/reverse`, {
      reason,
      referenceId,
    });
    return data;
  },
};
