-- Phase 5: a PM marks a legacy request as reviewed, which takes it out of the "Needs review" view.
ALTER TABLE "requests" ADD COLUMN "legacy_reviewed_at" TIMESTAMPTZ(3);
ALTER TABLE "requests" ADD COLUMN "legacy_reviewed_by" UUID;

ALTER TABLE "requests" ADD CONSTRAINT "requests_legacy_reviewed_by_fkey"
  FOREIGN KEY ("legacy_reviewed_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
