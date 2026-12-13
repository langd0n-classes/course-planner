-- Meeting series numbers (#101). A Term meeting stores its series and number on
-- the Term Activity, so moves, cancellations, module changes, and delivery
-- revisions keep the same label. TermActivity.ordinal stays as the position
-- inside a Term Learning Module.

CREATE TABLE "term_meeting_series" (
  "id" UUID NOT NULL,
  "term_id" UUID NOT NULL,
  "course_id" UUID NOT NULL,
  "activity_type_id" UUID NOT NULL,
  "key" TEXT NOT NULL DEFAULT 'default',
  "next_number" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "term_meeting_series_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "term_meeting_series_next_number_check" CHECK ("next_number" >= 1),
  CONSTRAINT "term_meeting_series_key_check" CHECK ("key" = btrim("key") AND length("key") > 0)
);
CREATE UNIQUE INDEX "term_meeting_series_term_id_activity_type_id_key_key"
  ON "term_meeting_series"("term_id", "activity_type_id", "key");
CREATE UNIQUE INDEX "term_meeting_series_id_term_id_key" ON "term_meeting_series"("id", "term_id");
ALTER TABLE "term_meeting_series"
  ADD CONSTRAINT "term_meeting_series_term_id_course_id_fkey"
  FOREIGN KEY ("term_id", "course_id") REFERENCES "terms"("id", "course_id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "term_meeting_series_activity_type_id_fkey"
  FOREIGN KEY ("activity_type_id") REFERENCES "activity_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "term_activities"
  ADD COLUMN "meeting_series_id" UUID,
  ADD COLUMN "series_number" INTEGER,
  ADD CONSTRAINT "term_activities_series_number_check"
  CHECK (("series_number" IS NULL OR ("series_number" >= 1 AND "meeting_series_id" IS NOT NULL)));
CREATE UNIQUE INDEX "term_activities_meeting_series_id_series_number_key"
  ON "term_activities"("meeting_series_id", "series_number");
ALTER TABLE "term_activities"
  ADD CONSTRAINT "term_activities_meeting_series_id_term_id_fkey"
  FOREIGN KEY ("meeting_series_id", "term_id") REFERENCES "term_meeting_series"("id", "term_id")
  ON DELETE NO ACTION ON UPDATE CASCADE;

-- One series for each meeting type already used in a Term.
INSERT INTO "term_meeting_series" ("id", "term_id", "course_id", "activity_type_id", "updated_at")
SELECT gen_random_uuid(), ta."term_id", ta."course_id", atv."activity_type_id", CURRENT_TIMESTAMP
FROM "term_activities" ta
JOIN "activity_type_versions" atv ON atv."id" = ta."activity_type_version_id"
JOIN "activity_types" at ON at."id" = atv."activity_type_id"
WHERE at."behavior_family" = 'meeting'
GROUP BY ta."term_id", ta."course_id", atv."activity_type_id";

UPDATE "term_activities" ta
SET "meeting_series_id" = s."id"
FROM "activity_type_versions" atv, "term_meeting_series" s
WHERE atv."id" = ta."activity_type_version_id"
  AND s."term_id" = ta."term_id"
  AND s."activity_type_id" = atv."activity_type_id"
  AND s."key" = 'default';

-- Terms that are already active or closed get durable numbers now. Order is the
-- effective (delivered over planned) meeting time, else its calendar slot date,
-- then Learning Module sequence, module ordinal, and id. Cancelled
-- meetings count. Archived meetings stay unnumbered. Planned Terms get theirs at
-- activation.
WITH ranked AS (
  SELECT ta."id",
    row_number() OVER (
      PARTITION BY ta."meeting_series_id"
      ORDER BY coalesce(mr."starts_at", cs."date"::timestamp) ASC NULLS LAST,
        tlm."sequence" ASC NULLS LAST,
        ta."ordinal" ASC NULLS LAST,
        ta."id" ASC
    ) AS n
  FROM "term_activities" ta
  JOIN "terms" t ON t."id" = ta."term_id"
  LEFT JOIN "term_meeting_activity_revisions" mr
    ON mr."term_activity_revision_id" = coalesce(ta."delivered_revision_id", ta."planned_revision_id")
  LEFT JOIN "calendar_slots" cs ON cs."id" = mr."calendar_slot_id"
  LEFT JOIN "term_learning_modules" tlm ON tlm."id" = ta."term_learning_module_id"
  WHERE ta."meeting_series_id" IS NOT NULL
    AND ta."archived_at" IS NULL
    AND t."status" <> 'planned'
)
UPDATE "term_activities" ta
SET "series_number" = ranked.n
FROM ranked
WHERE ta."id" = ranked."id";

UPDATE "term_meeting_series" s
SET "next_number" = coalesce(
  (SELECT max(ta."series_number") FROM "term_activities" ta WHERE ta."meeting_series_id" = s."id"), 0) + 1;
