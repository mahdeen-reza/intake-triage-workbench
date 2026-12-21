-- Phase 3: a draft can hold a half-filled impact row (a unit chosen, no number yet). Submitted requests
-- always have a value: the submit schema requires it and rewrites every row on submit.
ALTER TABLE "request_impacts" ALTER COLUMN "value" DROP NOT NULL;
