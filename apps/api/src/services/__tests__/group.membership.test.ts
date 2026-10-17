// Membership changes on a running circle. The pot and the payout schedule
// assume every seat is filled, so:
//   - removing a member is only allowed while the circle is forming;
//   - replacing a member hands their future payout rounds to the replacement.
// Prisma is mocked.

import { beforeEach, describe, expect, it, vi } from "vitest";

const tx = {
  susuGroup: { findUnique: vi.fn() },
  groupMember: { findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn(), delete: vi.fn(), create: vi.fn() },
  susuRound: { findFirst: vi.fn(), updateMany: vi.fn() },
  payoutSchedule: { updateMany: vi.fn() },
  user: { findUnique: vi.fn(), create: vi.fn() },
  auditLog: { create: vi.fn() },
};

vi.mock("../../lib/prisma.js", () => ({
  prisma: { $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)) },
}));
vi.mock("../ledger.service.js", () => ({ recordLedgerEntry: vi.fn() }));
vi.mock("../../jobs/scoreRecompute.enqueue.js", () => ({ enqueueScoreRecompute: vi.fn(async () => {}) }));
vi.mock("../schedule.service.js", () => ({ generatePayoutSchedule: vi.fn() }));

import { removeMember, replaceMember } from "../group.service.js";

function group(status: string) {
  return { id: "g1", adminId: "admin", status, visibility: "private" };
}

beforeEach(() => {
  vi.clearAllMocks();
  tx.groupMember.findUnique.mockImplementation(async ({ where }: { where: { groupId_userId: { userId: string } } }) =>
    where.groupId_userId.userId === "old" ? { id: "m-old", userId: "old", payoutPosition: 3 } : null,
  );
  tx.groupMember.findMany.mockResolvedValue([]);
  // Not a past or current recipient.
  tx.susuRound.findFirst.mockResolvedValue(null);
  tx.user.findUnique.mockResolvedValue({ id: "new", phoneNumber: "+231770000009" });
  tx.groupMember.create.mockResolvedValue({ id: "m-new", userId: "new", payoutPosition: 3 });
});

describe("removeMember", () => {
  it("refuses once the circle is active", async () => {
    tx.susuGroup.findUnique.mockResolvedValue(group("active"));
    await expect(removeMember("g1", "admin", "old")).rejects.toThrow(/forming/);
    expect(tx.groupMember.update).not.toHaveBeenCalled();
  });

  it("still works while the circle is forming", async () => {
    tx.susuGroup.findUnique.mockResolvedValue(group("forming"));
    await expect(removeMember("g1", "admin", "old")).resolves.toEqual({ removed: true, position: 3 });
    expect(tx.groupMember.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: "removed" }) }),
    );
  });
});

describe("replaceMember", () => {
  it("hands the departing member's future rounds and schedule to the replacement", async () => {
    tx.susuGroup.findUnique.mockResolvedValue(group("active"));
    await replaceMember("g1", "admin", "old", "+231770000009");

    expect(tx.susuRound.updateMany).toHaveBeenCalledWith({
      where: { groupId: "g1", recipientId: "old", status: "pending" },
      data: { recipientId: "new" },
    });
    expect(tx.payoutSchedule.updateMany).toHaveBeenCalledWith({
      where: { groupId: "g1", userId: "old" },
      data: { userId: "new" },
    });
  });

  it("leaves rounds alone while forming (none exist yet)", async () => {
    tx.susuGroup.findUnique.mockResolvedValue(group("forming"));
    await replaceMember("g1", "admin", "old", "+231770000009");
    expect(tx.susuRound.updateMany).not.toHaveBeenCalled();
    expect(tx.payoutSchedule.updateMany).not.toHaveBeenCalled();
  });
});
