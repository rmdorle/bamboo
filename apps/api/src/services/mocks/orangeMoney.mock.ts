// Mock of the Orange Money collection API.
// Real implementation will POST to Orange Money's /webpayment or /merchant-payment
// endpoint and return a transaction reference plus a status. The shape here matches
// the subset we rely on, so we can swap the mock for an HTTP client later.

export interface OrangeMoneyInitiateInput {
  phoneNumber: string;
  amount: number;
  currency: "USD" | "LRD";
  // Idempotency / audit fields
  externalRef: string;
}

export interface OrangeMoneyInitiateResponse {
  transactionRef: string;
  status: "pending" | "confirmed" | "failed";
  providerMessage?: string;
}

export interface OrangeMoneyStatusResponse {
  transactionRef: string;
  status: "pending" | "confirmed" | "failed";
  providerMessage?: string;
}

const DELAY_MS = 3000;

export async function orangeMoneyInitiate(
  input: OrangeMoneyInitiateInput,
): Promise<OrangeMoneyInitiateResponse> {
  await new Promise((r) => setTimeout(r, DELAY_MS));

  // Simulate the provider occasionally being unavailable.
  if (process.env.MOCK_ORANGE_UNAVAILABLE === "1") {
    const err: Error & { statusCode?: number } = new Error("Orange Money is unavailable");
    err.statusCode = 503;
    throw err;
  }

  if (input.amount <= 0) {
    return {
      transactionRef: `OM${Date.now()}`,
      status: "failed",
      providerMessage: "Invalid amount",
    };
  }

  const ref = `MP${new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 12)}.${Math.floor(
    Math.random() * 10000,
  )
    .toString()
    .padStart(4, "0")}`;

  return {
    transactionRef: ref,
    status: "pending",
    providerMessage: "Customer USSD push sent",
  };
}

// In-memory store: the mock "completes" pending transactions after ~8 seconds
// so the frontend polling sees a realistic success path.
const completions = new Map<string, number>();

export async function orangeMoneyStatus(
  transactionRef: string,
): Promise<OrangeMoneyStatusResponse> {
  const firstSeen = completions.get(transactionRef) ?? Date.now();
  if (!completions.has(transactionRef)) {
    completions.set(transactionRef, firstSeen);
  }
  const elapsed = Date.now() - firstSeen;

  if (elapsed >= 8000) {
    return { transactionRef, status: "confirmed", providerMessage: "OK" };
  }
  return { transactionRef, status: "pending", providerMessage: "Awaiting customer PIN" };
}
