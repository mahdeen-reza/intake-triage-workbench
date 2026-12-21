# Mock legacy dataset

`mock_requests.json` holds **40 invented requests** in the cleaned legacy format (the shape the admin Data import
expects). The public repo ships only this dataset (DECISIONS D32). Load it as an admin via **Admin › Data import**:
dry run, then import.

Expected dry run: 40 total (15 archived, 11 approved, 7 submitted, 3 in triage, 2 needs info, 1 delivered,
1 rejected), 14 needing review, 29 untitled, 18 new requesters, no new picklist items, 3 suggested duplicates
(2 by shared ticket key, 1 by legacy duplicate group).

## What the data contains

Everything is invented: free-text answers, titles, PM notes, timing text, business units, regions, Functions and
systems. Requesters use `first.last@intake-mock.invalid` (they can never sign in); ticket keys are `MOCK-1xx`, links
point to `https://example.invalid/...`, and duplicate groups are `DUP-90x`. Quality flags, completeness scores and
missing/thin fields were derived with the same rules the legacy cleaner applies.

IDs run `LEG-9001` to `LEG-9040` in submission order. The set covers several Functions, every region, multi-region
and no-region rows, all timing kinds and all request types.

Not representative for analysis: counts and mix were chosen to exercise the UI, not to mirror a real backlog.
