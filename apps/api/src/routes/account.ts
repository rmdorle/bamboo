// ============================================================================
// Account routes — user-scoped self-service settings
//
// GET  /account/privacy   — return current profileVisibility + appearInLookups
// PATCH /account/privacy  — update one or both fields
//
// Only the authenticated user can read/write their own privacy settings.
// ============================================================================

import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../middleware/authenticate.js';
import { prisma } from '../lib/prisma.js';

const router = Router();
router.use(authenticate);

// ---- Validation schemas -----------------------------------------------------

const profilePatchSchema = z.object({
  displayName: z.string().min(1).max(80).optional(),
  preferredCurrency: z.enum(['USD', 'LRD']).optional(),
  mobileMoneyProvider: z.enum(['orange', 'lonestar', 'both']).optional(),
  orangeMoneyNumber: z.string().nullable().optional(),
  lonestarNumber: z.string().nullable().optional(),
}).refine(
  (d) =>
    d.displayName !== undefined ||
    d.preferredCurrency !== undefined ||
    d.mobileMoneyProvider !== undefined ||
    d.orangeMoneyNumber !== undefined ||
    d.lonestarNumber !== undefined,
  { message: 'At least one field must be provided' },
);

const privacyPatchSchema = z.object({
  profileVisibility: z
    .enum(['full', 'tier_only', 'hidden'])
    .optional(),
  appearInLookups: z.boolean().optional(),
}).refine(
  (d) => d.profileVisibility !== undefined || d.appearInLookups !== undefined,
  { message: 'At least one field (profileVisibility or appearInLookups) must be provided' },
);

// ---- PATCH /account/profile -------------------------------------------------

router.patch('/profile', async (req, res) => {
  const userId = req.user!.id;

  const parsed = profilePatchSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: parsed.error.issues.map((e) => e.message).join('; '),
    });
  }

  const updated = await prisma.user.update({
    where: { id: userId },
    data: parsed.data,
    select: {
      displayName: true,
      preferredCurrency: true,
      mobileMoneyProvider: true,
      orangeMoneyNumber: true,
      lonestarNumber: true,
    },
  });

  return res.json({ data: updated });
});

// ---- GET /account/privacy ---------------------------------------------------

router.get('/privacy', async (req, res) => {
  const userId = req.user!.id;

  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: { profileVisibility: true, appearInLookups: true },
  });

  return res.json({ data: user });
});

// ---- PATCH /account/privacy -------------------------------------------------

router.patch('/privacy', async (req, res) => {
  const userId = req.user!.id;

  const parsed = privacyPatchSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: parsed.error.issues.map((e) => e.message).join('; '),
    });
  }

  const { profileVisibility, appearInLookups } = parsed.data;

  const updated = await prisma.user.update({
    where: { id: userId },
    data: {
      ...(profileVisibility !== undefined ? { profileVisibility } : {}),
      ...(appearInLookups !== undefined ? { appearInLookups } : {}),
    },
    select: { profileVisibility: true, appearInLookups: true },
  });

  return res.json({ data: updated });
});

export default router;
