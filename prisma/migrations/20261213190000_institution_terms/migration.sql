-- Named institution terms and teaching-day swaps live in the versioned
-- institution calendar. All changes are additive.
ALTER TYPE "CalendarEventType" ADD VALUE IF NOT EXISTS 'teaching_day_swap';

ALTER TABLE "academic_calendar_events"
  ADD COLUMN "term_name" TEXT,
  ADD COLUMN "effective_weekday" INTEGER,
  ADD CONSTRAINT "calendar_events_effective_weekday_check"
    CHECK ("effective_weekday" IS NULL OR ("effective_weekday" BETWEEN 0 AND 6));

ALTER TABLE "academic_calendar_periods"
  ADD COLUMN "term_name" TEXT;

ALTER TABLE "institutions"
  ADD COLUMN "time_zone" TEXT;

ALTER TABLE "terms"
  ADD COLUMN "institution_term_name" TEXT;
