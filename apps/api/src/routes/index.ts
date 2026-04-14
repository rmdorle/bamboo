import { Router } from "express";
import healthRouter from "./health.js";
import authRouter from "./auth.js";
import groupsRouter from "./groups.js";
import contributionsRouter from "./contributions.js";
import dashboardRouter from "./dashboard.js";

const router = Router();

router.use(healthRouter);
router.use("/auth", authRouter);
router.use("/groups", groupsRouter);
router.use("/contributions", contributionsRouter);
router.use("/dashboard", dashboardRouter);

export default router;
