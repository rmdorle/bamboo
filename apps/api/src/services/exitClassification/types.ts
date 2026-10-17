// ============================================================================
// Exit Classification — shared types
//
// Mirrors the pattern in services/circleScore/types.ts: lightweight input
// types derived from Prisma models so the classifier has zero Prisma
// dependency and is fully unit-testable.
// ============================================================================

// ---------- Domain enums ---------------------------------------------------

export type MemberExitType =
  | 'clean_post_payout'
  | 'noticed_pre_payout'
  | 'silent_pre_payout'
  | 'post_payout_ghost'
  | 'post_payout_warning'
  | 'post_payout_drift';

export type MemberStatus = 'active' | 'removed';

export type GroupFrequency = 'weekly' | 'biweekly' | 'monthly';

export type ContributionStatus = 'pending' | 'confirmed' | 'missed' | 'cured' | 'paid_out';

export type CommunicationType =
  | 'in_app_message'
  | 'leave_flow'
  | 'organizer_report'
  | 'admin_external';

// ---------- Penalty constants -----------------------------------------------

/**
 * Penalty values for each exit type.
 *
 * Why clean_post_payout carries a -10 penalty:
 *   A clean exit isn't a bad outcome — the member fulfilled all obligations.
 *   The small penalty exists because long-term circle participation is a
 *   positive trust signal.  Someone who takes their payout and leaves
 *   (even cleanly) is a softer signal than someone who stays in circles
 *   over multiple cycles.  -10 is a nudge, not a punishment: small enough
 *   not to hurt a user with otherwise good behaviour, but present enough
 *   that "stays in circles" shows up as a positive in the scoring math.
 */
export const PENALTIES: Record<MemberExitType, number> = {
  clean_post_payout:   10,   // soft nudge — see comment above
  noticed_pre_payout:  30,
  silent_pre_payout:   80,
  post_payout_warning: 30,   // reversible on cure
  post_payout_drift:   80,   // reversible on cure
  post_payout_ghost:   200,  // permanent
} as const;

/** Exit types whose penalties reverse when all missed payments are cured. */
export const REVERSIBLE_EXIT_TYPES = new Set<MemberExitType>([
  'post_payout_warning',
  'post_payout_drift',
]);

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** Days per cadence for reversal window computation. */
export const CADENCE_DAYS: Record<GroupFrequency, number> = {
  weekly:   7,
  biweekly: 14,
  monthly:  30,
};

/**
 * Reversal window in milliseconds for a given group cadence.
 *
 * Formula: max(90 days, 3 × cadence_days).
 * The 90-day floor is the effective ceiling for all current cadences
 * (weekly: max(90,21)=90, biweekly: max(90,42)=90, monthly: max(90,90)=90).
 * The 3× multiplier future-proofs against hypothetical longer cadences
 * (quarterly, annual) where 90 days would be shorter than a single payment
 * interval, making the reversal window nonsensically tight.
 */
export function reversalWindowMs(cadenceDays: number): number {
  return Math.max(90, 3 * cadenceDays) * MS_PER_DAY;
}

// ---------- Input types (repository → classifier) ---------------------------

export interface ClassificationMember {
  id: string;
  groupId: string;
  userId: string;
  status: MemberStatus;
  payoutPosition: number | null;
  joinedAt: Date;
  /** Non-null when the member was formally removed. */
  leftAt: Date | null;
  /** Non-null once the member received their payout round. */
  payoutReceivedAt: Date | null;
  /** Current exit type (may be a previous classification). */
  exitType: MemberExitType | null;
  /** Penalty delta already applied via ScoreEvent (used for reversal). */
  exitPenaltyApplied: number;
}

export interface ClassificationGroup {
  id: string;
  frequency: GroupFrequency;
  /** Set when the group is currently paused. */
  pausedAt: Date | null;
}

/**
 * A single contribution slot for this member.
 * Only payments with dueDate > payoutReceivedAt are relevant to ghost
 * detection; the repository may pre-filter or let the classifier filter.
 */
export interface ClassificationPayment {
  id: string;
  /** The scheduled due date for this contribution period. */
  dueDate: Date;
  /** Non-null once any payment was received for this slot. */
  paidAt: Date | null;
  status: ContributionStatus;
  /**
   * The group's pausedAt value as of this payment's dueDate (snapshot taken
   * at round creation or payment creation time).  If set and less than dueDate
   * the group was paused before this payment was due — the miss is forgiven.
   */
  groupPausedAt: Date | null;
}

export interface ClassificationRound {
  id: string;
  roundNumber: number;
  recipientId: string;
  dueDate: Date;
  status: 'pending' | 'active' | 'completed' | 'forfeited';
}

/**
 * A single communication event from the user toward the group.
 * The classifier checks for events between consecutive missed-payment due dates
 * to determine whether silence was broken.
 */
export interface ClassificationCommunication {
  id: string;
  userId: string;
  groupId: string;
  type: CommunicationType;
  createdAt: Date;
}

// ---------- Main I/O types --------------------------------------------------

export interface ClassificationInput {
  member: ClassificationMember;
  group: ClassificationGroup;
  /** All contributions for this member (classifier filters by dueDate). */
  payments: ClassificationPayment[];
  rounds: ClassificationRound[];
  /**
   * Communications between this user and this group, ordered ascending by
   * createdAt.  The classifier deduplicates within the same minute internally.
   */
  communications: ClassificationCommunication[];
  now: Date;
}

export interface ExitClassification {
  /** The exit type to assign. */
  exitType: MemberExitType;
  /** Absolute penalty value (positive integer). */
  penalty: number;
  /**
   * When the penalty can be reversed by curing all missed payments.
   * Null for permanent penalties (ghost, clean, pre-payout types).
   */
  reversibleUntil: Date | null;
  /** Human-readable explanation stored in AuditLog.metadata. */
  reason: string;
  /**
   * True when the classification involves an upgrade from a permanent type
   * (ghost) or a downgrade by an organizer — both require admin sign-off
   * before the ScoreEvent delta is written.
   */
  requiresReview: boolean;
  /**
   * Populated when requiresReview is true. Gives the admin reviewing the
   * override request a plain-English summary without requiring them to dig
   * into the audit log.
   *
   * Examples:
   *   "Organizer requested downgrade from post_payout_ghost to clean_post_payout"
   *   "Penalty severity reduced without admin approval"
   */
  reviewReason?: string;
}

/**
 * Sentinel returned by classifyExit when the member does not (yet) qualify
 * for any classification.  No ScoreEvent should be written; no exitType set.
 */
export const NO_CLASSIFICATION = Symbol('NO_CLASSIFICATION');
export type ClassificationResult = ExitClassification | typeof NO_CLASSIFICATION;
