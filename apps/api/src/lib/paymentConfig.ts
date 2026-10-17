// Payment provider configuration, rail routing, and the production stub guard.
//
// Every provider client in this codebase has a "not configured" fallback that
// fabricates a successful response so the full flow runs locally. Those
// fallbacks must never run in production: a fabricated "SUCCESSFUL" on a
// payout or a fake KYC identity is worse than an outage. Each fallback calls
// assertStubAllowed() first, which throws in production, and the API refuses
// to boot in production unless every configured rail has its credentials.
//
// Rails. Each operator's money moves over one rail:
//   "mtn"  — MTN MoMo API, direct (MTN / Lonestar only)
//   "tola" — Tola Wallet aggregator (Orange and/or MTN, via Bamboo's paybills)
//   "mock" — local mocks/stubs, development only
// PAYMENT_RAIL_ORANGE / PAYMENT_RAIL_MTN pick the rail. Defaults: Orange goes
// over Tola when Tola is configured; MTN goes direct.

export type Operator = "orange" | "mtn";
export type Rail = "mtn" | "tola" | "mock";

export function isProduction(): boolean {
  return process.env.NODE_ENV === "production";
}

export class PaymentStubForbidden extends Error {
  statusCode = 503 as const;
  constructor(public readonly operation: string) {
    super(
      `${operation}: provider credentials are not configured, and stubs are disabled in production`,
    );
    this.name = "PaymentStubForbidden";
  }
}

/** Call at the top of every stub branch. Throws in production. */
export function assertStubAllowed(operation: string): void {
  if (isProduction()) {
    console.error(`[payments] FATAL: stub reached in production: ${operation}`);
    throw new PaymentStubForbidden(operation);
  }
}

// ─── MTN MoMo (direct) ───────────────────────────────────────────────────────

// MTN MoMo issues a separate subscription key and API user per product.
// The product-specific variables win; the shared ones are the fallback so
// existing single-key setups keep working.
export interface MomoProductCredentials {
  subscriptionKey: string;
  apiUserId: string;
  apiKey: string;
}

export function momoCredentials(product: "collection" | "disbursement"): MomoProductCredentials {
  const prefix = product === "collection" ? "MTN_COLLECTION" : "MTN_DISBURSEMENT";
  // || not ??: an empty variable (common in compose files) means "unset".
  return {
    subscriptionKey: process.env[`${prefix}_SUBSCRIPTION_KEY`] || process.env.MTN_SUBSCRIPTION_KEY || "",
    apiUserId:       process.env[`${prefix}_API_USER_ID`]      || process.env.MTN_API_USER_ID      || "",
    apiKey:          process.env[`${prefix}_API_KEY`]          || process.env.MTN_API_KEY          || "",
  };
}

export function isMomoProductConfigured(product: "collection" | "disbursement"): boolean {
  const c = momoCredentials(product);
  return !!(c.subscriptionKey && c.apiUserId && c.apiKey);
}

/** URL MTN posts callbacks to. Optional: the reconciliation job polls anyway. */
export function mtnCallbackUrl(): string | undefined {
  return process.env.MTN_CALLBACK_URL || undefined;
}

// ─── Tola Wallet ─────────────────────────────────────────────────────────────

export interface TolaConfig {
  /** Relay URL issued at onboarding, e.g. https://<host>/walletapi/<relay>. */
  baseUrl: string;
  username: string;
  password: string;
  /** Optional pre-shared HMAC key (API-Timestamp / API-Signature headers). */
  hmacKey: string;
  /** COUNTRY.OPERATOR channel names; confirm the exact values with Tola. */
  channels: Record<Operator, string>;
}

export function tolaConfig(): TolaConfig {
  return {
    baseUrl:  (process.env.TOLA_BASE_URL || "").replace(/\/+$/, ""),
    username: process.env.TOLA_USERNAME || "",
    password: process.env.TOLA_PASSWORD || "",
    hmacKey:  process.env.TOLA_HMAC_KEY || "",
    channels: {
      orange: process.env.TOLA_CHANNEL_ORANGE || "LIBERIA.ORANGE",
      mtn:    process.env.TOLA_CHANNEL_MTN    || "LIBERIA.MTN",
    },
  };
}

export function isTolaConfigured(): boolean {
  const c = tolaConfig();
  return !!(c.baseUrl && c.username && c.password);
}

// ─── Rail routing ────────────────────────────────────────────────────────────

function explicitRail(operator: Operator): Rail | undefined {
  const raw = (operator === "orange" ? process.env.PAYMENT_RAIL_ORANGE : process.env.PAYMENT_RAIL_MTN) || "";
  const v = raw.trim().toLowerCase();
  if (!v) return undefined;
  if (v === "tola" || v === "mock" || (v === "mtn" && operator === "mtn")) return v;
  throw new Error(`PAYMENT_RAIL_${operator.toUpperCase()}="${raw}" is not a valid rail for ${operator}`);
}

/**
 * The rail an operator's new transactions use, or null when the operator is
 * unavailable (production without a working rail). Existing rows keep the
 * rail they were sent on; see railOf().
 */
export function railFor(operator: Operator): Rail | null {
  const chosen = explicitRail(operator);
  if (chosen === "mock") return isProduction() ? null : "mock";
  if (chosen === "tola") return isTolaConfigured() || !isProduction() ? "tola" : null;
  if (chosen === "mtn") return "mtn";

  if (operator === "orange") {
    if (isTolaConfigured()) return "tola";
    return isProduction() ? null : "mock";
  }
  return "mtn";
}

/** Rail of a stored row. Rows written before rails existed default by operator. */
export function railOf(stored: string | null | undefined, operator: Operator): Rail {
  if (stored === "mtn" || stored === "tola" || stored === "mock") return stored;
  return operator === "mtn" ? "mtn" : "mock";
}

/** Bamboo's merchant number per operator, shown to members who pay from the operator menu. */
export function paybillNumber(operator: Operator): string | undefined {
  return (operator === "orange" ? process.env.PAYBILL_NUMBER_ORANGE : process.env.PAYBILL_NUMBER_MTN) || undefined;
}

// ─── Boot check ──────────────────────────────────────────────────────────────

/**
 * In production, a rail without credentials stops the process instead of
 * letting the first real payment discover it.
 */
export function assertPaymentConfig(): void {
  // Validate PAYMENT_RAIL_* values everywhere, not just in production.
  const orange = railFor("orange");
  const mtn = railFor("mtn");

  if (!isProduction()) {
    if (mtn === "mtn" && (!isMomoProductConfigured("collection") || !isMomoProductConfigured("disbursement"))) {
      console.warn("[payments] MTN MoMo not configured: using stubs (development only)");
    }
    if ((orange === "tola" || mtn === "tola") && !isTolaConfigured()) {
      console.warn("[payments] Tola not configured: Tola rail uses stubs (development only)");
    }
    return;
  }

  const missing: string[] = [];
  if (mtn === "mtn") {
    for (const product of ["collection", "disbursement"] as const) {
      if (!isMomoProductConfigured(product)) {
        missing.push(`MTN ${product} credentials (MTN_${product.toUpperCase()}_SUBSCRIPTION_KEY/_API_USER_ID/_API_KEY or the shared MTN_* values)`);
      }
    }
    if (!process.env.MTN_TARGET_ENV) missing.push("MTN_TARGET_ENV");
    if (!process.env.MTN_BASE_URL) missing.push("MTN_BASE_URL");
  }
  if (mtn === null) {
    missing.push("a working MTN rail (PAYMENT_RAIL_MTN=tola needs TOLA_BASE_URL/TOLA_USERNAME/TOLA_PASSWORD)");
  }

  if (missing.length > 0) {
    throw new Error(`[payments] Refusing to start in production. Missing: ${missing.join("; ")}`);
  }

  if (mtn === "mtn" && !mtnCallbackUrl()) {
    console.warn("[payments] MTN_CALLBACK_URL not set: MTN outcomes arrive only via the reconciliation poll");
  }
  if (orange === null) {
    console.error("[payments] Orange Money has no rail (set TOLA_* credentials): Orange collections and payouts will be refused");
  }
  console.log(`[payments] Rails: orange=${orange ?? "unavailable"} mtn=${mtn}`);
}
