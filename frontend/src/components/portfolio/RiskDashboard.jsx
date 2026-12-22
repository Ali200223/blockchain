
import { useEffect, useMemo, useState } from "react";
import styles from "../../pages/portfolio/Portfolio.module.css";
import { portfolioApi } from "../../api/portfolioApi";

// ==========================================
// HELPERS
// ==========================================

const toNum = (value) => {
  if (
    value == null ||
    value === "" ||
    !Number.isFinite(Number(value))
  ) {
    return null;
  }

  return Number(value);
};

const money = (value) => {
  const n = toNum(value);

  return n == null
    ? "—"
    : n.toLocaleString("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 6,
      });
};

const pct = (value) => {
  const n = toNum(value);

  return n == null ? "—" : `${n.toFixed(2)}%`;
};

const ratioPct = (value) => {
  const n = toNum(value);

  return n == null ? "—" : pct(n * 100);
};

const lossMoney = (value) => {
  const n = toNum(value);

  return n == null
    ? "—"
    : `${n > 0 ? "-" : n < 0 ? "+" : ""}$${money(
        Math.abs(n)
      )}`;
};

const shortSymbol = (symbol) =>
  String(symbol || "—").replace(/USDT$/, "");

const errorMessage = (error) =>
  error?.response?.data?.message ||
  error?.response?.data?.error ||
  error?.message ||
  "Request failed";

const riskColor = (level) => {
  switch (String(level).toUpperCase()) {
    case "HIGH":
      return "#ef4444";

    case "MEDIUM":
      return "#f59e0b";

    case "LOW":
      return "#10b981";

    default:
      return "#9ca3af";
  }
};

const parseShockPct = (key) => {
  const str = String(key).trim();

  if (str.endsWith("%")) {
    return toNum(str.slice(0, -1));
  }

  const n = toNum(str);

  if (n == null) return null;

  return Math.abs(n) <= 1 ? n * 100 : n;
};

const asEntries = (value) => {
  if (!value || typeof value !== "object") {
    return [];
  }

  if (Array.isArray(value)) {
    return value.map((item, index) => [
      item?.symbol || item?.asset || String(index + 1),
      item,
    ]);
  }

  return Object.entries(value);
};

// ==========================================
// MAIN COMPONENT
// ==========================================

export default function RiskDashboard({
  summary,
  defaultScenarios,
  correlation,
  news,
  portfolio,
  exposureKey,
  totalEquity
}) {
  // ==========================================
  // 1. STATE
  // ==========================================

  const [shockPctUi, setShockPctUi] = useState(10);
  const [simResult, setSimResult] = useState(null);
  const [simError, setSimError] = useState(null);
  const [simLoading, setSimLoading] = useState(false);

  const [propAsset, setPropAsset] = useState("");
  const [propShockPctUi, setPropShockPctUi] =
    useState(20);

  const [propResult, setPropResult] = useState(null);
  const [propError, setPropError] = useState(null);
  const [propLoading, setPropLoading] =
    useState(false);

  const [showCorrelation, setShowCorrelation] =
    useState(false);

  // ==========================================
  // 2. BACKEND RISK DATA
  // ==========================================

  const risk = summary?.risk_classification || {};
  const concentration =
    summary?.concentration_risk || {};

  const perAssetRisk =
    summary?.per_asset_risk || {};

  const newsRisk = summary?.news_risk || {};

  const overall = risk.overall_risk ?? "—";
  const volatility = risk.volatility_level ?? "—";

  const concentrationLevel =
    risk.concentration_level ??
    concentration.level ??
    "—";

  const newsLevel =
    risk.news_risk_level ??
    newsRisk.level ??
    "—";

  const dominantAsset =
    concentration.dominant_asset ?? null;

  const maxWeight =
    concentration.max_weight ?? null;

  const newsDrivers = Array.isArray(newsRisk.drivers)
    ? newsRisk.drivers
    : [];

  const newsScenarios = Array.isArray(
    news?.news_risk_scenarios
  )
    ? news.news_risk_scenarios
    : Array.isArray(news?.scenarios)
    ? news.scenarios
    : [];

  // ==========================================
  // 3. PORTFOLIO EXPOSURE
  // ==========================================

  const positions = useMemo(() => {
    return Array.isArray(portfolio?.positions)
      ? portfolio.positions.filter(
          (p) => Number(p.quantity) > 0
        )
      : [];
  }, [portfolio]);

  const incomplete = Boolean(summary?.incomplete || portfolio?.incomplete);
  const hasExposure = !incomplete && positions.length > 0;

  const assetValue = toNum(portfolio?.totalValue);
  const equityValue = typeof totalEquity === "bigint" ? Number(totalEquity) / 100 : toNum(totalEquity);

const exposurePercent =
    assetValue != null &&
    equityValue != null &&
    equityValue > 0
      ? (assetValue / equityValue) * 100
      : null;

  const heldAssets = useMemo(
    () => positions.map((p) => p.symbol),
    [positions]
  );

  const selectedAsset = heldAssets.includes(propAsset)
    ? propAsset
    : heldAssets[0] || "";

  // ==========================================
  // 4. DEFAULT STRESS SCENARIOS
  // ==========================================

  const scenarios = useMemo(() => {
    return Object.entries(
      defaultScenarios?.scenario_shocks || {}
    )
      .map(([key, result]) => ({
        key,
        shockPct: parseShockPct(key),
        result,
      }))
      .filter((item) => item.shockPct != null)
      .sort((a, b) => b.shockPct - a.shockPct);
  }, [defaultScenarios]);

  // ==========================================
  // 5. CUSTOM STRESS SIMULATION
  // ==========================================

  useEffect(() => {
    let cancelled = false;

    setSimResult(null);
    setSimError(null);
    setSimLoading(false);

    if (!hasExposure) return;

    setSimLoading(true);

    const timer = setTimeout(async () => {
      try {
        const shock = -(shockPctUi / 100);

        const response =
          await portfolioApi.getRiskScenarios(shock);

        const result = Object.values(
          response?.scenario_shocks || {}
        )[0];

        if (!result) {
          throw new Error(
            "Backend returned no stress scenario"
          );
        }

        if (!cancelled) {
          setSimResult(result);
        }
      } catch (error) {
        if (!cancelled) {
          setSimError(errorMessage(error));
        }
      } finally {
        if (!cancelled) {
          setSimLoading(false);
        }
      }
    }, 350);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    hasExposure,
    shockPctUi,
    exposureKey,
    defaultScenarios,
  ]);

  // ==========================================
  // 6. CONTAGION / SHOCK PROPAGATION
  // ==========================================

  useEffect(() => {
    let cancelled = false;

    setPropResult(null);
    setPropError(null);
    setPropLoading(false);

    if (!hasExposure || !selectedAsset) return;

    if (
      !Number.isFinite(Number(propShockPctUi)) ||
      Number(propShockPctUi) < 1 ||
      Number(propShockPctUi) > 99
    ) {
      setPropError("Enter a shock between 1 and 99%");
      return;
    }

    setPropLoading(true);

    const timer = setTimeout(async () => {
      try {
        const shock =
          -(Number(propShockPctUi) / 100);

        const response =
          await portfolioApi.getPropagation(
            selectedAsset,
            shock
          );

        if (!response?.portfolio_impact) {
          throw new Error(
            "Backend returned no propagation impact"
          );
        }

        if (!cancelled) {
          setPropResult(response);
        }
      } catch (error) {
        if (!cancelled) {
          setPropError(errorMessage(error));
        }
      } finally {
        if (!cancelled) {
          setPropLoading(false);
        }
      }
    }, 350);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    selectedAsset,
    propShockPctUi,
    hasExposure,
    exposureKey,
    defaultScenarios,
  ]);

  // ==========================================
  // 7. CORRELATION MATRIX
  // ==========================================

  const matrix =
    correlation?.correlation_matrix || {};

  const correlationAssets = Object.keys(matrix)
    .filter((symbol) => heldAssets.includes(symbol));

  const corrVal = (row, col) =>
    toNum(matrix?.[row]?.[col]);

  const corrStyle = (value) => {
    if (value == null) {
      return {
        background: "rgba(255,255,255,0.04)",
      };
    }

    const opacity = Math.max(
      0.08,
      Math.min(0.95, Math.abs(value))
    );

    return {
      backgroundColor:
        value >= 0
          ? `rgba(16,185,129,${opacity})`
          : `rgba(239,68,68,${opacity})`,

      color: "#fff",
    };
  };

  const stressBreakdown = asEntries(
    simResult?.per_asset_impact
  );

  const propagationBreakdown = asEntries(
    propResult?.asset_impacts
  );

  // ==========================================
  // 8. RENDER
  // ==========================================

  if (incomplete) {
    return <div className={styles.empty}>Risk estimates need current prices for every holding.</div>;
  }

  return (
    <div className={styles.riskGrid}>

      {/* =====================================
          RISK OVERVIEW
      ===================================== */}

      <div className={styles.kpiCard}>
        <div className={styles.kpiLabel}>
          Risk Level
        </div>

        <div
          className={styles.kpiValue}
          style={{ color: riskColor(overall) }}
        >
          {overall}
        </div>

        <div className={styles.kpiSub}>
          Volatility: <b>{volatility}</b>
        </div>
      </div>

      <div className={styles.kpiCard}>
        <div className={styles.kpiLabel}>
          Asset Exposure
        </div>

        <div className={styles.kpiValue}>
          {pct(exposurePercent)}
        </div>

        <div className={styles.kpiSub}>
          {money(assetValue)} USDT invested
        </div>
      </div>
      <div className={styles.kpiCard}>
        <div className={styles.kpiLabel}>
          Concentration
        </div>

        <div
          className={styles.kpiValue}
          style={{
            color: riskColor(concentrationLevel),
          }}
        >
          {concentrationLevel}
        </div>

        <div className={styles.kpiSub}>
          Dominant: {shortSymbol(dominantAsset)}
        </div>

        <div className={styles.kpiSub}>
          Maximum weight: {ratioPct(maxWeight)}
        </div>
      </div>

      <div className={styles.kpiCard}>
        <div className={styles.kpiLabel}>
          News Risk
        </div>

        <div
          className={styles.kpiValue}
          style={{ color: riskColor(newsLevel) }}
        >
          {newsLevel}
        </div>

        <div className={styles.kpiSub}>
          {newsRisk.active_events ?? "—"} active events
        </div>
      </div>

      {/* =====================================
          PORTFOLIO STRESS TEST
      ===================================== */}

      <div
        className={`${styles.card} ${styles.colSpan2}`}
      >
        <div className={styles.cardHeader}>
          <div className={styles.cardTitle}>
            Stress Test
          </div>
        </div>

        <div className={styles.controlPad}>
          {!hasExposure ? (
            <div className={styles.empty}>
              No portfolio exposure yet.
              Hold assets to generate stress simulations.
            </div>
          ) : (
            <>
              <div className={styles.stressTopRow}>
                <span>
                  Market Drop:{" "}
                  <b className={styles.red}>
                    -{shockPctUi}%
                  </b>
                </span>

                <span>
                  Loss:{" "}
                  <b className={styles.red}>
                    {lossMoney(simResult?.portfolio_loss)}
                  </b>
                </span>
              </div>

              <input
                type="range"
                min="1"
                max="99"
                step="1"
                value={shockPctUi}
                onChange={(e) =>
                  setShockPctUi(Number(e.target.value))
                }
                className={styles.slider}
              />

              {simLoading && (
                <div className={styles.empty}>
                  Calculating stress scenario...
                </div>
              )}

              {simError && (
                <div className={styles.empty}>
                  {simError}
                </div>
              )}

              {simResult && (
                <div className={styles.contagionBox}>
                  <div className={styles.contagionRow}>
                    <span>Value Before</span>
                    <b>
                      ${money(
                        simResult.portfolio_value_before
                      )}
                    </b>
                  </div>

                  <div className={styles.contagionRow}>
                    <span>Value After</span>
                    <b>
                      ${money(
                        simResult.portfolio_value_after
                      )}
                    </b>
                  </div>

                  <div className={styles.contagionRow}>
                    <span>Portfolio Loss</span>
                    <b className={styles.red}>
                      {lossMoney(
                        simResult.portfolio_loss
                      )}
                    </b>
                  </div>

                  <div
                    className={styles.contagionRowBig}
                  >
                    <span>Asset Portfolio Hit</span>
                    <b className={styles.red}>
                      {ratioPct(
                        simResult.portfolio_loss_pct
                      )}
                    </b>
                  </div>
                </div>
              )}

              {/* DEFAULT BACKEND SCENARIOS */}

              {scenarios.length > 0 && (
                <div className={styles.scenarioBlock}>
                  <div className={styles.scenarioHead}>
                    <b>Precomputed Scenarios</b>
                  </div>

                  <div className={styles.scenarioGrid}>
                    {scenarios.map((scenario) => (
                      <button
                        key={scenario.key}
                        type="button"
                        className={styles.scenarioTile}
                        onClick={() =>
                          setShockPctUi(
                            Math.min(
                              99,
                              Math.max(
                                1,
                                Math.abs(
                                  Math.round(
                                    scenario.shockPct
                                  )
                                )
                              )
                            )
                          )
                        }
                      >
                        <div
                          className={styles.scenarioPct}
                        >
                          {scenario.shockPct}%
                        </div>

                        <div
                          className={styles.scenarioRow}
                        >
                          <span>Loss</span>

                          <span className={styles.red}>
                            {lossMoney(
                              scenario.result
                                ?.portfolio_loss
                            )}
                          </span>
                        </div>

                        <div
                          className={styles.scenarioRow}
                        >
                          <span>Hit</span>

                          <span className={styles.red}>
                            {ratioPct(
                              scenario.result
                                ?.portfolio_loss_pct
                            )}
                          </span>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* INDIVIDUAL ASSET STRESS IMPACT */}

              {stressBreakdown.length > 0 && (
                <div style={{ overflowX: "auto" }}>
                  <h4>Per-Asset Stress Impact</h4>

                  <table className={styles.miniTable}>
                    <thead>
                      <tr>
                        <th>Asset</th>
                        <th>Before</th>
                        <th>After</th>
                        <th>Loss</th>
                      </tr>
                    </thead>

                    <tbody>
                      {stressBreakdown.map(
                        ([symbol, item]) => (
                          <tr key={symbol}>
                            <td>
                              {shortSymbol(symbol)}
                            </td>

                            <td>
                              ${money(item?.before)}
                            </td>

                            <td>
                              ${money(item?.after)}
                            </td>

                            <td className={styles.red}>
                              {lossMoney(item?.loss)}
                            </td>
                          </tr>
                        )
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* =====================================
          NEWS SCENARIOS
      ===================================== */}

      <div className={styles.card}>
        <div className={styles.cardHeader}>
          <div className={styles.cardTitle}>
            News Scenarios
          </div>
        </div>

        <div className={styles.newsList}>
          {!newsScenarios.length ? (
            <div className={styles.empty}>
              No active news-driven scenarios.
            </div>
          ) : (
            newsScenarios.map((item, index) => (
              <div
                key={index}
                className={styles.newsItem}
              >
                <div className={styles.newsCat}>
                  {String(
                    item.scenario_type || "—"
                  ).toUpperCase()}
                </div>

                <div className={styles.newsHeadline}>
                  {item.headline || "—"}
                </div>

                <div className={styles.newsMeta}>
                  <span>Estimated loss</span>

                  <b className={styles.red}>
                    {lossMoney(
                      toNum(item.impact_summary?.total_loss) == null
                        ? null
                        : -Number(item.impact_summary.total_loss)
                    )}
                  </b>
                </div>

                {asEntries(
                  item.impact_summary?.breakdown
                ).length > 0 && (
                  <details style={{ marginTop: 10 }}>
                    <summary>
                      Asset impact details
                    </summary>

                    {asEntries(
                      item.impact_summary?.breakdown
                    ).map(([key, value], i) => (
                      <div
                        key={`${key}-${i}`}
                        className={styles.newsItem}
                      >
                        <b>{shortSymbol(key)}</b>

                        {value &&
                        typeof value === "object" ? (
                          Object.entries(value)
                            .filter(
                              ([, v]) =>
                                v == null ||
                                typeof v !== "object"
                            )
                            .map(([field, val]) => (
                              <div
                                key={field}
                                className={styles.newsMeta}
                              >
                                <span>
                                  {field.replaceAll(
                                    "_",
                                    " "
                                  )}
                                </span>

                                <span>
                                  {String(val ?? "—")}
                                </span>
                              </div>
                            ))
                        ) : (
                          <div>{String(value ?? "—")}</div>
                        )}
                      </div>
                    ))}
                  </details>
                )}
              </div>
            ))
          )}
        </div>
      </div>

      {/* =====================================
          CONTAGION SIMULATION
      ===================================== */}

      <div className={styles.card}>
        <div className={styles.cardHeader}>
          <div className={styles.cardTitle}>
            Contagion
          </div>
        </div>

        <div className={styles.controlPad}>
          {!hasExposure ? (
            <div className={styles.empty}>
              No portfolio exposure yet.
            </div>
          ) : (
            <>
              <div className={styles.contagionTop}>
                <select
                  value={selectedAsset}
                  onChange={(e) =>
                    setPropAsset(e.target.value)
                  }
                  className={styles.select}
                >
                  {heldAssets.map((symbol) => (
                    <option
                      key={symbol}
                      value={symbol}
                    >
                      {shortSymbol(symbol)}
                    </option>
                  ))}
                </select>

                <input
                  type="number"
                  min={1}
                  max={99}
                  value={propShockPctUi}
                  onChange={(e) =>
                    setPropShockPctUi(e.target.value)
                  }
                  className={styles.numInput}
                />
              </div>

              <div className={styles.kpiSub}>
                Simulated asset price drop (%)
              </div>

              {propLoading && (
                <div className={styles.empty}>
                  Calculating propagation...
                </div>
              )}

              {propError && (
                <div className={styles.empty}>
                  {propError}
                </div>
              )}

              {propResult && (
                <div className={styles.contagionBox}>
                  <div className={styles.contagionRow}>
                    <span>Source Asset</span>

                    <b>
                      {shortSymbol(
                        propResult.source_asset
                      )}
                    </b>
                  </div>

                  <div className={styles.contagionRow}>
                    <span>Base Shock</span>

                    <b>
                      {pct(propResult.base_shock_pct)}
                    </b>
                  </div>

                  <div className={styles.contagionRow}>
                    <span>Before</span>

                    <b>
                      ${money(
                        propResult.portfolio_impact
                          ?.total_before
                      )}
                    </b>
                  </div>

                  <div className={styles.contagionRow}>
                    <span>After</span>

                    <b>
                      ${money(
                        propResult.portfolio_impact
                          ?.total_after
                      )}
                    </b>
                  </div>

                  <div className={styles.contagionRow}>
                    <span>Total Loss</span>

                    <b className={styles.red}>
                      {lossMoney(
                        propResult.portfolio_impact
                          ?.total_loss
                      )}
                    </b>
                  </div>

                  <div
                    className={styles.contagionRowBig}
                  >
                    <span>Portfolio Hit</span>

                    <b className={styles.red}>
                      {ratioPct(
                        propResult.portfolio_impact
                          ?.total_loss_pct
                      )}
                    </b>
                  </div>
                </div>
              )}

              {propagationBreakdown.length > 0 && (
                <details style={{ marginTop: 12 }}>
                  <summary>
                    Per-Asset Propagation
                  </summary>

                  {propagationBreakdown.map(
                    ([symbol, item], index) => (
                      <div
                        key={`${symbol}-${index}`}
                        className={styles.newsItem}
                      >
                        <b>{shortSymbol(symbol)}</b>

                        {item &&
                        typeof item === "object" ? (
                          Object.entries(item)
                            .filter(
                              ([, value]) =>
                                value == null ||
                                typeof value !== "object"
                            )
                            .map(([field, value]) => (
                              <div
                                key={field}
                                className={
                                  styles.contagionRow
                                }
                              >
                                <span>
                                  {field.replaceAll(
                                    "_",
                                    " "
                                  )}
                                </span>

                                <span>
                                  {String(value ?? "—")}
                                </span>
                              </div>
                            ))
                        ) : (
                          <div>
                            {String(item ?? "—")}
                          </div>
                        )}
                      </div>
                    )
                  )}
                </details>
              )}
            </>
          )}
        </div>
      </div>

      {/* =====================================
          PER-ASSET VOLATILITY
      ===================================== */}

      <div
        className={`${styles.card} ${styles.colSpan2}`}
      >
        <div className={styles.cardHeader}>
          <div className={styles.cardTitle}>
            Per-Asset Risk
          </div>
        </div>

        <div className={styles.controlPad}>
          {!Object.keys(perAssetRisk).length ? (
            <div className={styles.empty}>
              No individual asset risk data.
            </div>
          ) : (
            <table className={styles.miniTable}>
              <thead>
                <tr>
                  <th>Asset</th>
                  <th>Daily volatility</th>
                  <th>Market Value</th>
                </tr>
              </thead>

              <tbody>
                {Object.entries(perAssetRisk).map(
                  ([symbol, item]) => {
                    const position = positions.find(
                      (p) => p.symbol === symbol
                    );

                    return (
                      <tr key={symbol}>
                        <td>{shortSymbol(symbol)}</td>

                        <td>
                          {ratioPct(item?.volatility)}
                        </td>

                        <td>
                          {money(position?.marketValue)}
                        </td>
                      </tr>
                    );
                  }
                )}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* =====================================
          NEWS RISK ANALYSIS
      ===================================== */}

      <div
        className={`${styles.card} ${styles.colSpan2}`}
      >
        <div className={styles.cardHeader}>
          <div className={styles.cardTitle}>
            News Risk Analysis
          </div>
        </div>

        <div className={styles.controlPad}>
          <div className={styles.contagionBox}>
            <div className={styles.contagionRow}>
              <span>Estimated Impact</span>

              <b className={styles.red}>
                {lossMoney(newsRisk.estimated_impact)}
              </b>
            </div>

            <div className={styles.contagionRow}>
              <span>Impact Ratio</span>

              <b>
                {pct(newsRisk.impact_ratio)}
              </b>
            </div>

            <div className={styles.contagionRow}>
              <span>Active Events</span>

              <b>{newsRisk.active_events ?? "—"}</b>
            </div>
          </div>

          {newsDrivers.map((driver, index) => (
            <div
              key={index}
              className={styles.newsItem}
              style={{ marginTop: 12 }}
            >
              <div className={styles.newsCat}>
                {driver.scenario_type || "—"}
              </div>

              <div className={styles.newsHeadline}>
                {driver.headline || "—"}
              </div>

              <div className={styles.newsMeta}>
                <span>Category</span>
                <span>{driver.category || "—"}</span>
              </div>

              <div className={styles.newsMeta}>
                <span>Estimated shock</span>

                <span className={styles.red}>
                  {pct(driver.shock_pct)}
                </span>
              </div>

              {Array.isArray(
                driver.affected_assets
              ) && (
                <div className={styles.kpiSub}>
                  Affected Assets:{" "}
                  {driver.affected_assets
                    .map(shortSymbol)
                    .join(", ") || "—"}
                </div>
              )}
            </div>
          ))}

          {!newsDrivers.length && (
            <div className={styles.empty}>
              No portfolio-specific news drivers.
            </div>
          )}
        </div>
      </div>

      {/* =====================================
          CORRELATION MATRIX
      ===================================== */}

      <div
        className={`${styles.card} ${styles.colSpan4}`}
      >
        <div
          className={styles.cardHeader}
          style={{ justifyContent: "space-between" }}
        >
          <div className={styles.cardTitle}>
            Correlation Matrix
          </div>

          <button
            type="button"
            className={styles.miniBtn}
            onClick={() =>
              setShowCorrelation((previous) => !previous)
            }
          >
            {showCorrelation ? "Hide" : "Show"}
          </button>
        </div>

        {showCorrelation ? (
          correlationAssets.length >= 2 ? (
            <div style={{ overflowX: "auto" }}>
              <div
                className={styles.heatmapContainer}
                style={{
                  gridTemplateColumns: `80px repeat(${correlationAssets.length}, minmax(65px, 1fr))`,
                  gap: 6,
                  alignItems: "center",
                }}
              >
                <div />

                {correlationAssets.map((symbol) => (
                  <div
                    key={`header-${symbol}`}
                    className={styles.heatmapLabel}
                  >
                    {shortSymbol(symbol)}
                  </div>
                ))}

                {correlationAssets.map((row) => (
                  <div
                    key={row}
                    style={{ display: "contents" }}
                  >
                    <div className={styles.heatmapLabel}>
                      {shortSymbol(row)}
                    </div>

                    {correlationAssets.map((col) => {
                      const value = corrVal(row, col);

                      return (
                        <div
                          key={`${row}-${col}`}
                          className={styles.heatmapCell}
                          style={corrStyle(value)}
                          title={`${row} vs ${col}`}
                        >
                          {value == null
                            ? "—"
                            : value.toFixed(2)}
                        </div>
                      );
                    })}
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className={styles.empty}>
              Insufficient correlation data.
              At least two held assets are required.
            </div>
          )
        ) : (
          <div className={styles.empty}>
            Click Show to display the correlation matrix.
          </div>
        )}
      </div>
    </div>
  );
}
