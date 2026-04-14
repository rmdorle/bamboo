import { Router } from "express";
import { authenticate } from "../middleware/authenticate.js";

const router = Router();

router.use(authenticate);

// Placeholder — contribution routes will be implemented next
router.get("/", (_req, res) => {
  res.json({ data: [], message: "Contribution routes coming soon" });
});

export default router;
