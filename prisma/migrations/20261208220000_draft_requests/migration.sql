-- Phase 3: drafts can be saved before the submitter picks a type or timing, so nothing is guessed for them.
-- Every non-draft request still has both (legacy and submitted rows already do).
ALTER TABLE "requests" ALTER COLUMN "type" DROP NOT NULL;
ALTER TABLE "requests" ALTER COLUMN "timing_kind" DROP NOT NULL;
ALTER TABLE "requests" ADD CONSTRAINT "requests_submitted_has_type_timing"
  CHECK ("status" = 'draft' OR ("type" IS NOT NULL AND "timing_kind" IS NOT NULL));
