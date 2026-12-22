import styles from "../../pages/portfolio/Portfolio.module.css";
//
import { fmtPrice, fmtQty } from "../../utils/tradeAmounts";

export default function PortfolioTable({ rows, onTrade }) {
  return (
    <div className={styles.tableWrapper}>
      <table className={styles.table}>
        <thead>
          <tr>
            <th align="left" className={styles.thLeft}>Asset</th>
            <th align="right">Balance</th>
            <th align="right">Avg. Price</th>
            <th align="right">Mark Price</th>
            <th align="right">Value (USDT)</th>
            <th align="right">Unrealized PnL</th>
            <th align="right">Action</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const isProfit = !String(row.unrealizedPnL).startsWith("-");
            const avgDisplay = fmtPrice(row.avgBuyPrice);
            return (
              <tr key={row.symbol} className={styles.row}>
                
                {/* 1. ASSET */}
                <td className={styles.tdLeft}>
                  <div className={styles.assetGroup}>
                    <div className={styles.icon}>{row.symbol.charAt(0)}</div>
                    <div className={styles.assetName}>
                      <span className={styles.sym}>{row.symbol}</span>
                      <span className={styles.badge}>SPOT</span>
                    </div>
                  </div>
                </td>

                {/* 2. BALANCE */}
                <td align="right" className={styles.mono}>{fmtQty(row.quantity)}</td>

                {/* 3. AVG PRICE */}
                <td align="right" className={styles.mono}>
                  <span className={styles.dim}>$</span>{avgDisplay}
                </td>

                {/* 4. MARK PRICE */}
                <td align="right" className={styles.mono}>
                  <span className={styles.dim}>$</span>{fmtPrice(row.currentPrice)}
                </td>

                {/* 5. VALUE */}
                <td align="right" className={styles.valCell}>
                  {row.marketValue ?? "—"}
                </td>

                {/* 6. PNL (Percentages Removed) */}
                <td align="right">
                  <div className={styles.pnlColumn}>
                    <span className={`${styles.pnlVal} ${isProfit ? styles.green : styles.red}`}>
                      {row.unrealizedPnL == null ? "—" : (isProfit ? "+" : "") + row.unrealizedPnL}
                    </span>
                  </div>
                </td>

                {/* 7. ACTION */}
                <td align="right">
                  <button className={styles.tradeBtnTable} onClick={() => onTrade(row.symbol)}>
                    Trade
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
