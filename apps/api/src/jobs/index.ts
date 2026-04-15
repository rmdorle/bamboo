import cron from "node-cron";
import { runDailyReminders } from "./notifications.job.js";
import { runMissedPaymentsJob } from "./missedPayments.job.js";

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

  console.log("[jobs] Scheduled: daily reminders at 08:00 UTC, missed-payment alerts at 09:00 UTC");
}
