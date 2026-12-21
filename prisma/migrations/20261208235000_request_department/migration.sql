-- Phase 4: the submitter picks their department on the form (optional, picklist "department").
-- Stored per request so a later team move does not rewrite old requests. Existing rows stay NULL (Unknown).
ALTER TABLE "requests" ADD COLUMN "department_id" UUID;

ALTER TABLE "requests" ADD CONSTRAINT "requests_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "picklist_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;
