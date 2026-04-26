export type Currency = "USD" | "LRD";

export const DEFAULT_USD_TO_LRD = 194.5;

/**
 * Primary display format: LRD headline, USD secondary.
 * Covers both native-LRD and native-USD amounts — always renders
 * the LRD equivalent first per CBL display rules.
 *
 * Non-LRD/USD currencies (e.g. legacy mock data) fall back to plain native display.
 */
export function formatDual(
  amount: number | string,
  nativeCurrency: string,
  usdToLrd: number,
): string {
  const n = typeof amount === "string" ? Number(amount) : amount;
  if (!Number.isFinite(n)) return String(amount);

  if (nativeCurrency !== "LRD" && nativeCurrency !== "USD") {
    return `${nativeCurrency} ${n.toLocaleString("en-US")}`;
  }

  const lrd = nativeCurrency === "LRD" ? n : n * usdToLrd;
  const usd = nativeCurrency === "USD" ? n : n / usdToLrd;

  const lrdFmt = Math.round(lrd).toLocaleString("en-US");
  const usdFmt = usd.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  return `LRD ${lrdFmt} ($${usdFmt} USD)`;
}

/** Single-currency compact label — used for inputs and button text. */
export function formatNative(amount: number | string, currency: string): string {
  const n = typeof amount === "string" ? Number(amount) : amount;
  if (!Number.isFinite(n)) return String(amount);
  if (currency === "LRD") {
    return `LRD ${Math.round(n).toLocaleString("en-US")}`;
  }
  if (currency === "USD") {
    return `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USD`;
  }
  return `${currency} ${n.toLocaleString("en-US")}`;
}
