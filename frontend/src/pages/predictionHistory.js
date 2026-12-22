// Both charts use saved scores. Only the time axis and comparison rules differ.
export function epoch(value) {
  if (value == null || value === "") return null;
  if (!["string", "number"].includes(typeof value)) return null;
  const n = /^\d+$/.test(String(value)) ? Number(value) : Date.parse(value);
  return Number.isSafeInteger(n) && n >= 1e12 && n <= 8640000000000000 ? n : null;
}

export function utc(value) {
  const ms = epoch(value);
  return ms == null ? "—" : new Date(ms).toISOString().replace("T", " ").replace(".000Z", "Z");
}

export function candleOpen(row) {
  return epoch(row.output?.asOfTime ?? row.output?.asOf ?? row.asOfTime);
}

export function modelLabel(model) {
  return model?.name && model?.version ? model.name + "@" + model.version : "Unknown model";
}

// An injected debug payload has no durable fingerprint. Never join these runs
// (or older incomplete records) into an analytical series.
export function comparisonKey(row) {
  const { input, output } = row;
  const model = row.model ?? output?.model;
  if (!input || !output || !model?.name || !model.version ||
      !Array.isArray(input.symbols) || !input.symbols.length ||
      !input.interval || !Number.isInteger(input.horizon) || input.horizon < 1 ||
      typeof input.includePropagation !== "boolean" ||
      input.debugRequested !== false || output.debugUsed !== false ||
      (output.interval != null && output.interval !== input.interval) ||
      (output.horizon != null && output.horizon !== input.horizon) ||
      (output.model && modelLabel(output.model) !== modelLabel(model))) return null;
  return JSON.stringify([model.name, model.version, input.interval, input.horizon,
    input.includePropagation, [...input.symbols].sort()]);
}

export function historyPoints(history, symbol, reference, market) {
  const key = reference && comparisonKey(reference);
  if (market && !key) return [];
  const points = [];
  for (const row of history) {
    const run = epoch(row.createdAt);
    const candle = candleOpen(row);
    if (!Array.isArray(row.output?.predictions)) continue;
    const y = row.output.predictions.find(p => p?.symbol === symbol)?.p_up;
    if (run == null || !Number.isFinite(y) || y < 0 || y > 1) continue;
    const series = comparisonKey(row);
    const cutoff = epoch(row.input?.asOf);
    if (market) {
      const span = { "1h": 3600000, "1d": 86400000 }[row.input?.interval];
      if (series !== key || !span || candle == null || candle % span !== 0 ||
          (row.input.asOf != null && cutoff == null) ||
          candle + span - 1 > run || (cutoff != null && (Math.floor((cutoff + 1) / span) - 1) * span !== candle)) continue;
    }
    points.push({ t: market ? candle : run, y, run, candle, cutoff, series, row });
  }
  points.sort((a,b) => a.run - b.run || String(a.row.id).localeCompare(String(b.row.id)));
  if (!market) return points.slice(-60);
  // One observation per market opening, with the most recent saved run winning.
  const latest = new Map(points.map(point => [point.candle, point]));
  return [...latest.values()].sort((a,b) => a.t - b.t).slice(-60);
}

export function segmentRuns(points) {
  const segments = [];
  for (const point of points) {
    if (!point.series || segments.at(-1)?.[0].series !== point.series) segments.push([]);
    segments.at(-1).push(point);
  }
  return segments;
}
