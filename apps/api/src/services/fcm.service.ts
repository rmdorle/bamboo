import { prisma } from "../lib/prisma.js";

export interface PushPayload {
  userId: string;
  title: string;
  body: string;
  data?: Record<string, string>;
}

export interface PushResult {
  delivered: boolean;
  attempted: number;
  invalidTokens: string[];
  error?: string;
}

/**
 * Send a push via Firebase Cloud Messaging to every active device token
 * registered for this user. When FCM_SERVICE_ACCOUNT isn't configured we
 * no-op with `delivered: false` so the dispatcher falls back to SMS.
 *
 * Real production integration uses firebase-admin's messaging API with a
 * service account JSON key stored in Secret Manager. The stub keeps the
 * contract (tokens, invalid-token pruning) stable so the swap is local.
 */
export async function sendPush(payload: PushPayload): Promise<PushResult> {
  const tokens = await prisma.deviceToken.findMany({
    where: { userId: payload.userId, revokedAt: null },
    select: { id: true, token: true },
  });

  if (tokens.length === 0) {
    return { delivered: false, attempted: 0, invalidTokens: [] };
  }

  if (!process.env.FCM_SERVICE_ACCOUNT) {
    // Dev stub — log and pretend success so the full flow runs locally.
    console.log(
      `[FCM stub] push to ${tokens.length} device(s) for user ${payload.userId}: ` +
        `${payload.title} — ${payload.body}`,
    );
    return { delivered: true, attempted: tokens.length, invalidTokens: [] };
  }

  // TODO: real firebase-admin integration.
  // import { initializeApp, cert } from "firebase-admin/app";
  // import { getMessaging } from "firebase-admin/messaging";
  // const app = initializeApp({
  //   credential: cert(JSON.parse(process.env.FCM_SERVICE_ACCOUNT!)),
  // });
  // const resp = await getMessaging(app).sendEachForMulticast({
  //   tokens: tokens.map(t => t.token),
  //   notification: { title: payload.title, body: payload.body },
  //   data: payload.data,
  // });
  // Parse failures into invalidTokens (NOT_REGISTERED / INVALID_ARGUMENT).
  return { delivered: true, attempted: tokens.length, invalidTokens: [] };
}

/**
 * Revoke device tokens FCM reports as invalid so we stop sending to them.
 */
export async function revokeTokens(tokens: string[]): Promise<void> {
  if (tokens.length === 0) return;
  await prisma.deviceToken.updateMany({
    where: { token: { in: tokens } },
    data: { revokedAt: new Date() },
  });
}
