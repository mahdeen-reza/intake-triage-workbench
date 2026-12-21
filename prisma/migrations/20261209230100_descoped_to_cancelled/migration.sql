-- One-off data migration (DECISIONS D36): descoped rejections become cancelled requests.
--
-- Until now a PM "descoping" approved/planned/in-progress work rejected it with the reason prefixed "Descoped: ".
-- That is what the new 'cancelled' status means. This moves every request that is still rejected with such a
-- reason to cancelled and strips the prefix, and does the same to the status event that recorded the move
-- (the latest to_status = 'rejected' row of that request), so the activity log stays consistent.
-- Rows without the prefix are untouched. Safe to re-run: after the first run nothing matches any more.

WITH moved AS (
  UPDATE requests
  SET status = 'cancelled',
      decision_reason = regexp_replace(decision_reason, '^Descoped: ', '')
  WHERE status = 'rejected' AND decision_reason LIKE 'Descoped:%'
  RETURNING id
)
UPDATE status_events e
SET to_status = 'cancelled',
    reason = regexp_replace(e.reason, '^Descoped: ', '')
WHERE e.id IN (
  SELECT DISTINCT ON (s.request_id) s.id
  FROM status_events s
  JOIN moved m ON m.id = s.request_id
  WHERE s.to_status = 'rejected'
  ORDER BY s.request_id, s.created_at DESC
);
