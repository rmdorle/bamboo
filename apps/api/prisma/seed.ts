import { CircleTier, PrismaClient, ScoreBucket } from "@prisma/client";
import { randomUUID } from "crypto";

const prisma = new PrismaClient();

// ── Helpers ──────────────────────────────────────────────────────────────────
function daysAgo(n: number): Date {
  const d = new Date();
  d.setDate(d.getDate() - n);
  d.setHours(10, 0, 0, 0);
  return d;
}

function daysFromNow(n: number): Date {
  const d = new Date();
  d.setDate(d.getDate() + n);
  d.setHours(10, 0, 0, 0);
  return d;
}

function scoreToTier(score: number): CircleTier {
  if (score >= 800) return "platinum";
  if (score >= 700) return "gold";
  if (score >= 600) return "silver";
  return "bronze";
}

async function createScoreHistory(
  userId: string,
  events: Array<{ delta: number; reason: string; bucket: ScoreBucket; daysAgoN: number }>,
) {
  let running = 0;
  for (const e of events) {
    const before = running;
    running += e.delta;
    await prisma.scoreEvent.create({
      data: {
        userId,
        delta: e.delta,
        reason: e.reason,
        bucket: e.bucket,
        scoreBefore: before,
        scoreAfter: running,
        timestamp: daysAgo(e.daysAgoN),
      },
    });
  }

  await prisma.scoreSnapshot.create({
    data: {
      userId,
      score: running,
      tier: scoreToTier(running),
      paymentBucket:      Math.round(running * 0.40),
      commitmentBucket:   Math.round(running * 0.20),
      tenureBucket:       Math.round(running * 0.15),
      socialBucket:       Math.round(running * 0.10),
      verificationBucket: Math.round(running * 0.15),
      breakdown: {},
      inputsHash: randomUUID(),
    },
  });
}

// ── Main ─────────────────────────────────────────────────────────────────────
async function main() {
  console.log("🌱 Clearing existing data...");

  // Clear in reverse FK order (admin_users and otp_attempts are left untouched)
  await prisma.directTransfer.deleteMany({});
  await prisma.scoreRecomputeJob.deleteMany({});
  await prisma.scoreSnapshot.deleteMany({});
  // score_events has a no-delete trigger — drop it, clear, recreate
  await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS score_events_no_delete ON "score_events"`);
  await prisma.$executeRawUnsafe(`DELETE FROM "score_events"`);
  await prisma.$executeRawUnsafe(`
    CREATE TRIGGER score_events_no_delete BEFORE DELETE ON "score_events"
    FOR EACH ROW EXECUTE FUNCTION reject_score_event_mutation()
  `);
  await prisma.ledgerEntry.deleteMany({});
  await prisma.notification.deleteMany({});
  await prisma.contribution.deleteMany({});
  await prisma.susuRound.deleteMany({});
  await prisma.memberAgreement.deleteMany({});
  await prisma.groupMember.deleteMany({});
  await prisma.communicationEvent.deleteMany({});
  await prisma.invite.deleteMany({});
  await prisma.vouch.deleteMany({});
  await prisma.hardshipRequest.deleteMany({});
  await prisma.susuGroup.deleteMany({});
  await prisma.kycSubmission.deleteMany({});
  await prisma.deviceToken.deleteMany({});
  await prisma.refreshToken.deleteMany({});
  await prisma.auditLog.deleteMany({});
  await prisma.exchangeRate.deleteMany({});
  await prisma.user.deleteMany({});

  console.log("✅ Cleared.");

  // ── Exchange rate ───────────────────────────────────────────────────────
  await prisma.exchangeRate.create({ data: { usdToLrd: 194.5 } });

  // ── Users ───────────────────────────────────────────────────────────────
  // All users joining groups must have kycStatus='verified' (DB trigger)
  console.log("👤 Creating users...");

  const massa = await prisma.user.create({
    data: {
      phoneNumber: "+231770000001",
      displayName: "Massa Johnson",
      preferredCurrency: "LRD",
      mobileMoneyProvider: "orange",
      orangeMoneyNumber: "+231770000001",
      kycStatus: "verified",
      kycVerifiedAt: daysAgo(90),
      tier: "gold",
      currentScore: 720,
      requiresProbationaryCycle: false,
    },
  });

  const fatu = await prisma.user.create({
    data: {
      phoneNumber: "+231770000002",
      displayName: "Fatu Kamara",
      preferredCurrency: "LRD",
      mobileMoneyProvider: "lonestar",
      lonestarNumber: "+231770000002",
      kycStatus: "verified",
      kycVerifiedAt: daysAgo(75),
      tier: "silver",
      currentScore: 645,
      requiresProbationaryCycle: false,
    },
  });

  const korpu = await prisma.user.create({
    data: {
      phoneNumber: "+231880000003",
      displayName: "Korpu Weah",
      preferredCurrency: "LRD",
      mobileMoneyProvider: "orange",
      orangeMoneyNumber: "+231880000003",
      kycStatus: "verified",
      kycVerifiedAt: daysAgo(60),
      tier: "silver",
      currentScore: 618,
      requiresProbationaryCycle: false,
    },
  });

  const tenneh = await prisma.user.create({
    data: {
      phoneNumber: "+231880000004",
      displayName: "Tenneh Cooper",
      preferredCurrency: "LRD",
      mobileMoneyProvider: "lonestar",
      lonestarNumber: "+231880000004",
      kycStatus: "verified",
      kycVerifiedAt: daysAgo(45),
      tier: "bronze",
      currentScore: 555,
      requiresProbationaryCycle: true,
    },
  });

  const satta = await prisma.user.create({
    data: {
      phoneNumber: "+231770000005",
      displayName: "Satta Kollie",
      preferredCurrency: "USD",
      mobileMoneyProvider: "both",
      orangeMoneyNumber: "+231770000005",
      lonestarNumber: "+231770000005",
      kycStatus: "verified",
      kycVerifiedAt: daysAgo(120),
      tier: "gold",
      currentScore: 758,
      requiresProbationaryCycle: false,
    },
  });

  const yanquoi = await prisma.user.create({
    data: {
      phoneNumber: "+231770000007",
      displayName: "Yanquoi Mulbah",
      preferredCurrency: "USD",
      mobileMoneyProvider: "both",
      orangeMoneyNumber: "+231770000007",
      lonestarNumber: "+231770000007",
      kycStatus: "verified",
      kycVerifiedAt: daysAgo(200),
      tier: "platinum",
      currentScore: 855,
      requiresProbationaryCycle: false,
    },
  });

  // Not in any group — KYC status can be unverified/pending
  const pewee = await prisma.user.create({
    data: {
      phoneNumber: "+231550000006",
      displayName: "Pewee Freeman",
      preferredCurrency: "LRD",
      mobileMoneyProvider: "orange",
      orangeMoneyNumber: "+231550000006",
      kycStatus: "unverified",
      tier: "silver",
      currentScore: 600,
    },
  });

  const miata = await prisma.user.create({
    data: {
      phoneNumber: "+231880000008",
      displayName: "Miata Flomo",
      preferredCurrency: "LRD",
      mobileMoneyProvider: "lonestar",
      lonestarNumber: "+231880000008",
      kycStatus: "pending",
      tier: "bronze",
      currentScore: 530,
    },
  });

  const varney = await prisma.user.create({
    data: {
      phoneNumber: "+231770000009",
      displayName: "Varney Sirleaf",
      preferredCurrency: "LRD",
      mobileMoneyProvider: "orange",
      orangeMoneyNumber: "+231770000009",
      kycStatus: "rejected",
      tier: "bronze",
      currentScore: 575,
    },
  });

  // ── KYC Submissions ─────────────────────────────────────────────────────
  // Miata — pending review
  await prisma.kycSubmission.create({
    data: {
      userId: miata.id,
      nationalIdNumber: "LIB-NI-2024-118843",
      idType: "national_id",
      frontImageUrl: "kyc/mock/miata-front.jpg",
      selfieUrl: "kyc/mock/miata-selfie.jpg",
      status: "pending",
    },
  });

  // Varney — rejected
  await prisma.kycSubmission.create({
    data: {
      userId: varney.id,
      nationalIdNumber: "LIB-VC-2024-005521",
      idType: "voter_card",
      frontImageUrl: "kyc/mock/varney-front.jpg",
      selfieUrl: "kyc/mock/varney-selfie.jpg",
      status: "rejected",
      rejectionReason: "Document image is blurry. Please resubmit with a clear photo.",
      reviewedAt: daysAgo(3),
    },
  });

  console.log("✅ Users created.");

  // ── GROUP 1: Market Women Circle — active, round 3 of 5 ─────────────────
  console.log("🏦 Creating Group 1: Market Women Circle...");

  const g1 = await prisma.susuGroup.create({
    data: {
      name: "Market Women Circle",
      adminId: massa.id,
      contributionAmount: 25.00,
      currency: "USD",
      frequency: "monthly",
      maxMembers: 5,
      status: "active",
      visibility: "private",
    },
  });

  const [g1m1, g1m2, g1m3] = await Promise.all([
    prisma.groupMember.create({ data: { groupId: g1.id, userId: massa.id,  payoutPosition: 1, cyclesCompleted: 2, firstCompletedCycleAt: daysAgo(60), payoutReceivedAt: daysAgo(58) } }),
    prisma.groupMember.create({ data: { groupId: g1.id, userId: fatu.id,   payoutPosition: 2, cyclesCompleted: 2, firstCompletedCycleAt: daysAgo(28), payoutReceivedAt: daysAgo(28) } }),
    prisma.groupMember.create({ data: { groupId: g1.id, userId: korpu.id,  payoutPosition: 3, cyclesCompleted: 2 } }),
    prisma.groupMember.create({ data: { groupId: g1.id, userId: tenneh.id, payoutPosition: 4, cyclesCompleted: 1 } }),
    prisma.groupMember.create({ data: { groupId: g1.id, userId: satta.id,  payoutPosition: 5, cyclesCompleted: 2 } }),
  ]);

  await prisma.memberAgreement.createMany({
    data: [massa.id, fatu.id, korpu.id, tenneh.id, satta.id].map((uid) => ({
      memberId: uid, groupId: g1.id, agreementVersion: "v1",
      ackNonRefundable: true, ackNoWithdrawal: true, ackPayoutOnTurn: true,
    })),
  });

  // Round 1 — completed, Massa received payout
  const g1r1 = await prisma.susuRound.create({
    data: {
      groupId: g1.id, roundNumber: 1, recipientId: massa.id,
      dueDate: daysAgo(60), completedAt: daysAgo(58),
      totalExpected: 125.00, totalCollected: 125.00, status: "completed",
    },
  });
  await prisma.contribution.createMany({
    data: [
      { roundId: g1r1.id, contributorId: massa.id,  amount: 25, currency: "USD", paymentMethod: "orange",   status: "paid_out", paidAt: daysAgo(62), confirmedAt: daysAgo(62), paidOutAt: daysAgo(58), transactionRef: "OM-G1R1-001", latenessRatio: 0 },
      { roundId: g1r1.id, contributorId: fatu.id,   amount: 25, currency: "USD", paymentMethod: "lonestar", status: "paid_out", paidAt: daysAgo(61), confirmedAt: daysAgo(61), paidOutAt: daysAgo(58), transactionRef: "LS-G1R1-002", latenessRatio: 0 },
      { roundId: g1r1.id, contributorId: korpu.id,  amount: 25, currency: "USD", paymentMethod: "orange",   status: "paid_out", paidAt: daysAgo(61), confirmedAt: daysAgo(61), paidOutAt: daysAgo(58), transactionRef: "OM-G1R1-003", latenessRatio: 0 },
      { roundId: g1r1.id, contributorId: tenneh.id, amount: 25, currency: "USD", paymentMethod: "lonestar", status: "paid_out", paidAt: daysAgo(60), confirmedAt: daysAgo(60), paidOutAt: daysAgo(58), transactionRef: "LS-G1R1-004", latenessRatio: 0 },
      { roundId: g1r1.id, contributorId: satta.id,  amount: 25, currency: "USD", paymentMethod: "orange",   status: "paid_out", paidAt: daysAgo(59), confirmedAt: daysAgo(59), paidOutAt: daysAgo(58), transactionRef: "OM-G1R1-005", latenessRatio: 0.03 },
    ],
  });

  // Round 2 — completed, Fatu received payout (Tenneh was late but cured)
  const g1r2 = await prisma.susuRound.create({
    data: {
      groupId: g1.id, roundNumber: 2, recipientId: fatu.id,
      dueDate: daysAgo(30), completedAt: daysAgo(28),
      totalExpected: 125.00, totalCollected: 125.00, status: "completed",
    },
  });
  await prisma.contribution.createMany({
    data: [
      { roundId: g1r2.id, contributorId: massa.id,  amount: 25, currency: "USD", paymentMethod: "orange",   status: "paid_out", paidAt: daysAgo(32), confirmedAt: daysAgo(32), paidOutAt: daysAgo(28), transactionRef: "OM-G1R2-001", latenessRatio: 0 },
      { roundId: g1r2.id, contributorId: fatu.id,   amount: 25, currency: "USD", paymentMethod: "lonestar", status: "paid_out", paidAt: daysAgo(31), confirmedAt: daysAgo(31), paidOutAt: daysAgo(28), transactionRef: "LS-G1R2-002", latenessRatio: 0 },
      { roundId: g1r2.id, contributorId: korpu.id,  amount: 25, currency: "USD", paymentMethod: "orange",   status: "paid_out", paidAt: daysAgo(30), confirmedAt: daysAgo(30), paidOutAt: daysAgo(28), transactionRef: "OM-G1R2-003", latenessRatio: 0 },
      { roundId: g1r2.id, contributorId: tenneh.id, amount: 25, currency: "USD", paymentMethod: "lonestar", status: "cured",    paidAt: daysAgo(22), confirmedAt: daysAgo(22), transactionRef: "LS-G1R2-004", latenessRatio: 0.27, cureTimeHours: 192 },
      { roundId: g1r2.id, contributorId: satta.id,  amount: 25, currency: "USD", paymentMethod: "orange",   status: "paid_out", paidAt: daysAgo(29), confirmedAt: daysAgo(29), paidOutAt: daysAgo(28), transactionRef: "OM-G1R2-005", latenessRatio: 0 },
    ],
  });

  // Round 3 — active, Korpu is next recipient, due in 2 days, 3 of 5 paid
  const g1r3 = await prisma.susuRound.create({
    data: {
      groupId: g1.id, roundNumber: 3, recipientId: korpu.id,
      dueDate: daysFromNow(2),
      totalExpected: 125.00, totalCollected: 75.00, status: "active",
    },
  });
  await prisma.contribution.createMany({
    data: [
      { roundId: g1r3.id, contributorId: massa.id,  amount: 25, currency: "USD", paymentMethod: "orange",   status: "confirmed", paidAt: daysAgo(2), confirmedAt: daysAgo(2), transactionRef: "OM-G1R3-001", latenessRatio: 0 },
      { roundId: g1r3.id, contributorId: fatu.id,   amount: 25, currency: "USD", paymentMethod: "lonestar", status: "confirmed", paidAt: daysAgo(1), confirmedAt: daysAgo(1), transactionRef: "LS-G1R3-002", latenessRatio: 0 },
      { roundId: g1r3.id, contributorId: korpu.id,  amount: 25, currency: "USD", paymentMethod: "orange",   status: "confirmed", paidAt: daysAgo(1), confirmedAt: daysAgo(1), transactionRef: "OM-G1R3-003", latenessRatio: 0 },
      { roundId: g1r3.id, contributorId: tenneh.id, amount: 25, currency: "USD", paymentMethod: "lonestar", status: "pending" },
      { roundId: g1r3.id, contributorId: satta.id,  amount: 25, currency: "USD", paymentMethod: "orange",   status: "pending" },
    ],
  });

  // Ledger
  await prisma.ledgerEntry.createMany({
    data: [
      { groupId: g1.id, memberId: massa.id, actionType: "payout_sent", amount: 125, currency: "USD", roundNumber: 1, mobileRef: "PAYOUT-G1R1", metadata: {} },
      { groupId: g1.id, memberId: fatu.id,  actionType: "payout_sent", amount: 125, currency: "USD", roundNumber: 2, mobileRef: "PAYOUT-G1R2", metadata: {} },
    ],
  });

  // ── GROUP 2: Teachers Cooperative — active, round 2 of 4 ────────────────
  console.log("🏦 Creating Group 2: Teachers Cooperative...");

  const g2 = await prisma.susuGroup.create({
    data: {
      name: "Teachers Cooperative",
      adminId: yanquoi.id,
      contributionAmount: 5000.00,
      currency: "LRD",
      frequency: "biweekly",
      maxMembers: 4,
      status: "active",
      visibility: "private",
    },
  });

  await Promise.all([
    prisma.groupMember.create({ data: { groupId: g2.id, userId: yanquoi.id, payoutPosition: 1, cyclesCompleted: 1, firstCompletedCycleAt: daysAgo(26), payoutReceivedAt: daysAgo(26) } }),
    prisma.groupMember.create({ data: { groupId: g2.id, userId: massa.id,   payoutPosition: 2, cyclesCompleted: 1 } }),
    prisma.groupMember.create({ data: { groupId: g2.id, userId: satta.id,   payoutPosition: 3, cyclesCompleted: 1 } }),
    prisma.groupMember.create({ data: { groupId: g2.id, userId: korpu.id,   payoutPosition: 4, cyclesCompleted: 1 } }),
  ]);

  await prisma.memberAgreement.createMany({
    data: [yanquoi.id, massa.id, satta.id, korpu.id].map((uid) => ({
      memberId: uid, groupId: g2.id, agreementVersion: "v1",
      ackNonRefundable: true, ackNoWithdrawal: true, ackPayoutOnTurn: true,
    })),
  });

  // Round 1 — completed, Yanquoi received payout
  const g2r1 = await prisma.susuRound.create({
    data: {
      groupId: g2.id, roundNumber: 1, recipientId: yanquoi.id,
      dueDate: daysAgo(28), completedAt: daysAgo(26),
      totalExpected: 20000, totalCollected: 20000, status: "completed",
    },
  });
  await prisma.contribution.createMany({
    data: [
      { roundId: g2r1.id, contributorId: yanquoi.id, amount: 5000, currency: "LRD", paymentMethod: "orange",   status: "paid_out", paidAt: daysAgo(30), confirmedAt: daysAgo(30), paidOutAt: daysAgo(26), transactionRef: "OM-G2R1-001", latenessRatio: 0 },
      { roundId: g2r1.id, contributorId: massa.id,   amount: 5000, currency: "LRD", paymentMethod: "orange",   status: "paid_out", paidAt: daysAgo(29), confirmedAt: daysAgo(29), paidOutAt: daysAgo(26), transactionRef: "OM-G2R1-002", latenessRatio: 0 },
      { roundId: g2r1.id, contributorId: satta.id,   amount: 5000, currency: "LRD", paymentMethod: "lonestar", status: "paid_out", paidAt: daysAgo(28), confirmedAt: daysAgo(28), paidOutAt: daysAgo(26), transactionRef: "LS-G2R1-003", latenessRatio: 0 },
      { roundId: g2r1.id, contributorId: korpu.id,   amount: 5000, currency: "LRD", paymentMethod: "orange",   status: "paid_out", paidAt: daysAgo(28), confirmedAt: daysAgo(28), paidOutAt: daysAgo(26), transactionRef: "OM-G2R1-004", latenessRatio: 0 },
    ],
  });

  // Round 2 — active, Massa is next recipient, 2 of 4 paid
  const g2r2 = await prisma.susuRound.create({
    data: {
      groupId: g2.id, roundNumber: 2, recipientId: massa.id,
      dueDate: daysFromNow(4),
      totalExpected: 20000, totalCollected: 10000, status: "active",
    },
  });
  await prisma.contribution.createMany({
    data: [
      { roundId: g2r2.id, contributorId: yanquoi.id, amount: 5000, currency: "LRD", paymentMethod: "orange",   status: "confirmed", paidAt: daysAgo(5), confirmedAt: daysAgo(5), transactionRef: "OM-G2R2-001", latenessRatio: 0 },
      { roundId: g2r2.id, contributorId: massa.id,   amount: 5000, currency: "LRD", paymentMethod: "orange",   status: "confirmed", paidAt: daysAgo(4), confirmedAt: daysAgo(4), transactionRef: "OM-G2R2-002", latenessRatio: 0 },
      { roundId: g2r2.id, contributorId: satta.id,   amount: 5000, currency: "LRD", paymentMethod: "lonestar", status: "pending" },
      { roundId: g2r2.id, contributorId: korpu.id,   amount: 5000, currency: "LRD", paymentMethod: "orange",   status: "pending" },
    ],
  });

  await prisma.ledgerEntry.create({
    data: { groupId: g2.id, memberId: yanquoi.id, actionType: "payout_sent", amount: 20000, currency: "LRD", roundNumber: 1, mobileRef: "PAYOUT-G2R1", metadata: {} },
  });

  // ── GROUP 3: Monrovia Traders — completed ────────────────────────────────
  console.log("🏦 Creating Group 3: Monrovia Traders...");

  const g3 = await prisma.susuGroup.create({
    data: {
      name: "Monrovia Traders",
      adminId: satta.id,
      contributionAmount: 50.00,
      currency: "USD",
      frequency: "monthly",
      maxMembers: 3,
      status: "completed",
      visibility: "public",
    },
  });

  await Promise.all([
    prisma.groupMember.create({ data: { groupId: g3.id, userId: satta.id,   payoutPosition: 1, cyclesCompleted: 3, firstCompletedCycleAt: daysAgo(95), payoutReceivedAt: daysAgo(95) } }),
    prisma.groupMember.create({ data: { groupId: g3.id, userId: massa.id,   payoutPosition: 2, cyclesCompleted: 3, firstCompletedCycleAt: daysAgo(65), payoutReceivedAt: daysAgo(65) } }),
    prisma.groupMember.create({ data: { groupId: g3.id, userId: yanquoi.id, payoutPosition: 3, cyclesCompleted: 3, firstCompletedCycleAt: daysAgo(35), payoutReceivedAt: daysAgo(35) } }),
  ]);

  await prisma.memberAgreement.createMany({
    data: [satta.id, massa.id, yanquoi.id].map((uid) => ({
      memberId: uid, groupId: g3.id, agreementVersion: "v1",
      ackNonRefundable: true, ackNoWithdrawal: true, ackPayoutOnTurn: true,
    })),
  });

  const g3rounds = [
    { rn: 1, recipient: satta.id,   due: daysAgo(100), completed: daysAgo(95), offset: 0 },
    { rn: 2, recipient: massa.id,   due: daysAgo(70),  completed: daysAgo(65), offset: 30 },
    { rn: 3, recipient: yanquoi.id, due: daysAgo(40),  completed: daysAgo(35), offset: 60 },
  ];

  for (const r of g3rounds) {
    const round = await prisma.susuRound.create({
      data: {
        groupId: g3.id, roundNumber: r.rn, recipientId: r.recipient,
        dueDate: r.due, completedAt: r.completed,
        totalExpected: 150.00, totalCollected: 150.00, status: "completed",
      },
    });
    await prisma.contribution.createMany({
      data: [
        { roundId: round.id, contributorId: satta.id,   amount: 50, currency: "USD", paymentMethod: "orange",   status: "paid_out", paidAt: daysAgo(102 - r.offset), confirmedAt: daysAgo(102 - r.offset), paidOutAt: r.completed, transactionRef: `OM-G3R${r.rn}-001`, latenessRatio: 0 },
        { roundId: round.id, contributorId: massa.id,   amount: 50, currency: "USD", paymentMethod: "orange",   status: "paid_out", paidAt: daysAgo(101 - r.offset), confirmedAt: daysAgo(101 - r.offset), paidOutAt: r.completed, transactionRef: `OM-G3R${r.rn}-002`, latenessRatio: 0 },
        { roundId: round.id, contributorId: yanquoi.id, amount: 50, currency: "USD", paymentMethod: "lonestar", status: "paid_out", paidAt: daysAgo(100 - r.offset), confirmedAt: daysAgo(100 - r.offset), paidOutAt: r.completed, transactionRef: `LS-G3R${r.rn}-003`, latenessRatio: 0 },
      ],
    });
    await prisma.ledgerEntry.create({
      data: { groupId: g3.id, memberId: r.recipient, actionType: "payout_sent", amount: 150, currency: "USD", roundNumber: r.rn, mobileRef: `PAYOUT-G3R${r.rn}`, metadata: {} },
    });
  }

  // ── GROUP 4: Youth Savings Club — forming ────────────────────────────────
  console.log("🏦 Creating Group 4: Youth Savings Club...");

  const g4 = await prisma.susuGroup.create({
    data: {
      name: "Youth Savings Club",
      adminId: fatu.id,
      contributionAmount: 1000.00,
      currency: "LRD",
      frequency: "weekly",
      maxMembers: 6,
      status: "forming",
      visibility: "public",
    },
  });

  // Only verified users can join; Fatu and Korpu are in; Pewee/Miata can't (not verified)
  await Promise.all([
    prisma.groupMember.create({ data: { groupId: g4.id, userId: fatu.id,  payoutPosition: 1 } }),
    prisma.groupMember.create({ data: { groupId: g4.id, userId: korpu.id, payoutPosition: 2 } }),
    prisma.groupMember.create({ data: { groupId: g4.id, userId: tenneh.id, payoutPosition: 3 } }),
  ]);

  await prisma.memberAgreement.createMany({
    data: [fatu.id, korpu.id, tenneh.id].map((uid) => ({
      memberId: uid, groupId: g4.id, agreementVersion: "v1",
      ackNonRefundable: true, ackNoWithdrawal: true, ackPayoutOnTurn: true,
    })),
  });

  // ── Circle Score history ─────────────────────────────────────────────────
  console.log("📊 Creating score data...");

  await createScoreHistory(massa.id, [
    { delta: 600, reason: "initial_score",       bucket: "payment",      daysAgoN: 91 },
    { delta: 45,  reason: "payment_on_time",     bucket: "payment",      daysAgoN: 60 },
    { delta: 25,  reason: "cycle_completed",     bucket: "commitment",   daysAgoN: 58 },
    { delta: 30,  reason: "kyc_verified",        bucket: "verification", daysAgoN: 90 },
    { delta: 20,  reason: "tenure_90d",          bucket: "tenure",       daysAgoN: 1 },
  ]); // → 720

  await createScoreHistory(yanquoi.id, [
    { delta: 600, reason: "initial_score",       bucket: "payment",      daysAgoN: 201 },
    { delta: 70,  reason: "consistent_payments", bucket: "payment",      daysAgoN: 120 },
    { delta: 50,  reason: "cycles_completed",    bucket: "commitment",   daysAgoN: 90 },
    { delta: 30,  reason: "kyc_verified",        bucket: "verification", daysAgoN: 200 },
    { delta: 55,  reason: "long_tenure",         bucket: "tenure",       daysAgoN: 30 },
    { delta: 50,  reason: "social_vouches",      bucket: "social",       daysAgoN: 15 },
  ]); // → 855

  await createScoreHistory(satta.id, [
    { delta: 600, reason: "initial_score",       bucket: "payment",      daysAgoN: 121 },
    { delta: 60,  reason: "payment_on_time",     bucket: "payment",      daysAgoN: 95 },
    { delta: 38,  reason: "cycle_completed",     bucket: "commitment",   daysAgoN: 65 },
    { delta: 30,  reason: "kyc_verified",        bucket: "verification", daysAgoN: 120 },
    { delta: 30,  reason: "tenure_120d",         bucket: "tenure",       daysAgoN: 1 },
  ]); // → 758

  await createScoreHistory(fatu.id, [
    { delta: 600, reason: "initial_score",       bucket: "payment",      daysAgoN: 76 },
    { delta: 15,  reason: "first_payment",       bucket: "payment",      daysAgoN: 31 },
    { delta: 30,  reason: "kyc_verified",        bucket: "verification", daysAgoN: 75 },
  ]); // → 645

  await createScoreHistory(korpu.id, [
    { delta: 600, reason: "initial_score",       bucket: "payment",      daysAgoN: 61 },
    { delta: 18,  reason: "payment_on_time",     bucket: "payment",      daysAgoN: 30 },
  ]); // → 618

  await createScoreHistory(tenneh.id, [
    { delta: 600, reason: "initial_score",       bucket: "payment",      daysAgoN: 46 },
    { delta: 30,  reason: "kyc_verified",        bucket: "verification", daysAgoN: 45 },
    { delta: -75, reason: "late_payment_penalty", bucket: "payment",     daysAgoN: 22 },
  ]); // → 555

  await createScoreHistory(pewee.id, [
    { delta: 600, reason: "initial_score",       bucket: "payment",      daysAgoN: 10 },
  ]); // → 600

  await createScoreHistory(miata.id, [
    { delta: 600, reason: "initial_score",       bucket: "payment",      daysAgoN: 20 },
    { delta: -70, reason: "kyc_pending_hold",    bucket: "verification", daysAgoN: 5 },
  ]); // → 530

  await createScoreHistory(varney.id, [
    { delta: 600, reason: "initial_score",       bucket: "payment",      daysAgoN: 30 },
    { delta: -25, reason: "kyc_rejected",        bucket: "verification", daysAgoN: 3 },
  ]); // → 575

  console.log(`
✅ Seed complete!

📱 Test accounts (use OTP flow to log in):
────────────────────────────────────────────────────────
  +231770000001  Massa Johnson    gold      verified  2 active groups
  +231770000002  Fatu Kamara      silver    verified  2 groups (active + forming)
  +231880000003  Korpu Weah       silver    verified  3 groups
  +231880000004  Tenneh Cooper    bronze    verified  2 groups
  +231770000005  Satta Kollie     gold      verified  3 groups
  +231770000007  Yanquoi Mulbah   platinum  verified  2 groups (admin)
  +231550000006  Pewee Freeman    silver    unverified no groups
  +231880000008  Miata Flomo      bronze    pending   no groups (KYC in review)
  +231770000009  Varney Sirleaf   bronze    rejected  no groups (KYC rejected)
────────────────────────────────────────────────────────

🏦 Groups:
  Market Women Circle   active     USD $25/mo    5 members   round 3 active
  Teachers Cooperative  active     LRD 5k/2wk   4 members   round 2 active
  Monrovia Traders      completed  USD $50/mo    3 members   all 3 rounds done
  Youth Savings Club    forming    LRD 1k/wk     3/6 slots   no rounds yet
`);
}

main()
  .then(() => prisma.$disconnect())
  .catch((e) => {
    console.error("❌ Seed failed:", e);
    prisma.$disconnect();
    process.exit(1);
  });
