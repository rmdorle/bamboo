import { Response, Router } from "express";
import { z } from "zod";
import { authenticate } from "../middleware/authenticate.js";
import { requireKycApproved } from "../middleware/requireKyc.js";
import { CollectionUnavailable } from "../services/collectionProvider.service.js";
import { PaymentStubForbidden } from "../lib/paymentConfig.js";
import { MtnApiError } from "../services/mtn.service.js";
import {
  PaymentRequestError,
  ProviderUnavailable,
  initiateLonestar,
  initiateOrangeMoney,
  pollPaymentStatus,
} from "../services/payment.service.js";

const router = Router();
router.use(authenticate);

const initiateSchema = z.object({
  roundId: z.string().uuid(),
  paymentMethod: z.enum(["orange", "lonestar"]),
  amount: z.number().positive(),
});

const statusParamsSchema = z.object({
  transactionRef: z.string().min(1),
});

const statusQuerySchema = z.object({
  provider: z.enum(["orange", "lonestar"]),
});

function handleServiceError(err: unknown, res: Response): boolean {
  if (err instanceof ProviderUnavailable || err instanceof CollectionUnavailable) {
    res.status(503).json({
      error: err.message,
      code: 503,
      provider: err instanceof ProviderUnavailable ? err.provider : err.method,
    });
    return true;
  }
  if (err instanceof PaymentStubForbidden || err instanceof MtnApiError) {
    // Provider down or misconfigured during a status check.
    res.status(503).json({ error: "Payment provider is unavailable, try again shortly", code: 503 });
    return true;
  }
  if (err instanceof PaymentRequestError) {
    res.status(err.statusCode).json({ error: err.message, code: err.statusCode });
    return true;
  }
  const message = (err as Error).message ?? "Unexpected error";
  const lower = message.toLowerCase();
  if (lower.includes("not found")) {
    res.status(404).json({ error: message, code: 404 });
    return true;
  }
  if (lower.includes("not an active") || lower.includes("completed") || lower.includes("not active")) {
    res.status(409).json({ error: message, code: 409 });
    return true;
  }
  return false;
}

router.post("/initiate", requireKycApproved, async (req, res, next) => {
  try {
    const { roundId, paymentMethod, amount } = initiateSchema.parse(req.body);
    const ctx = { roundId, contributorId: req.user!.id, amount };
    const result =
      paymentMethod === "orange"
        ? await initiateOrangeMoney(ctx)
        : await initiateLonestar(ctx);
    res.status(201).json({ data: result });
  } catch (err) {
    if (handleServiceError(err, res)) return;
    next(err);
  }
});

router.get("/:transactionRef/status", async (req, res, next) => {
  try {
    const { transactionRef } = statusParamsSchema.parse(req.params);
    const { provider } = statusQuerySchema.parse(req.query);
    const result = await pollPaymentStatus(transactionRef, provider, req.user!.id);
    res.json({ data: result });
  } catch (err) {
    if (handleServiceError(err, res)) return;
    next(err);
  }
});

export default router;
