import { Request, Response, NextFunction } from "express";
import { prisma } from "../lib/prisma.js";

/**
 * check_kyc_approved — blocks any authenticated user whose kycStatus is not
 * 'verified' from reaching the protected handler. Mount AFTER authenticate().
 *
 * Enforcement is DB-backed (not JWT-cached) so revoked verifications take
 * effect on the very next request.
 *
 * Response shape tells the client exactly which state they're in so the UI
 * can route to the right screen (submit / wait for review / resubmit).
 */
export async function requireKycApproved(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const user = req.user;
  if (!user) {
    res.status(401).json({ error: "Authentication required", code: 401 });
    return;
  }

  const row = await prisma.user.findUnique({
    where: { id: user.id },
    select: { kycStatus: true },
  });

  if (!row) {
    res.status(401).json({ error: "User not found", code: 401 });
    return;
  }

  if (row.kycStatus === "verified") {
    next();
    return;
  }

  res.status(403).json({
    error: "KYC verification required before performing this action",
    code: 403,
    reason: "kyc_not_verified",
    kycStatus: row.kycStatus,
    action:
      row.kycStatus === "unverified"
        ? "submit"
        : row.kycStatus === "pending"
          ? "wait"
          : "resubmit",
  });
}

/**
 * Admin guard for KYC reviewer endpoints. Internal — intended for staff
 * accounts that are flagged with isKycReviewer = TRUE in the users table.
 */
export async function requireKycReviewer(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const user = req.user;
  if (!user) {
    res.status(401).json({ error: "Authentication required", code: 401 });
    return;
  }
  const row = await prisma.user.findUnique({
    where: { id: user.id },
    select: { isKycReviewer: true },
  });
  if (!row?.isKycReviewer) {
    res.status(403).json({ error: "Reviewer access required", code: 403 });
    return;
  }
  next();
}
