import { useState } from "react";
import { utc } from "./predictionHistory";
import styles from "./Insights.module.css";

const price = n => n.toLocaleString("en-US", {
  minimumFractionDigits: 2, maximumFractionDigits: n >= 100 ? 2 : 6,
});
const percent = n => `${(100 * n).toFixed(3)}%`;
const observed = "#55e6c6";
const estimated = "#f6c466";

// A point is one independently fitted endpoint. Connecting the points would
// suggest an intrahorizon price path that these regressions never estimate.
export default function ForecastChart({ coin, coins, setCoin, result }) {
  const [focus, setFocus] = useState(null);
  const { forecast, referenceTime, referencePrice, symbol } = coin;
  const active = forecast.find(p => p.horizon === (focus ?? result.horizon));
  const values = [referencePrice, ...forecast.map(p => p.estimatedPrice)];
  const low = Math.min(...values);
  const high = Math.max(...values);
  const span = Math.max(high - low, referencePrice * 0.0001);
  const mid = (low + high) / 2;
  const y = n => 120 - (n - mid) * 156 / span;
  const x = h => 112 + h / forecast.at(-1).horizon * 876;
  return (
    <section className={styles.card} aria-label="Hourly forecast">
      <div className={styles.chartHead}>
        <h2 className={styles.sectionTitle}>{symbol.replace("USDT", "")} · Forecast by horizon</h2>
        <select className={styles.select} style={{ maxWidth: 170 }} value={symbol}
          aria-label="Forecast asset" onChange={e => setCoin(e.target.value)}>
          {coins.map(c => <option key={c.symbol}>{c.symbol}</option>)}
        </select>
      </div>
      <div className={styles.forecastMeta}>
        <div><small>Observed hourly close · USDT</small>
          <strong style={{ color: observed }}>{price(referencePrice)}</strong>{utc(referenceTime)}</div>
        <div><small>Estimate at +{active.horizon}h · USDT</small>
          <strong style={{ color: estimated }}>{price(active.estimatedPrice)}</strong>{utc(active.targetTime)}</div>
        <div><small>Predicted return</small><strong>{percent(active.exp_return)}</strong>
          Directional score {percent(active.p_up)}</div>
      </div>
      <div className={styles.tableWrap}>
        <svg viewBox="0 0 1040 252" className={styles.forecastPlot}
          aria-label={`${symbol} observed reference and predicted prices in USDT`} role="group">
          {[-0.5, -0.25, 0, 0.25, 0.5].map(k => {
            const tick = mid + span * k;
            return <g key={k}>
              <line x1="106" x2="1010" y1={y(tick)} y2={y(tick)} stroke="#354355" />
              <text x="94" y={y(tick)+5} textAnchor="end" fill="#b9c9de">{price(tick)}</text>
            </g>;
          })}
          <line x1={x(0)} x2="1010" y1={y(referencePrice)} y2={y(referencePrice)}
            stroke={observed} strokeDasharray="4 6" opacity=".6" />
          <circle cx={x(0)} cy={y(referencePrice)} r="6" fill={observed}>
            <title>Observed · {price(referencePrice)} USDT</title>
          </circle>
          <text x={x(0)-4} y="234" fill={observed} textAnchor="end">Ref</text>
          {forecast.map(p => {
            const h = p.horizon;
            const label = `+${h}h · ${utc(p.targetTime)} · ${price(p.estimatedPrice)} USDT · ${percent(p.exp_return)} · score ${percent(p.p_up)}`;
            return <g key={h} tabIndex={0} role="img" aria-label={label}
              onMouseEnter={() => setFocus(h)} onMouseLeave={() => setFocus(null)}
              onFocus={() => setFocus(h)} onBlur={() => setFocus(null)}>
              <title>{label}</title>
              <rect x={x(h)-10} width="20" height="244" fill="transparent" />
              <line x1={x(h)} x2={x(h)} y1={y(p.estimatedPrice)} y2="214"
                stroke={estimated} opacity=".45" strokeDasharray="3 4" />
              {active === p && <circle cx={x(h)} cy={y(p.estimatedPrice)} r="12" fill="none" stroke={estimated} />}
              <path d="M0 -7L7 0 0 7 -7 0Z" transform={`translate(${x(h)} ${y(p.estimatedPrice)})`} fill={estimated} />
              <text x={x(h)} y="234" textAnchor="middle" fill={estimated}>+{h}h</text>
            </g>;
          })}
        </svg>
      </div>
      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <thead><tr>{["Horizon", "Target close (UTC)", "Return", "Est. USDT", "Score", "Model version"].map(k => <th key={k}>{k}</th>)}</tr></thead>
          <tbody>{forecast.map(p => (
            <tr key={p.horizon} className={active === p ? styles.activeForecast : undefined}
              onMouseEnter={() => setFocus(p.horizon)} onMouseLeave={() => setFocus(null)}>
              <td>+{p.horizon}h{p.horizon === result.horizon && " · selected"}</td>
              <td>{utc(p.targetTime)}</td><td>{percent(p.exp_return)}</td>
              <td>{price(p.estimatedPrice)}</td><td>{percent(p.p_up)}</td><td>{p.modelVersion}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      <p className={styles.analyticsHint}>Gold diamonds show experimental estimates from separate hourly Ridge models.
        The dashed line marks the observed close. Hover or focus an estimate for details.
        The directional score is a transformation of return, not a calibrated probability. No intermediate prices are inferred.</p>
    </section>
  );
}
