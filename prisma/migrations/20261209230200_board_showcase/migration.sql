-- One-off data migration (DECISIONS D36): publish ten mock requests so the deployed board shows every column.
--
-- The deployed database holds the mock dataset (D32), imported unpublished. This publishes one request per board
-- column with an invented public summary, a planned quarter, a release date, public reasons and one merge.
-- A row is changed only if it exists, is unpublished, still has the status the import gave it and has no public
-- summary, so nothing a PM has touched is ever overwritten. A status change also writes an actor-less status_events
-- row (there is no signed-in person behind this change). No comments or field_changes: both require an actor.
--
-- Deploy-safe: one DO block (atomic) that never raises. On a database without the mock import (fresh, CI) it
-- matches nothing and writes nothing. Missing prerequisites (the FY28 Q1 quarter, LEG-9018) skip only their row.

DO $$
DECLARE
  s record;
  r record;
  cycle_id uuid;
  original_id uuid;
BEGIN
  SELECT id INTO cycle_id FROM planning_cycles WHERE label = 'FY28 Q1' LIMIT 1;
  SELECT id INTO original_id FROM requests WHERE legacy_id = 'LEG-9018' AND deleted_at IS NULL LIMIT 1;

  FOR s IN
    SELECT * FROM (VALUES
      ('LEG-9001', 'submitted', 'submitted',
       'Let prospects book a demo straight from the web form, choosing from the assigned rep''s open calendar slots.'),
      ('LEG-9033', 'in_triage', 'in_triage',
       'Send new APAC mid-market customers a welcome email with their onboarding specialist and a booking link in local time.'),
      ('LEG-9020', 'needs_info', 'needs_info',
       'A shared library of approved email templates for enterprise reps in Salesforce, with open and reply tracking.'),
      ('LEG-9018', 'approved', 'approved',
       'Extend the automatic onboarding specialist assignment to EMEA, so a specialist is assigned as soon as a deal closes.'),
      ('LEG-9019', 'approved', 'planned',
       'Show each marketplace prospect''s lifecycle stage on the Salesforce account so outbound reps can build lists by stage.'),
      ('LEG-9022', 'approved', 'in_progress',
       'Let sales reps see the status of payments onboarding cases for their accounts, without access to risk or underwriting cases.'),
      ('LEG-9027', 'delivered', 'delivered',
       'Only scored SMB inbound leads now reach SDRs, ahead of the spring campaign.'),
      ('LEG-9021', 'rejected', 'rejected',
       'Also email the account manager when a mid-market support ticket is escalated to tier 2.'),
      ('LEG-9023', 'approved', 'cancelled',
       'Require approval for large hardware discounts in CPQ, routed to the right sales manager by region.'),
      ('LEG-9030', 'approved', 'duplicate',
       'Automatically assign an onboarding specialist to new EMEA customers when the opportunity closes.')
    ) AS t(legacy_id, from_status, to_status, summary)
  LOOP
    SELECT * INTO r FROM requests
    WHERE legacy_id = s.legacy_id AND deleted_at IS NULL
      AND is_published = false AND status::text = s.from_status AND public_summary IS NULL;
    CONTINUE WHEN NOT FOUND;
    CONTINUE WHEN s.legacy_id = 'LEG-9019' AND cycle_id IS NULL;
    CONTINUE WHEN s.legacy_id = 'LEG-9030' AND original_id IS NULL;

    UPDATE requests SET
      status = s.to_status::"RequestStatus",
      is_published = true,
      published_at = now(),
      public_summary = left(s.summary, 280),
      planned_cycle_id = CASE WHEN s.legacy_id = 'LEG-9019' THEN cycle_id ELSE planned_cycle_id END,
      released_on = CASE WHEN s.legacy_id = 'LEG-9027' THEN DATE '2026-11-20' ELSE released_on END,
      decision_reason = CASE
        WHEN s.legacy_id = 'LEG-9023'
          THEN 'Superseded by another initiative. Hardware discount approval moves into the CPQ rollout.'
        WHEN s.legacy_id = 'LEG-9021' THEN coalesce(decision_reason, 'Not taken forward. The current escalation macro already covers this.')
        ELSE decision_reason END,
      public_reason = CASE
        WHEN s.legacy_id = 'LEG-9021' THEN 'Not taken forward: the current escalation macro already covers this.'
        WHEN s.legacy_id = 'LEG-9023' THEN 'Superseded by another initiative: discount approval moves into the CPQ rollout.'
        ELSE public_reason END,
      duplicate_of_id = CASE WHEN s.legacy_id = 'LEG-9030' THEN original_id ELSE duplicate_of_id END,
      updated_at = now()
    WHERE id = r.id;

    IF s.legacy_id = 'LEG-9030' THEN
      -- The merge is a confirmed duplicate: settle the mock import's suggested match (either direction).
      UPDATE request_relations
      SET status = 'confirmed_duplicate', decided_at = now(), updated_at = now()
      WHERE (request_id = r.id AND related_id = original_id) OR (request_id = original_id AND related_id = r.id);
      IF NOT FOUND THEN
        INSERT INTO request_relations (request_id, related_id, method, status, decided_by, decided_at, updated_at)
        VALUES (r.id, original_id, 'legacy', 'confirmed_duplicate', NULL, now(), now());
      END IF;
    END IF;

    IF s.from_status <> s.to_status THEN
      INSERT INTO status_events (request_id, from_status, to_status, actor_id, reason)
      VALUES (r.id, r.status, s.to_status::"RequestStatus", NULL, 'Board showcase (DECISIONS D36)');
    END IF;
  END LOOP;
EXCEPTION WHEN OTHERS THEN
  -- Never fail app start-up: undo this block's changes and carry on.
  RAISE WARNING 'board_showcase skipped: %', SQLERRM;
END $$;
