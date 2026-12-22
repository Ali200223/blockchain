const Backtest = require("../models/backtest");
const { parseBars, periods, pair } = require("../services/marketData");
const fetchKlines = require("../services/binance.service");
const { sendGatewayError } = require("../services/gatewayError");
const { generateSignals } = require("../utils/maCrossover");
const {
  simulateBacktest,
  calculateMetrics
} = require("../utils/backtestSimulator");
exports.postbacktest = async (req, res) => {
  const userId = req.auth.userId;
  try {
    const symbol = await pair(req.body?.symbol);
    const {
      interval,
      shortWindow,
      longWindow,
      startDate,
      endDate,
      initialCapital
    } = req.body ?? {};

    if (!Number.isFinite(initialCapital) || initialCapital <= 0) {
      return res.status(400).json({
        message: "Initial capital must be greater than 0"
      });
    }
    if (!symbol || !interval) {
      return res.status(400).json({
        message: "Symbol and interval are required"
      });
    }

    if (!["1h", "1d"].includes(interval)) {
      return res.status(400).json({
        message: "Invalid interval"
      });
    }

    if (!Number.isInteger(shortWindow) || shortWindow < 1 || !Number.isInteger(longWindow)) {
      return res.status(400).json({
        message: "MA windows must be positive integers"
      });
    }

    if (shortWindow >= longWindow) {
      return res.status(400).json({
        message: "Short window must be smaller than long window"
      });
    }

    /* ===============================
       2. INTERVAL-BASED WINDOW LIMITS
    ================================ */

    if (interval === "1h" && (shortWindow > 30 || longWindow > 30)) {
      return res.status(400).json({
        message: "For 1h interval, MA windows must be ≤ 30"
      });
    }

    if (interval === "1d" && (shortWindow > 365 || longWindow > 365)) {
      return res.status(400).json({
        message: "For 1d interval, MA windows must be ≤ 365"
      });
    }

    const MIN_BUFFER = 5;
    const MAX_DIFF_MULTIPLIER = 4;

    if (longWindow - shortWindow > shortWindow * MAX_DIFF_MULTIPLIER) {
      return res.status(400).json({
        message: "MA window difference too large — strategy becomes unresponsive"
      });
    }
    /* ===============================
       3. DATE VALIDATION
    ================================ */

    const startTs = new Date(startDate).getTime();
    const endTs = new Date(endDate).getTime();

    if (!startDate || !endDate || endTs > Date.now() || isNaN(startTs) || isNaN(endTs)) {
      return res.status(400).json({
        message: "Invalid startDate or endDate"
      });
    }

    if (startTs >= endTs) {
      return res.status(400).json({
        message: "startDate must be before endDate"
      });
    }

    /* ===============================
       4. INTERVAL LOOKBACK CONSTRAINT
    ================================ */

    const NOW = Date.now();
    const LOOKBACK_LIMITS = {
      "1h": 30 * 24 * 60 * 60 * 1000,   // 30 days
      "1d": 365 * 24 * 60 * 60 * 1000  // 365 days
    };

    if (NOW - startTs > LOOKBACK_LIMITS[interval]) {
      return res.status(400).json({
        message: `For ${interval} interval, startDate must be within the last ${
          interval === "1h" ? "30 days" : "365 days"
        }`
      });
    }

    if (NOW - endTs > LOOKBACK_LIMITS[interval]) {
      return res.status(400).json({
        message: `For ${interval} interval, endDate must be within the last ${
          interval === "1h" ? "30 days" : "365 days"
        }`
      });
    }

    // At most 721 hourly or 366 daily opens fit the allowed date range.
    const raw = await fetchKlines(symbol, interval, 1000, { startTime: startTs, endTime: endTs });
    const span = periods[interval];
    const first = Math.ceil(startTs / span) * span;
    const last = Math.floor(Math.min(endTs, NOW - span) / span) * span;
    const candles = parseBars(raw, interval, NOW).filter(c => c.timestamp >= first && c.timestamp <= last);
    if (candles.length !== 1 + (last - first) / span ||
        candles.some((c, i) => c.timestamp !== first + i * span)) {
      return res.status(400).json({ message: "Incomplete candle history" });
    }
    if (!candles.length) {
      return res.status(400).json({
        message: "No historical data from Binance"
      });
    }
    if (candles.length < longWindow + MIN_BUFFER) {
      return res.status(400).json({
        message: `Not enough candles for MA strategy.
          Required ≥ ${longWindow + MIN_BUFFER},
          received ${candles.length}`
      });
    }
    // 2. Generate MA crossover signals
    const signals = generateSignals(
      candles,
      shortWindow,
      longWindow
    );
    //console.log("signals:", signals.length);
    // 3. Simulate trades
    const { equityCurve, trades } = simulateBacktest(
      candles,
      signals,
      initialCapital
    );

    // 4. Calculate metrics
    const metrics = calculateMetrics(
      equityCurve,
      trades,
      initialCapital
    );

    // 5. Save backtest result
    if (!equityCurve.every(c => Number.isFinite(c.equity)) ||
        !trades.every(t => Number.isFinite(t.quantity) && t.quantity > 0) ||
        !Object.values(metrics).every(Number.isFinite)) {
      return res.status(400).json({ message: "Simulation exceeded numeric range" });
    }
    const backtest = await Backtest.create({
      user_id: userId,
      symbol,
      strategy: "ma_crossover",
      parameters: {
        short_window: shortWindow,
        long_window: longWindow,
        initial_capital: initialCapital
      },
      date_range: {
        start: startDate,
        end: endDate
      },
      metrics,
      equity_curve: equityCurve,
      trades
    });

    res.json(backtest);
  } catch (err) {
    if (err.isAxiosError || err.code === "ECONNABORTED" || err.code === "ETIMEDOUT") {
      return sendGatewayError(res, err);
    }
    if (err.status === 400) return res.status(400).json({ message: "Invalid candle data" });
    res.status(500).json({
      message: "Backtest execution failed"
    });
  }
};

exports.getbacktests = async (req, res) => {
  try {
    const backtests = await Backtest.find({
      user_id: req.auth.userId
    }).sort({ created_at: -1 });

    res.json(backtests);
  } catch (err) {
    res.status(500).json({
      message: "Failed to fetch backtests"
    });
  }
};
