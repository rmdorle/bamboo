import { Response, Router } from "express";
import { z } from "zod";
import { authenticate } from "../middleware/authenticate.js";
import {
  AGREEMENT_CLAUSES,
  AgreementError,
  CURRENT_AGREEMENT_VERSION,
  getMemberAgreement,
  recordAgreement,
} from "../services/agreement.service.js";

const router = Router();
router.use(authenticate);

const createSchema = z.object({
  groupId: z.string().uuid(),
  ackNonRefundable: z.literal(true),
  ackNoWithdrawal: z.literal(true),
  ackPayoutOnTurn: z.literal(true),
  agreementVersion: z.string().optional(),
});

function handleError(err: unknown, res: Response): boolean {
  if (err instanceof AgreementError) {
    if (err.code === "group_not_found") {
      res.status(404).json({ error: err.message, code: 404 });
    } else if (err.code === "not_a_member") {
      res.status(403).json({ error: err.message, code: 403 });
    } else {
      res.status(400).json({ error: err.message, code: 400 });
    }
    return true;
  }
  return false;
}

/** Current T&C clauses + version string. Used by the web + mobile UI. */
router.get("/current", (_req, res) => {
  res.json({ data: AGREEMENT_CLAUSES });
});

/** Is the caller already agreed for this group at the current version? */
router.get("/status", async (req, res, next) => {
  try {
    const groupId = z.string().uuid().parse(req.query.groupId);
    const row = await getMemberAgreement(req.user!.id, groupId);
    res.json({
      data: {
        groupId,
        agreementVersion: CURRENT_AGREEMENT_VERSION,
        agreed: !!row,
        agreedAt: row?.agreedAt?.toISOString() ?? null,
      },
    });
  } catch (err) {
    next(err);
  }
});

/** Record an agreement — all three checkboxes must be explicitly true. */
router.post("/", async (req, res, next) => {
  try {
    const body = createSchema.parse(req.body);
    const row = await recordAgreement({
      userId: req.user!.id,
      groupId: body.groupId,
      ackNonRefundable: body.ackNonRefundable,
      ackNoWithdrawal: body.ackNoWithdrawal,
      ackPayoutOnTurn: body.ackPayoutOnTurn,
      agreementVersion: body.agreementVersion ?? CURRENT_AGREEMENT_VERSION,
      ipAddress: (req.headers["x-forwarded-for"]?.toString().split(",")[0] ?? req.ip)?.trim() ?? null,
      userAgent: req.headers["user-agent"] ?? null,
    });
    res.status(201).json({
      data: {
        id: row.id,
        groupId: row.groupId,
        agreementVersion: row.agreementVersion,
        agreedAt: row.agreedAt.toISOString(),
      },
    });
  } catch (err) {
    if (handleError(err, res)) return;
    next(err);
  }
});

export default router;
