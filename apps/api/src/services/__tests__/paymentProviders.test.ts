import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Provider modules read credentials at call time, so each test stubs env and
// re-imports fresh copies.

function tokenResponse() {
  return new Response(JSON.stringify({ access_token: "momo-bearer", expires_in: 3600 }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

function stubMtnCreds() {
  vi.stubEnv("MTN_SUBSCRIPTION_KEY", "sub");
  vi.stubEnv("MTN_API_USER_ID", "user");
  vi.stubEnv("MTN_API_KEY", "key");
  vi.stubEnv("MTN_TARGET_ENV", "mtnliberia");
  vi.stubEnv("MTN_BASE_URL", "https://momo.example");
}

function clearMtnCreds() {
  for (const k of [
    "MTN_SUBSCRIPTION_KEY", "MTN_API_USER_ID", "MTN_API_KEY",
    "MTN_COLLECTION_SUBSCRIPTION_KEY", "MTN_COLLECTION_API_USER_ID", "MTN_COLLECTION_API_KEY",
    "MTN_DISBURSEMENT_SUBSCRIPTION_KEY", "MTN_DISBURSEMENT_API_USER_ID", "MTN_DISBURSEMENT_API_KEY",
    "MTN_TARGET_ENV", "MTN_BASE_URL", "MTN_CONSUMER_KEY", "MTN_CONSUMER_SECRET", "MTN_X_API_KEY",
  ]) {
    vi.stubEnv(k, "");
  }
}

beforeEach(() => {
  vi.resetModules();
  clearMtnCreds();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

// ─── Stubs fail loudly in production ─────────────────────────────────────────

describe("stubs in production", () => {
  beforeEach(() => vi.stubEnv("NODE_ENV", "production"));

  it("MTN requestToPay refuses to fabricate a reference", async () => {
    const mtn = await import("../mtn.service.js");
    await expect(
      mtn.requestToPay({ msisdn: "231770000000", amount: 5, currency: "USD", externalId: "x" }),
    ).rejects.toMatchObject({ name: "PaymentStubForbidden" });
  });

  it("MTN status lookups refuse to fabricate SUCCESSFUL", async () => {
    const mtn = await import("../mtn.service.js");
    await expect(mtn.getRequestToPayStatus("ref")).rejects.toMatchObject({ name: "PaymentStubForbidden" });
    await expect(mtn.getDisbursementStatus("ref")).rejects.toMatchObject({ name: "PaymentStubForbidden" });
  });

  it("MTN KYC refuses to fabricate an identity", async () => {
    const mtn = await import("../mtn.service.js");
    await expect(mtn.getCustomerKyc("231770000000")).rejects.toMatchObject({ name: "PaymentStubForbidden" });
  });

  it("Orange collection is unavailable rather than mocked (no Tola)", async () => {
    const cp = await import("../collectionProvider.service.js");
    expect(cp.isCollectionAvailable("orange")).toBe(false);
    expect(() => cp.prepareCollection("orange")).toThrow(/not available/);
    await expect(
      cp.startCollection({
        method: "orange", rail: "mock", referenceId: "r", msisdn: "0770000000", amount: 5, currency: "USD",
      }),
    ).rejects.toMatchObject({ name: "CollectionUnavailable", statusCode: 503 });
  });

  it("Orange payouts are unavailable rather than stubbed as accepted", async () => {
    const d = await import("../disbursement.service.js");
    expect(d.isDisbursementAvailable("orange")).toBe(false);
    expect(() => d.prepareDisbursement("orange")).toThrow(/not available/);
    await expect(
      d.initiateDisbursement({
        provider: "orange", rail: "mock", recipientMsisdn: "0770000000", amount: 5, currency: "USD", referenceId: "r",
      }),
    ).rejects.toMatchObject({ name: "DisbursementUnavailable" });
  });

  it("MTN payout without credentials surfaces as DisbursementUnavailable", async () => {
    const d = await import("../disbursement.service.js");
    await expect(
      d.initiateDisbursement({
        provider: "mtn", rail: "mtn", recipientMsisdn: "0770000000", amount: 5, currency: "USD", referenceId: "r",
      }),
    ).rejects.toMatchObject({ name: "DisbursementUnavailable" });
  });
});

describe("stubs outside production", () => {
  it("MTN requestToPay stub echoes the caller's reference", async () => {
    const mtn = await import("../mtn.service.js");
    const ref = await mtn.requestToPay({
      msisdn: "231770000000", amount: 5, currency: "USD", externalId: "x", referenceId: "my-ref",
    });
    expect(ref).toBe("my-ref");
  });
});

// ─── Boot check ──────────────────────────────────────────────────────────────

describe("assertPaymentConfig", () => {
  it("throws in production without MTN credentials", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const cfg = await import("../../lib/paymentConfig.js");
    expect(() => cfg.assertPaymentConfig()).toThrow(/Refusing to start in production/);
  });

  it("passes in production with shared MTN credentials", async () => {
    vi.stubEnv("NODE_ENV", "production");
    stubMtnCreds();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const cfg = await import("../../lib/paymentConfig.js");
    expect(() => cfg.assertPaymentConfig()).not.toThrow();
  });

  it("only warns outside production", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const cfg = await import("../../lib/paymentConfig.js");
    expect(() => cfg.assertPaymentConfig()).not.toThrow();
  });

  it("product-specific credentials win over shared ones", async () => {
    stubMtnCreds();
    vi.stubEnv("MTN_DISBURSEMENT_SUBSCRIPTION_KEY", "disb-sub");
    const cfg = await import("../../lib/paymentConfig.js");
    expect(cfg.momoCredentials("disbursement").subscriptionKey).toBe("disb-sub");
    expect(cfg.momoCredentials("collection").subscriptionKey).toBe("sub");
  });
});

// ─── Live MTN behaviour ──────────────────────────────────────────────────────

describe("MTN with credentials", () => {
  beforeEach(() => stubMtnCreds());

  it("requestToPay sends the caller's reference as X-Reference-Id and externalId", async () => {
    const fetchSpy = vi.spyOn(global, "fetch");
    fetchSpy.mockResolvedValueOnce(tokenResponse());
    fetchSpy.mockResolvedValueOnce(new Response(null, { status: 202 }));
    const cp = await import("../collectionProvider.service.js");

    const ref = "0b7e6f0e-8d0c-4b8e-9a7c-2f1d1f6f2a11";
    const out = await cp.startCollection({
      method: "lonestar", rail: "mtn", referenceId: ref, msisdn: "0770000000", amount: 5, currency: "USD",
    });

    expect(out.transactionRef).toBe(ref);
    const [, call] = fetchSpy.mock.calls;
    const headers = call[1]?.headers as Record<string, string>;
    expect(headers["X-Reference-Id"]).toBe(ref);
    const body = JSON.parse(call[1]?.body as string);
    expect(body.externalId).toBe(ref);
    expect(body.payer.partyId).toBe("231770000000");
  });

  it("a 409 on a re-sent reference counts as already accepted", async () => {
    const fetchSpy = vi.spyOn(global, "fetch");
    fetchSpy.mockResolvedValueOnce(tokenResponse());
    fetchSpy.mockResolvedValueOnce(new Response(null, { status: 409 }));
    const mtn = await import("../mtn.service.js");

    await expect(
      mtn.disburseTransfer({
        msisdn: "231770000000", amount: 5, currency: "USD", externalId: "r", referenceId: "r",
      }),
    ).resolves.toBe("r");
  });

  it("checkDisbursement maps 404 to not_found", async () => {
    const fetchSpy = vi.spyOn(global, "fetch");
    fetchSpy.mockResolvedValueOnce(tokenResponse());
    fetchSpy.mockResolvedValueOnce(new Response("{}", { status: 404 }));
    const d = await import("../disbursement.service.js");

    await expect(d.checkDisbursement("mtn", "r", "mtn", { createdAt: new Date() })).resolves.toEqual({ status: "not_found" });
  });

  it("checkCollection maps SUCCESSFUL with the provider transaction id", async () => {
    const fetchSpy = vi.spyOn(global, "fetch");
    fetchSpy.mockResolvedValueOnce(tokenResponse());
    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ status: "SUCCESSFUL", financialTransactionId: "ftx-1" }), { status: 200 }),
    );
    const cp = await import("../collectionProvider.service.js");

    await expect(cp.checkCollection("lonestar", "r", "mtn", { createdAt: new Date() })).resolves.toMatchObject({
      status: "succeeded",
      providerTxnId: "ftx-1",
    });
  });

  it("a 4xx transfer response is a rejection (nothing was sent)", async () => {
    const fetchSpy = vi.spyOn(global, "fetch");
    fetchSpy.mockResolvedValueOnce(tokenResponse());
    fetchSpy.mockResolvedValueOnce(new Response("{}", { status: 400 }));
    const d = await import("../disbursement.service.js");

    await expect(
      d.initiateDisbursement({
        provider: "mtn", rail: "mtn", recipientMsisdn: "0770000000", amount: 5, currency: "USD", referenceId: "r",
      }),
    ).rejects.toMatchObject({ name: "DisbursementRejected" });
  });

  it("a 5xx transfer response is unavailable and retryable (it may have landed)", async () => {
    const fetchSpy = vi.spyOn(global, "fetch");
    fetchSpy.mockResolvedValueOnce(tokenResponse());
    fetchSpy.mockResolvedValueOnce(new Response("{}", { status: 503 }));
    const d = await import("../disbursement.service.js");

    await expect(
      d.initiateDisbursement({
        provider: "mtn", rail: "mtn", recipientMsisdn: "0770000000", amount: 5, currency: "USD", referenceId: "r",
      }),
    ).rejects.toMatchObject({ name: "DisbursementUnavailable", retryable: true });
  });
});

describe("helpers", () => {
  it("mapMtnStatus normalises provider statuses", async () => {
    const cp = await import("../collectionProvider.service.js");
    expect(cp.mapMtnStatus("SUCCESSFUL")).toBe("succeeded");
    expect(cp.mapMtnStatus("FAILED")).toBe("failed");
    expect(cp.mapMtnStatus("REJECTED")).toBe("failed");
    expect(cp.mapMtnStatus("PENDING")).toBe("pending");
  });

  it("toMsisdn produces 231-prefixed digits", async () => {
    const cp = await import("../collectionProvider.service.js");
    expect(cp.toMsisdn("+231 77 000 0000")).toBe("231770000000");
    expect(cp.toMsisdn("0770000000")).toBe("231770000000");
    expect(cp.toMsisdn("770000000")).toBe("231770000000");
  });
});
