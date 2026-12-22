import { useEffect, useState } from "react";
// give me the latest price for MANY coins
// live feed source for the dashboard

function pickList(json) {
  if (Array.isArray(json)) return json;
  if (Array.isArray(json?.data)) return json.data;
  if (Array.isArray(json?.coins)) return json.coins;
  return [];
}

export function useLivePrices({ baseUrl = "", refreshMs = 1000, exact = false }) {
  const [map, setMap] = useState(() => new Map());
  // It lives in React state, so when you call setMap(...), React re-renders the UI.
  // the official prices shown on screen.

  useEffect(() => {
    let alive = true;

    let pending = false;
    async function tick() {
      if (pending) return;
      pending = true;
      const next = new Map();
      try {
        const res = await fetch(`${baseUrl}/api/market/livedata`, { signal: AbortSignal.timeout(8000) });
        if (!res.ok) return;
        for (const x of pickList(await res.json())) {
          const symbol = x?.symbol;
          const text = String(x?.price ?? x?.last ?? x?.lastPrice ?? x?.c);
          if (symbol && /^\d+(\.\d+)?$/.test(text) && Number.isFinite(Number(text)) && Number(text) > 0) {
            next.set(symbol, exact ? text : Number(text));
          }
        }
      } catch {
        next.clear();
      } finally {
        pending = false;
        // An empty snapshot also withdraws prices that expired on the server.
        if (alive) setMap(next);
      }
    }

    tick(); // the browser will run it like this every second:
    const id = setInterval(tick, refreshMs); // Hey browser, call the function tick every refreshMs milliseconds
    // repeats every refreshMs milliseconds

    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [baseUrl, refreshMs, exact]);

  return map;
}
/*
key = coin symbol (string) like "BTCUSDT", "ETHUSDT"
value = latest price (number) like 89190.32
*/
