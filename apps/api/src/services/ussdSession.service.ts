import Redis from "ioredis";
import { prisma } from "../lib/prisma.js";

export interface UssdSessionState {
  sessionId: string;
  phoneNumber: string;
  userId: string | null;
  selectedGroupId?: string | null;
  startedAt: number;
  lastTouchedAt: number;
}

const TTL_SECONDS = 120; // 2 minutes per the spec

const REDIS_URL = process.env.REDIS_URL;
const redis = REDIS_URL
  ? new Redis(REDIS_URL, {
      maxRetriesPerRequest: 2,
      lazyConnect: false,
      enableOfflineQueue: false,
    })
  : null;

// Dev/test fallback when REDIS_URL is unset. Not safe for multi-instance
// deployments, but fine for local development and the typecheck smoke tests.
const memoryStore = new Map<string, { value: string; expiresAt: number }>();

function key(sessionId: string): string {
  return `ussd:session:${sessionId}`;
}

export async function getSession(sessionId: string): Promise<UssdSessionState | null> {
  if (redis) {
    const raw = await redis.get(key(sessionId)).catch(() => null);
    return raw ? (JSON.parse(raw) as UssdSessionState) : null;
  }
  const entry = memoryStore.get(sessionId);
  if (!entry) return null;
  if (entry.expiresAt < Date.now()) {
    memoryStore.delete(sessionId);
    return null;
  }
  return JSON.parse(entry.value) as UssdSessionState;
}

export async function putSession(state: UssdSessionState): Promise<void> {
  const serialized = JSON.stringify({ ...state, lastTouchedAt: Date.now() });
  if (redis) {
    await redis.set(key(state.sessionId), serialized, "EX", TTL_SECONDS);
    return;
  }
  memoryStore.set(state.sessionId, {
    value: serialized,
    expiresAt: Date.now() + TTL_SECONDS * 1000,
  });
}

export async function dropSession(sessionId: string): Promise<void> {
  if (redis) {
    await redis.del(key(sessionId)).catch(() => null);
    return;
  }
  memoryStore.delete(sessionId);
}

/**
 * Upsert the DB audit row for this session — called on every turn. The
 * primary state lives in Redis; this table is how support replays what
 * a user saw.
 */
export async function recordSessionStep(params: {
  sessionId: string;
  phoneNumber: string;
  userId: string | null;
  serviceCode?: string | null;
  menuPath: string[];
  lastInput?: string | null;
  endedAt?: Date | null;
  endedReason?: string | null;
}) {
  await prisma.ussdSession.upsert({
    where: { sessionId: params.sessionId },
    create: {
      sessionId: params.sessionId,
      phoneNumber: params.phoneNumber,
      userId: params.userId,
      serviceCode: params.serviceCode ?? null,
      menuPath: params.menuPath,
      lastInput: params.lastInput ?? null,
      endedAt: params.endedAt ?? null,
      endedReason: params.endedReason ?? null,
    },
    update: {
      userId: params.userId,
      menuPath: params.menuPath,
      lastInput: params.lastInput ?? null,
      endedAt: params.endedAt ?? null,
      endedReason: params.endedReason ?? null,
      updatedAt: new Date(),
    },
  });
}
