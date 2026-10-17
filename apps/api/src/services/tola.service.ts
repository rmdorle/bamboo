// Tola Wallet API client (https://www.tolamobile.io).
//
// Tola is an aggregator: it connects to the operators (Orange, MTN) but holds
// no money. Charges pull from the member's wallet into Bamboo's paybill;
// disbursements pay out of Bamboo's paybill.
//
// Contract notes that shape the rest of the integration:
//   - POST /transaction only says "accepted". The outcome arrives later as an
//     event on GET /events (long-poll stream), matched by our reference
//     (customerreference). There is NO per-transaction status lookup.
//   - sourcereference: ours, max 32 chars, deduplicated for 48h.
//   - POST /transactionRefCheck answers "was this reference created?" for
//     48h. A "no" BURNS the reference for 48h, so a retry needs a new one.
//   - Amounts are integer minor units ("centile").

import crypto from "crypto";
import { tolaConfig, type Operator } from "../lib/paymentConfig.js";

const REQUEST_TIMEOUT_MS = 30_000;

export type TolaTransactionType = "charge" | "disbursement";

export type TolaCreateResult =
  /** Tola created the transaction. `duplicate` = it already existed. */
  | { kind: "accepted"; reference: string | null; paymentUrl?: string; duplicate?: boolean }
  /** Definitely not created, and retrying the same request won't help. */
  | { kind: "rejected"; code: number; message: string }
  /** Definitely not created; the rail is down or throttled. Try later. */
  | { kind: "unavailable"; code: number | null; message: string };

/** No reliable answer: the transaction may or may not exist. Use transactionRefCheck. */
export class TolaUncertain extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TolaUncertain";
  }
}

export class TolaApiError extends Error {
  constructor(message: string, public readonly statusCode: number | null, public readonly code?: number) {
    super(message);
    this.name = "TolaApiError";
  }
}

/** Create Transaction error codes that mean "not created, try again later". */
const UNAVAILABLE_CODES = new Set([28, 29, 33, 100]);

/** Our reference: 32 hex chars (a UUID without dashes), within Tola's limit. */
export function newTolaReference(): string {
  return crypto.randomUUID().replace(/-/g, "");
}

export function toMinorUnits(amount: number): number {
  return Math.round(amount * 100);
}

export function signTola(key: string, timestamp: string, body: string): string {
  return crypto.createHmac("sha256", key).update(`${timestamp}:${body}`).digest("hex");
}

async function tolaFetch(
  method: "GET" | "POST",
  path: string,
  body?: unknown,
  timeoutMs = REQUEST_TIMEOUT_MS,
): Promise<Response> {
  const cfg = tolaConfig();
  const payload = body === undefined ? "" : JSON.stringify(body);
  const headers: Record<string, string> = {
    Authorization: `Basic ${Buffer.from(`${cfg.username}:${cfg.password}`).toString("base64")}`,
    Accept: "application/json",
  };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (cfg.hmacKey) {
    const ts = String(Math.floor(Date.now() / 1000));
    headers["API-Timestamp"] = ts;
    headers["API-Signature"] = signTola(cfg.hmacKey, ts, payload);
  }
  return fetch(`${cfg.baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : payload,
    signal: AbortSignal.timeout(timeoutMs),
  });
}

export async function createTolaTransaction(input: {
  type: TolaTransactionType;
  operator: Operator;
  msisdn: string;
  amountMinor: number;
  currency: "USD" | "LRD";
  sourceReference: string;
}): Promise<TolaCreateResult> {
  if (input.sourceReference.length > 32) {
    throw new Error(`Tola sourcereference exceeds 32 chars: ${input.sourceReference}`);
  }
  const body = {
    msisdn: input.msisdn,
    type: input.type,
    channel: tolaConfig().channels[input.operator],
    currency: input.currency,
    amount: input.amountMinor,
    sourcereference: input.sourceReference,
  };

  let res: Response;
  try {
    res = await tolaFetch("POST", "/transaction", body);
  } catch (err) {
    // Timeout or network failure: Tola may have created it.
    throw new TolaUncertain(`Tola POST /transaction: ${(err as Error).message}`);
  }

  // Documented "not processed" statuses. Anything else non-200 is undocumented:
  // the docs say to assume the transaction may exist.
  if (res.status === 401 || res.status === 403 || res.status === 429 || res.status === 503) {
    return { kind: "unavailable", code: null, message: `Tola HTTP ${res.status}` };
  }
  if (res.status === 400) {
    const err = await safeJson(res);
    return {
      kind: "rejected",
      code: err?.error?.code ?? 0,
      message: err?.error?.message ?? "Tola rejected the request (HTTP 400)",
    };
  }
  if (res.status !== 200) {
    throw new TolaUncertain(`Tola POST /transaction: undocumented HTTP ${res.status}`);
  }

  const json = await safeJson(res);
  if (!json) throw new TolaUncertain("Tola POST /transaction: unreadable response body");
  if (json.success === true) {
    return { kind: "accepted", reference: json.reference ?? null, paymentUrl: json.payment_url };
  }
  const code = Number(json.error?.code ?? 0);
  const message = String(json.error?.message ?? "Tola error");
  if (code === 22) return { kind: "accepted", reference: null, duplicate: true };
  if (UNAVAILABLE_CODES.has(code)) return { kind: "unavailable", code, message };
  return { kind: "rejected", code, message };
}

/**
 * Did Tola create a transaction for this reference in the last 48h?
 * WARNING: a "not found" answer burns the reference for 48h.
 */
export async function tolaRefCheck(sourceReference: string): Promise<{ found: boolean; reference: string | null }> {
  const res = await tolaFetch("POST", "/transactionRefCheck", { sourcereference: sourceReference });
  if (res.status !== 200) throw new TolaApiError(`Tola transactionRefCheck: HTTP ${res.status}`, res.status);
  const json = await safeJson(res);
  if (!json?.success) {
    throw new TolaApiError(
      `Tola transactionRefCheck: ${json?.error?.message ?? "error"}`,
      200,
      json?.error?.code,
    );
  }
  return { found: !!json.reference, reference: json.reference ?? null };
}

export interface TolaEventEnvelope {
  metadata: { event_id: string; webhook_delivered?: boolean; payload_format: "mobile-money" | "checkout" | string };
  payload: Record<string, unknown>;
}

export interface TolaEventsPage {
  events: TolaEventEnvelope[];
  lastEvent: string;
}

/** Thrown when the stored cursor is older than Tola's 30-day retention. */
export class TolaCursorLost extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TolaCursorLost";
  }
}

/** One long-poll on the events stream. Only one caller may poll at a time. */
export async function fetchTolaEvents(lastEvent: string, longPollSeconds = 20): Promise<TolaEventsPage> {
  const qs = new URLSearchParams({ last_event: lastEvent, long_poll: String(longPollSeconds) });
  const res = await tolaFetch("GET", `/events?${qs.toString()}`, undefined, (longPollSeconds + 15) * 1000);
  if (res.status !== 200) throw new TolaApiError(`Tola GET /events: HTTP ${res.status}`, res.status);
  const json = await safeJson(res);
  if (!json?.success) {
    const message = String(json?.error?.message ?? "error");
    if (lastEvent && /locate specified last event/i.test(message)) throw new TolaCursorLost(message);
    throw new TolaApiError(`Tola GET /events: ${message}`, 200, json?.error?.code);
  }
  return {
    events: Array.isArray(json.events) ? (json.events as TolaEventEnvelope[]) : [],
    lastEvent: typeof json.last_event === "string" && json.last_event ? json.last_event : lastEvent,
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function safeJson(res: Response): Promise<any | null> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}
