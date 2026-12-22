const WebSocket = require("ws");
const { setPrice } = require("./livePrice.service");
const MarketSymbol  = require("../models/marketSymbol");


function chunkArray(arr, size) {
  const chunks = [];
  for (let i = 0; i < arr.length; i += size) {
    chunks.push(arr.slice(i, i + size));
  }
  return chunks;
}

async function startBinanceLive(jobs) {
  const symbols = await MarketSymbol.find(
    {},
    { symbol: 1, _id: 0 }
  );

  if (jobs.stopped || !symbols.length) return;

  const batches = chunkArray(symbols, 20);

  batches.forEach((batch, index) => {
    const streams = batch
      .map(s => `${s.symbol.toLowerCase()}@miniTicker`)
      .join("/");

    const wsUrl = `wss://stream.binance.com:9443/stream?streams=${streams}`;

    function connectBatch() {
      if (jobs.stopped) return;
      const ws = new WebSocket(wsUrl);
      const close = () => ws.terminate();
      jobs.cleanups.add(close);
      ws.on("open", () => {
        console.log(`Binance WS batch ${index + 1} connected`);
      });

      ws.on("message", data => {
        try {
          const trade = JSON.parse(data.toString()).data;
          if (typeof trade?.s === "string" && Number.isSafeInteger(trade.E)) {
            setPrice(trade.s.toUpperCase(), trade.c, trade.E);
          }
        } catch {
          console.warn("Ignored malformed market tick");
        }
      });

      ws.on("error", err => {
        console.error(`WS batch ${index + 1} error:`);
      });

      ws.on("close", () => {
        jobs.cleanups.delete(close);
        if (!jobs.stopped) jobs.timeout(connectBatch, 5000);
      });
    }
    connectBatch();
  });
}

module.exports = startBinanceLive;
