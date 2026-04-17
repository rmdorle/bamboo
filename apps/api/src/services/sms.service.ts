// SMS service — Phase 2 stub.
// Phase 3 will swap sendSMS for a real provider (Twilio or Africa's Talking).
// Message templates use warm, direct Liberian English phrasing — no jargon.

export async function sendSMS(phoneNumber: string, message: string): Promise<void> {
  console.log(`[SMS] ${phoneNumber} :: ${message}`);
}

function fmtAmount(amount: string | number, currency: "USD" | "LRD"): string {
  const n = typeof amount === "number" ? amount : Number(amount);
  const formatted = n.toLocaleString(undefined, {
    minimumFractionDigits: currency === "USD" ? 2 : 0,
    maximumFractionDigits: currency === "USD" ? 2 : 0,
  });
  return currency === "USD" ? `$${formatted}` : `L$${formatted}`;
}

function fmtDate(d: Date): string {
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function displayName(name: string | null | undefined): string {
  return name && name.trim().length > 0 ? name.split(" ")[0] : "friend";
}

export const templates = {
  paymentDue72h: (
    name: string | null,
    amount: string | number,
    currency: "USD" | "LRD",
    groupName: string,
    dueDate: Date,
  ) =>
    `Hi ${displayName(name)}, your ${fmtAmount(amount, currency)} for ${groupName} is due in 3 days (${fmtDate(dueDate)}). Get ready!`,

  paymentDueToday: (
    name: string | null,
    amount: string | number,
    currency: "USD" | "LRD",
    groupName: string,
  ) =>
    `Today is the day — your ${fmtAmount(amount, currency)} for ${groupName} is due. Pay now to keep the group on track.`,

  lateFlaggedSelf: (
    name: string | null,
    amount: string | number,
    currency: "USD" | "LRD",
    groupName: string,
  ) =>
    `${displayName(name)}, your ${fmtAmount(amount, currency)} for ${groupName} is 48+ hours late. Your group is waiting on you — please pay today.`,

  agreementRequired: (
    name: string | null,
    groupName: string,
    agreementUrl: string,
  ) =>
    `Hi ${displayName(name)}, before we can accept your payment for ${groupName} you need to agree to the Circle terms. Open: ${agreementUrl}. We'll return your funds if we received them — otherwise no charge has been made.`,

  lateBroadcastToPeer: (
    peerName: string | null,
    lateName: string | null,
    groupName: string,
  ) =>
    `Hi ${displayName(peerName)}, ${displayName(lateName)} hasn't paid their share for ${groupName} yet. The payout is on hold until everyone pays.`,

  paymentDue48h: (
    name: string | null,
    amount: string | number,
    currency: "USD" | "LRD",
    groupName: string,
    dueDate: Date,
  ) =>
    `Hi ${displayName(name)}, your ${fmtAmount(amount, currency)} payment for ${groupName} is due in 2 days (${fmtDate(dueDate)}). Pay on time to keep your group strong!`,

  paymentDue24h: (
    name: string | null,
    amount: string | number,
    currency: "USD" | "LRD",
    groupName: string,
    dueDate: Date,
  ) =>
    `Reminder: your ${fmtAmount(amount, currency)} for ${groupName} is due tomorrow (${fmtDate(dueDate)}). Don't miss it!`,

  paymentConfirmed: (
    name: string | null,
    amount: string | number,
    currency: "USD" | "LRD",
    groupName: string,
    ref: string,
  ) =>
    `Your ${fmtAmount(amount, currency)} payment for ${groupName} was confirmed. Reference: ${ref}. Thank you!`,

  roundPayout: (
    name: string | null,
    amount: string | number,
    currency: "USD" | "LRD",
    groupName: string,
    ref: string,
  ) =>
    `Good news ${displayName(name)}! Your turn in ${groupName} has come — ${fmtAmount(amount, currency)} is on its way. Reference: ${ref}.`,
};
