// Form values, execution payloads and receipts stay decimal text.
export function scaled(value, places) {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(value).trim());
  if (!match || match[2].length > 40 || (match[3] || "").length > places) return null;
  const n = BigInt(match[2] + (match[3] || "").padEnd(places, "0"));
  return match[1] ? -n : n;
}

export function fixed(n, places) {
  const raw = (n < 0n ? -n : n).toString().padStart(places + 1, "0");
  return (n < 0n ? "-" : "") + raw.slice(0,-places) + "." + raw.slice(-places);
}

export const decimalText = value => String(value).replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
export const fmtQty = value => value == null ? "—" : decimalText(value);
export const fmtPrice = value => value == null ? "—" : decimalText(value);

export function orderAmount(value, places) {
  const n = scaled(value, places);
  if (n === null || n <= 0n) throw new Error(`Enter a positive amount with up to ${places} decimals.`);
  return decimalText(fixed(n, places));
}

export function estimate(qty, price) {
  const q = scaled(qty,10), p = scaled(price,8);
  return q > 0n && p > 0n ? fixed((q * p + 5n * 10n ** 15n) / 10n ** 16n, 2) : "0.00";
}

export function maximum(side, available, price) {
  if (side === "SELL") {
    const units = scaled(available,18);
    return units > 0n ? decimalText(fixed(units / 100000000n,10)) : "";
  }
  const cents = scaled(available,2), px = scaled(price,8);
  // Preserve the existing 1% cash buffer. Round down to the allowed quantity.
  return cents > 0n && px > 0n ? decimalText(fixed(cents * 99n * 10n ** 14n / px,10)) : "";
}
