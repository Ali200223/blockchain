const { computeCorrelationMatrix } =
  require("../services/correlation.service");

async function applyScenarioImpact(positions, scenario, symbols) {
  const correlationMatrix = await computeCorrelationMatrix(symbols);

  let totalImpact = 0;
  const breakdown = [];

  for (const pos of positions) {

    let shock = 0;

    if (scenario.scope === "market") {
      shock = scenario.shock;
    }

    if (
      scenario.scope === "asset" &&
      scenario.affected_assets.includes(pos.symbol)
    ) {
      shock = scenario.shock;
    }

    if (
      scenario.scope === "asset" &&
      !scenario.affected_assets.includes(pos.symbol)
    ) {
      const corr =
        correlationMatrix?.[scenario.affected_assets[0]]?.[pos.symbol] || 0;
      shock = scenario.shock * corr;
    }

    const positionValue = pos.marketValue;
    const impact = positionValue * shock;

    totalImpact += impact;

    breakdown.push({
      symbol: pos.symbol,
      shock: Number(shock.toFixed(3)),
      impact: Number(impact.toFixed(2))
    });
  }

  return {
    scenario_type: scenario.scenario_type,
    totalImpact: Number(totalImpact.toFixed(2)),
    breakdown
  };
}

module.exports = { applyScenarioImpact };
