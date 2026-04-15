import { prisma } from "../lib/prisma.js";
import { runMissedPaymentAlerts } from "../services/missedPayment.service.js";

/**
 * Runs as "system" — we pick any existing user as the actor or use a
 * deterministic system UUID. For Phase 1 we log audit rows under the
 * first admin of each affected group when called interactively, but the
 * cron job uses a synthetic actor: the alert service writes one AuditLog
 * per alert anyway.
 */
const SYSTEM_ACTOR_PLACEHOLDER = "00000000-0000-0000-0000-000000000000";

export async function runMissedPaymentsJob(): Promise<void> {
  // Pick a real user id to satisfy AuditLog.actorId FK — the first user we find.
  const systemUser = await prisma.user.findFirst({ orderBy: { createdAt: "asc" } });
  const actorId = systemUser?.id ?? SYSTEM_ACTOR_PLACEHOLDER;
  try {
    await runMissedPaymentAlerts(actorId);
  } catch (err) {
    console.error("[missedPayments.job] failed:", err);
  }
}
