import { prisma } from "../lib/prisma.js";

const DEFAULT_RATE = 194.5;
const CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour

let cache: { value: number; fetchedAt: number } | null = null;

export async function getUsdToLrd(): Promise<number> {
  const now = Date.now();
  if (cache && now - cache.fetchedAt < CACHE_TTL_MS) return cache.value;
  const row = await prisma.exchangeRate.findFirst({ orderBy: { recordedAt: "desc" } });
  const value = row ? Number(row.usdToLrd) : DEFAULT_RATE;
  cache = { value, fetchedAt: now };
  return value;
}
