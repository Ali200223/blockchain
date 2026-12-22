// Keep the decimal text intact through submission, including near the SQL limit.
export function walletCents(value) {
  const match = /^(-?)([0-9]{1,16})(?:[.]([0-9]{1,2}))?$/.exec(String(value).trim());
  if (!match) return null;
  const cents = BigInt(match[2]) * 100n + BigInt((match[3] || "").padEnd(2, "0"));
  return match[1] ? -cents : cents;
}

const whole = new Intl.NumberFormat("en-US");

export function formatCurrency(value) {
  const cents = walletCents(value);
  if (cents === null) return "—";
  const abs = cents < 0n ? -cents : cents;
  return (cents < 0n ? "-$" : "$") + whole.format(abs / 100n) + "." +
    String(abs % 100n).padStart(2, "0");
}
