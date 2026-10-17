// initiateCollection: a request that is already waiting on the member's phone
// must never be overwritten, even when it appeared after the pre-lock check
// (two taps racing). Prisma and the provider layer are mocked.

import { beforeEach, describe, expect, it, vi } from "vitest";

const tx = {
  $executeRaw: vi.fn(),
  contribution: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
  auditLog: { create: vi.fn() },
};

vi.mock("../../lib/prisma.js", () => ({
  prisma: {
    susuRound: { findUnique: vi.fn() },
    groupMember: { findUnique: vi.fn() },
    user: { findUnique: vi.fn() },
    contribution: { findFirst: vi.fn(), findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    auditLog: { create: vi.fn() },
    $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
  },
}));

vi.mock("../collectionProvider.service.js", () => ({
  prepareCollection: vi.fn(() => ({ rail: "mtn", referenceId: "ref-new" })),
  startCollection: vi.fn(),
  checkCollection: vi.fn(),
  operatorOf: vi.fn(() => "mtn"),
  CollectionRejected: class extends Error {},
  CollectionUncertain: class extends Error {},
  CollectionUnavailable: class extends Error {},
}));

vi.mock("../contribution.service.js", () => ({ fireConfirmedSideEffects: vi.fn() }));
vi.mock("../ledger.service.js", () => ({ recordLedgerEntry: vi.fn() }));
vi.mock("../../jobs/scoreRecompute.enqueue.js", () => ({ enqueueScoreRecompute: vi.fn() }));

import { prisma } from "../../lib/prisma.js";
import { startCollection } from "../collectionProvider.service.js";
import { initiateLonestar, PaymentRequestError } from "../payment.service.js";

const db = vi.mocked(prisma, true);
const start = vi.mocked(startCollection);

const ctx = { contributorId: "u1", roundId: "r1", amount: 10 };

beforeEach(() => {
  vi.clearAllMocks();
  db.susuRound.findUnique.mockResolvedValue({
    id: "r1",
    status: "active",
    group: { id: "g1", currency: "USD", contributionAmount: { toString: () => "10", valueOf: () => 10 }, status: "active" },
  } as never);
  db.groupMember.findUnique.mockResolvedValue({ status: "active" } as never);
  db.user.findUnique.mockResolvedValue({
    id: "u1",
    phoneNumber: "+231770000001",
    orangeMoneyNumber: null,
    lonestarNumber: "+231880000001",
  } as never);
  // Pre-lock check: nothing in flight yet.
  db.contribution.findFirst.mockResolvedValue(null);
  tx.contribution.update.mockImplementation(async ({ data }: { data: object }) => ({ id: "c1", ...data }));
  tx.contribution.create.mockImplementation(async ({ data }: { data: object }) => ({ id: "c1", ...data }));
  db.contribution.update.mockResolvedValue({ id: "c1", status: "pending" } as never);
  start.mockResolvedValue({ transactionRef: "ref-new" });
});

describe("initiateCollection", () => {
  it("refuses when a concurrent request appeared before the lock was taken", async () => {
    // Inside the lock, the other tap's row is already INITIATING with its reference.
    tx.contribution.findFirst.mockResolvedValue({
      id: "c1",
      status: "pending",
      transactionRef: "ref-other-tap",
      providerStatus: "INITIATING",
    });

    const result = initiateLonestar(ctx);
    await expect(result).rejects.toBeInstanceOf(PaymentRequestError);
    await expect(result).rejects.toMatchObject({ statusCode: 409 });
    expect(tx.contribution.update).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
  });

  it("reuses a row whose last request failed", async () => {
    tx.contribution.findFirst.mockResolvedValue({
      id: "c1",
      status: "pending",
      transactionRef: "ref-old",
      providerStatus: "FAILED",
    });

    await initiateLonestar(ctx);
    expect(tx.contribution.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ transactionRef: "ref-new", providerStatus: "INITIATING" }) }),
    );
    expect(start).toHaveBeenCalledOnce();
  });
});
