/**
 * @deprecated This module is superseded by the Circle Score system.
 *
 * Use `computeAndPersistScore` from
 * `../services/circleScore/circleScore.service.js` for all new score work,
 * and `fetchReducedViewData` / `getCircleScoreSummaries` in
 * `../services/circleScore/repository.js` for lightweight peer lookups.
 *
 * This file is kept only for backwards compatibility with any call sites not
 * yet migrated.  It will be removed in a future cleanup pass.
 */
import { prisma } from "../lib/prisma.js";
import { Prisma } from "@prisma/client";

export type ReliabilityRating = "great" | "good" | "fair" | "poor";

export interface MemberReliability {
  userId: string;
  score: number;
  onTimeCount: number;
  totalExpected: number;
  rating: ReliabilityRating;
}

function toRating(score: number): ReliabilityRating {
  if (score >= 85) return "great";
  if (score >= 70) return "good";
  if (score >= 50) return "fair";
  return "poor";
}

/**
 * Raw SQL: for each user in the input set, count
 *  - totalExpected: number of rounds belonging to any group they were a member of
 *  - onTimeCount:   confirmed contributions they made whose paidAt <= round dueDate
 *
 * The COUNT(DISTINCT r.id) guards against inflated totals when a member
 * rejoins a group, and the LEFT JOIN keeps members with zero expected rounds
 * (score = 0) in the result set.
 */
async function queryReliability(userIds: string[]): Promise<MemberReliability[]> {
  if (userIds.length === 0) return [];

  const rows = await prisma.$queryRaw<
    Array<{
      user_id: string;
      on_time_count: bigint;
      total_expected: bigint;
    }>
  >(Prisma.sql`
    WITH member_rounds AS (
      SELECT DISTINCT gm."userId" AS user_id, r."id" AS round_id, r."dueDate" AS due_date, r."groupId" AS group_id
      FROM group_members gm
      JOIN susu_rounds r ON r."groupId" = gm."groupId"
      WHERE gm."userId" = ANY(${userIds}::uuid[])
    ),
    on_time AS (
      SELECT mr.user_id, COUNT(DISTINCT mr.round_id) AS on_time_count
      FROM member_rounds mr
      JOIN contributions c
        ON c."roundId" = mr.round_id
       AND c."contributorId" = mr.user_id
       AND c."status" = 'confirmed'
       AND c."paidAt" IS NOT NULL
       AND c."paidAt" <= mr.due_date
      GROUP BY mr.user_id
    ),
    totals AS (
      SELECT user_id, COUNT(DISTINCT round_id) AS total_expected
      FROM member_rounds
      GROUP BY user_id
    )
    SELECT
      u."id" AS user_id,
      COALESCE(ot.on_time_count, 0) AS on_time_count,
      COALESCE(t.total_expected, 0) AS total_expected
    FROM users u
    LEFT JOIN totals t ON t.user_id = u."id"
    LEFT JOIN on_time ot ON ot.user_id = u."id"
    WHERE u."id" = ANY(${userIds}::uuid[])
  `);

  return rows.map((r) => {
    const onTimeCount = Number(r.on_time_count);
    const totalExpected = Number(r.total_expected);
    const score = totalExpected === 0 ? 0 : Math.round((onTimeCount / totalExpected) * 100);
    return {
      userId: r.user_id,
      score,
      onTimeCount,
      totalExpected,
      rating: toRating(score),
    };
  });
}

export async function getMemberReliability(userId: string): Promise<MemberReliability> {
  const rows = await queryReliability([userId]);
  return (
    rows[0] ?? {
      userId,
      score: 0,
      onTimeCount: 0,
      totalExpected: 0,
      rating: "poor",
    }
  );
}

export async function getBulkReliability(
  userIds: string[],
): Promise<Record<string, MemberReliability>> {
  const rows = await queryReliability(userIds);
  const out: Record<string, MemberReliability> = {};
  for (const r of rows) out[r.userId] = r;
  for (const id of userIds) {
    if (!out[id]) {
      out[id] = { userId: id, score: 0, onTimeCount: 0, totalExpected: 0, rating: "poor" };
    }
  }
  return out;
}

/**
 * Log that an admin looked at another user's reliability. Same-user reads are
 * not audited (you're allowed to see your own score without a trail).
 */
export async function logReliabilityView(
  viewerUserId: string,
  targetUserId: string,
): Promise<void> {
  if (viewerUserId === targetUserId) return;
  await prisma.auditLog.create({
    data: {
      actorId: viewerUserId,
      action: "viewed_member_reliability",
      entityType: "User",
      entityId: targetUserId,
      metadata: {},
    },
  });
}
