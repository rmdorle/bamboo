export interface PushNotification {
  userId: string;
  title: string;
  body: string;
  data?: Record<string, string>;
}

export interface PushResult {
  userId: string;
  delivered: boolean;
  error?: string;
}

/**
 * Fan-out push notifications. In production this would hit Expo Push or FCM
 * using device tokens stored per user. Here we log to stdout and return a
 * success result so the payout engine's audit trail is complete.
 */
export async function sendBulkPush(notifications: PushNotification[]): Promise<PushResult[]> {
  return Promise.all(
    notifications.map(async (n) => {
      try {
        console.log(`[push] → ${n.userId}: ${n.title} — ${n.body}`);
        return { userId: n.userId, delivered: true };
      } catch (err) {
        return { userId: n.userId, delivered: false, error: (err as Error).message };
      }
    }),
  );
}
