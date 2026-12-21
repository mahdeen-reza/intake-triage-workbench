# CLAUDE.md — Intake Triage Workbench

## What we are building
An internal app replacing a request-intake Google Form + spreadsheet:
1. New request: search existing requests first (upvote instead of duplicating), then a short structured form.
2. Request board: Kanban of PUBLISHED requests for every employee (each in its status column); search, filters,
   one active upvote per user per idea.
3. PM Review queue: Kanban of all requests; compact cards; drawer with Summary, Original answers, Related, Activity;
   PMs correct/assign Function, set status, confirm/dismiss matches, accept (stored as approved)/reject/cancel, publish/unpublish.
   Approve = status approved + assigned to the approving PM -> appears in that PM's "My queue"
   (ticket creation in the issue tracker on approve is a LATER phase; the prototype uses a manual ticket key field).
   Publish = separate flag (is_published) -> appears on the Request board; independent of approval.
4. Admin (PM access, picklists, cycles, AI settings, audit) + PM Reports (status x Function, missing info, merged duplicates).

## Source of truth, in order
1. docs/PRODUCT_SUMMARY.md (the PMs' product summary) -> product scope and behaviour.
2. docs/BUILD_SPEC.md, docs/DATA_STANDARD.md -> stack, data model, build plan.
Conflicts: stop and ask; record the decision in docs/DECISIONS.md.

## Out of scope (do not build)
Ticket creation in the issue tracker, live Sheets/issue-tracker sync, automated ranking/scoring, vote thresholds, custom reports.

## Legacy import (phase 2)
The public repo ships only invented data (DECISIONS D32): seed/mock/mock_requests.json holds 40 invented requests
(LEG-9001..LEG-9040) in the legacy format, imported via the admin Data import page. Import flow: dry run, then commit;
upsert by legacy_id; keep the full sheet row in legacy_payload; all legacy records import UNPUBLISHED;
ticket-key rows import as approved and unassigned (PMs claim them into their queue); archive=TRUE -> archived (read-only).
Real legacy exports contain employee data: never commit them.

## Non-negotiable rules
- PMs decide. AI never sets status, Function, priority or visibility, never marks duplicates, never sends messages.
  AI output lives only in `ai_insights`, is labelled AI in the UI, and the app works fully with AI_ENABLED=false.
- AI never guesses: missing stays missing; blank/ambiguous values show as Unknown / "Not sure".
- Votes: one active vote per (request, user), unique key; server writes votes for the signed-in user only;
  votes never change status and never sort the Review queue by default (default sort: newest).
- Privacy: problem / desired_outcome / expected_benefit can be marked private. Employees get request data ONLY via the
  idea-board serializer (allowlist), only for is_published = true: public_summary + non-private core answers + chips + votes. Private answers are
  visible to the submitter, PMs and admins only. Search for Employees covers published ideas and non-private text only.
- Original answers are immutable (`request_original`); PM edits go to `field_changes` and are shown beside originals.
- Server-side `authorize(user, action, resource)` on every route, server action and query, including AI related-request
  results (only requests the viewer can access).
- Gap indicators are rules (Function = Not sure, Timing = Unknown, existing work ref Unknown on scope/timing change,
  open needs-info question), so cards and Reports work without AI.
- Shared Zod schemas (src/lib/schema); picklists are DB rows; every status change -> status_events,
  every PM edit -> field_changes, every role change / admin action / vote removal -> audit_log.
- No secrets in code; env vars in .env.example + src/lib/env.ts. Stateless container on 0.0.0.0:$PORT,
  /api/health checks the DB, migrations on start. Demo users are invented; legacy data only via the admin import.

## How to work
- Phase by phase (BUILD_SPEC "Build plan"). Start each phase with a short plan and wait for a "go".
  End each phase: lint, typecheck, tests, update README/RUNBOOK, commit on `phase-N-<name>`, give the exit-gate checklist.
- Ask before adding a dependency not in the spec. Never edit a deployed migration. Don't invent fields, statuses or rules.
- Domain logic in src/server; components stay presentational. Accessible boards (keyboard + menu moves),
  empty/loading/error states everywhere, light and dark themes.

## Roles
employee (default for every signed-in user on the company domain, ALLOWED_EMAIL_DOMAIN), pm, admin
(BOOTSTRAP_ADMINS / EXTRA_ADMINS seed the first admins).

## Status machine (src/server/requests/status.ts)
draft -> submitted (submitter)
submitted -> in_triage | rejected (reason required) | duplicate (PM)
in_triage -> needs_info (question required) | approved (confirmed Function required; assigned_pm = approver)
           | rejected (reason required) | duplicate (original required)
needs_info -> in_triage (submitter answers, or PM)
approved -> planned (planned quarter required) -> in_progress -> delivered (PM; release date required)
approved | planned | in_progress -> cancelled (reason; public reason when published)
rejected only from submitted / in_triage. rejected, cancelled, duplicate, archived are terminal.
archived = legacy previous cycles, read-only.

## Publishing (independent of status)
publish: PM, any status from submitted onward except rejected/cancelled/duplicate/archived; public_summary (<= 280) required.
unpublish: PM, any time; votes kept.
Closed requests (rejected, cancelled, merged) stay published if they were, shown behind Show closed; a published
rejected/cancelled request needs a public reason; closed requests can't be newly published.
Request board shows is_published = true, grouped by status. Employees can vote only on published requests.
