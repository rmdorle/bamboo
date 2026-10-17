// Long-poll consumer for the Tola Events API.
//
// Tola rejects a second concurrent long poll, so exactly one API instance
// may read the stream. Instances compete for a lease row in provider_cursors;
// the holder renews it every loop, and a crashed holder's lease expires.
// The cursor is saved only after the page's events are stored, so a crash
// re-reads the page and the unique event reference absorbs the replay.

import crypto from "crypto";
import { prisma } from "../lib/prisma.js";
import { isTolaConfigured } from "../lib/paymentConfig.js";
import { fetchTolaEvents, TolaCursorLost } from "../services/tola.service.js";
import { ingestTolaEvent } from "../services/tolaEvents.service.js";

const CURSOR_KEY = "tola.events";
const LONG_POLL_SECONDS = 20;
const LEASE_MS = 90_000;
const NOT_LEADER_WAIT_MS = 30_000;
const ERROR_BACKOFF_MS = 5_000;

const instanceId = `${process.env.FLY_MACHINE_ID ?? process.env.HOSTNAME ?? "local"}:${process.pid}:${crypto.randomUUID().slice(0, 8)}`;
let stopped = false;
let running = false;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Take or renew the lease. Returns the cursor when this instance holds it. */
async function acquireLease(): Promise<string | null> {
  await prisma.providerCursor.upsert({
    where: { key: CURSOR_KEY },
    create: { key: CURSOR_KEY },
    update: {},
  });
  const now = new Date();
  const { count } = await prisma.providerCursor.updateMany({
    where: {
      key: CURSOR_KEY,
      OR: [{ leaseOwner: null }, { leaseOwner: instanceId }, { leaseExpiresAt: { lt: now } }],
    },
    data: { leaseOwner: instanceId, leaseExpiresAt: new Date(now.getTime() + LEASE_MS) },
  });
  if (count === 0) return null;
  const row = await prisma.providerCursor.findUniqueOrThrow({ where: { key: CURSOR_KEY } });
  return row.value;
}

/** Save the cursor only while still holding the lease. */
async function saveCursor(value: string): Promise<boolean> {
  const { count } = await prisma.providerCursor.updateMany({
    where: { key: CURSOR_KEY, leaseOwner: instanceId },
    data: { value, leaseExpiresAt: new Date(Date.now() + LEASE_MS) },
  });
  return count > 0;
}

/** One poll: fetch a page, store + apply each event, advance the cursor. Exposed for tests. */
export async function pollTolaEventsOnce(cursor: string, longPollSeconds = LONG_POLL_SECONDS): Promise<{
  cursor: string;
  received: number;
}> {
  const page = await fetchTolaEvents(cursor, longPollSeconds);
  for (const env of page.events) {
    try {
      await ingestTolaEvent(env);
    } catch (err) {
      // Stored but not applied (or not stored at all, if the DB is down —
      // then the save below fails too and the page is re-read).
      console.error(`[tola.events] Event ${env.metadata?.event_id} failed: ${(err as Error).message}`);
      if (!(await eventStored(env))) throw err;
    }
  }
  return { cursor: page.lastEvent, received: page.events.length };
}

async function eventStored(env: { payload?: Record<string, unknown> }): Promise<boolean> {
  const ref = env.payload?.reference ?? env.payload?.checkout_reference;
  if (typeof ref !== "string") return false;
  const n = await prisma.providerEvent.count({
    where: { provider: "tola", reference: { in: [ref, `checkout:${ref}`] } },
  });
  return n > 0;
}

async function loop(): Promise<void> {
  while (!stopped) {
    let cursor: string | null;
    try {
      cursor = await acquireLease();
    } catch (err) {
      console.error("[tola.events] Lease check failed:", (err as Error).message);
      await sleep(ERROR_BACKOFF_MS);
      continue;
    }
    if (cursor === null) {
      await sleep(NOT_LEADER_WAIT_MS);
      continue;
    }

    try {
      const res = await pollTolaEventsOnce(cursor);
      if (res.cursor !== cursor && !(await saveCursor(res.cursor))) {
        console.warn("[tola.events] Lost the lease mid-poll; another instance takes over");
      }
      if (res.received > 0) console.log(`[tola.events] Applied ${res.received} event(s)`);
    } catch (err) {
      if (err instanceof TolaCursorLost) {
        // Cursor fell out of Tola's 30-day retention. Restart from the oldest
        // retained event; stored events dedupe the overlap.
        console.error("[tola.events] ALERT: cursor expired at Tola; replaying the retained 30 days");
        await saveCursor("");
      } else {
        console.error("[tola.events] Poll failed:", (err as Error).message);
      }
      await sleep(ERROR_BACKOFF_MS);
    }
  }
}

export function startTolaEventConsumer(): void {
  if (!isTolaConfigured()) return;
  if (running) return;
  running = true;
  stopped = false;
  console.log(`[tola.events] Consumer started (${instanceId})`);
  void loop().finally(() => {
    running = false;
  });
}

export async function stopTolaEventConsumer(): Promise<void> {
  stopped = true;
  await prisma.providerCursor
    .updateMany({ where: { key: CURSOR_KEY, leaseOwner: instanceId }, data: { leaseOwner: null, leaseExpiresAt: null } })
    .catch(() => {});
}
