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

const privacyPatchSchema = z.object({
  profileVisibility: z
    .enum(['full', 'tier_only', 'hidden'])
    .optional(),
  appearInLookups: z.boolean().optional(),
}).refine(
  (d) => d.profileVisibility !== undefined || d.appearInLookups !== undefined,
  { message: 'At least one field (profileVisibility or appearInLookups) must be provided' },
);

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
