import cron from "node-cron";
import { runDailyReminders } from "./notifications.job.js";
import { runMissedPaymentsJob } from "./missedPayments.job.js";
import { processRetryQueue } from "../services/notifications.service.js";
import { startScoreRecomputeWorker } from "./scoreRecompute.worker.js";
import { startExitClassificationCron } from "../services/exitClassification/cron.js";
import { prisma } from "../lib/prisma.js";
import { enqueueScoreRecompute } from "./scoreRecompute.enqueue.js";
import {
  runDailyReconciliationReport,
  runPaymentReconciliation,
} from "../services/reconciliation.service.js";
import { applyPendingTolaEvents } from "../services/tolaEvents.service.js";
import { startTolaEventConsumer } from "./tolaEvents.consumer.js";

/** Nightly full recompute: enqueue users with activity in last 24h or a
 *  snapshot older than 7 days.  Capped at 100 enqueues per run to prevent
 *  thundering herd. */
async function runNightlyScoreRecompute(): Promise<void> {
  const cutoff7d = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const cutoff24h = new Date(Date.now() - 24 * 60 * 60 * 1000);

  const users = await prisma.user.findMany({
    where: {
      OR: [
        // Recent score event
        { scoreEvents: { some: { timestamp: { gte: cutoff24h } } } },
        // Stale snapshot
        {
          OR: [
            { scoreSnapshots: { none: {} } },
            { scoreSnapshots: { every: { computedAt: { lt: cutoff7d } } } },
          ],
        },
      ],
    },
    select: { id: true },
    take: 100,
  });

  let enqueued = 0;
  for (const user of users) {
    const result = await enqueueScoreRecompute(user.id, {
      priority: 3,
      reason: "nightly_recompute",
    });
    if (result === "created") enqueued++;
  }

  console.log(`[scoreNightly] Enqueued ${enqueued} of ${users.length} candidates`);
}

export function startJobs(): void {
  // Daily at 08:00 Liberia time (GMT+0 = UTC).
  cron.schedule(
    "0 8 * * *",
    () => {
      runDailyReminders().catch((err) => {
        console.error("[notifications.job] Failed:", err);
      });
    },
    { timezone: "UTC" },
  );

  // Daily at 09:00 GMT — missed payment alerts.
  cron.schedule(
    "0 9 * * *",
    () => {
      runMissedPaymentsJob().catch((err) => {
        console.error("[missedPayments.job] Failed:", err);
      });
    },
    { timezone: "UTC" },
  );

  // Every minute — retry any failed notifications whose backoff window elapsed.
  cron.schedule("* * * * *", () => {
    processRetryQueue().catch((err) => {
      console.error("[notifications.retry] Failed:", err);
    });
  });

  // Nightly at 03:00 UTC — enqueue Circle Score recomputes for active users.
  cron.schedule(
    "0 3 * * *",
    () => {
      runNightlyScoreRecompute().catch((err) => {
        console.error("[scoreNightly] Failed:", err);
      });
    },
    { timezone: "UTC" },
  );

  // Every 2 minutes — settle in-flight collections, transfers and payouts
  // against the providers' status APIs.
  cron.schedule("*/2 * * * *", () => {
    applyPendingTolaEvents()
      .catch((err) => console.error("[tola.events] Re-apply sweep failed:", err))
      .then(() => runPaymentReconciliation())
      .catch((err) => {
        console.error("[reconcile] Failed:", err);
      });
  });

  // Tola Events API long-poll (only when TOLA_* credentials are set; one
  // instance holds the stream lease).
  startTolaEventConsumer();

  // Daily at 06:00 UTC — payment invariant report (audit_logs: reconciliation.report).
  cron.schedule(
    "0 6 * * *",
    () => {
      runDailyReconciliationReport().catch((err) => {
        console.error("[reconcile.report] Failed:", err);
      });
    },
    { timezone: "UTC" },
  );

  // Start the score recompute worker (polls every 5s).
  startScoreRecomputeWorker();

  // Start the exit classification cron (runs every 30 minutes).
  startExitClassificationCron();

  console.log(
    "[jobs] Scheduled: daily reminders 08:00 UTC, missed payments 09:00 UTC, " +
    "notification retry every minute, score nightly 03:00 UTC, " +
    "score worker polling 5s, exit classification every 30 min, " +
    "payment reconciliation every 2 min, reconciliation report 06:00 UTC",
  );
}
