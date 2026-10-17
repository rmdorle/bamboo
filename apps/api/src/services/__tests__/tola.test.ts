import crypto from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Client + parsing + routing tests. No database: the event store paths are
// covered by the end-to-end smoke run.

vi.mock("../../lib/prisma.js", () => ({ prisma: {} }));

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function stubTola() {
  vi.stubEnv("TOLA_BASE_URL", "https://tola.example/walletapi/relay/");
  vi.stubEnv("TOLA_USERNAME", "u");
  vi.stubEnv("TOLA_PASSWORD", "p");
  vi.stubEnv("TOLA_HMAC_KEY", "");
}

const charge = {
  type: "charge" as const,
  operator: "orange" as const,
  msisdn: "231770000001",
  amountMinor: 1050,
  currency: "USD" as const,
  sourceReference: "0123456789abcdef0123456789abcdef",
};

beforeEach(() => {
  vi.resetModules();
  stubTola();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("createTolaTransaction", () => {
  it("posts the documented body with Basic auth and integer cents", async () => {
    const fetchSpy = vi.spyOn(global, "fetch").mockResolvedValueOnce(json({ success: true, reference: "1.2.3.4" }));
    const tola = await import("../tola.service.js");

    await expect(tola.createTolaTransaction(charge)).resolves.toEqual({
      kind: "accepted",
      reference: "1.2.3.4",
      paymentUrl: undefined,
    });

    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toBe("https://tola.example/walletapi/relay/transaction");
    const headers = init!.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Basic ${Buffer.from("u:p").toString("base64")}`);
    expect(JSON.parse(init!.body as string)).toEqual({
      msisdn: "231770000001",
      type: "charge",
      channel: "LIBERIA.ORANGE",
      currency: "USD",
      amount: 1050,
      sourcereference: charge.sourceReference,
    });
  });

  it("signs with HMAC-SHA256(key, timestamp:body) when a key is set", async () => {
    vi.stubEnv("TOLA_HMAC_KEY", "secret");
    const fetchSpy = vi.spyOn(global, "fetch").mockResolvedValueOnce(json({ success: true, reference: "r" }));
    const tola = await import("../tola.service.js");

    await tola.createTolaTransaction(charge);
    const init = fetchSpy.mock.calls[0]![1]!;
    const headers = init.headers as Record<string, string>;
    const expected = crypto
      .createHmac("sha256", "secret")
      .update(`${headers["API-Timestamp"]}:${init.body as string}`)
      .digest("hex");
    expect(headers["API-Signature"]).toBe(expected);
  });

  it("uses the configured channel per operator", async () => {
    vi.stubEnv("TOLA_CHANNEL_MTN", "LIBERIA.LONESTAR");
    const fetchSpy = vi.spyOn(global, "fetch").mockResolvedValueOnce(json({ success: true, reference: "r" }));
    const tola = await import("../tola.service.js");
    await tola.createTolaTransaction({ ...charge, operator: "mtn" });
    expect(JSON.parse(fetchSpy.mock.calls[0]![1]!.body as string).channel).toBe("LIBERIA.LONESTAR");
  });

  it("refuses references over 32 chars before calling Tola", async () => {
    const fetchSpy = vi.spyOn(global, "fetch");
    const tola = await import("../tola.service.js");
    await expect(
      tola.createTolaTransaction({ ...charge, sourceReference: crypto.randomUUID() + "x" }),
    ).rejects.toThrow(/exceeds 32/);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it.each([
    [22, "accepted"],   // duplicate: the transaction already exists
    [29, "unavailable"],
    [33, "unavailable"],
    [100, "unavailable"],
    [6, "rejected"],
    [31, "rejected"],
  ])("error code %i → %s", async (code, kind) => {
    vi.spyOn(global, "fetch").mockResolvedValueOnce(json({ success: false, error: { code, message: "m" } }));
    const tola = await import("../tola.service.js");
    await expect(tola.createTolaTransaction(charge)).resolves.toMatchObject({ kind });
  });

  it("documented HTTP 503 means not created", async () => {
    vi.spyOn(global, "fetch").mockResolvedValueOnce(new Response("", { status: 503 }));
    const tola = await import("../tola.service.js");
    await expect(tola.createTolaTransaction(charge)).resolves.toMatchObject({ kind: "unavailable" });
  });

  it("undocumented HTTP status or network failure is uncertain", async () => {
    const tola = await import("../tola.service.js");
    vi.spyOn(global, "fetch").mockResolvedValueOnce(new Response("", { status: 502 }));
    await expect(tola.createTolaTransaction(charge)).rejects.toBeInstanceOf(tola.TolaUncertain);
    vi.spyOn(global, "fetch").mockRejectedValueOnce(new TypeError("fetch failed"));
    await expect(tola.createTolaTransaction(charge)).rejects.toBeInstanceOf(tola.TolaUncertain);
  });
});

describe("tolaRefCheck / fetchTolaEvents", () => {
  it("refCheck distinguishes found from not found", async () => {
    const tola = await import("../tola.service.js");
    vi.spyOn(global, "fetch").mockResolvedValueOnce(json({ success: true, reference: "1.2" }));
    await expect(tola.tolaRefCheck("x")).resolves.toEqual({ found: true, reference: "1.2" });
    vi.spyOn(global, "fetch").mockResolvedValueOnce(json({ success: true, reference: null }));
    await expect(tola.tolaRefCheck("x")).resolves.toEqual({ found: false, reference: null });
  });

  it("events: passes the cursor and long_poll, returns the new cursor", async () => {
    const fetchSpy = vi.spyOn(global, "fetch").mockResolvedValueOnce(
      json({ success: true, events: [], last_event: "1.106.9", num_rows: 0 }),
    );
    const tola = await import("../tola.service.js");
    await expect(tola.fetchTolaEvents("1.106.8", 20)).resolves.toEqual({ events: [], lastEvent: "1.106.9" });
    expect(String(fetchSpy.mock.calls[0]![0])).toContain("/events?last_event=1.106.8&long_poll=20");
  });

  it("events: an expired cursor raises TolaCursorLost", async () => {
    vi.spyOn(global, "fetch").mockResolvedValueOnce(
      json({ success: false, error: { code: 1, message: "Unable to locate specified last event" } }),
    );
    const tola = await import("../tola.service.js");
    await expect(tola.fetchTolaEvents("old")).rejects.toBeInstanceOf(tola.TolaCursorLost);
  });
});

describe("parseTolaEvent", () => {
  it("parses a mobile-money notification", async () => {
    vi.doMock("../reconciliation.service.js", () => ({}));
    vi.doMock("../webhook.service.js", () => ({}));
    const { parseTolaEvent } = await import("../tolaEvents.service.js");
    const ev = parseTolaEvent({
      metadata: { event_id: "1.106.8", payload_format: "mobile-money" },
      payload: {
        reference: "1.106.9", success: "false", sourcereference: "1.106.8", customerreference: "ourref",
        operatorreference: "OP1", channel: "LIBERIA.ORANGE", type: "notification", currency: "USD",
        amount: "1050", amounttype: "centile", msisdn: "231770000001", errorcode: 5, errormessage: "insufficientfunds",
        date: "2026-10-15T10:00:00Z",
      },
    });
    expect(ev).toMatchObject({
      reference: "1.106.9", type: "notification", customerReference: "ourref", success: false,
      amountMinor: 1050, currency: "USD", errorCode: 5, errorMessage: "insufficientfunds",
    });
  });

  it("parses a checkout event under its own namespace", async () => {
    vi.doMock("../reconciliation.service.js", () => ({}));
    vi.doMock("../webhook.service.js", () => ({}));
    const { parseTolaEvent } = await import("../tolaEvents.service.js");
    const ev = parseTolaEvent({
      metadata: { event_id: "wc_1", payload_format: "checkout" },
      payload: { checkout_reference: "00FF", status: "funds-transferred", amount_centile: 500, iso_currency: "USD" },
    });
    expect(ev).toMatchObject({ reference: "checkout:00FF", type: "checkout", success: true, amountMinor: 500 });
  });
});

describe("rail routing", () => {
  it("defaults: Orange over Tola when configured, MTN direct", async () => {
    const cfg = await import("../../lib/paymentConfig.js");
    expect(cfg.railFor("orange")).toBe("tola");
    expect(cfg.railFor("mtn")).toBe("mtn");
  });

  it("PAYMENT_RAIL_MTN=tola routes MTN through Tola", async () => {
    vi.stubEnv("PAYMENT_RAIL_MTN", "tola");
    const cfg = await import("../../lib/paymentConfig.js");
    expect(cfg.railFor("mtn")).toBe("tola");
  });

  it("rejects an invalid rail name", async () => {
    vi.stubEnv("PAYMENT_RAIL_ORANGE", "mtn");
    const cfg = await import("../../lib/paymentConfig.js");
    expect(() => cfg.railFor("orange")).toThrow(/not a valid rail/);
  });

  it("production without Tola: Orange unavailable, boot still allowed with MTN creds", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("TOLA_BASE_URL", "");
    vi.stubEnv("MTN_SUBSCRIPTION_KEY", "s");
    vi.stubEnv("MTN_API_USER_ID", "u");
    vi.stubEnv("MTN_API_KEY", "k");
    vi.stubEnv("MTN_TARGET_ENV", "mtnliberia");
    vi.stubEnv("MTN_BASE_URL", "https://momo.example");
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
    const cfg = await import("../../lib/paymentConfig.js");
    expect(cfg.railFor("orange")).toBeNull();
    expect(() => cfg.assertPaymentConfig()).not.toThrow();
  });

  it("production with everything on Tola needs no MTN credentials", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("PAYMENT_RAIL_MTN", "tola");
    for (const k of ["MTN_SUBSCRIPTION_KEY", "MTN_API_USER_ID", "MTN_API_KEY", "MTN_BASE_URL"]) vi.stubEnv(k, "");
    vi.spyOn(console, "log").mockImplementation(() => {});
    const cfg = await import("../../lib/paymentConfig.js");
    expect(() => cfg.assertPaymentConfig()).not.toThrow();
  });

  it("references fit each rail", async () => {
    const d = await import("../disbursement.service.js");
    expect(d.newDisbursementReference("tola")).toMatch(/^[0-9a-f]{32}$/);
    expect(d.newDisbursementReference("mtn")).toMatch(/^[0-9a-f-]{36}$/);
    expect(d.mustRotateReferenceOnResend("tola")).toBe(true);
    expect(d.mustRotateReferenceOnResend("mtn")).toBe(false);
  });
});
