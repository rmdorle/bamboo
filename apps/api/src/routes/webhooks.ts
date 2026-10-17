import { Router, Request, Response, NextFunction, raw } from "express";
import crypto from "crypto";
import { z } from "zod";
import { processWebhookPayment, WebhookProvider } from "../services/webhook.service.js";
import { reconcileByProviderReference } from "../services/reconciliation.service.js";

const router = Router();

/**
 * Webhooks must see the raw request bytes (HMAC is computed over the exact
 * payload the provider sent). Global express.json() is NOT applied to this
 * sub-router; we attach a raw parser instead and JSON.parse inside the
 * handler after signature verification succeeds.
 */
const rawJson = raw({ type: "*/*", limit: "256kb" });

const MTN_SECRET = process.env.MTN_WEBHOOK_SECRET ?? "";
const ORANGE_TOKEN = process.env.ORANGE_WEBHOOK_TOKEN ?? "";

// ---- Signature verification ------------------------------------------------

function timingSafeEqualStr(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

/**
 * MTN Mobile Money: hex-encoded HMAC-SHA256 of the raw body, keyed with a
 * pre-shared secret, delivered in `X-Callback-Signature`.
 */
function verifyMtnSignature(rawBody: Buffer, headerSig: string | undefined): boolean {
  if (!MTN_SECRET || !headerSig) return false;
  const expected = crypto.createHmac("sha256", MTN_SECRET).update(rawBody).digest("hex");
  const provided = headerSig.startsWith("sha256=") ? headerSig.slice(7) : headerSig;
  return timingSafeEqualStr(expected, provided);
}

/**
 * Orange Money Liberia: shared bearer token in `Authorization: Bearer <token>`.
 */
function verifyOrangeToken(headerAuth: string | undefined): boolean {
  if (!ORANGE_TOKEN || !headerAuth) return false;
  if (!headerAuth.toLowerCase().startsWith("bearer ")) return false;
  const provided = headerAuth.slice(7).trim();
  return timingSafeEqualStr(ORANGE_TOKEN, provided);
}

// ---- Payload schemas -------------------------------------------------------

const mtnPayloadSchema = z.object({
  referenceId: z.string().min(1),
  status: z.string(),
  payer: z.object({
    partyIdType: z.string().optional(),
    partyId: z.string(),
  }),
  amount: z.union([z.string(), z.number()]),
  currency: z.enum(["USD", "LRD"]).default("USD"),
  financialTransactionId: z.string().optional(),
  createdAt: z.string().optional(),
});

const orangePayloadSchema = z.object({
  transactionId: z.string().min(1),
  status: z.string(),
  customerMsisdn: z.string(),
  amount: z.union([z.string(), z.number()]),
  currency: z.enum(["USD", "LRD"]).default("USD"),
  timestamp: z.string().optional(),
});

// ---- Phone normalization ---------------------------------------------------

function toE164Liberia(msisdn: string): string {
  const digits = msisdn.replace(/\D/g, "");
  if (digits.startsWith("231")) return `+${digits}`;
  if (digits.startsWith("0")) return `+231${digits.slice(1)}`;
  if (digits.length >= 7 && !digits.startsWith("+")) return `+231${digits}`;
  return `+${digits}`;
}

function toPositiveNumber(v: string | number): number {
  const n = typeof v === "string" ? Number(v) : v;
  if (!Number.isFinite(n) || n <= 0) throw new Error("amount_invalid");
  return n;
}

// ---- Response mapping ------------------------------------------------------

function respondForOutcome(res: Response, outcome: Awaited<ReturnType<typeof processWebhookPayment>>) {
  switch (outcome.status) {
    case "confirmed":
      return res.status(200).json({
        status: "ok",
        contributionId: outcome.contributionId,
        allPaid: outcome.allPaid,
      });
    case "already_confirmed":
      // 200 + idempotent body so the provider stops retrying.
      return res.status(200).json({
        status: "duplicate",
        contributionId: outcome.contributionId,
      });
    case "agreement_required":
      // 402 Payment Required — semantically correct and distinct from a
      // 409 so the provider's retry behavior and our dashboards both treat
      // it as "we will not accept this payment until the user agrees".
      return res.status(402).json({
        status: "agreement_required",
        groupId: outcome.groupId,
        agreementVersion: outcome.agreementVersion,
        agreementUrl: outcome.agreementUrl,
        message:
          "Payment rejected: member has not acknowledged the Circle agreement. " +
          "We will SMS the member an agreement link.",
      });
    case "amount_mismatch":
      return res.status(409).json({
        status: "amount_mismatch",
        expected: outcome.expected,
        received: outcome.received,
      });
    case "no_active_round":
      return res.status(409).json({ status: "no_active_round" });
    case "not_a_member":
      return res.status(409).json({ status: "not_a_member" });
    case "user_not_found":
      return res.status(404).json({ status: "user_not_found" });
  }
}

// ---- Shared handler --------------------------------------------------------

async function handleWebhook(
  provider: WebhookProvider,
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const rawBody = req.body as Buffer;
    if (!Buffer.isBuffer(rawBody) || rawBody.length === 0) {
      return res.status(400).json({ status: "empty_body" });
    }

    // 1. Signature / token validation
    const valid =
      provider === "mtn"
        ? verifyMtnSignature(rawBody, req.header("x-callback-signature"))
        : verifyOrangeToken(req.header("authorization"));
    if (!valid) {
      return res.status(401).json({ status: "invalid_signature" });
    }

    let payload: unknown;
    try {
      payload = JSON.parse(rawBody.toString("utf8"));
    } catch {
      return res.status(400).json({ status: "invalid_json" });
    }

    // 2. Parse + extract sender phone + amount
    let senderPhone: string;
    let amount: number;
    let currency: "USD" | "LRD";
    let transactionRef: string;
    let receivedAt: Date;
    let providerStatus: string;

    if (provider === "mtn") {
      const parsed = mtnPayloadSchema.safeParse(payload);
      if (!parsed.success) {
        return res.status(400).json({ status: "invalid_payload", issues: parsed.error.issues });
      }
      const p = parsed.data;
      senderPhone = toE164Liberia(p.payer.partyId);
      amount = toPositiveNumber(p.amount);
      currency = p.currency;
      transactionRef = p.financialTransactionId ?? p.referenceId;
      receivedAt = p.createdAt ? new Date(p.createdAt) : new Date();
      providerStatus = p.status;
    } else {
      const parsed = orangePayloadSchema.safeParse(payload);
      if (!parsed.success) {
        return res.status(400).json({ status: "invalid_payload", issues: parsed.error.issues });
      }
      const p = parsed.data;
      senderPhone = toE164Liberia(p.customerMsisdn);
      amount = toPositiveNumber(p.amount);
      currency = p.currency;
      transactionRef = p.transactionId;
      receivedAt = p.timestamp ? new Date(p.timestamp) : new Date();
      providerStatus = p.status;
    }

    // Only act on terminal success notifications. Pending/failed callbacks ack-and-ignore.
    const successValues = new Set(["SUCCESSFUL", "SUCCESS", "COMPLETED", "PAID", "CONFIRMED"]);
    if (!successValues.has(providerStatus.toUpperCase())) {
      return res.status(200).json({ status: "ignored", providerStatus });
    }

    // 3–8: run the full pipeline + audit every step
    const outcome = await processWebhookPayment({
      provider,
      senderPhone,
      amount,
      currency,
      transactionRef,
      receivedAt,
    });

    return respondForOutcome(res, outcome);
  } catch (err) {
    next(err);
  }
}

// ---- MTN MoMo API callbacks ------------------------------------------------

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Callbacks for requesttopay and disbursement transfers (the X-Callback-Url we
 * send). MTN does not sign these, so the body is never trusted: it only names
 * a reference (externalId is set to our reference), and the outcome comes from
 * MTN's authenticated status API. Unknown references are ignored. Always 200,
 * so a forged callback learns nothing and MTN stops retrying.
 */
async function handleMtnCallback(req: Request, res: Response) {
  let ref: string | undefined;
  try {
    const body = JSON.parse((req.body as Buffer).toString("utf8")) as Record<string, unknown>;
    const candidate = body.externalId ?? body.referenceId;
    if (typeof candidate === "string") ref = candidate;
  } catch {
    // empty or non-JSON body: fall back to the header
  }
  ref = ref ?? req.header("x-reference-id") ?? undefined;

  if (ref && UUID_RE.test(ref)) {
    try {
      await reconcileByProviderReference(ref);
    } catch (err) {
      // The reconciliation job will pick it up.
      console.error("[webhook.mtn.callback] Lookup failed:", (err as Error).message);
    }
  }
  res.status(200).json({ status: "received" });
}

// ---- Routes ----------------------------------------------------------------

router.post("/mtn/callback", rawJson, (req, res) => handleMtnCallback(req, res));
router.put("/mtn/callback", rawJson, (req, res) => handleMtnCallback(req, res));

router.post("/mtn", rawJson, (req, res, next) => handleWebhook("mtn", req, res, next));
router.post("/orange", rawJson, (req, res, next) => handleWebhook("orange", req, res, next));

// Health probe the providers can ping during integration setup.
router.get("/", (_req, res) => {
  res.json({
    status: "ok",
    endpoints: [
      "POST /api/v1/webhooks/mtn",
      "POST|PUT /api/v1/webhooks/mtn/callback",
      "POST /api/v1/webhooks/orange",
    ],
  });
});

export default router;
