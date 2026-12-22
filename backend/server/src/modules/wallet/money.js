// MySQL DECIMAL(18,2) stores up to 16 whole digits and two fractional digits.
// Keep strings for SQL and JSON, and use signed BigInt minor units for arithmetic.
const MAX_CENTS = 999999999999999999n;

function parseCents(value) {
  // At 2^46 adjacent JS numbers can be more than one cent apart.
  if (typeof value !== "string" && typeof value !== "number") return null;
  if (typeof value === "number" && (!Number.isFinite(value) || Math.abs(value) >= 2 ** 46)) return null;
  const match = /^(-?)([0-9]{1,16})(?:[.]([0-9]{1,2}))?$/.exec(String(value).trim());
  if (!match) return null;
  const units = BigInt(match[2]) * 100n + BigInt((match[3] || "").padEnd(2, "0"));
  return match[1] ? -units : units;
}

function formatCents(cents) {
  const magnitude = cents < 0n ? -cents : cents;
  return (cents < 0n ? "-" : "") + String(magnitude / 100n) + "." +
    String(magnitude % 100n).padStart(2, "0");
}

module.exports = { MAX_CENTS, parseCents, formatCents };
