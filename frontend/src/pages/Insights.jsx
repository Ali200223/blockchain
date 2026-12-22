// src/pages/Insights.jsx
import { useEffect, useMemo, useState, useCallback, useRef, useId } from "react";
import styles from "./Insights.module.css";
import { mlApi, PREDICTION_INTERVALS } from "../api/mlApi";
import ForecastChart from "./ForecastChart";
import AdvancedLineChart from "./AdvancedLineChart";
import { epoch as marketTime, utc as dateText, modelLabel as modelKey, historyPoints } from "./predictionHistory";
import Button from "../components/common/Button";
import Alert from "../components/common/Alert";

/**
 * ✅ ML-supported coins only (hardcoded)
 */
const SYMBOL_LIST = [
  "BTCUSDT",
  "ETHUSDT",
  "BNBUSDT",
  "SOLUSDT",
  "XRPUSDT",
  "ADAUSDT",
  "DOGEUSDT",
  "AVAXUSDT",
  "DOTUSDT",
  "LINKUSDT",
  "LTCUSDT",
  "TRXUSDT",
  "ATOMUSDT",
  "UNIUSDT",
];

// Keep your constraint (up to 6 per run)
const MAX_SYMBOLS = 6;

function normalizeSymbols(list) {
  return Array.from(
    new Set(
      (Array.isArray(list) ? list : [])
        .filter(Boolean)
        .map((s) => String(s).toUpperCase().trim())
    )
  );
}

function bullBear(p_up) {
  if (p_up == null) return { label: "—", cls: "neutral" };
  if (p_up >= 0.55) return { label: "BULL", cls: "bull" };
  if (p_up <= 0.45) return { label: "BEAR", cls: "bear" };
  return { label: "NEUTRAL", cls: "neutral" };
}

function fmtPct(x, digits = 1) {
  if (x == null || !Number.isFinite(Number(x))) return "—";
  return `${(Number(x) * 100).toFixed(digits)}%`;
}

function PredictionComparison({ coins }) {
  const validCoins = (Array.isArray(coins) ? coins : [])
    .filter(
      (coin) =>
        typeof coin.exp_return === "number" &&
        Number.isFinite(coin.exp_return)
    );

  if (!validCoins.length) return null;

  const maxReturn = Math.max(
    0.0001,
    ...validCoins.map((coin) => Math.abs(coin.exp_return))
  );

  return (
    <div className={styles.analyticsGrid}>
      {/* EXPECTED RETURN */}
      <div className={styles.chartCard}>
        <div className={styles.sectionTitle}>
          Expected Return Comparison
        </div>

        <div className={styles.analyticsRows}>
          {validCoins.map((coin) => {
            const value = coin.exp_return;
            const width =
              (Math.abs(value) / maxReturn) * 100;

            return (
              <div
                key={coin.symbol}
                className={styles.analyticsRow}
              >
                <div className={styles.analyticsLabel}>
                  <b>
                    {coin.symbol.replace("USDT", "")}
                  </b>

                  <span
                    className={
                      value < 0
                        ? styles.negative
                        : styles.positive
                    }
                  >
                    {value > 0 ? "+" : ""}
                    {fmtPct(value, 2)}
                  </span>
                </div>

                <div className={styles.divergingTrack}>
                  <div className={styles.leftTrack}>
                    {value < 0 && (
                      <div
                        className={styles.negativeBar}
                        style={{ width: `${width}%` }}
                      />
                    )}
                  </div>

                  <div className={styles.zeroLine} />

                  <div className={styles.rightTrack}>
                    {value > 0 && (
                      <div
                        className={styles.positiveBar}
                        style={{ width: `${width}%` }}
                      />
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <div className={styles.analyticsHint}>
          Estimated returns from the prediction model,
          not actual future market returns.
        </div>
      </div>

      {/* DIRECTIONAL PROBABILITY */}
      <div className={styles.chartCard}>
        <div className={styles.sectionTitle}>
          Directional Probability
        </div>

        <div className={styles.analyticsRows}>
          {coins.map((coin) => {
            const probability = coin.p_up;

            if (
              typeof probability !== "number" ||
              !Number.isFinite(probability) ||
              probability < 0 ||
              probability > 1
            ) {
              return null;
            }

            return (
              <div
                key={coin.symbol}
                className={styles.analyticsRow}
              >
                <div className={styles.analyticsLabel}>
                  <b>
                    {coin.symbol.replace("USDT", "")}
                  </b>

                  <span>
                    {fmtPct(probability, 2)} Up
                    {" / "}
                    {fmtPct(1 - probability, 2)} Not up
                  </span>
                </div>

                <div className={styles.probabilityTrack}>
                  <div
                    className={styles.positiveBar}
                    style={{
                      width: `${probability * 100}%`,
                    }}
                  />

                  <div
                    className={styles.negativeBar}
                    style={{
                      width: `${(1 - probability) * 100}%`,
                    }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}


const FEATURE_LABELS = { ret_1: "Recent return", nbr_ret_1: "Neighbour return (model feature)", momentum_5: "Momentum", trend: "Market trend", volatility: "Volatility", volume_ratio: "Relative volume" };
const short = (s) => String(s ?? "—").replace(/USDT$/, "");
const finite = (n) => typeof n === "number" && Number.isFinite(n);
const number = (n, digits = 5) => finite(n) ? n.toFixed(digits) : "—";
const errorText = (e) => e?.response?.data?.error || e?.message || "Request failed";

function DriverGroup({ title, drivers, kind, target }) {
  if (!drivers.length) return null;
  const ordered = [...drivers].sort((a,b) => Math.abs(b.impact ?? 0) - Math.abs(a.impact ?? 0));
  const max = Math.max(0.000001, ...ordered.map(d => finite(d.impact) ? Math.abs(d.impact) : 0));
  return <div className={styles.driverGroup}>
    <h4>{title}</h4>
    {ordered.map((d,i) => {
      const v = d.impact;
      const label = kind === "neighbor" ? `${short(d.symbol)} → ${short(target)}` : kind === "indirect" ? (Array.isArray(d.path) ? d.path.map(short).join(" → ") : "Indirect path") : FEATURE_LABELS[d.feature] || d.feature || d.type || "Feature";
      return <div className={styles.analyticsRow} key={i}>
        <div className={styles.analyticsLabel}><span>{label}</span><b className={v < 0 ? styles.negative : v > 0 ? styles.positive : ""}>{v > 0 ? "+" : ""}{number(v)}</b></div>
        <div className={styles.divergingTrack}>
          <div className={styles.leftTrack}>{finite(v) && v < 0 && <div className={styles.negativeBar} style={{width: `${Math.abs(v)/max*100}%`}}/>}</div><div className={styles.zeroLine}/>
          <div className={styles.rightTrack}>{finite(v) && v > 0 && <div className={styles.positiveBar} style={{width: `${v/max*100}%`}}/>}</div>
        </div>
        {kind === "neighbor" && <div className={styles.driverType}>Weight used: {number(d.weightUsed ?? d.weight, 4)} · Raw: {number(d.weightRaw, 4)} · Lag: {d.lag ?? "—"}</div>}
        {kind === "indirect" && <div className={styles.driverType}>{d.hop ?? "—"} hops · { [1,2,3].filter(k => d[`w${k}Used`] != null).map(k => `Edge ${k}: ${number(d[`w${k}Used`],4)} (raw ${number(d[`w${k}Raw`],4)}, lag ${d[`lag${k}`] ?? "—"})`).join(" · ") }</div>}
        {kind !== "self" && d.impactRaw != null && <div className={styles.driverType}>Raw impact: {number(d.impactRaw)}</div>}
      </div>;
    })}
  </div>;
}
function FeatureDrivers({ coin, propagation, tab }) {
  const drivers = Array.isArray(coin.drivers) ? coin.drivers.filter(d => d && typeof d === "object") : [];
  const self = drivers.filter(d => d.type === "self");
  const direct = drivers.filter(d => d.type === "neighbor");
  const indirect = drivers.filter(d => d.type === "indirect");
  const other = drivers.filter(d => !["self","neighbor","indirect"].includes(d.type));
  return <div className={styles.drivers}>
    {tab === "features" && <DriverGroup title="Model feature contributions" drivers={self} kind="self"/>}
    {tab === "direct" && <DriverGroup title="Direct graph influence" drivers={direct} kind="neighbor" target={coin.symbol}/>}
    {tab === "paths" && <DriverGroup title="Indirect graph paths" drivers={indirect} kind="indirect"/>}
    {tab === "features" && <DriverGroup title="Other contributions" drivers={other} kind="other"/>}
    {!(tab === "features" ? self.length + other.length : tab === "direct" ? direct.length : indirect.length) && <p className={styles.analyticsHint}>No records returned for this section.</p>}
    {!drivers.length && <p className={styles.analyticsHint}>No contributions returned.</p>}
    {propagation && !direct.length && !indirect.length && <p className={styles.analyticsHint}>Propagation requested, but no graph contribution records were returned.</p>}
    {self.some(d => d.feature !== "volume_ratio") && self.filter(d => d.feature !== "volume_ratio").every(d => d.impact === 0) && <p className={styles.analyticsHint}>Most feature contributions are zero. Market data availability may need verification.</p>}
    <p className={styles.analyticsHint}>Bar scales are local to each group. Graph impacts explain propagated features, not additive predicted returns.</p>
  </div>;
}


// Draw only relationships actually returned by the ML service. Repeated nodes
// in indirect walks remain distinct positions so cyclic paths stay readable.
function InfluenceGraph({ coin, mode }) {
  const marker = `influence-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const drivers = (Array.isArray(coin.drivers) ? coin.drivers : []).filter(Boolean);
  const direct = drivers.filter(d => d.type === "neighbor" && d.symbol);
  const paths = drivers.filter(d => d.type === "indirect" && Array.isArray(d.path) && d.path.length >= 2);
  if (mode === "direct") {
    if (!direct.length) return <p className={styles.analyticsHint}>No direct edges returned.</p>;
    const W=720, H=Math.max(150,direct.length*76+32), cy=H/2;
    return <div className={styles.networkPanel}><svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Returned direct influences into ${short(coin.symbol)}`}>
      <defs><marker id={marker} markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0 0 L8 4 L0 8Z" fill="#94a3b8"/></marker></defs>
      {direct.map((d,i)=>{const y=54+i*76;return <g key={i}><line x1="150" y1={y} x2="570" y2={cy} stroke={d.impact<0?"#ef4444":d.impact>0?"#0ecb81":"#94a3b8"} strokeWidth="2" markerEnd={`url(#${marker})`}/><rect x="20" y={y-22} width="130" height="44" rx="9" fill="#26364b"/><text x="85" y={y+5} fill="white" fontSize="15" textAnchor="middle">{short(d.symbol)}</text><rect x="168" y={y-19} width="202" height="34" rx="6" fill="#182435"/><text x="178" y={y-4} fill="white" fontSize="12">Impact {number(d.impact)}</text><text x="178" y={y+9} fill="#cbd5e1" fontSize="11">Weight {number(d.weightUsed??d.weight,4)} · Lag {d.lag??"—"}</text></g>;})}
      <rect x="575" y={cy-28} width="125" height="56" rx="12" fill="#155e75"/><text x="637" y={cy+5} fill="white" fontSize="17" textAnchor="middle">{short(coin.symbol)}</text>
    </svg><p className={styles.analyticsHint}>Returned direct contributions only; not a complete market network. Arrow colors indicate signed model impact.</p></div>;
  }
  if (!paths.length) return <p className={styles.analyticsHint}>No indirect paths returned.</p>;
  return <div className={styles.networkPanel}><div className={styles.pathGrid}>{paths.map((d,i)=> <div className={styles.pathCard} key={i}><div className={styles.pathNodes}>{d.path.map((symbol,j)=><span className={styles.pathStep} key={j}>{j>0&&<span className={styles.pathEdge}> <small>{number(d[`w${j}Used`],4)}</small><span aria-hidden="true">→</span></span>}<b className={styles.pathNode}>{short(symbol)}</b></span>)}</div><div className={styles.analyticsLabel}><span>{d.hop??d.path.length-1} hops</span><strong className={d.impact<0?styles.negative:styles.positive}>Impact {number(d.impact)}</strong></div></div>)}</div><p className={styles.analyticsHint}>Each row is a backend-returned walk; repeated nodes are preserved. Edge labels show applied weights, not price changes.</p></div>;
}

function PredictionTimeline({ history, reference, loading }) {
  const [mode, setMode] = useState("run");
  const [selected, setSelected] = useState("");
  const [limit, setLimit] = useState(60);
  const market = mode === "market";
  const assets = normalizeSymbols((market ? [reference] : history)
    .flatMap(row => Array.isArray(row?.output?.predictions)
      ? row.output.predictions.map(p => p?.symbol) : []));
  const symbol = assets.includes(selected) ? selected : assets[0];
  const points = historyPoints(history, symbol, reference, market).slice(-limit);

  return (
    <section className={styles.chartCard} aria-label="Prediction timeline">
      <div className={styles.timelineControls}>
        <div className={styles.detailTabs} role="group" aria-label="History mode">
          {["run", "market"].map(value =>
            <button type="button" className={styles.historyButton} key={value}
              aria-pressed={mode === value} onClick={() => setMode(value)}>
              {value === "run" ? "Run History" : "Market History"}
            </button>
          )}
        </div>
        <label>Asset
          <select className={styles.select} aria-label="History coin" value={symbol ?? ""}
            disabled={!assets.length} onChange={event => setSelected(event.target.value)}>
            {assets.map(asset => <option key={asset} value={asset}>{short(asset)}</option>)}
          </select>
        </label>
        <label>Show
          <select aria-label="History length" className={styles.select} value={limit}
            onChange={event => setLimit(Number(event.target.value))}>
            {[12,30,60].map(n => <option key={n} value={n}>Last {n}</option>)}
          </select>
        </label>
      </div>
      {loading && !history.length ? <p>Loading saved runs…</p> :
        <AdvancedLineChart key={`${mode}-${symbol}-${limit}-${points.at(-1)?.row.id}`}
          points={points} market={market} symbol={symbol}
          title={`P(up) History — ${short(symbol)} · ${market ? "Candle open" : "Execution time"} (UTC)`} />}
      <p className={styles.analyticsHint}>
        {market ? "Matches the displayed run or, before selection, the newest saved run. Only matching assets, interval, horizon, model version and propagation settings are compared. Repeated candles keep the latest run."
                : "Each point is a saved execution. Lines break when settings change. Repeated market observations can appear more than once."}
        {" "}Based on loaded history. Hover or use arrow keys to inspect a point.
        {market && points.length === 1 && " One distinct market snapshot. Run another cutoff with the same settings for a trend."}
      </p>
    </section>
  );
}

export default function Insights() {
  const [symbols,setSymbols]=useState(["BTCUSDT","ETHUSDT"]);
  const [interval,setInterval]=useState("1h");
  const [registry, setRegistry] = useState(null);
  const [horizon, setHorizon] = useState(24);
  const [registryError, setRegistryError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    mlApi.forecastModels(signal).then(data => {
      if (signal.aborted) return;
      setHorizon(data.horizons.includes(24) ? 24 : data.horizons[0]);
      setRegistry(data);
    }).catch(() => {
      if (!signal.aborted) setRegistryError("Forecast models unavailable. Reload to retry. Saved history remains available.");
    });
    return () => controller.abort();
  }, []);
  const [includePropagation,setIncludePropagation]=useState(false);
  const [search,setSearch]=useState("");
  const [loading,setLoading]=useState(false);
  const [result,setResult]=useState(null);
  const [runConfig,setRunConfig]=useState(null);
  const [history,setHistory]=useState([]);
  const [cursor,setCursor]=useState(null);
  const [historyLoading,setHistoryLoading]=useState(false);
  const [historyError,setHistoryError]=useState("");
  const [err,setErr]=useState("");
  const [cutoff, setCutoff] = useState(import.meta.env.VITE_ML_REPLAY_UTC ?? "");
  const referenceInput = useRef(null);
  const [detailSymbol,setDetailSymbol]=useState("");
  const [detailTab,setDetailTab]=useState("features");
  const runLock=useRef(false), historySeq=useRef(0);
  const selectedSymbols=useMemo(()=>normalizeSymbols(symbols).filter(s=>SYMBOL_LIST.includes(s)).slice(0,MAX_SYMBOLS),[symbols]);
  const filteredOptions=SYMBOL_LIST.filter(s=>!selectedSymbols.includes(s)&&s.includes(search.trim().toUpperCase())).sort();
  const coins=Array.isArray(result?.predictions)?result.predictions:[];
  const loadHistory=useCallback(async (beforeId=null, signal)=>{
    const seq=++historySeq.current;
    setHistoryLoading(true); setHistoryError("");
    try {
      const page=await mlApi.getPredictionHistory({limit:50,beforeId}, signal);
      if(signal?.aborted || seq!==historySeq.current)return;
      setHistory(old=>beforeId?[...new Map([...old,...page.items].map(r=>[r.id,r])).values()]:page.items);
      setCursor(page.nextCursor===beforeId?null:page.nextCursor);
    } catch(e){if(!signal?.aborted && seq===historySeq.current)setHistoryError(errorText(e));}
    finally{if(!signal?.aborted && seq===historySeq.current)setHistoryLoading(false);}
  },[]);
  useEffect(() => {
    const controller = new AbortController();
    loadHistory(null, controller.signal);
    return () => controller.abort();
  }, [loadHistory]);
  const run=async()=>{
    if(runLock.current || !registry)return;
    setErr("");
    if(!selectedSymbols.length){setErr("Select at least one coin.");return;}
    if (!referenceInput.current.reportValidity()) return;
    // The control represents UTC wall time regardless of browser timezone.
    const asOf = cutoff ? Date.parse(cutoff + "Z") : undefined;
    if (cutoff && (!Number.isSafeInteger(asOf) || asOf < 1e12 || asOf > Date.now())) {
      setErr("Choose a valid historical reference time in UTC.");
      return;
    }
    const config={symbols:[...selectedSymbols],interval,horizon,forecastVersion:registry.version ?? undefined,includePropagation,asOf,debugRequested:false};
    runLock.current=true;setLoading(true);
    try{
      const r=await mlApi.predictPrice(config);
      if(!r.ok)throw new Error(`${r.error}${r.requestId?` (request ${r.requestId})`:""}`);
      setResult(r.result);setRunConfig(config);setDetailSymbol(r.result.predictions[0]?.symbol||"");setDetailTab("features");
      await loadHistory();
    }catch(e){setErr(`${errorText(e)}${result ? " Previous successful results remain displayed." : ""}`);}finally{runLock.current=false;setLoading(false);}
  };
  const openHistory=(row)=>{
    if(!Array.isArray(row.output?.predictions))return;
    setResult({...row.output,model:row.output.model??row.model,latencyMs:row.latencyMs,requestId:row.requestId,asOfTime:row.output.asOfTime??row.asOfTime,interval:row.output.interval??row.interval,horizon:row.output.horizon??row.horizon});
    setRunConfig(row.input??null);setDetailSymbol(row.output.predictions[0]?.symbol||"");setDetailTab("features");setErr("");
  };
  const detailCoin=coins.find(c=>c.symbol===detailSymbol)??coins[0];
  const reference = result ? {input: runConfig, output: result} : history[0];
  return <div className={styles.page}>
    <div className={styles.header}><h1 className={styles.title}>ML Insights</h1><p className={styles.subtitle}>Graph-based predictions for {SYMBOL_LIST.length} configured coins. Select up to {MAX_SYMBOLS} per run.</p></div>
    {registryError && <div role="alert">{registryError}</div>}
    {err&&<div role="alert"><Alert>{err}</Alert></div>}
    <div className={styles.card}>
      <div className={styles.formRow}>
        <div className={styles.field}><label className={styles.label}>Selected coins ({selectedSymbols.length}/{MAX_SYMBOLS})</label>
          <div className={styles.pills}>{selectedSymbols.map(s=><span className={styles.pill} key={s}>{short(s)}<button type="button" className={styles.pillX} disabled={loading} aria-label={`Remove ${s}`} onClick={()=>setSymbols(old=>old.filter(x=>x!==s))}>×</button></span>)}</div>
          <div className={styles.addRow}><input className={styles.input} placeholder="Search coin" aria-label="Search coin" value={search} disabled={loading} onChange={e=>setSearch(e.target.value)}/><select className={styles.select} aria-label="Add coin" value="" disabled={loading||selectedSymbols.length>=MAX_SYMBOLS||!filteredOptions.length} onChange={e=>{const s=e.target.value;if(s)setSymbols(old=>normalizeSymbols([...old,s]).slice(0,MAX_SYMBOLS));}}><option value="">{selectedSymbols.length>=MAX_SYMBOLS?"Maximum selected":"+ Add coin"}</option>{filteredOptions.map(s=><option key={s} value={s}>{short(s)} / USDT</option>)}</select></div>
        </div>
        <label className={styles.field}><span className={styles.label}>Interval</span><select className={styles.select} value={interval} disabled={loading} onChange={e=>setInterval(e.target.value)}>{PREDICTION_INTERVALS.map(v=><option key={v} value={v}>{v}</option>)}</select></label>
        <label className={styles.field}><span className={styles.label}>Forecast horizon</span>
          <select className={styles.select} aria-label="Forecast horizon" disabled={loading || !registry}
            value={horizon} onChange={e => setHorizon(Number(e.target.value))}>
            {registry?.horizons.map(h => <option key={h} value={h}>{h} {h === 1 ? "hour" : "hours"}</option>)}
          </select></label>
        <div className={styles.actions}><Button onClick={run} disabled={loading||!selectedSymbols.length||!registry}>{loading?"Running…":"Run Prediction"}</Button></div>
      </div>
      <div className={styles.extraControls}><div className={styles.propagationControl}><label><input type="checkbox" checked={includePropagation} disabled={loading} onChange={e=>setIncludePropagation(e.target.checked)}/> Enable Graph Propagation</label><p>Request cross-asset influence from the backend.</p></div><div className={styles.field}>
          <label className={styles.label} htmlFor="reference-time">Historical reference time (UTC)</label>
          <input ref={referenceInput} id="reference-time" className={styles.input}
            type="datetime-local" step="0.001" disabled={loading} value={cutoff}
            onChange={event => setCutoff(event.target.value)} />
          <span className={styles.analyticsHint}>Optional. Uses only candles closed by this time. Clear for the latest closed candle.</span>
        </div>
      </div>
      <p className={styles.analyticsHint}>{!registry ? "Waiting for model information." : registry.version
        ? "Each horizon uses separate hourly weights. Run to update the selected horizon, history and feature breakdown. Propagation uses the full 14-asset graph. Research estimates only. On the later evaluation period none of these five horizons beat a zero-return forecast on mean absolute error. Graph benefit remains unproven."
        : "Legacy 24-step model. The saved weights have no verified training interval."} Missing or stale candles prevent new predictions.</p>
    </div>
    {detailCoin?.forecast?.length > 0 &&
      <ForecastChart key={result.requestId} coin={detailCoin} coins={coins} setCoin={setDetailSymbol} result={result} />}
    <PredictionTimeline history={history} reference={reference} loading={historyLoading}/>
    {result&&<>
      {marketTime(result.asOfTime??result.asOf)==null && <div className={styles.dataWarning} role="alert"><strong>Market data timestamp unavailable</strong><p>The backend returned predictions without a valid market snapshot time. Data may be missing or based on fallback features. Treat these estimates as unverified.</p></div>}
      <div className={styles.card}><div className={styles.sectionTitle}>Model Execution Summary</div><div className={styles.modelGrid}>
        {[["Model",result.model?.name],["Version",result.model?.version],["Service request latency",result.latencyMs!=null?`${result.latencyMs} ms`:null],["Interval",result.interval],["Horizon (steps)",result.horizonSteps??result.horizon],["Assets analysed",coins.length],["Propagation requested",runConfig?.includePropagation===true?"Yes":runConfig?.includePropagation===false?"No":null],["Debug used",result.debugUsed===true?"Yes":result.debugUsed===false?"No":null],["Reference cutoff (UTC)",runConfig?.asOf != null ? dateText(marketTime(runConfig.asOf)) : "Latest at execution"],["Market candle open (UTC)",dateText(marketTime(result.asOfTime??result.asOf))],["Prediction generated (UTC)",dateText(result.createdAtMs)]].map(([label,value])=><div className={styles.metric} key={label}><div className={styles.mLabel}>{label}</div><div className={styles.modelValue}>{value??"—"}</div></div>)}
      </div><p className={styles.analyticsHint}>Displayed results belong to the completed run, not unsaved changes in the controls. Request ID: {result.requestId??"—"}</p></div>
      {coins.length?<><PredictionComparison coins={coins}/><div className={styles.grid}>{coins.map(coin=>{const bb=bullBear(coin.p_up);return <div className={`${styles.predCard} ${detailCoin?.symbol===coin.symbol?styles.selectedCard:""}`} key={coin.symbol}><div className={styles.predTop}><div className={styles.predSym}>{short(coin.symbol)}</div><div className={`${styles.badge} ${styles[bb.cls]}`} title="UI direction threshold: 45% and 55%">{bb.label}</div></div><div className={styles.metrics}>{[["P(up)",coin.p_up],["Expected return",coin.exp_return],["Directional confidence",coin.confidence]].map(([label,v])=><div className={styles.metric} key={label}><div className={styles.mLabel}>{label}</div><div className={styles.mValue}>{fmtPct(v,2)}</div></div>)}</div><button type="button" className={styles.historyButton} aria-pressed={detailCoin?.symbol===coin.symbol} onClick={()=>{setDetailSymbol(coin.symbol);setDetailTab("features");}}> {detailCoin?.symbol===coin.symbol?"Selected analysis":"View analysis"} </button></div>;})}</div>{detailCoin && <section className={styles.card}>
        <div className={styles.chartHead}><h2 className={styles.sectionTitle}>{short(detailCoin.symbol)} — Detailed analysis</h2><select className={styles.select} style={{maxWidth:160}} aria-label="Analysis coin" value={detailCoin.symbol} onChange={e=>setDetailSymbol(e.target.value)}>{coins.map(c=><option key={c.symbol} value={c.symbol}>{short(c.symbol)}</option>)}</select></div>
        <div className={styles.detailTabs} role="group" aria-label="Analysis section">{[["features","Model features"],["direct","Direct influence"],["paths","Indirect paths"]].map(([key,label])=><button type="button" key={key} className={styles.historyButton} aria-pressed={detailTab===key} onClick={()=>setDetailTab(key)}>{label}</button>)}</div>
        {detailTab!=="features" && <InfluenceGraph coin={detailCoin} mode={detailTab}/>}
        <FeatureDrivers coin={detailCoin} propagation={runConfig?.includePropagation} tab={detailTab}/>
      </section>}<p className={styles.analyticsHint}>P(up) is an uncalibrated direction score. Confidence measures its distance from 50%. Neither measures prediction accuracy.</p></>:<div className={styles.card}>No predictions returned for this run.</div>}
    </>}
    <div className={styles.card}><div className={styles.chartHead}><div className={styles.sectionTitle}>Prediction History</div><button className={styles.historyButton} disabled={historyLoading||loading} onClick={()=>loadHistory()}>Refresh</button></div>
      {historyError&&<div role="alert"><Alert>{historyError}</Alert></div>}
      <div className={styles.tableWrap}><table className={styles.table}><thead><tr>{["Run time (UTC)","Reference cutoff (UTC)","Candle open (UTC)","Symbols","Interval","Steps","Propagation","Model","Latency","Result"].map(s=><th key={s}>{s}</th>)}</tr></thead><tbody>
      {history.map(row=><tr key={row.id}><td>{dateText(row.createdAt)}</td><td>{row.input?.asOf != null ? dateText(marketTime(row.input.asOf)) : "Latest at execution"}</td><td>{marketTime(row.asOfTime??row.output?.asOfTime??row.output?.asOf)==null?<span className={styles.missingData}>Unavailable</span>:dateText(marketTime(row.asOfTime??row.output?.asOfTime??row.output?.asOf))}</td><td>{(row.input?.symbols??[]).map(short).join(", ")||"—"}</td><td>{row.input?.interval??row.interval??"—"}</td><td>{row.input?.horizon??row.horizon??"—"}</td><td>{row.input?.includePropagation===true?"Yes":row.input?.includePropagation===false?"No":"—"}</td><td className={styles.mono}>{modelKey(row.model??row.output?.model)}</td><td>{row.latencyMs!=null?`${row.latencyMs} ms`:"—"}</td><td><button className={styles.historyButton} disabled={loading||!Array.isArray(row.output?.predictions)} onClick={()=>openHistory(row)}>View</button></td></tr>)}
      {!history.length&&<tr><td colSpan={10} className={styles.empty}>{historyLoading?"Loading history…":historyError?"History unavailable.":"No saved predictions yet."}</td></tr>}
      </tbody></table></div>
      {cursor&&<button className={styles.historyButton} disabled={historyLoading||loading} onClick={()=>loadHistory(cursor)}>{historyLoading?"Loading…":"Load older predictions"}</button>}
    </div>
  </div>;
}
