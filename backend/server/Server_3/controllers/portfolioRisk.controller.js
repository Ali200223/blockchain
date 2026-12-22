const portfolioSnapshot = require("../services/portfolioSnapshot");
const { sendGatewayError } = require("../services/gatewayError");
const {
  computePerAssetVolatility,
  computeConcentrationRisk,
  computeRiskClassification,
  computeScenarioShocks,
  computeShockPropagation,
  computeNewsRisk
} = require("../services/portfolioRisk.service");
const { computeCorrelationMatrix } =
  require("../services/correlation.service");
const News = require("../models/news");
const { generateScenarioFromNews } =
  require("../services/newsScenario.service");
const { applyScenarioImpact } =
  require("../services/scenarioImpact.service");

// A single core snapshot supplies both the held symbols and their cent-rounded values.
function withPortfolio(handler, needsMarks = true) {
  return async (req, res) => {
    try {
      const snapshot = await portfolioSnapshot(req.auth.token);
      if (needsMarks && snapshot.incomplete) {
        return res.json({ incomplete: true, message: "Current prices unavailable" });
      }
      const positions = snapshot.positions.map(({ symbol, marketValue }) => ({
        symbol, marketValue: marketValue == null ? null : Number(marketValue),
      }));
      return await handler(req, res, positions, positions.map(p => p.symbol));
    } catch (err) {
      return sendGatewayError(res, err);
    }
  };
}

exports.getNewsDrivenRisk = withPortfolio(async (req, res, positions, symbols) => {
  const events = await News.find({ sentiment: "negative" }).sort({ published_at: -1 }).limit(3);
  if (!events.length) return res.json({ message: "No active news-driven risk scenarios", scenarios: [] });
  const results = [];
  for (const news of events) {
    const scenario = await generateScenarioFromNews(news);
    if (!scenario) continue;
    const impact = await applyScenarioImpact(positions, scenario, symbols);
    results.push({
      headline: news.title,
      scenario_type: scenario.scenario_type,
      impact_summary: { total_loss: impact.totalImpact, breakdown: impact.breakdown },
    });
  }
  res.json({ news_risk_scenarios: results });
});

exports.getRiskSummary = withPortfolio(async (req, res, positions, symbols) => {
  const perAssetRisk = await computePerAssetVolatility(positions);
  const concentrationRisk = await computeConcentrationRisk(positions);
  const newsRisk = await computeNewsRisk(positions, concentrationRisk.total_value, symbols);
  res.json({
    per_asset_risk: perAssetRisk,
    concentration_risk: concentrationRisk,
    risk_classification: computeRiskClassification(perAssetRisk, concentrationRisk, newsRisk),
    news_risk: newsRisk,
  });
});

const validShock = s => Number.isFinite(s) && s >= -1 && s < 0;

exports.getRiskScenarios = withPortfolio(async (req, res, positions) => {
  const input = req.query.shock ?? "-0.1,-0.2";
  const shocks = typeof input === "string" ? input.split(",").map(Number) : [];
  if (!shocks.length || !shocks.every(validShock)) {
    return res.status(400).json({ message: "Invalid shock values" });
  }
  res.json({ scenario_shocks: await computeScenarioShocks(positions, shocks) });
});

exports.getCorrelationMatrix = withPortfolio(async (req, res, positions, symbols) => {
  res.json({ correlation_matrix: symbols.length < 2 ? {} : await computeCorrelationMatrix(symbols) });
}, false);

exports.getShockPropagation = withPortfolio(async (req, res, positions, symbols) => {
  const { sourceAsset, shock } = req.query;
  const shockPct = Number(shock);
  if (!symbols.includes(sourceAsset) || typeof shock !== "string" || !validShock(shockPct)) {
    return res.status(400).json({ message: "Invalid source asset or shock" });
  }
  const matrix = await computeCorrelationMatrix(symbols);
  const result = await computeShockPropagation(positions, matrix, sourceAsset, shockPct);
  const { total_before, total_after, total_loss, asset_impacts } = result;
  res.json({
    source_asset: sourceAsset,
    base_shock_pct: shockPct * 100,
    portfolio_impact: {
      total_before, total_after, total_loss,
      total_loss_pct: total_before ? total_loss / total_before : null,
    },
    asset_impacts,
  });
});
