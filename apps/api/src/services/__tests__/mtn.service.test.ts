import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

// ─── helpers ─────────────────────────────────────────────────────────────────

function mockFetchOnce(body: unknown, status = 200) {
  return vi.spyOn(global, "fetch").mockResolvedValueOnce(
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    }),
  );
}

function mockTokenThenResponse(apiBody: unknown, apiStatus = 200) {
  const fetchSpy = vi.spyOn(global, "fetch");
  // first call = token endpoint
  fetchSpy.mockResolvedValueOnce(
    new Response(
      JSON.stringify({ access_token: "test-bearer", expires_in: 3600, issued_at: String(Date.now()) }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    ),
  );
  // second call = actual API
  fetchSpy.mockResolvedValueOnce(
    new Response(JSON.stringify(apiBody), {
      status: apiStatus,
      headers: { "Content-Type": "application/json" },
    }),
  );
  return fetchSpy;
}

// ─── Stub mode (no credentials configured) ───────────────────────────────────

describe("mtn.service – stub mode", () => {
  // env vars deliberately absent; module uses empty-string defaults → stubs
  let svc: typeof import("../mtn.service.js");

  beforeEach(async () => {
    vi.resetModules();
    svc = await import("../mtn.service.js");
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("fetchPlatformToken returns stub token", async () => {
    const result = await svc.fetchPlatformToken();
    expect(result.access_token).toBe("stub-platform-token");
    expect(result.token_type).toBe("BearerToken");
    expect(result.expires_in).toBe(3599);
  });

  it("getAccountHolderInfo returns active stub for any MSISDN", async () => {
    const info = await svc.getAccountHolderInfo("231776000000");
    expect(info.sub).toBe("231776000000");
    expect(info.status).toBe("ACTIVE");
    expect(info.active).toBe(true);
  });

  it("getCustomerKyc returns full stub KYC record", async () => {
    const kyc = await svc.getCustomerKyc("231776000000");
    expect(kyc.idType).toBeDefined();
    expect(kyc.dateOfBirth).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(kyc.firstName).toBeDefined();
    expect(kyc.lastName).toBeDefined();
  });

  it("isAccountActive returns true in stub mode", async () => {
    expect(await svc.isAccountActive("231776000000")).toBe(true);
  });

  it("requestToPay returns a stub reference ID string", async () => {
    const ref = await svc.requestToPay({
      msisdn: "231776000000",
      amount: 10,
      currency: "LRD",
      externalId: "ext-001",
    });
    expect(typeof ref).toBe("string");
    expect(ref).toMatch(/^stub-rtp-/);
  });

  it("getRequestToPayStatus returns SUCCESSFUL stub", async () => {
    const status = await svc.getRequestToPayStatus("fake-ref-id");
    expect(status.referenceId).toBe("fake-ref-id");
    expect(status.status).toBe("SUCCESSFUL");
    expect(status.financialTransactionId).toBeDefined();
  });

  it("disburseTransfer returns a stub reference ID string", async () => {
    const ref = await svc.disburseTransfer({
      msisdn: "231776000001",
      amount: 50,
      currency: "LRD",
      externalId: "disb-001",
    });
    expect(ref).toMatch(/^stub-disb-/);
  });

  it("getDisbursementStatus returns SUCCESSFUL stub", async () => {
    const status = await svc.getDisbursementStatus("fake-disb-ref");
    expect(status.status).toBe("SUCCESSFUL");
    expect(status.referenceId).toBe("fake-disb-ref");
  });

  it("createPayment returns stub with correct shape", async () => {
    const result = await svc.createPayment({
      msisdn: "231776000000",
      amount: 25,
      currency: "USD",
      clientCorrelator: "corr-001",
    });
    expect(result.statusCode).toBe("0000");
    expect(result.statusMessage).toBe("success");
    expect(result.paymentAmount?.units).toBe("USD");
    expect(result.paymentAmount?.amount).toBe("25");
  });

  it("createPaymentLink returns stub URL", async () => {
    const result = await svc.createPaymentLink({
      msisdn: "231776000000",
      amount: 10,
      currency: "LRD",
      clientCorrelator: "link-001",
    });
    expect(result.paymentLink).toMatch(/^https:\/\//);
    expect(result.expirationDateTime).toBeDefined();
  });

  it("reversePayment returns stub reversal", async () => {
    const result = await svc.reversePayment({
      originalTransactionId: "orig-txn-001",
      msisdn: "231776000000",
      amount: 10,
      currency: "LRD",
      transactionId: "rev-txn-001",
      authorizationData: "auth-data",
    });
    expect(result.statusCode).toBe("0000");
    expect(result.statusMessage).toBe("reversed");
  });

  it("sendSms logs in stub mode and returns PENDING", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const result = await svc.sendSms({ to: "231776000000", message: "Hello!" });
    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining("231776000000"));
    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining("Hello!"));
    expect(result.statusCode).toBe("0000");
    expect(result.status).toBe("PENDING");
    logSpy.mockRestore();
  });

  it("sendSms accepts array of recipients in stub mode", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    await svc.sendSms({ to: ["231776000001", "231776000002"], message: "Broadcast" });
    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining("231776000001"));
    logSpy.mockRestore();
  });

  it("registerSmsSubscription returns stub subscriptionId", async () => {
    const result = await svc.registerSmsSubscription({
      callbackUrl: "https://bamboo.app/webhooks/mtn-mo",
      targetSystem: "Bamboo",
    });
    expect(result.subscriptionId).toMatch(/^stub-sub-/);
  });

  it("submitWithdrawal returns stub with SUCCESSFUL status", async () => {
    const result = await svc.submitWithdrawal({
      customerId: "231776000000",
      amount: 100,
      currency: "LRD",
      externalReference: "wd-001",
    });
    expect(result.statusCode).toBe("0000");
    expect(result.status).toBe("SUCCESSFUL");
    expect(result.transactionId).toMatch(/^stub-wd-/);
  });

  it("requestToWithdraw returns a stub reference ID", async () => {
    const ref = await svc.requestToWithdraw({
      msisdn: "231776000000",
      amount: 100,
      currency: "LRD",
      externalId: "rtw-001",
    });
    expect(ref).toMatch(/^stub-rtw-/);
  });

  it("getRequestToWithdrawStatus returns SUCCESSFUL stub", async () => {
    const status = await svc.getRequestToWithdrawStatus("fake-rtw-ref");
    expect(status.referenceId).toBe("fake-rtw-ref");
    expect(status.status).toBe("SUCCESSFUL");
  });
});

// ─── MtnApiError ─────────────────────────────────────────────────────────────

describe("MtnApiError", () => {
  let svc: typeof import("../mtn.service.js");

  beforeEach(async () => {
    vi.resetModules();
    svc = await import("../mtn.service.js");
  });

  it("is an instance of Error", () => {
    const err = new svc.MtnApiError("failed", 401);
    expect(err).toBeInstanceOf(Error);
    expect(err).toBeInstanceOf(svc.MtnApiError);
  });

  it("carries statusCode and message", () => {
    const err = new svc.MtnApiError("Not authorized", 401);
    expect(err.statusCode).toBe(401);
    expect(err.message).toBe("Not authorized");
    expect(err.name).toBe("MtnApiError");
  });
});

// ─── Real mode — MoMo token fetch ────────────────────────────────────────────

describe("mtn.service – MoMo token fetch", () => {
  beforeEach(async () => {
    vi.resetModules();
    vi.stubEnv("MTN_SUBSCRIPTION_KEY", "test-sub-key");
    vi.stubEnv("MTN_API_USER_ID", "test-user-id");
    vi.stubEnv("MTN_API_KEY", "test-api-key");
    vi.stubEnv("MTN_TARGET_ENV", "mtnliberia");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("requestToPay fetches a MoMo token then POSTs to requesttopay", async () => {
    const fetchSpy = vi.spyOn(global, "fetch");

    // 1st call: token
    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ access_token: "momo-bearer", expires_in: 3600 }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    // 2nd call: requesttopay → 202
    fetchSpy.mockResolvedValueOnce(new Response(null, { status: 202 }));

    const svc = await import("../mtn.service.js");
    const ref = await svc.requestToPay({
      msisdn: "231776000000",
      amount: 10,
      currency: "LRD",
      externalId: "ext-rtp-001",
    });

    expect(typeof ref).toBe("string");
    // token call
    const [tokenCall] = fetchSpy.mock.calls;
    expect(tokenCall[0]).toContain("/collection/token/");
    const tokenHeaders = tokenCall[1]?.headers as Record<string, string>;
    expect(tokenHeaders["Ocp-Apim-Subscription-Key"]).toBe("test-sub-key");
    expect(tokenHeaders["Authorization"]).toMatch(/^Basic /);

    // requesttopay call
    const [, rtpCall] = fetchSpy.mock.calls;
    expect(rtpCall[0]).toContain("/collection/v1_0/requesttopay");
    expect(rtpCall[1]?.method).toBe("POST");
    const rtpHeaders = rtpCall[1]?.headers as Record<string, string>;
    expect(rtpHeaders["Authorization"]).toBe("Bearer momo-bearer");
    expect(rtpHeaders["X-Target-Environment"]).toBe("mtnliberia");
    expect(rtpHeaders["X-Reference-Id"]).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
  });

  it("requestToPay throws MtnApiError when provider returns non-202", async () => {
    const fetchSpy = vi.spyOn(global, "fetch");
    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ access_token: "momo-bearer", expires_in: 3600 }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ message: "bad request" }), { status: 400 }),
    );

    const svc = await import("../mtn.service.js");
    await expect(
      svc.requestToPay({ msisdn: "231776000000", amount: 10, currency: "LRD", externalId: "x" }),
    ).rejects.toMatchObject({ name: "MtnApiError", statusCode: 400 });
  });

  it("disburseTransfer POSTs to disbursement transfer endpoint", async () => {
    const fetchSpy = vi.spyOn(global, "fetch");
    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ access_token: "momo-bearer", expires_in: 3600 }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    fetchSpy.mockResolvedValueOnce(new Response(null, { status: 202 }));

    const svc = await import("../mtn.service.js");
    const ref = await svc.disburseTransfer({
      msisdn: "231776000001",
      amount: 50,
      currency: "LRD",
      externalId: "disb-ext-001",
    });

    expect(typeof ref).toBe("string");
    const [, disbCall] = fetchSpy.mock.calls;
    expect(disbCall[0]).toContain("/disbursement/v1_0/transfer");
    expect(disbCall[1]?.method).toBe("POST");

    const body = JSON.parse(disbCall[1]?.body as string);
    expect(body.payee.partyId).toBe("231776000001");
    expect(body.payee.partyIdType).toBe("MSISDN");
    expect(body.amount).toBe("50");
    expect(body.currency).toBe("LRD");
  });

  it("getMomoToken throws MtnApiError when token endpoint fails", async () => {
    vi.spyOn(global, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 }),
    );

    const svc = await import("../mtn.service.js");
    await expect(
      svc.requestToPay({ msisdn: "231776000000", amount: 1, currency: "LRD", externalId: "x" }),
    ).rejects.toMatchObject({ name: "MtnApiError", statusCode: 401 });
  });
});

// ─── Real mode — Platform OAuth V1 ───────────────────────────────────────────

describe("mtn.service – Platform OAuth V1", () => {
  beforeEach(async () => {
    vi.resetModules();
    vi.stubEnv("MTN_CONSUMER_KEY", "test-consumer-key");
    vi.stubEnv("MTN_CONSUMER_SECRET", "test-consumer-secret");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("fetchPlatformToken POSTs client_credentials to token path", async () => {
    const fetchSpy = mockFetchOnce({
      access_token: "platform-bearer",
      token_type: "BearerToken",
      expires_in: 3599,
      issued_at: String(Date.now()),
    });

    const svc = await import("../mtn.service.js");
    const result = await svc.fetchPlatformToken();

    expect(result.access_token).toBe("platform-bearer");
    expect(fetchSpy).toHaveBeenCalledOnce();

    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toContain("/v1/oauth/access_token");
    expect(init?.method).toBe("POST");

    const body = new URLSearchParams(init?.body as string);
    expect(body.get("grant_type")).toBe("client_credentials");
    expect(body.get("client_id")).toBe("test-consumer-key");
    expect(body.get("client_secret")).toBe("test-consumer-secret");
  });

  it("getAccountHolderInfo calls platform API with Bearer token", async () => {
    const fetchSpy = mockTokenThenResponse({
      sub: "231776000000",
      name: "Test User",
      status: "ACTIVE",
      active: true,
    });

    const svc = await import("../mtn.service.js");
    const info = await svc.getAccountHolderInfo("231776000000");

    expect(info.sub).toBe("231776000000");
    expect(info.status).toBe("ACTIVE");

    const [, apiCall] = fetchSpy.mock.calls;
    expect(apiCall[0]).toContain("/v1/accountholder/MSISDN/231776000000/basicuserinfo");
    const headers = apiCall[1]?.headers as Record<string, string>;
    expect(headers["Authorization"]).toBe("Bearer test-bearer");
  });

  it("getCustomerKyc calls /v1/customers/{msisdn}/kyc", async () => {
    const fetchSpy = mockTokenThenResponse({
      idType: "PASSPORT",
      idNumber: "LB123456",
      dateOfBirth: "1990-05-01",
      gender: "Male",
      firstName: "John",
      lastName: "Doe",
    });

    const svc = await import("../mtn.service.js");
    const kyc = await svc.getCustomerKyc("231776000000");

    expect(kyc.idType).toBe("PASSPORT");
    expect(kyc.firstName).toBe("John");
    expect(Object.keys(kyc)).not.toContain("_links"); // stripped by service

    const [, apiCall] = fetchSpy.mock.calls;
    expect(apiCall[0]).toContain("/v1/customers/231776000000/kyc");
  });

  it("getCustomerKyc passes startDate/endDate as query params", async () => {
    const fetchSpy = mockTokenThenResponse({ firstName: "Jane" });

    const svc = await import("../mtn.service.js");
    await svc.getCustomerKyc("231776000000", { startDate: "20240101", endDate: "20241231" });

    const [, apiCall] = fetchSpy.mock.calls;
    expect(apiCall[0]).toContain("startDate=20240101");
    expect(apiCall[0]).toContain("endDate=20241231");
  });

  it("getCustomerKyc throws MtnApiError on 404", async () => {
    const fetchSpy = vi.spyOn(global, "fetch");
    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ access_token: "t", expires_in: 3600, issued_at: "0" }), { status: 200, headers: { "Content-Type": "application/json" } }),
    );
    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ statusMessage: "Not found" }), { status: 404 }),
    );

    const svc = await import("../mtn.service.js");
    await expect(svc.getCustomerKyc("231776999999")).rejects.toMatchObject({
      name: "MtnApiError",
      statusCode: 404,
    });
  });

  it("sendSms POSTs to SMS V3 outbound endpoint when service code is set", async () => {
    vi.stubEnv("MTN_SMS_SERVICE_CODE", "12345");
    vi.resetModules();

    const fetchSpy = mockTokenThenResponse({
      statusCode: "0000",
      statusMessage: "Successful",
      transactionId: "txn-sms-001",
      data: { status: "PENDING" },
    });

    const svc = await import("../mtn.service.js");
    const result = await svc.sendSms({ to: "231776000000", message: "Pay your contribution!" });

    expect(result.statusCode).toBe("0000");
    expect(result.status).toBe("PENDING");

    const [, smsCall] = fetchSpy.mock.calls;
    expect(smsCall[0]).toContain("/v3/sms/messages/sms/outbound");

    const body = JSON.parse(smsCall[1]?.body as string);
    expect(body.receiverAddress).toEqual(["231776000000"]);
    expect(body.message).toBe("Pay your contribution!");
    expect(body.serviceCode).toBe("12345");
    expect(body.senderAddress).toBe("BAMBOO");
  });

  it("createPayment POSTs to /v1/payments", async () => {
    const fetchSpy = mockTokenThenResponse({
      transactionId: "pay-txn-001",
      statusCode: "0000",
      statusMessage: "success",
    });

    const svc = await import("../mtn.service.js");
    const result = await svc.createPayment({
      msisdn: "231776000000",
      amount: 5,
      currency: "USD",
      clientCorrelator: "corr-pay-001",
      description: "Circle contribution",
    });

    expect(result.statusCode).toBe("0000");

    const [, payCall] = fetchSpy.mock.calls;
    expect(payCall[0]).toContain("/v1/payments");
    const body = JSON.parse(payCall[1]?.body as string);
    expect(body.payer.payerId).toBe("231776000000");
    expect(body.amount.amount).toBe("5");
    expect(body.amount.units).toBe("USD");
    expect(body.paymentMethod.type).toBe("MobileMoney");
  });

  it("submitWithdrawal POSTs to /v1/withdraw with AYO callingSystem", async () => {
    const fetchSpy = mockTokenThenResponse({
      statusCode: "0000",
      statusMessage: "success",
      providerTransactionId: "prov-001",
      data: { transactionId: "txn-wd-001", status: "SUCCESSFUL" },
    });

    const svc = await import("../mtn.service.js");
    const result = await svc.submitWithdrawal({
      customerId: "231776000000",
      amount: 200,
      currency: "LRD",
      externalReference: "wd-ext-001",
      description: "Circle payout withdrawal",
    });

    expect(result.statusCode).toBe("0000");
    expect(result.transactionId).toBe("txn-wd-001");
    expect(result.status).toBe("SUCCESSFUL");

    const [, wdCall] = fetchSpy.mock.calls;
    expect(wdCall[0]).toContain("/v1/withdraw");
    const body = JSON.parse(wdCall[1]?.body as string);
    expect(body.callingSystem).toBe("AYO");
    expect(body.amount.units).toBe("LRD");
    expect(body.amount.amount).toBe(200);
  });

  it("uses MTN_PLATFORM_TOKEN_PATH override if set", async () => {
    vi.stubEnv("MTN_PLATFORM_TOKEN_PATH", "/oauth/client_credential/accesstoken");
    vi.resetModules();

    const fetchSpy = mockFetchOnce({
      access_token: "legacy-bearer",
      token_type: "BearerToken",
      expires_in: 3599,
      issued_at: String(Date.now()),
    });

    const svc = await import("../mtn.service.js");
    const result = await svc.fetchPlatformToken();
    expect(result.access_token).toBe("legacy-bearer");
    expect(fetchSpy.mock.calls[0][0]).toContain("/oauth/client_credential/accesstoken");
  });

  it("x-api-key auth skips OAuth token fetch", async () => {
    vi.stubEnv("MTN_X_API_KEY", "my-x-api-key");
    vi.stubEnv("MTN_SMS_SERVICE_CODE", "12345");
    vi.resetModules();

    const fetchSpy = vi.spyOn(global, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          statusCode: "0000",
          statusMessage: "Successful",
          data: { status: "PENDING" },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const svc = await import("../mtn.service.js");
    await svc.sendSms({ to: "231776000000", message: "Test" });

    // Only one fetch call — no token prefetch
    expect(fetchSpy).toHaveBeenCalledOnce();
    const headers = fetchSpy.mock.calls[0][1]?.headers as Record<string, string>;
    expect(headers["x-api-key"]).toBe("my-x-api-key");
    expect(headers["Authorization"]).toBeUndefined();
  });
});

// ─── Token caching ────────────────────────────────────────────────────────────

describe("mtn.service – token caching", () => {
  beforeEach(async () => {
    vi.resetModules();
    vi.stubEnv("MTN_CONSUMER_KEY", "key");
    vi.stubEnv("MTN_CONSUMER_SECRET", "secret");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("reuses platform token across multiple calls within TTL", async () => {
    const fetchSpy = vi.spyOn(global, "fetch");

    // Token response
    const tokenResponse = () =>
      new Response(
        JSON.stringify({ access_token: "cached-token", expires_in: 3600, issued_at: String(Date.now()) }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    // API responses
    const apiResponse = () =>
      new Response(
        JSON.stringify({ sub: "231776000000", status: "ACTIVE", active: true }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );

    fetchSpy
      .mockResolvedValueOnce(tokenResponse()) // token — only fetched once
      .mockResolvedValueOnce(apiResponse())   // first API call
      .mockResolvedValueOnce(apiResponse());  // second API call

    const svc = await import("../mtn.service.js");
    await svc.getAccountHolderInfo("231776000000");
    await svc.getAccountHolderInfo("231776000001");

    // 3 total calls: 1 token + 2 API (token was cached)
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });
});
