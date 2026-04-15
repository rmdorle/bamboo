// Mock of the Lonestar Cell MobileMoney / MTN-adjacent API.
// Same shape as the Orange Money mock so the payment service can treat them
// uniformly and swap either for a real HTTP client later.

export interface LonestarInitiateInput {
  phoneNumber: string;
  amount: number;
  currency: "USD" | "LRD";
  externalRef: string;
}

export interface LonestarInitiateResponse {
  transactionRef: string;
  status: "pending" | "confirmed" | "failed";
  providerMessage?: string;
}

export interface LonestarStatusResponse {
  transactionRef: string;
  status: "pending" | "confirmed" | "failed";
  providerMessage?: string;
}

const DELAY_MS = 3000;

export async function lonestarInitiate(
  input: LonestarInitiateInput,
): Promise<LonestarInitiateResponse> {
  await new Promise((r) => setTimeout(r, DELAY_MS));

  if (process.env.MOCK_LONESTAR_UNAVAILABLE === "1") {
    const err: Error & { statusCode?: number } = new Error("Lonestar MobileMoney is unavailable");
    err.statusCode = 503;
    throw err;
  }

  if (input.amount <= 0) {
    return {
      transactionRef: `LS${Date.now()}`,
      status: "failed",
      providerMessage: "Invalid amount",
    };
  }

  const ref = `LC${Math.floor(Math.random() * 1_000_000_000)
    .toString()
    .padStart(9, "0")}`;

  return {
    transactionRef: ref,
    status: "pending",
    providerMessage: "Subscriber confirmation requested",
  };
}

const completions = new Map<string, number>();

export async function lonestarStatus(
  transactionRef: string,
): Promise<LonestarStatusResponse> {
  const firstSeen = completions.get(transactionRef) ?? Date.now();
  if (!completions.has(transactionRef)) {
    completions.set(transactionRef, firstSeen);
  }
  const elapsed = Date.now() - firstSeen;

  if (elapsed >= 8000) {
    return { transactionRef, status: "confirmed", providerMessage: "OK" };
  }
  return { transactionRef, status: "pending", providerMessage: "Awaiting subscriber PIN" };
}
