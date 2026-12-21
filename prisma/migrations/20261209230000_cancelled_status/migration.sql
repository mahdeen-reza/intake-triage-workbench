-- Cancelled status, public reason and release date (DECISIONS D36).
--
-- Adds the 'cancelled' request status (work that was accepted, then stopped), plus two PM-owned columns:
-- public_reason (the short reason employees may see on rejected/cancelled cards) and released_on (the day a
-- delivered request shipped). The next migration moves old "descoped" rejections to the new status; it is a
-- separate file because a new enum value can't be used in the transaction that adds it.

ALTER TYPE "RequestStatus" ADD VALUE 'cancelled' AFTER 'rejected';

ALTER TABLE requests ADD COLUMN public_reason text, ADD COLUMN released_on date;
