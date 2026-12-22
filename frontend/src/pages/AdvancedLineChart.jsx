import { useEffect, useId, useMemo, useRef, useState } from "react";
import styles from "./Insights.module.css";
import { modelLabel, segmentRuns, utc } from "./predictionHistory";

function clamp(n, a, b) {
  return Math.max(a, Math.min(b, n));
}

function fmtPct(x, digits = 1) {
  if (x == null || Number.isNaN(Number(x))) return "—";
  return `${(Number(x) * 100).toFixed(digits)}%`;
}

/**
 * ✅ Professional SVG chart
 * - grid + axes labels
 * - gradient fill under line
 * - hover tooltip (no libs)
 * - responsive width
 */
export default function AdvancedLineChart({
  market,
  symbol,
  points,
  title = "P(up) History",
  height = 250,
  padding = { top: 18, right: 16, bottom: 34, left: 44 },
}) {
  const wrapRef = useRef(null);
  const [w, setW] = useState(900);
  const [index, setIndex] = useState(null);
  const gradient = useId();

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;

    const ro = new ResizeObserver((entries) => {
      const next = Math.max(256, Math.floor(entries[0]?.contentRect?.width || 900));
      setW(next);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const safe = useMemo(() => points.map(p => ({ ...p, t: new Date(p.t) })), [points]);
  const segments = segmentRuns(safe);

  if (!safe.length) return (
    <div ref={wrapRef} className={styles.chartEmpty}>
      {market ? "No comparable closed market snapshots for this selection." : "No saved predictions for this asset."}
    </div>
  );

  const innerW = w - padding.left - padding.right;
  const innerH = height - padding.top - padding.bottom;

  const ys = safe.map((p) => p.y);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const padY = Math.max(0.02, (maxY - minY) * 0.12); // some breathing space
  const y0 = clamp(minY - padY, 0, 1);
  const y1 = clamp(maxY + padY, 0, 1);
  const spanY = y1 - y0 || 1;

  const xs = safe.map((p) => +p.t);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const spanX = maxX - minX || 1;

  const mapX = (t) => minX === maxX ? padding.left + innerW / 2 : padding.left + ((+t - minX) / spanX) * innerW;
  const mapY = (y) => padding.top + (1 - (y - y0) / spanY) * innerH;

  const paths = segments.filter(group => group.length > 1).map(group => {
    const d = group.map((p, i) =>
      `${i === 0 ? "M" : "L"} ${mapX(p.t).toFixed(2)} ${mapY(p.y).toFixed(2)}`
    ).join(" ");
    const base = padding.top + innerH;
    return { d, areaD: `${d} L ${mapX(group.at(-1).t)} ${base} L ${mapX(group[0].t)} ${base} Z` };
  });

  const last = safe[safe.length - 1];
  const first = safe[0];

  // y ticks (0..1 mapped to your range)
  const ticks = 4;
  const yTicks = Array.from({ length: ticks + 1 }, (_, i) => {
    const frac = i / ticks;
    const yVal = y0 + (1 - frac) * spanY;
    const yPos = padding.top + frac * innerH;
    return { yVal, yPos };
  });

  const onMove = (evt) => {
    const svg = evt.currentTarget;
    const r = svg.getBoundingClientRect();
    const px = (evt.clientX - r.left) * w / r.width;

    // clamp within chart area
    const xClamped = clamp(px, padding.left, padding.left + innerW);

    // find nearest point by x
    let bestI = 0;
    let bestD = Infinity;
    for (let i = 0; i < safe.length; i++) {
      const dx = Math.abs(mapX(safe[i].t) - xClamped);
      if (dx < bestD) {
        bestD = dx;
        bestI = i;
      }
    }
    setIndex(bestI);
  };

  const hover = index == null ? null : safe[index];
  const focus = hover ?? last;
  const x = mapX(focus.t);
  const y = mapY(focus.y);
  const { input, model, output } = focus.row;
  const tickLabel = p => {
    const label = utc(+p.t);
    return w < 520 ? label.slice(5,16) : label.slice(0,19);
  };
  const timeLabel = market ? "Market candle open" : "Executed";
  const moveFocus = e => {
    if (!["ArrowLeft","ArrowRight","Escape"].includes(e.key)) return;
    e.preventDefault();
    if (e.key === "Escape") setIndex(null);
    else setIndex(clamp((index ?? safe.length - 1) + (e.key === "ArrowLeft" ? -1 : 1), 0, safe.length - 1));
  };

  return (
    <div ref={wrapRef}>
      <div className={styles.chartHead}>
        <strong>{title}</strong>
        <span className={styles.chartMeta}>
          {safe.length} {market ? "unique market snapshot" : "saved run"}{safe.length === 1 ? "" : "s"} · Latest {fmtPct(last.y, 2)}
        </span>
      </div>
      <div className={styles.chartWrap}>
        <svg
          viewBox={`0 0 ${w} ${height}`} width="100%" height={height}
          role="img" aria-label={title} tabIndex={0}
          onPointerMove={onMove} onPointerDown={onMove}
          onPointerLeave={() => setIndex(null)} onBlur={() => setIndex(null)}
          onFocus={e => { if (e.currentTarget.matches(":focus-visible")) setIndex(current => current ?? safe.length - 1); }} onKeyDown={moveFocus}
        >
          <defs>
            <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#0ecb81" stopOpacity="0.35" />
              <stop offset="100%" stopColor="#0ecb81" stopOpacity="0.02" />
            </linearGradient>
          </defs>
          {/* horizontal grid + labels */}
          {yTicks.map((t, idx) => (
            <g key={idx}>
              <line
                x1={padding.left}
                y1={t.yPos}
                x2={padding.left + innerW}
                y2={t.yPos}
                stroke="currentColor"
                opacity={0.10}
              />
              <text
                x={padding.left - 10}
                y={t.yPos + 3}
                textAnchor="end"
                fontSize="11"
                fill="currentColor"
                opacity="0.6"
              >
                {fmtPct(t.yVal, 0)}
              </text>
            </g>
          ))}

          {/* axis */}
          <line
            x1={padding.left}
            y1={padding.top}
            x2={padding.left}
            y2={padding.top + innerH}
            stroke="currentColor"
            opacity="0.14"
          />
          <line
            x1={padding.left}
            y1={padding.top + innerH}
            x2={padding.left + innerW}
            y2={padding.top + innerH}
            stroke="currentColor"
            opacity="0.14"
          />

          {/* Leave a gap when model settings change. */}
          {paths.map(({d,areaD}, i) => <g key={i}>
            <path d={areaD} fill={`url(#${gradient})`} />
            <path d={d} fill="none" stroke="#0ecb81" strokeWidth="2.4" />
          </g>)}
          {safe.map(p => <circle key={p.row.id} cx={mapX(p.t)} cy={mapY(p.y)}
            r="4" fill="#45dfa5" stroke="#102239" strokeWidth="1.5"/>)}
          <g fontSize="11" fill="currentColor" opacity=".8">
            <text x={padding.left} y={height-9}>{tickLabel(first)}</text>
            {maxX !== minX && <text x={w-padding.right} y={height-9} textAnchor="end">{tickLabel(last)}</text>}
          </g>
          {hover && <g pointerEvents="none">
            <line x1={x} y1={padding.top} x2={x} y2={padding.top+innerH} stroke="currentColor" opacity=".45"/>
            <circle cx={x} cy={y} r="5" fill="white"/>
            <g role="tooltip" transform={`translate(${clamp(x+10,0,w-224)},${y > 100 ? y-85 : y+10})`}>
              <rect width="222" height="70" rx="9" fill="#091320" stroke="#458277"/>
              <g fill="white" fontSize="12">
                <text x="12" y="19">{timeLabel} · UTC</text>
                <text x="12" y="38">{utc(+focus.t)}</text>
                <text x="12" y="57" fontWeight="700">{symbol} · P(up) {fmtPct(focus.y, 3)}</text>
              </g>
            </g>
          </g>}
        </svg>
      </div>
      <dl className={styles.snapshot}>
        <div><dt>Asset · P(up)</dt><dd>{symbol} · {fmtPct(focus.y, 3)}</dd></div>
        <div><dt>Interval · Horizon</dt><dd>{input?.interval ?? "—"} · {input?.horizon ?? "—"} steps</dd></div>
        <div><dt>Model · Version</dt><dd>{modelLabel(model ?? output.model)}</dd></div>
        <div><dt>Executed · UTC</dt><dd>{utc(focus.run)}</dd></div>
        <div><dt>Reference cutoff · UTC</dt><dd>{input?.asOf != null ? utc(focus.cutoff) : "Latest at execution"}</dd></div>
        <div><dt>Candle open · UTC</dt><dd>{utc(focus.candle)}</dd></div>
      </dl>
      <p className={styles.analyticsHint}>
        {input?.symbols?.join(", ")} · Propagation {input?.includePropagation == null ? "unknown" : input.includePropagation ? "on" : "off"}
        {output.debugUsed && " · Debug inputs"}
      </p>
    </div>
  );
}
