-- disburse_payout: stamp dueDate on the round it opens.
--
-- Rounds 2+ are pre-created by generatePayoutSchedule with dueDate = NULL, and
-- the only place a round moves pending -> active after round 1 is this function.
-- Without a dueDate the lateness/cure scoring in contribution.service skips the
-- round entirely, so every round after the first was effectively untracked.
--
-- The new dueDate is "when the round opens + one cadence", matching how
-- activateGroup sets round 1 (weekly=7d, biweekly=14d, monthly=30d).
-- The only change from 20260417100000_phase3_queue is the dueDate stamp on the
-- round that gets activated.
CREATE OR REPLACE FUNCTION disburse_payout(
  p_group_id      UUID,
  p_round_number  INT
)
RETURNS TABLE (
  round_id        UUID,
  recipient_id    UUID,
  amount          NUMERIC(12, 2)
)
LANGUAGE plpgsql
AS $$
DECLARE
  v_round          RECORD;
  v_members_total  INT;
  v_paid_count     INT;
  v_cadence_days   INT;
BEGIN
  -- Locate the target round. Row-lock so two payout calls can't race.
  SELECT r."id", r."groupId", r."roundNumber", r."recipientId",
         r."totalExpected", r."status"
    INTO v_round
    FROM "susu_rounds" r
   WHERE r."groupId" = p_group_id
     AND r."roundNumber" = p_round_number
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION
      'disburse_payout: round % not found for group %', p_round_number, p_group_id
      USING ERRCODE = 'no_data_found';
  END IF;

  IF v_round."status" = 'completed' THEN
    RAISE EXCEPTION 'disburse_payout: round % already completed', v_round."id"
      USING ERRCODE = 'check_violation';
  END IF;

  -- All active members must have confirmed or cured ('cured' = paid late)
  SELECT COUNT(*) INTO v_members_total
    FROM "group_members" gm
   WHERE gm."groupId" = p_group_id
     AND gm."status" = 'active';

  SELECT COUNT(*) INTO v_paid_count
    FROM "contributions" c
   WHERE c."roundId" = v_round."id"
     AND c."status" IN ('confirmed', 'cured', 'paid_out');

  IF v_paid_count < v_members_total THEN
    RAISE EXCEPTION
      'disburse_payout: not all members paid (% of %)', v_paid_count, v_members_total
      USING ERRCODE = 'check_violation';
  END IF;

  -- Forward-only: confirmed|cured → paid_out
  UPDATE "contributions"
     SET "status" = 'paid_out'
   WHERE "roundId" = v_round."id"
     AND "status" IN ('confirmed', 'cured');

  -- Mark round completed with timestamp
  UPDATE "susu_rounds"
     SET "status" = 'completed',
         "completedAt" = now()
   WHERE "id" = v_round."id";

  -- Cadence of this group, for the next round's dueDate
  SELECT CASE g."frequency"
           WHEN 'weekly'   THEN 7
           WHEN 'biweekly' THEN 14
           ELSE 30
         END
    INTO v_cadence_days
    FROM "susu_groups" g
   WHERE g."id" = p_group_id;

  -- Advance group pointer: activate next pending round (with a dueDate), or
  -- complete the group. Forfeited rounds are not 'pending', so they are skipped.
  UPDATE "susu_rounds"
     SET "status" = 'active',
         "dueDate" = timezone('UTC', now()) + make_interval(days => v_cadence_days)
   WHERE "id" = (
     SELECT "id" FROM "susu_rounds"
      WHERE "groupId" = p_group_id AND "status" = 'pending'
      ORDER BY "roundNumber" ASC
      LIMIT 1
   );

  IF NOT FOUND THEN
    UPDATE "susu_groups" SET "status" = 'completed' WHERE "id" = p_group_id;
  END IF;

  round_id     := v_round."id";
  recipient_id := v_round."recipientId";
  amount       := v_round."totalExpected";
  RETURN NEXT;
END;
$$;

-- Repair rounds that were already opened without a dueDate by the old function.
UPDATE "susu_rounds" r
   SET "dueDate" = timezone('UTC', now()) + make_interval(
         days => CASE g."frequency"
                   WHEN 'weekly'   THEN 7
                   WHEN 'biweekly' THEN 14
                   ELSE 30
                 END)
  FROM "susu_groups" g
 WHERE g."id" = r."groupId"
   AND r."status" = 'active'
   AND r."dueDate" IS NULL;
