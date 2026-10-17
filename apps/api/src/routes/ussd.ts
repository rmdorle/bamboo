import crypto from "crypto";
import { Router, urlencoded } from "express";
import { z } from "zod";
import {
  handleUssd,
  sendTimeoutRecoverySMS,
  USSD_MAX_CHARS,
} from "../services/ussd.service.js";

const router = Router();

// Africa's Talking posts application/x-www-form-urlencoded with these fields.
// This sub-router takes its own body parser so it doesn't fight the global
// express.json() that covers the rest of the API.
router.use(urlencoded({ extended: false, limit: "16kb" }));

/**
 * The gateway does not sign its callbacks, and the body names the caller's
 * phone number, so without a check anyone who finds this URL can read any
 * member's circles and positions. Register the callback URL with
 * ?token=<USSD_CALLBACK_TOKEN>; requests without the token are dropped.
 */
router.use((req, res, next) => {
  const expected = process.env.USSD_CALLBACK_TOKEN;
  if (!expected) return next();
  const given = typeof req.query.token === "string" ? req.query.token : "";
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  if (a.length === b.length && crypto.timingSafeEqual(a, b)) return next();
  res.status(403).type("text/plain").send("END Not authorised.");
});

const bodySchema = z.object({
  sessionId: z.string().min(1).max(128),
  serviceCode: z.string().min(1).max(32),
  phoneNumber: z
    .string()
    .regex(/^\+[1-9]\d{7,14}$/, "phoneNumber must be E.164"),
  text: z.string().max(1024).default(""),
});

/**
 * POST /api/v1/ussd — Africa's Talking callback.
 * Responds with plain text starting with `CON ` (continue) or `END ` (end).
 * The response MUST stay under 182 characters (hard USSD limit on most
 * handsets); handleUssd trims defensively but we add a safety net here.
 */
router.post("/", async (req, res) => {
  try {
    const body = bodySchema.parse(req.body);

    const resp = await handleUssd({
      sessionId: body.sessionId,
      serviceCode: body.serviceCode,
      phoneNumber: body.phoneNumber,
      text: body.text,
    });

    const out = resp.body.length > USSD_MAX_CHARS
      ? resp.body.slice(0, USSD_MAX_CHARS - 1)
      : resp.body;

    res.type("text/plain").status(200).send(out);
  } catch (err) {
    // Best-effort recovery: send the user an SMS telling them to redial, then
    // END the session so the provider doesn't hang.
    const phone = (req.body as { phoneNumber?: unknown })?.phoneNumber;
    if (typeof phone === "string" && /^\+[1-9]\d{7,14}$/.test(phone)) {
      void sendTimeoutRecoverySMS(phone);
    }
    console.error("[ussd] handler error:", (err as Error).message);
    res
      .type("text/plain")
      .status(200)
      .send("END Sorry, something went wrong. Please dial again in a moment.");
  }
});

export default router;
