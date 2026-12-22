const express = require("express");
const { sendGatewayError } = require("./services/gatewayError");
const cors = require("cors");
const startBinanceLive = require("./services/binanceLive.service");

const marketRoutes = require("./routes/market.routes");
const tradeRoutes = require("./routes/trade.routes");
const orderRoutes = require("./routes/order.routes");
const portfolioRoutes = require("./routes/portfolio.routes");
const bootstrapCandles = require("./jobs/bootstrapCandles");
const runInitialNewsFetch = require("./jobs/bootstrapNews");
const loadMarketSymbols = require("./jobs/loadMarketSymbols");
const watchlistRoutes = require("./routes/watchlist.routes");
const walletRoutes = require("./routes/wallet.routes");
const backtestRoutes = require("./routes/backtest.routes");
const mlRoutes = require("./routes/ml.routes");
const newsRoutes = require("./routes/news.routes");
const { startTradeResyncJob } = require("./jobs/tradeResync.job");


const app = express();
const origins = (process.env.CORS_ORIGINS || "http://127.0.0.1:5173").split(",").map(origin => origin.trim());
app.use(cors({ origin: origins }));
app.use(express.json());

app.use("/api/news", newsRoutes);
app.use("/api/market", marketRoutes);
app.use("/v1/ml", mlRoutes);
app.use("/api/trades", tradeRoutes);
app.use("/api/orders", orderRoutes);
app.use("/api/portfolio", portfolioRoutes);
app.use("/api/watchlist", watchlistRoutes);
app.use("/api/wallet", walletRoutes);
app.use("/api/backtest", backtestRoutes);
app.use("/api", require("./routes/portfolioRisk.routes"));

// Session middleware can reject a request before the proxy controller runs.
// Avoid the default development HTML response containing a stack trace.
app.use((err, _req, res, next) => {
  if (res.headersSent) return next(err);
  const status = err.status || err.statusCode;
  if ([400, 401, 403, 404, 409, 422, 429, 503, 504].includes(status)) {
    return sendGatewayError(res, { response: { status } });
  }
  return res.status(500).json({ message: "Request failed" });
});

app.get("/health", (req, res) => {
  res.json({ status: "ok" });
});

// Defer all background work until the HTTP listener has bound successfully.
app.startBackgroundJobs = function startBackgroundJobs(jobs) {
  if (process.env.CONTROLLED_STARTUP === "true") return;
  require("./jobs/orderExecuter")(jobs);
  console.log("🟢 Order execution engine started (Person A settlement)...");
  require("./jobs/candleScheduler")(jobs);
  require("./jobs/newsScheduler")(jobs);
  // An empty installation has no streams until the initial symbol sync finishes.
  jobs.run(async () => {
    await loadMarketSymbols();
    if (jobs.stopped) return;
    jobs.run(() => startBinanceLive(jobs));
    jobs.run(() => bootstrapCandles(jobs));
    jobs.run(runInitialNewsFetch);
  });
  startTradeResyncJob(jobs);
  console.log("🟣 Trade resync job started");
};

module.exports = app;
