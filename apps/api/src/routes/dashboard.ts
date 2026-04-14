import { Router } from "express";
import { authenticate } from "../middleware/authenticate.js";

const router = Router();

router.use(authenticate);

// Placeholder — dashboard routes will be implemented next
router.get("/", (_req, res) => {
  res.json({ data: null, message: "Dashboard routes coming soon" });
});

export default router;
