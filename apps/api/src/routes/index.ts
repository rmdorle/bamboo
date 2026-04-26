import { Router } from "express";
import healthRouter from "./health.js";
import authRouter from "./auth.js";
import groupsRouter from "./groups.js";
import contributionsRouter, { roundContributionsRouter } from "./contributions.js";
import dashboardRouter from "./dashboard.js";
import paymentsRouter from "./payments.js";
import adminRouter from "./admin.js";
import reliabilityRouter from "./reliability.js";
import marketplaceRouter from "./marketplace.js";
import hardshipRouter from "./hardship.js";
import agreementsRouter from "./agreements.js";
import kycRouter from "./kyc.js";
import devicesRouter from "./devices.js";
import adminPlatformRouter from "./admin.platform.js";
import scoreRouter from "./score.js";
import accountRouter from "./account.js";
import transfersRouter from "./transfers.js";
import exchangeRateRouter from "./exchangeRate.js";

const router = Router();

router.use(healthRouter);
router.use("/auth", authRouter);
router.use("/groups", groupsRouter);
router.use("/groups/:groupId/rounds/:roundId/contributions", roundContributionsRouter);
router.use("/contributions", contributionsRouter);
router.use("/payments", paymentsRouter);
// Platform admin (staff) mounted FIRST so its audience=bamboo-admin JWT
// middleware matches before the legacy user-admin router's authenticate()
// catch-all at the same prefix.
router.use("/admin", adminPlatformRouter);
router.use("/admin", adminRouter);
router.use("/reliability", reliabilityRouter);
router.use("/marketplace", marketplaceRouter);
router.use("/hardship-requests", hardshipRouter);
router.use("/agreements", agreementsRouter);
router.use("/kyc", kycRouter);
router.use("/devices", devicesRouter);
router.use("/dashboard", dashboardRouter);
router.use("/score", scoreRouter);
router.use("/account", accountRouter);
router.use("/transfers", transfersRouter);
router.use(exchangeRateRouter);

export default router;
