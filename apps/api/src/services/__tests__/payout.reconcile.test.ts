// Decision logic of reconcilePayout: what happens to a payout for each
// provider answer. Prisma and the disbursement client are mocked; the DB
// side of finalize/fail is covered by its compare-and-set (updateMany).

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/prisma.js", () => ({
  prisma: {
    payout: {
      findUnique: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    auditLog: { create: vi.fn() },
  },
}));

vi.mock("../disbursement.service.js", () => ({
  checkDisbursement: vi.fn(),
  initiateDisbursement: vi.fn(),
  isDisbursementAvailable: vi.fn(() => true),
  newDisbursementReference: vi.fn(() => "new-ref"),
  prepareDisbursement: vi.fn(() => ({ rail: "mtn", referenceId: "new-ref" })),
  mustRotateReferenceOnResend: vi.fn((rail: string) => rail === "tola"),
  DisbursementRejected: class extends Error {},
  DisbursementUnavailable: class extends Error {},
}));

vi.mock("../notification.service.js", () => ({ sendBulkPush: vi.fn() }));
vi.mock("../ledger.service.js", () => ({ recordLedgerEntry: vi.fn() }));
vi.mock("../exchangeRate.service.js", () => ({ getUsdToLrd: vi.fn() }));
vi.mock("../sms.service.js", () => ({ sendSMS: vi.fn(), templates: {} }));

import { prisma } from "../../lib/prisma.js";
import { checkDisbursement, initiateDisbursement } from "../disbursement.service.js";
import { reconcilePayout } from "../payout.service.js";

const payoutMock = vi.mocked(prisma.payout);
const check = vi.mocked(checkDisbursement);
const initiate = vi.mocked(initiateDisbursement);

function payout(overrides: Record<string, unknown> = {}) {
  return {
    id: "p1",
    roundId: "r1",
    recipientId: "u1",
    status: "processing",
    provider: "mtn",
    rail: "mtn",
    providerRef: "ref-1",
    recipientMsisdn: "231770000000",
    currency: "USD",
    netAmount: { toString: () => "100" },
    attempts: 1,
    dispatchedAt: new Date(),
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  // finalize/fail bail out after their compare-and-set unless a test says otherwise
  payoutMock.updateMany.mockResolvedValue({ count: 0 });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("reconcilePayout", () => {
  it("releases the payout when the provider reports success", async () => {
    payoutMock.findUnique.mockResolvedValue(payout() as never);
    check.mockResolvedValue({ status: "succeeded", providerTxnId: "ftx-9" });

    await expect(reconcilePayout("p1")).resolves.toBe("released");
    expect(payoutMock.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "p1", status: { in: ["pending", "processing"] } },
        data: expect.objectContaining({ status: "released", providerTxnId: "ftx-9" }),
      }),
    );
  });

  it("fails the payout when the provider reports FAILED", async () => {
    payoutMock.findUnique.mockResolvedValue(payout() as never);
    check.mockResolvedValue({ status: "failed", reason: "PAYEE_NOT_FOUND" });

    await expect(reconcilePayout("p1")).resolves.toBe("failed");
    expect(payoutMock.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: "failed", failureReason: "PAYEE_NOT_FOUND" } }),
    );
  });

  it("re-sends a pending payout the provider never saw, with the same reference", async () => {
    payoutMock.findUnique.mockResolvedValue(payout({ status: "pending", attempts: 1 }) as never);
    check.mockResolvedValueOnce({ status: "not_found" });
    initiate.mockRejectedValue(new Error("network down"));

    await reconcilePayout("p1");
    expect(initiate).toHaveBeenCalledWith(expect.objectContaining({ referenceId: "ref-1" }));
  });

  it("on Tola, re-sends under a NEW reference (the not-found answer burned the old one)", async () => {
    payoutMock.findUnique.mockResolvedValue(
      payout({ status: "pending", attempts: 1, rail: "tola", provider: "orange" }) as never,
    );
    check.mockResolvedValueOnce({ status: "not_found" });
    payoutMock.updateMany.mockResolvedValueOnce({ count: 1 }); // the rotation
    initiate.mockRejectedValue(new Error("network down"));

    await reconcilePayout("p1");
    expect(payoutMock.updateMany).toHaveBeenCalledWith({
      where: { id: "p1", status: "pending", providerRef: "ref-1" },
      data: { providerRef: "new-ref", dispatchedAt: null },
    });
  });

  it("checks Tola with the time the current reference was first sent", async () => {
    const sentAt = new Date("2026-10-14T10:00:00Z");
    payoutMock.findUnique.mockResolvedValue(
      payout({ rail: "tola", provider: "orange", dispatchedAt: sentAt }) as never,
    );
    check.mockResolvedValue({ status: "pending" });

    await reconcilePayout("p1");
    expect(check).toHaveBeenCalledWith("orange", "ref-1", "tola", { createdAt: sentAt });
  });

  it("never re-sends a payout the provider already accepted", async () => {
    payoutMock.findUnique.mockResolvedValue(payout({ status: "processing" }) as never);
    check.mockResolvedValue({ status: "not_found" });

    await expect(reconcilePayout("p1")).resolves.toBe("processing");
    expect(initiate).not.toHaveBeenCalled();
  });

  it("gives up after the maximum dispatch attempts", async () => {
    payoutMock.findUnique.mockResolvedValue(payout({ status: "pending", attempts: 5 }) as never);
    check.mockResolvedValue({ status: "not_found" });

    await expect(reconcilePayout("p1")).resolves.toBe("failed");
    expect(initiate).not.toHaveBeenCalled();
  });

  it("leaves terminal payouts alone", async () => {
    payoutMock.findUnique.mockResolvedValue(payout({ status: "released" }) as never);

    await expect(reconcilePayout("p1")).resolves.toBe("released");
    expect(check).not.toHaveBeenCalled();
  });
});
