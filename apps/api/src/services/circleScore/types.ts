// ============================================================================
// Circle Score — shared types
//
// The pure calculator functions (calculators/*.ts) and the orchestration layer
// (circleScore.service.ts) share these types.  The repository layer maps
// Prisma models → these types so the calculators have zero Prisma dependency.
// ============================================================================

// ---------- Enums ----------------------------------------------------------

export type KycLevel = 0 | 1 | 2 | 3 | 4;

/**
 * Tier thresholds (documented here as the single source of truth):
 *   0   – 499  → bronze
 *   500 – 699  → silver   (cold-start 600 lands here intentionally)
 *   700 – 849  → gold
 *   850 – 1000 → platinum
 */
export type Tier = 'bronze' | 'silver' | 'gold' | 'platinum';

export type GroupFrequency = 'weekly' | 'biweekly' | 'monthly';

export type ContributionStatus = 'pending' | 'confirmed' | 'missed' | 'cured' | 'paid_out';

export type MemberExitType =
  | 'clean_post_payout'
  | 'noticed_pre_payout'
  | 'silent_pre_payout'
  | 'post_payout_warning'
  | 'post_payout_drift'
  | 'post_payout_ghost';

export type VouchStatus = 'active' | 'resolved_success' | 'resolved_failure' | 'expired';

// ---------- Input types (repository → calculators) -----------------------

export interface UserInput {
  id: string;
  createdAt: Date;
  kycLevel: KycLevel;
  suspendedAt: Date | null;
}

export interface PaymentInput {
  id: string;
  dueDate: Date;
  paidAt: Date | null;
  status: ContributionStatus;
  /**
   * days_late / cadence_days. 0 means on-time (within 10 % grace). null for
   * pending / future payments that haven't been classified yet.
   */
  latenessRatio: number | null;
  /**
   * Hours from dueDate to paidAt. Only set for cured (and paid_out-from-cured)
   * payments.  null for everything else.
   */
  cureTimeHours: number | null;
  /** Derived from SusuGroup.frequency at fetch time. */
  cadenceDays: number;
  /** USD equivalent contribution amount for this round. */
  amount: number;
  /**
   * SusuGroup.pausedAt at the time the contribution was due. If set and
   * pausedAt < dueDate the group was paused before this payment was due,
   * which means a streak miss is forgiven.
   */
  groupPausedAt: Date | null;
}

export interface MembershipInput {
  id: string;
  groupId: string;
  payoutPosition: number;
  /** Total slots in the group (= SusuGroup.maxMembers). */
  totalPositions: number;
  status: 'active' | 'removed';
  joinedAt: Date;
  leftAt: Date | null;
  exitType: MemberExitType | null;
  /** Timestamp of the last automated exit classification for this membership.
   *  Included in the inputs hash so reclassifications invalidate the snapshot cache. */
  exitClassifiedAt: Date | null;
  payoutReceivedAt: Date | null;
  cyclesCompleted: number;
  firstCompletedCycleAt: Date | null;
  groupFrequency: GroupFrequency;
  /** USD equivalent per-period contribution amount. */
  contributionAmount: number;
  isRecurring: boolean;
}

export interface RoundInput {
  id: string;
  groupId: string;
  /** userId of the member who received payout for this round. */
  recipientId: string;
  dueDate: Date;
  completedAt: Date | null;
  status: 'pending' | 'active' | 'completed' | 'forfeited';
  roundNumber: number;
  /** SusuGroup.maxMembers at the time this round ran. */
  totalGroupSize: number;
}

export interface VouchInput {
  id: string;
  voucherId: string;
  voucheeId: string;
  stakeAmount: number;
  status: VouchStatus;
  createdAt: Date;
  resolvedAt: Date | null;
  lastRenewedAt: Date | null;
  /** currentScore of the vouching user — used to weight the vouch value. */
  voucherCurrentScore: number;
}

export interface InviteInput {
  id: string;
  sentAt: Date;
  acceptedAt: Date | null;
  /** Set when the invitee completes their first full cycle. */
  firstCycleCompletedAt: Date | null;
}

export interface OrganizerStatsInput {
  groups: Array<{
    status: 'forming' | 'active' | 'completed';
    totalMembers: number;
    /** Members who stayed to the natural end (no pre-payout dropout). */
    membersWhoStayed: number;
  }>;
}

export interface ScoreInput {
  user: UserInput;
  payments: PaymentInput[];
  memberships: MembershipInput[];
  rounds: RoundInput[];
  vouches: {
    received: VouchInput[];
    given: VouchInput[];
  };
  invites: InviteInput[];
  organizerStats: OrganizerStatsInput | null;
  /**
   * Injected wall-clock time. NEVER use `new Date()` inside calculators —
   * always use this field so tests can control time deterministically.
   */
  now: Date;
}

// ---------- Output types --------------------------------------------------

export interface BucketResult {
  /** Integer contribution to the final 0–1000 score. */
  score: number;
  maxPossible: number;
  subMetrics: Record<string, { score: number; weight: number; raw: unknown }>;
}

export interface NextAction {
  title: string;
  description: string;
  estimatedDelta: number;
  category: 'payment' | 'cycle' | 'tenure' | 'social' | 'verification';
}

export interface ScoreResult {
  /** Integer, 0–1000. */
  score: number;
  tier: Tier;
  buckets: {
    paymentBehavior: BucketResult;
    cycleCommitment: BucketResult;
    tenureDepth: BucketResult;
    socialSignals: BucketResult;
    verification: BucketResult;
  };
  /** At most 3, ordered by estimatedDelta descending. */
  nextActions: NextAction[];
  metadata: {
    computedAt: Date;
    /** Read from User.requiresProbationaryCycle — not computed here. */
    probationActive: boolean;
    /** e.g. "new_user", "insufficient_data" */
    flags: string[];
  };
}

/** Reduced view returned to non-admin third parties. */
export interface ScoreResultReduced {
  tier: Tier;
  cyclesCompleted: number;
  onTimeRate: number;
  memberSince: Date;
  vouchCount: number;
}
