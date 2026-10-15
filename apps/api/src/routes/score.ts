// ============================================================================
// Score routes
//
// GET  /score/by-phone?phone=+231...  — look up by phone (respects privacy)
// GET  /score/:userId                 — full view (self) or reduced view (peer)
// GET  /score/:userId/history         — ScoreEvent feed (self/admin only)
// POST /score/:userId/recompute       — force fresh computation
//
// Access model:
//   Self → full ScoreResult (score, all buckets, nextActions)
//   Shared-group peer → reduced view (tier, cyclesCompleted, onTimeRate, etc.)
//   Invite context (requester invited target or vice versa) → reduced view
//   Admin → full view, audit-logged
//   Anyone else → 404 (don't leak userId existence)
//
// Recompute:
//   Self → allowed, rate-limited to 1 per 5 minutes
//   Admin → allowed, no rate limit, audit-logged
//   Others → 403
// ============================================================================

import { Router } from 'express';
import { z } from 'zod';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { authenticate } from '../middleware/authenticate.js';
import { prisma } from '../lib/prisma.js';
import {
  computeAndPersistScore,
} from '../services/circleScore/circleScore.service.js';
import { fetchReducedViewData } from '../services/circleScore/repository.js';
import type { ScoreResultReduced } from '../services/circleScore/types.js';
import type { ScoreBucket } from '@prisma/client';

const router = Router();
router.use(authenticate);

const userIdSchema = z.object({
  userId: z.string().uuid('userId must be a UUID'),
});

// Rate-limit for self-triggered recompute: 1 per 5 minutes per user
const recomputeRateLimit = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 1,
  keyGenerator: (req) => req.user?.id ?? ipKeyGenerator(req.ip ?? 'unknown', 64),
  message: { error: 'Recompute rate limit: try again in 5 minutes', code: 429 },
  standardHeaders: true,
  legacyHeaders: false,
});

// ---- Access helpers ---------------------------------------------------------

/** True if the requester is a platform admin (isKycReviewer is the existing admin flag). */
async function isAdmin(requesterId: string): Promise<boolean> {
  const u = await prisma.user.findUnique({
    where: { id: requesterId },
    select: { isKycReviewer: true },
  });
  return u?.isKycReviewer ?? false;
}

/** True if requester and target share at least one active group. */
async function sharesActiveGroup(requesterId: string, targetId: string): Promise<boolean> {
  const shared = await prisma.groupMember.findFirst({
    where: {
      userId: targetId,
      status: 'active',
      group: {
        members: {
          some: { userId: requesterId, status: 'active' },
        },
      },
    },
  });
  return shared !== null;
}

/**
 * True if there is a pending invite between the two users in either direction.
 * This covers the InviteMembers lookup card.
 */
async function hasPendingInviteContext(requesterId: string, targetId: string): Promise<boolean> {
  const invite = await prisma.invite.findFirst({
    where: {
      OR: [
        { inviterId: requesterId, inviteeId: targetId },
        { inviterId: targetId, inviteeId: requesterId },
      ],
    },
  });
  return invite !== null;
}

// ---- GET /score/by-phone ---------------------------------------------------
// Look up a user's score by phone number. Respects appearInLookups and
// profileVisibility settings. Only accessible to authenticated users.
// Route must be defined before /:userId so it isn't shadowed.

// Manual test procedure for byPhoneRateLimit:
//   1. Obtain a valid auth token for a test user.
//   2. Send 31 GET /score/by-phone?phone=<valid> requests within 60 seconds.
//   3. Assert the first 30 return 200 (or 404 for unknown phones).
//   4. Assert the 31st returns 429 with { error: 'Too many lookups. Try again in a minute.', code: 429 }.
//   5. Wait 60 seconds and confirm the 32nd request succeeds again.
//   (Real integration tests belong in the integration test suite, not here.)
const byPhoneRateLimit = rateLimit({
  windowMs: 60 * 1000,          // 1 minute
  max: 30,                       // 30 req/min
  keyGenerator: (req) => `by-phone:${req.user?.id ?? ipKeyGenerator(req.ip ?? 'unknown', 64)}`,
  message: { error: 'Too many lookups. Try again in a minute.', code: 429 },
  standardHeaders: true,
  legacyHeaders: false,
  skipFailedRequests: false,
});

const byPhoneSchema = z.object({
  phone: z.string().min(7).max(20),
});

router.get('/by-phone', byPhoneRateLimit, async (req, res, next) => {
  try {
    const { phone } = byPhoneSchema.parse(req.query);
    const requesterId = req.user!.id;

    // Find the target user by phone
    const target = await prisma.user.findUnique({
      where: { phoneNumber: phone },
      select: { id: true, appearInLookups: true, profileVisibility: true },
    });

    if (!target || !target.appearInLookups) {
      res.status(404).json({ error: 'Not found', code: 404 });
      return;
    }

    const isSelf = requesterId === target.id;

    if (isSelf) {
      const result = await computeAndPersistScore(target.id);
      res.json({ data: result });
      return;
    }

    const admin = await isAdmin(requesterId);
    if (admin) {
      const result = await computeAndPersistScore(target.id);
      res.json({ data: result });
      return;
    }

    // Peer access: must share a group or have an invite context
    const [shared, invited] = await Promise.all([
      sharesActiveGroup(requesterId, target.id),
      hasPendingInviteContext(requesterId, target.id),
    ]);

    if (!shared && !invited) {
      res.status(404).json({ error: 'Not found', code: 404 });
      return;
    }

    // Respect the target's profileVisibility setting
    if (target.profileVisibility === 'hidden') {
      res.status(404).json({ error: 'Not found', code: 404 });
      return;
    }

    const [snapshot, reducedData] = await Promise.all([
      prisma.scoreSnapshot.findFirst({
        where: { userId: target.id },
        orderBy: { computedAt: 'desc' },
        select: { tier: true, score: true },
      }),
      fetchReducedViewData(target.id),
    ]);

    const onTimeRate =
      reducedData.totalScoredPayments > 0
        ? reducedData.confirmedPayments / reducedData.totalScoredPayments
        : 1;

    if (target.profileVisibility === 'tier_only') {
      // Minimal view: just tier
      res.json({
        data: {
          tier: snapshot?.tier ?? 'silver',
          cyclesCompleted: reducedData.cyclesCompleted,
        },
      });
      return;
    }

    // full profileVisibility — return reduced view
    const reduced: ScoreResultReduced = {
      tier: (snapshot?.tier ?? 'silver') as ScoreResultReduced['tier'],
      cyclesCompleted: reducedData.cyclesCompleted,
      onTimeRate: Math.round(onTimeRate * 100) / 100,
      memberSince: reducedData.createdAt,
      vouchCount: reducedData.activeVouchesReceived,
    };

    res.json({ data: reduced });
  } catch (err) {
    next(err);
  }
});

// ---- GET /score/:userId/history --------------------------------------------
// Returns paginated ScoreEvent history. Only self and admin can access.
// Peers see 404 to avoid score-delta inference attacks.

const historyQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  before: z.string().datetime().optional(),
  after: z.string().datetime().optional(),
  bucket: z.enum(['payment', 'commitment', 'tenure', 'social', 'verification']).optional(),
});

router.get('/:userId/history', async (req, res, next) => {
  try {
    const { userId: targetId } = userIdSchema.parse(req.params);
    const requesterId = req.user!.id;
    const isSelf = requesterId === targetId;

    const admin = await isAdmin(requesterId);

    if (!isSelf && !admin) {
      res.status(404).json({ error: 'Not found', code: 404 });
      return;
    }

    const query = historyQuerySchema.parse(req.query);

    // Verify target user exists
    const target = await prisma.user.findUnique({
      where: { id: targetId },
      select: { id: true },
    });
    if (!target) {
      res.status(404).json({ error: 'Not found', code: 404 });
      return;
    }

    const events = await prisma.scoreEvent.findMany({
      where: {
        userId: targetId,
        ...(query.bucket && { bucket: query.bucket as ScoreBucket }),
        ...(query.after && { timestamp: { gte: new Date(query.after) } }),
        ...(query.before && { timestamp: { lte: new Date(query.before) } }),
      },
      orderBy: { timestamp: 'desc' },
      take: query.limit,
      select: {
        id: true,
        timestamp: true,
        delta: true,
        reason: true,
        bucket: true,
        scoreBefore: true,
        scoreAfter: true,
      },
    });

    res.json({ data: events, count: events.length });
  } catch (err) {
    next(err);
  }
});

// ---- GET /score/:userId ----------------------------------------------------

router.get('/:userId', async (req, res, next) => {
  try {
    const { userId: targetId } = userIdSchema.parse(req.params);
    const requesterId = req.user!.id;
    const isSelf = requesterId === targetId;

    // --- Verify target user exists -------------------------------------------
    const target = await prisma.user.findUnique({
      where: { id: targetId },
      select: { id: true, createdAt: true, profileVisibility: true },
    });
    if (!target) {
      // 404 intentionally — don't leak that the user exists via 403
      res.status(404).json({ error: 'Not found', code: 404 });
      return;
    }

    // --- Determine access level ----------------------------------------------
    if (isSelf) {
      // Self: full view. Trigger a fresh computation (with cache).
      const result = await computeAndPersistScore(targetId);
      res.json({ data: result });
      return;
    }

    const isAdminUser = await isAdmin(requesterId);
    if (isAdminUser) {
      // Admin: full view + audit log
      const result = await computeAndPersistScore(targetId);
      await prisma.auditLog.create({
        data: {
          actorId: requesterId,
          action: 'score.view.full',
          entityType: 'User',
          entityId: targetId,
        },
      });
      res.json({ data: result });
      return;
    }

    // Peer access: reduced view if shared group or invite context
    const [shared, invited] = await Promise.all([
      sharesActiveGroup(requesterId, targetId),
      hasPendingInviteContext(requesterId, targetId),
    ]);

    if (!shared && !invited) {
      res.status(404).json({ error: 'Not found', code: 404 });
      return;
    }

    // profileVisibility=hidden: shared-group access is unaffected, but
    // invite-only access is blocked when the target has hidden their profile.
    //
    // Access matrix:
    //   Self                                 → full view (handled above)
    //   Admin                                → full view (handled above)
    //   Shares active group                  → reduced view (unaffected by hidden)
    //   Has invite relation + NOT hidden     → reduced view
    //   Has invite relation + hidden         → 404
    //   No relation                          → 404 (handled above)
    //
    // Integration test case (future):
    //   Given user B has profileVisibility='hidden' and no shared group with user A,
    //   but there is a pending invite between them,
    //   when A calls GET /score/:B, expect 404.
    if (!shared && invited && target.profileVisibility === 'hidden') {
      res.status(404).json({ error: 'Not found', code: 404 });
      return;
    }

    // Reduced view — read from latest snapshot for the tier, use fast helpers
    // for the remaining fields so this path doesn't trigger a full recompute.
    const [snapshot, reducedData] = await Promise.all([
      prisma.scoreSnapshot.findFirst({
        where: { userId: targetId },
        orderBy: { computedAt: 'desc' },
        select: { tier: true },
      }),
      fetchReducedViewData(targetId),
    ]);

    const onTimeRate =
      reducedData.totalScoredPayments > 0
        ? reducedData.confirmedPayments / reducedData.totalScoredPayments
        : 1;

    const reduced: ScoreResultReduced = {
      tier: (snapshot?.tier ?? 'silver') as ScoreResultReduced['tier'],
      cyclesCompleted: reducedData.cyclesCompleted,
      onTimeRate: Math.round(onTimeRate * 100) / 100,
      memberSince: reducedData.createdAt,
      vouchCount: reducedData.activeVouchesReceived,
    };

    res.json({ data: reduced });
  } catch (err) {
    next(err);
  }
});

// ---- POST /score/:userId/recompute -----------------------------------------

router.post('/:userId/recompute', async (req, res, next) => {
  try {
    const { userId: targetId } = userIdSchema.parse(req.params);
    const requesterId = req.user!.id;
    const isSelf = requesterId === targetId;

    const admin = await isAdmin(requesterId);

    if (!isSelf && !admin) {
      res.status(403).json({ error: 'Forbidden', code: 403 });
      return;
    }

    // Apply rate limit only for self (admins bypass)
    if (isSelf && !admin) {
      // Run the rate limiter middleware inline
      await new Promise<void>((resolve, reject) => {
        recomputeRateLimit(req, res, (err) => {
          if (err) reject(err);
          else resolve();
        });
      });
      // If rate limit responded (res.headersSent), stop here
      if (res.headersSent) return;
    }

    const result = await computeAndPersistScore(targetId, {
      skipCache: true,
      reason: isSelf ? 'User-triggered recompute' : 'Admin-triggered recompute',
    });

    if (admin && !isSelf) {
      await prisma.auditLog.create({
        data: {
          actorId: requesterId,
          action: 'score.recompute',
          entityType: 'User',
          entityId: targetId,
        },
      });
    }

    res.json({ data: result });
  } catch (err) {
    next(err);
  }
});

export default router;
