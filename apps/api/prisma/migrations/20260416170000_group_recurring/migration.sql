-- Recurring / continuous circles (up to 6 months)
ALTER TABLE "susu_groups"
  ADD COLUMN "recurring" BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN "durationMonths" INTEGER;

ALTER TABLE "susu_groups"
  ADD CONSTRAINT "susu_groups_duration_months_range"
    CHECK ("durationMonths" IS NULL OR ("durationMonths" BETWEEN 1 AND 6));
