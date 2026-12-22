
import {
  useEffect,
  useMemo,
  useState,
  useCallback,
  useRef,
} from "react";

import { useNavigate } from "react-router-dom";
import styles from "./Portfolio.module.css";

import { portfolioApi } from "../../api/portfolioApi";
import { FEATURES } from "../../config/features";

import PortfolioTable from "../../components/portfolio/PortfolioTable";
import RiskDashboard from "../../components/portfolio/RiskDashboard";

import { scaled, fixed } from "../../utils/tradeAmounts";

const cents = value => scaled(value,2);
const money2 = value => fixed(value,2);

const describeError = (e) =>
  `${
    e?.response?.status ?? ""
  } ${
    e?.response?.data?.message ||
    e?.response?.data?.error ||
    e?.message ||
    "Request failed"
  }`.trim();

export default function Portfolio() {
  const nav = useNavigate();

  const [activeTab, setActiveTab] =
    useState("HOLDINGS");

  const [portfolio, setPortfolio] = useState(null);
  const [wallet, setWallet] = useState(null);

  const [riskData, setRiskData] = useState(null);
  const [riskLoading, setRiskLoading] = useState(false);

  const [errors, setErrors] = useState({});
  const [riskError, setRiskError] = useState(null);

  const holdingsBusy = useRef(false);
  const riskBusy = useRef(false);

  // ------------------------------------------
  // 1. FETCH PORTFOLIO AND WALLET
  // ------------------------------------------

  const fetchHoldings = useCallback(async () => {
    if (holdingsBusy.current) return;

    holdingsBusy.current = true;

    try {
      const [p, w] = await Promise.allSettled([
        portfolioApi.get(),
        portfolioApi.getWallet(),
      ]);


      if (p.status === "fulfilled") {
        setPortfolio(p.value);
      }

      if (w.status === "fulfilled") {
        setWallet(w.value);
      }

      setErrors({
        portfolio:
          p.status === "rejected"
            ? describeError(p.reason)
            : null,

        wallet:
          w.status === "rejected"
            ? describeError(w.reason)
            : null,
      });
    } finally {
      holdingsBusy.current = false;
    }
  }, []);

  // Refresh holdings every 5 seconds

  useEffect(() => {
    fetchHoldings();

    const interval = setInterval(
      fetchHoldings,
      5000
    );

    return () => clearInterval(interval);
  }, [fetchHoldings]);

  // ------------------------------------------
  // 2. FETCH BACKEND RISK DATA
  // ------------------------------------------

  const fetchRisk = useCallback(async () => {
    if (riskBusy.current) return;

    riskBusy.current = true;
    setRiskLoading(true);

    try {
      const [
        summary,
        scenarios,
        correlation,
        news,
      ] = await Promise.all([
        portfolioApi.getRiskSummary(),
        portfolioApi.getRiskScenarios(),
        portfolioApi.getCorrelation(),
        portfolioApi.getNewsRisk(),
      ]);

      setRiskData({
        summary,
        scenarios,
        correlation,
        news,
      });

      setRiskError(null);
    } catch (e) {
      console.error("Risk load failed:");

      setRiskError(describeError(e));
      setRiskData(null);
    } finally {
      riskBusy.current = false;
      setRiskLoading(false);
    }
  }, []);

  // ------------------------------------------
  // 3. PORTFOLIO POSITIONS
  // ------------------------------------------

  const positions = useMemo(() => {
    const rows = Array.isArray(portfolio?.positions)
      ? [...portfolio.positions]
      : [];

    return rows.sort((a,b) => {
      const first = cents(a.marketValue) ?? -1n;
      const second = cents(b.marketValue) ?? -1n;
      return first === second ? 0 : first > second ? -1 : 1;
    });
  }, [portfolio]);

  // Detect confirmed backend holdings changes

  const exposureKey = JSON.stringify(
    positions
      .map((p) => [p.symbol, p.quantity])
      .sort((a, b) => a[0].localeCompare(b[0]))
  );

  // Refresh risk when the tab opens or holdings change

  useEffect(() => {
    if (activeTab !== "RISK") return;

    fetchRisk();

    const interval = setInterval(
      fetchRisk,
      30000
    );

    return () => clearInterval(interval);
  }, [activeTab, exposureKey, fetchRisk]);

  // ------------------------------------------
  // 4. FINANCIAL VALUES
  // ------------------------------------------

  const portValue =
    portfolio && !errors.portfolio && !portfolio.incomplete
      ? cents(portfolio.totalValue)
      : null;

  const cashValue =
    wallet && !errors.wallet
      ? cents(wallet.balance)
      : null;

  const totalEquity =
    portValue != null && cashValue != null
      ? portValue + cashValue
      : null;

  const totalPnL =
    portfolio && !errors.portfolio && !portfolio.incomplete
      ? cents(portfolio.totalPnL)
      : null;

  const currency = wallet?.currency || "USDT";

  const gotoDeposit = () =>
    FEATURES.WALLET
      ? nav("/wallet")
      : nav("/kyc");

  // ------------------------------------------
  // 5. RENDER
  // ------------------------------------------

  return (
    <div className={styles.page}>

      {/* PORTFOLIO HEADER */}

      <header className={styles.header}>
        <div>
          <div className={styles.label}>
            Total Net Equity
          </div>

          <div className={styles.amount}>
            {totalEquity == null
              ? "—"
              : money2(totalEquity)}

            <span className={styles.currency}>
              {currency}
            </span>
          </div>

          <div className={styles.statsRow}>

            {/* PROFIT / LOSS */}

            <div className={styles.statItem}>
              <span className={styles.statLabel}>
                Unrealized Profit / Loss
              </span>

              <span
                className={`${styles.statVal} ${
                  totalPnL == null
                    ? ""
                    : totalPnL >= 0
                    ? styles.green
                    : styles.red
                }`}
              >
                {totalPnL == null
                  ? "—"
                  : `${
                      totalPnL >= 0 ? "+" : ""
                    }${money2(totalPnL)}`}
              </span>
            </div>

            {/* CASH BALANCE */}

            <div className={styles.statItem}>
              <span className={styles.statLabel}>
                Cash Balance
              </span>

              <span className={styles.statVal}>
                {cashValue == null
                  ? "—"
                  : `${money2(cashValue)} ${currency}`}
              </span>
            </div>

            {/* ASSETS HELD */}

            <div className={styles.statItem}>
              <span className={styles.statLabel}>
                Assets Held
              </span>

              <span className={styles.statVal}>
                {!portfolio || errors.portfolio
                  ? "—"
                  : positions.length}
              </span>
            </div>

          </div>
        </div>

        <button
          className={styles.depositBtn}
          onClick={gotoDeposit}
          type="button"
        >
          {FEATURES.WALLET
            ? "Deposit Funds"
            : "Complete KYC"}
        </button>
      </header>

      {/* TABS */}

      <div className={styles.tabs}>
        <button
          className={`${styles.tab} ${
            activeTab === "HOLDINGS"
              ? styles.tabActive
              : ""
          }`}
          onClick={() => setActiveTab("HOLDINGS")}
          type="button"
        >
          Holdings
        </button>

        <button
          className={`${styles.tab} ${
            activeTab === "RISK"
              ? styles.tabActive
              : ""
          }`}
          onClick={() => setActiveTab("RISK")}
          type="button"
        >
          Risk
        </button>
      </div>

      {/* API ERROR STATE */}

      {(errors.portfolio || errors.wallet) && (
        <div
          className={styles.emptyState}
          role="alert"
        >
          {errors.portfolio && (
            <div>
              Portfolio: {errors.portfolio}
            </div>
          )}

          {errors.wallet && (
            <div>
              Wallet: {errors.wallet}
            </div>
          )}

          <button
            className={styles.miniBtn}
            onClick={fetchHoldings}
            type="button"
          >
            Retry
          </button>
        </div>
      )}

      {/* HOLDINGS AND RISK */}

      {activeTab === "HOLDINGS" ? (

        portValue == null ? (
          <div className={styles.emptyState}>
            {errors.portfolio
              ? "Holdings unavailable"
              : "Loading holdings..."}
          </div>
        ) : (
          <PortfolioTable
            rows={positions}
            onTrade={(symbol) =>
              nav(`/trades?symbol=${symbol}`)
            }
          />
        )

      ) : riskLoading && !riskData ? (

        <div className={styles.loadingState}>
          Loading Risk Models...
        </div>

      ) : riskData ? (

        <RiskDashboard
          summary={riskData.summary}
          defaultScenarios={riskData.scenarios}
          correlation={riskData.correlation}
          news={riskData.news}
          portfolio={portfolio}
          exposureKey={exposureKey}
          totalEquity={totalEquity}
        />

      ) : (

        <div className={styles.emptyState}>
          {riskError || "Risk data unavailable."}

          <div style={{ marginTop: 10 }}>
            <button
              className={styles.miniBtn}
              onClick={fetchRisk}
              type="button"
            >
              Retry
            </button>
          </div>
        </div>

      )}
    </div>
  );
}
