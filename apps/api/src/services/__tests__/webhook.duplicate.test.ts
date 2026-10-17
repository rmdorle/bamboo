// processWebhookPayment: a provider retry for a payment we already settled
// must be acknowledged as a duplicate, never credited again. The dangerous
// case is a retry that lands after the round paid out ('paid_out'): it used to
// fall through and confirm the member's NEXT round for free.

import { beforeEach, describe, expect, it, vi } from "vitest";

const tx = {
  contribution: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn(), aggregate: vi.fn() },
  groupMember: { findMany: vi.fn(), count: vi.fn() },
  directTransfer: { findFirst: vi.fn(), updateMany: vi.fn() },
  susuRound: { update: vi.fn() },
  auditLog: { create: vi.fn() },
};

vi.mock("../../lib/prisma.js", () => ({
  prisma: {
    user: { findUnique: vi.fn() },
    auditLog: { create: vi.fn() },
    susuGroup: { findUnique: vi.fn() },
    $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
  },
}));

vi.mock("../payout.service.js", () => ({ runPayoutEngine: vi.fn() }));
vi.mock("../directTransfer.service.js", () => ({ disburseTo: vi.fn() }));
vi.mock("../ledger.service.js", () => ({ recordLedgerEntry: vi.fn() }));
vi.mock("../agreement.service.js", () => ({
  hasValidAgreement: vi.fn(async () => true),
  agreementLinkFor: vi.fn(),
  CURRENT_AGREEMENT_VERSION: "v1",
}));
vi.mock("../sms.service.js", () => ({ sendSMS: vi.fn(), templates: {} }));
vi.mock("../../jobs/scoreRecompute.enqueue.js", () => ({ enqueueScoreRecompute: vi.fn() }));

import { prisma } from "../../lib/prisma.js";
import { processWebhookPayment } from "../webhook.service.js";

const db = vi.mocked(prisma, true);

const input = {
  provider: "mtn" as const,
  senderPhone: "+231880000001",
  amount: 10,
  currency: "USD" as const,
  transactionRef: "ftx-1",
  receivedAt: new Date(),
};

beforeEach(() => {
  vi.clearAllMocks();
  db.user.findUnique.mockResolvedValue({ id: "u1", displayName: "Ama" } as never);
  // If the duplicate check is skipped, the next round is waiting to be credited.
  tx.groupMember.findMany.mockResolvedValue([
    {
      id: "m1",
      groupId: "g1",
      group: {
        id: "g1",
        frequency: "weekly",
        contributionAmount: 10,
        rounds: [{ id: "r2", roundNumber: 2, dueDate: new Date() }],
      },
    },
  ]);
});

describe("processWebhookPayment duplicates", () => {
  it.each(["confirmed", "cured", "paid_out"])("treats a retry of a %s payment as a duplicate", async (status) => {
    tx.contribution.findFirst.mockResolvedValueOnce({ id: "c1", status });

    await expect(processWebhookPayment(input)).resolves.toEqual({
      status: "already_confirmed",
      contributionId: "c1",
    });
    expect(tx.contribution.create).not.toHaveBeenCalled();
    expect(tx.contribution.update).not.toHaveBeenCalled();
  });
});
