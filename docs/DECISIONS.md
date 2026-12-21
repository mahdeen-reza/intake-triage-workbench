# DECISIONS.md

Short records of decisions where the sources conflicted or left a gap. Newest at the bottom. Format: context →
decision → consequences. Decisions were made by the team during the hackathon (December 2026); "build agent"
marks choices Claude Code made during a phase and left open to review.

## D1 — Stack: Express + React/Vite, not Next.js
**Context:** BUILD_SPEC designs for Next.js App Router. The starter template is Express 5 + Prisma 5 + TypeScript with
no frontend, and the spec says the template wins on stack.
**Decision:** Keep the template's Express 5 + Prisma 5 on Node 26. Add a React 19 + Vite SPA built into `dist/` and
served statically by Express, all in one container.
**Consequences:** All data passes through explicit `/api` routes behind `authorize()` and the board projection.
The privacy rules are tested at the HTTP layer. The spec's `src/app/*` routes map to `src/web/routes/*`. It needs
client routing and data fetching, which Next.js would have provided.

## D2 — Identity from SSO proxy headers
**Context:** BUILD_SPEC proposes Auth.js + Google OAuth "or the template's SSO". The deployment platform puts every
route behind company SSO, injects `X-Auth-Request-Email` / `X-Auth-Request-User`, and says not to build your own login.
**Decision:** Read the headers server-side and upsert `users` by email. Keep the `ALLOWED_EMAIL_DOMAIN` check.
No Auth.js, no OAuth client, no `AUTH_*` env vars. Locally, `DEV_USER_EMAIL` is the fallback identity, and a
dev-only switcher lets you act as the demo users. Both are disabled when `NODE_ENV=production`.
**Consequences:** No sessions or cookies to manage. The app trusts the header, so it must only ever be reachable
through the SSO proxy (see RUNBOOK).

## D3 — Port, database, migrations, health
**Decision:**
- The app listens on 8000 (template), not 3000.
- Postgres runs as the `db` service in `docker-compose.yaml` with a named volume, using image `postgres:16` (spec).
- `pg_trgm` is enabled in a migration.
- `prisma migrate deploy` runs on container start, before the server boots.
- `/api/health` pings the DB. `/health` is kept, and no compose healthcheck is defined.

## D4 — AI provider undecided
**Context:** BUILD_SPEC defaults to a direct Anthropic key "pending confirmation"; AWS Bedrock was the other option.
**Decision:** Build `src/lib/ai` provider-agnostic, with `AI_ENABLED=false` by default. Choose the provider before
phase 6. The app must work fully with AI off (CLAUDE.md rule).

## D5 — No database backups
**Context:** BUILD_SPEC asks for daily backups and a restore test. The hosting used for the prototype had none.
**Decision:** Accept no backups for the prototype. Document the risk in RUNBOOK. The phase 8 backup/restore item is
dropped.
**Consequences:** Data loss on the host is unrecoverable. Legacy data can be re-imported from the import file, but
portal-native submissions and PM decisions cannot.

## D6 — Legacy requests without a title
**Context:** Title is required (10–90 chars). Most legacy rows have no ticket summary to use as a title. AI must never
fill gaps on its own.
**Decision:**
- Use the ticket summary as the title when present.
- Otherwise `title` is NULL, allowed only when `source = legacy`, and displayed as "Untitled (LEG-xxxx)".
- Untitled cards get an **Untitled badge and a workbench filter**. This is **not** a gap rule and does not count
  toward the dashboard's "missing key information".
- In phase 6 the AI may propose a title as a labelled suggestion. A PM accepts or edits it, and the change is
  written to `field_changes`.

## D7 — Function definitions
**Context:** `metadata.one_line_definition` was empty for every Function (a PM to-do).
**Decision:** Function cards show the existing long `description` until PMs write one-liners in Admin › Picklists.
Superseded by D35.

## D8 — Demo requests
**Decision:** The build agent drafts 6–8 invented demo requests from the four demo users. Together they cover:
- private answers
- a target date with a reason
- a scope change and a reprioritization with `existing_work_ref`
- an `existing_work_unknown` case
- a "Not sure" Function
- a published-but-unapproved idea with votes

PMs may replace them.

## D9 — Repository
**Decision:** A private repo created from the starter template. Legacy employee data is git-ignored and loaded only
through the admin Data import page. The public version of this repo ships only the invented dataset in `seed/mock/`.

## D10 — Legacy timing mapping
**Decision:**
- `timing.needed_by` → `timing_kind = date`, with the reason requirement waived for legacy rows.
- ASAP, quarter hints ("Q1-Q2" has no fiscal year) and blanks → `unknown`.
- The raw timing text is shown on the card and kept in `legacy_payload`.

Legacy rows skip form validation; the full sheet row stays in `legacy_payload`. This follows "never guess".

## D11 — Legacy values outside the picklists
**Context:** A few business-unit and region values in legacy data are not in the picklists.
**Decision:** Import them as **inactive** picklist items. They show on the old request but never appear in new
forms (BUILD_SPEC: deactivated items stay on old requests).

## D12 — Deployment ownership
**Decision:** One team member owns the deployment resource and its locked env vars. `BOOTSTRAP_ADMINS` is set only
in the deployment platform, never in the repo.

## D13 — CI
**Decision:** GitHub Actions on PRs (lint, typecheck, unit + API tests) and Dependabot (weekly npm, monthly
Docker). The template ships no CI.

## D14 — Phase 1 implementation choices
Made by the build agent during phase 1 and open to review.
- **Identity precedence:** the SSO header always wins. `X-Dev-User` and `DEV_USER_EMAIL` are only read when
  `NODE_ENV` is exactly `development` or `test` **and** no SSO header is present. A blank or unknown `NODE_ENV`
  counts as production. Compose defaults `NODE_ENV` to `production`.
- **Bootstrap admins:** listed emails are promoted to admin on sign-in (audited as `role.bootstrap`), unless an
  admin has changed that user's role (`role.change` in `audit_log`).
- **Display names and department:** the SSO header carries only an email, so the name is derived from it
  (`jane.doe` → "Jane Doe"). `department` stays empty (shown as Unknown) until a source is agreed (see D19).
- **Template sample removed:** the template's `Message` model and its migration were removed, since they were
  never deployed. `20261208185931_init` creates `users`, `audit_log`, the `Role` enum and `pg_trgm`.
- **`prisma` CLI is a runtime dependency:** the container runs `prisma migrate deploy` on start.
- **`DATABASE_URL` is built by compose** from `POSTGRES_*`, so there is one password to set. It must be hex.
- **Font:** loaded from Google Fonts, falling back to system fonts. This is the only third-party request the
  browser makes; no identifiers are sent. It can be self-hosted later.
- **Visual base:** a neutral base with one accent colour; red is reserved for showstoppers and amber for gaps
  (BUILD_SPEC: colour carries meaning). See D37 for the current palette.
- **Dev ports:** 3100 (app) and 5433 (Postgres), bound to `127.0.0.1` only, so the stack runs beside other local
  apps on 3000/5432 and the dev identity switcher is never reachable from the network.
- **Review hardening (phase 1 review):**
  - The Vite build runs with `NODE_ENV=production`, so the bundle is React's production build.
  - The body is parsed only after identity is checked, so unauthenticated callers get 401.
  - Client errors return 400/413 and request bodies are never logged.
  - Bootstrap promotion is conditional, giving one audit row even under concurrent first requests.
  - The start script stops immediately on non-connection migrate errors.
  - `CHECKPOINT_DISABLE=1` stops Prisma CLI calls home.
  - Legacy-data ignore patterns match anywhere in the tree.
- **Tooling companions** added with the approved dependencies: `@types/*`, `@tailwindcss/vite`, `@eslint/js`,
  `typescript-eslint`, `globals`, `@radix-ui/react-slot`, `class-variance-authority`, `clsx`, `tailwind-merge`
  (shadcn/ui).

## D15 — Phase 2 data model choices
Made by the build agent during phase 2 and open to review.
- **"Not sure" is not a picklist row:** `function_id` is null. The seed skips the "Not sure" entry, and the UI
  shows "Not sure" when no Function is set or confirmed.
- **Open needs-info question = status `needs_info`.** No extra field: the question is a `requester`-visible
  comment, and the gap rule fires while the request is in `needs_info`.
- **Ref codes:** `IS-REQ-0001` comes from a database sequence (`next_request_ref()`), so IDs are unique under
  concurrency and never reused. Numbers past 9999 keep growing (`IS-REQ-10000`).
- **Search columns:** `search_tsv` (PMs) and `public_search_tsv` (employees) are generated by Postgres. The public
  column leaves out any answer in `private_fields`, so employee search cannot match private text.
- **`vote_count`** is kept in sync by a database trigger on `votes`, not by application code.
- **Reference data seed:** on every start, each picklist is seeded only while it is empty, and planning cycles
  only while there are none. After that, admins own the lists: a renamed, reordered or deactivated item is never
  re-added or overwritten by a redeploy. A list that is empty in the file today (tmo, team, theme) is seeded on
  the first start after it gets values. Demo users and requests load only when `SEED_DEMO_DATA=true` (local dev; off
  in production).
- **Projections:** three allowlists in `src/server/requests/projections.ts`:
  - **board:** published only, private answers blanked, even for the submitter.
  - **owner:** the submitter's own requests, private answers included, no PM-only fields.
  - **pm:** PMs and admins.
  Each projection's database query selects only the fields it returns. Asking for a request you cannot see
  returns 404, not 403, so unpublished requests are not confirmed to exist.

## D16 — Legacy import rules
**Decision (team, phase 2 plan):** Legacy Scope, Risks, Teams impacted and TMO text stay as legacy text in
`legacy_payload` (shown in Original answers). They are not split into the optional-detail fields.

**Decisions (build agent, open to review):**
- **Mapping:**
  - Key objective → `problem`; Desired state → `desired_outcome`; Business case → `expected_benefit`.
  - Current state → `request_details.current_state`; systems → `request_details.system_ids`.
  - Title = ticket summary or null (D6). Timing per D10.
  - Scope-change and reprioritization rows get `existing_work_unknown = true` (the sheet never named the work),
    so the gap shows.
- **Status:**
  - Taken from the cleaned record; archive = TRUE → `archived`.
  - Approved rows stay unassigned until a PM claims them.
  - Each imported row gets one `status_events` entry, actor = the importing admin, reason "Legacy import".
- **Originals:** legacy rows have no `request_original` snapshot. The full sheet row in `legacy_payload` is the
  original (BUILD_SPEC: "shown in the Original answers tab").
- **Requesters:**
  - Created as employees, matched by email, so a requester who later signs in sees their legacy requests in
    My requests.
  - A row whose requester column holds something other than an email imports under an inactive placeholder user,
    `unknown-requester@legacy.invalid` ("Unknown requester (legacy)"), which can never sign in. The raw value stays
    in `legacy_payload`.
- **Out-of-picklist values:** per D11, extended to systems.
- **Duplicate groups:** become `suggested` relations. The method is `ticket_link` when the rows share a ticket key,
  otherwise `legacy`. A PM's confirm or dismiss is never overwritten by a rerun.
- **Reruns:**
  - Upsert by `legacy_id`.
  - A rerun keeps the PM's version and refreshes only `legacy_payload` once a PM has worked on a row. Any of these
    counts as PM work:
    - field changes, comments, or a status change not made by the import (including changes with no reason)
    - published, or a public summary set
    - an assigned PM, a confirmed Function, a decision reason, a duplicate-of link or a planned quarter

    The dry-run report counts these rows as they are stored, not as the file says.
  - IS-REQ numbers follow legacy ID order on first import.
  - Imports are serialised with an advisory lock.
- **Review queue ("Needs review"):** a legacy row needs review if any of these hold:
  - no business unit
  - no region
  - no Function (unless archived)
  - cleaner flag `NOT_DIRECTOR`, `UNMAPPED_BU_REGION`, `DUPLICATE_NOTED`, `OUT_OF_IS_SCOPE` or
    `NON_STANDARD_FUNCTION`

  Missing values are read from the live row, so filling them in clears that reason. Cleaner flags stay until a PM
  marks the row reviewed (D20).
- **Privacy of the import itself:** the dry-run report, validation errors and the `legacy.import` audit entry
  hold counts and legacy IDs only, never names, emails or answers. The 5 MB body limit applies only to this
  admin route, and only after the admin check. Legacy data folders are excluded from Docker images.

## D17 — API rate limit
**Decision (team, phase 2):** add `express-rate-limit`. CodeQL flagged every authorised data route as not
rate-limited, and it only recognises established limiter libraries.

**How it works (build agent, open to review):**
- One shared limit for all `/api` routes: 300 requests per minute per signed-in user. The key is the user id, not
  the IP, so people behind the same office address or VPN don't share a budget.
- It runs after identity and before body parsing. Requests without identity are already rejected with 401 and
  are not counted. `/health` and `/api/health` are not limited.
- Over the limit, the app answers 429 with a JSON message and standard `RateLimit` and `Retry-After` headers.
- The store is in memory: one container, so counts are per process and reset on restart.
- Tighter limits for votes, search and AI can be added per route in phases 4 and 6 (spec security item 7).

## D18 — Submit flow and drafts
**Decision (build agent, phase 3, open to review):**
- **Drafts in the database.** `requests.type` and `requests.timing_kind` may be NULL, but only while the status is
  `draft`. A CHECK constraint (`requests_submitted_has_type_timing`) enforces this, so a submitted request always has
  both. Drafts are visible to their owner only, PMs and admins included. Discarding a draft soft-deletes it.
- **Drafts save at any point.** A draft keeps half-filled detail rows (a team with no role yet, an impact with a
  unit but no number) and half-typed emails. `request_impacts.value` may be NULL for this; submit rewrites every
  row from the complete, validated answers, so submitted requests always have values. Rows left completely
  empty are not stored. Labels that are filled in (team role, impact unit) must still be active list items.
- **Stored-value limits.** Impact values are limited to what `DECIMAL(14,2)` holds (12 digits, 2 decimals), so
  the stored row always equals the original snapshot. NUL characters, which pasted text can carry and Postgres
  can't store, are removed from text answers and search.
- **Retired choices.** If an admin deactivates a business, region, system, TMO item, showstopper category or quarter
  after someone chose it, the form shows the choice as "No longer available" so they can change it.
- **IS-REQ numbers.** A draft takes its IS-REQ number when it is first saved. Discarded drafts leave gaps in the
  numbering, which is acceptable for a reference number.
- **"Not sure" Function isn't remembered in a draft.** A null Function on a draft means "not chosen yet", so a
  submitter who picked "Not sure" picks it again before submitting. Fixing this needs a separate column; not worth
  it for the prototype.
- **Original snapshot.** Submitting writes `request_original.answers` (schema_version 2) with ids and labels, in the
  same transaction as the status change and its `status_events` row. The submitter can't set PM fields: status,
  assigned PM, confirmed Function, publish flag and public summary are ignored if sent.
- **Search first.** The submit page searches published ideas before showing the form. It matches any of the words
  typed (OR), plus title similarity, so a short sentence still finds related ideas. It searches only the public text:
  private answers are not in the search vector. Results are ordered by relevance, never by votes.
- **Upvote from search** comes in phase 4 with the vote model. In phase 3 the result links to the idea page.
- **Owner view.** "My requests" shows the open needs-info question and the rejection reason to the submitter.
  Answering the question comes with the triage workbench (phase 5).
- **Router.** The SPA uses React Router's data router (`createBrowserRouter`) so the form can warn before leaving
  with unsaved changes.
- **Forms.** `react-hook-form` and `@hookform/resolvers` (in the spec's dependency list) with the shared Zod schema
  in `src/lib/schema/submit.ts`, so the browser and the API apply the same rules.

## D19 — Idea board, votes and requester department
**Department (team, phase 4):** the submitter picks their department from a dropdown on the submit form. No
mapping to HR-system data for now.
- **The list** is the picklist `department` (database rows; the public repo seeds an invented list), seeded only
  while the list is empty. Admins edit it in the admin console (phase 7).
- **Optional.** The board shows "Someone in <department>", or "An employee" when none was given.
  Legacy requests have none.
- **Stored per request** (`requests.department_id`, a reference to the picklist) and in the original snapshot,
  so a later team move does not rewrite old requests. This replaces the D14 note: `users.department` is no
  longer shown anywhere.
- **Prefilled** from the person's most recently created request that has a department, if that department is
  still offered. A PM editing an older request doesn't change the prefill.
  The form hides the dropdown while the list is empty.

**Votes (build agent, open to review):**
- `POST` / `DELETE /api/ideas/:ref/vote`. The voter is always the signed-in user; no body is read.
- Published ideas only; anything else answers 404, the same as an unknown reference.
- Voting twice counts once, and removing a vote you don't have changes nothing. Only a real removal writes
  `audit_log` (`vote.remove`).
- A vote survives unpublishing and counts again if the idea is republished. Votes never touch status.
- A tighter rate limit for votes: 30 changes a minute per user, on top of the shared limit (D17).
- **Cross-site guard (all /api writes).** Identity rides on the SSO proxy's cookie, and an upvote reads no
  body, so another site's hidden form could otherwise cast a vote. Every POST, PUT, PATCH or DELETE must come
  from our own pages: `Sec-Fetch-Site` must be `same-origin` (or `none`). For older browsers, `Origin` must
  match this host. Requests with neither header (curl, tests) don't come from a web page and are allowed.
  Reads are never blocked. See `src/server/sameOrigin.ts`.

**Board (build agent, open to review):**
- Columns are the statuses a published idea can have: Submitted, In triage, Needs info, Approved, Planned,
  In progress, Delivered.
- Ideas are ordered newest published first within each column, never by votes.
- Filters are single-choice: type, Function, business, region, timing. The Function filter uses the Function
  shown on the card (PM-confirmed, else the submitter's, else Not sure). "All" businesses and "Global" are
  ordinary values: filtering by one business unit does not include ideas tagged "All" (open question for the PMs).
- Search uses the same any-word, public-text-only search as Submit and keeps up to 500 matches. Fewer than 3
  characters means no search.
- No pagination: published ideas are few. Revisit above a few hundred.
- An original idea also shows the votes of requests a PM confirmed as its duplicates (status `duplicate`
  with `duplicate_of_id` set), as a separate "+N on duplicates" note. Suggested duplicates don't count.
- The search and public idea routes moved to one board router, and every board read goes through one loader
  (`src/server/board/ideas.ts`) that always applies the published-only filter.

## D20 — PM triage workbench
Made by the build agent during phase 5 and open to review.

**Moves and rules**
- The status machine's table of allowed moves is shared with the web app (`src/lib/schema/triage.ts`), so the
  board offers only allowed moves. The server still checks every move (`src/server/requests/status.ts`).
- **Approve** needs a confirmed Function. It assigns the request to the approving PM, which puts it in their
  My queue. The PM can paste a ticket key at the same time; creating the ticket in the issue tracker stays out of scope.
- **Reject** needs a reason from the `reject_reason` list. "Other" also needs a short explanation. The
  requester sees the result as `<reason>: <text>`.
- Rejecting from Approved, Planned or In progress is a **descope**. It needs an explanation and is stored as
  `Descoped: …` (replaced by `cancelled` in D36).
- **Mark duplicate** needs the original. A request can't be marked as a duplicate of itself or of a request
  that is already a duplicate. It also can't be marked while other requests are duplicates of it. This keeps
  duplicates one level deep, so the board's "+N on duplicates" stays correct.
- Confirming a suggested match in the Related tab marks the open request as the duplicate. The match then
  shows as `confirmed_duplicate` on both requests, and that is what the dashboard counts.
- **Needs info** needs a question. The question is a requester-visible comment, as in D15. The requester
  answers in My requests. The answer joins the thread and moves the request back to In triage.
- Rejecting or marking a duplicate unpublishes the request and logs `is_published` in `field_changes`
  (superseded by D36).
- **Claim.** A PM can claim approved, planned or in-progress work that nobody owns, which puts it in their
  My queue. This is how legacy ticket-key rows, which import approved and unassigned, reach a queue. Work another
  PM owns is not taken over. A claim is logged in `field_changes` as `assigned_pm`.
- The requester can answer only while a PM question is open. Legacy rows that import as needs_info without a
  question stay with the PMs.
- A PM edit can't leave a request with no business unit or no region.
- **Archived** (legacy) requests are read-only. A PM can still add notes, decide matches and mark them
  reviewed.

**Concurrency**
- Every PM action sends the version it saw (the request's `updated_at`). The server locks the row
  (`SELECT … FOR UPDATE`) and compares the versions. If someone changed the request in the meantime, the
  action fails with 409 "This request changed since you opened it. Reload to see the latest." and nothing is
  written.
- Votes don't change the version: the vote counter is updated by a database trigger.
- A match decision (related, dismissed, duplicate) changes the version of both requests and locks both rows.
  When two PMs decide the same pair at the same moment, for example each marking the other a duplicate, one
  wins and the other gets the same 409.

**Change log**
- PM edits write one `field_changes` row per changed field. The fields are title, business_units, regions,
  function (confirmed), public_summary, ticket_keys, planned_quarter and assigned_pm (claims). Publishing,
  unpublishing and marking reviewed also write a row: is_published and legacy_reviewed.
- Values are stored as display text (labels, not ids), so the history stays readable after a picklist
  item is renamed.
- Saving a field with an unchanged value writes nothing.

**Legacy review**
- New columns `requests.legacy_reviewed_at` and `legacy_reviewed_by` (migration
  `20261208235500_legacy_reviewed`).
- "Mark reviewed" takes a legacy request out of the Needs review view.
- A reviewed request counts as PM-touched, so a re-import won't overwrite it (D16).

**Board**
- Columns are statuses by default. The closed columns (Rejected, Duplicate, Archived) appear only with
  "Show closed", or in the Needs review and Untitled views.
- Search covers every submitted request, private answers and legacy rows included, plus the IS-REQ number and
  the legacy id.
- The default sort is newest submitted. Showstoppers are pinned to the top of every column.
- Dragging works only when the board is grouped by status. Every move is also in each card's menu.
- **Dependencies** (in the spec, approved with the phase 5 plan): `@dnd-kit/core`, `@dnd-kit/sortable`,
  `@dnd-kit/utilities`, `@radix-ui/react-dialog`, `@radix-ui/react-dropdown-menu`.

## D21 — AI layer: mock first, real providers by configuration
**Context:** D4 left the provider open, and no hosted model was available at the start of phase 6.
**Decision:**
- `src/lib/ai` is provider-agnostic. `AI_PROVIDER=mock` runs the whole pipeline with no credentials (dev, demos,
  tests). `AI_PROVIDER=bedrock` calls the Bedrock Converse API with `AWS_BEARER_TOKEN_BEDROCK`, `AWS_REGION` and
  `AI_MODEL`, with no AWS SDK dependency (if IAM credentials are used instead, swap the adapter body only).
- `createAiProvider` returns null when `AI_ENABLED=false`, so callers skip AI work.
- Guardrails live in `runInsight`: Zod-validated JSON, grounding checks (quotes and numbers must exist in the request,
  related refs must be given candidates), one retry, then a failed result. Prompts are versioned files in
  `src/lib/ai/prompts/`.
- AI output is for PMs and admins only (one exception: D38).

## D22 — AI jobs, storage and what PMs see
**Context:** D21 built the provider layer. This wires it into the app (phase 6).
**Decision:**
- **Queue:** pg-boss (new dependency, approved), in the app container, using the app database's `pgboss` schema (the
  library creates it on start; Prisma does not own it). Two queues: `ai-summary` and `ai-related`. No Redis.
- **Triggers:** submit (both calls), any PM edit (both; unchanged input is skipped by hash), "Re-run AI" in the
  drawer (both, ignoring the cache), and a backfill at start for submitted requests with no insight yet. Enqueueing
  never throws, so submit and PM actions behave the same with AI off or down.
- **Storage:** call 1 writes `summary` and `gaps` insights; call 2 writes a `related` insight and *suggested*
  `request_relations` rows with method `ai`. Payload is `{status: 'ok', data}` or `{status: 'failed', error}`.
  A relation that already exists keeps its PM decision, and ticket-link or legacy suggestions keep their own reason.
- **Privacy:** the model reads request content only (no names, emails, sponsor or optional-detail fields). If any
  answer is private, the draft public summary is dropped, so private text cannot reach the idea board by publishing
  the draft as is. Only the PM drawer returns AI output; the owner and board projections never do.
- **Off switch:** with `AI_ENABLED=false` no provider or queue starts and the drawer's AI panel says AI is off. A bad
  AI setting or queue failure at start is logged and the app runs with AI off.

## D23 — Local model as the proof-of-concept provider (superseded by D42)
**Context:** the proof of concept needed real model output without request text leaving our infrastructure.
**Decision:** a local-model service and adapter were added to compose (pinned image, named volume, no host port).
Lessons that outlived it:
- An unreachable model (service down, still downloading, provider throttling) is `AiUnavailableError`: the job
  throws and pg-boss retries (6 times, 30 s doubling, about 30 minutes); no failed insight is stored.
- Small models slip, so output is cleaned before validation: related matches that were not given (including the
  request itself) and gaps with an invented field name are dropped. Invented quotes and numbers still fail the whole
  answer.
- The start-up backfill re-queues requests whose insight came from a different model or prompt version, so swapping
  providers refreshes the data. Failed insights are left alone (re-run from the drawer).
- A failed summary also removes the stored gaps, so old gaps never sit beside a missing summary.

## D24 — Related requests: rules first, the model only judges, we verify
**Context:** with a small model, "pick the related ones and score them" produced weak matches scored 1.0 for almost
everything. Search scores could not separate real overlap from a shared common word.
**Decision:** related suggestions come from three sources, strongest first, all PM-confirmed:
1. **Shared ticket key** (`ticket_link`): a rule, no model.
2. **Shared phrase** (`search`): two content words in a row (4+ letters, not stop words) that appear in both
   requests, within one field. A rule, no model. Up to 3 per request. The reason names the phrase.
3. **Model verdicts** (`ai`) for the best-ranked other candidates (up to 8): the model must answer same_problem,
   same_goal or different for every candidate, with "different" as the default, and for a match it must quote a
   phrase of two or more words that really appears in both requests. We check the quote in code and drop anything
   that fails. Model scores are not stored or shown.
- A re-run retires our own earlier suggestions (`ai`, `search`) that no longer hold and were not acted on. Confirmed
  and dismissed pairs, and legacy or ticket-link suggestions from the importer, are never touched.
- Prompt `related.v3`. The BUILD_SPEC "top 20 candidates" is now "top 8 judged by the model" for speed and accuracy.
**Observed:** small models had poor recall on the verdict step, which is why the phrase rule exists. Precision is high.

## D25 — AI Function suggestion (the BUILD_SPEC stretch) and quieter gaps
**Context:** the summary mostly restated the request. The most useful AI help for PMs is routing a "Not sure" request to
one of the Functions, using the definitions in `seed/picklists/picklists.json`.
**Decision:**
- **Scope:** only requests with no Function at all (the submitter chose "Not sure" and no PM has confirmed one). A request
  somebody has routed is never suggested for. New insight kind `function` (migration `20261209120000_ai_function_insight`).
- **Input:** the request's own words plus the active Function picklist rows (definition, examples, confused-with). So a PM
  who edits a definition changes the next suggestion; no hard-coded copy.
- **Output:** at most two suggestions, best first. Each must carry (1) a quote that appears in the request, (2) a quote that
  appears in that Function's definition or examples, (3) at least one content word in common between the two quotes. Quotes
  are two or more words, compared ignoring case and punctuation. Names not in the list, repeats, invented or unconnected
  quotes are dropped, so an unsure model suggests nothing rather than something made up ("AI found no clear match").
- **Never writes a Function.** The panel shows the suggestion with its two quotes and a "Set as Function" button. That
  button is the PM's own edit (`confirmedFunctionId`, logged in `field_changes` as the PM). Tests assert AI leaves
  `function_id` and `confirmed_function_id` unchanged. Suggestions disappear once any Function is set.
- **Gaps:** a gap that only repeats its own quote (or a known value such as the chosen quarter) is dropped.
**Observed:** the shared-word rule removes plausible-looking but unrelated matches. Quality tracks the definitions:
PM-written definitions and real examples are the biggest lever, then a larger model.

## D26 — AI fixture tests, the card badge, and what the model may call a gap
**Context:** BUILD_SPEC guardrail 7 asks for fixture tests on 10 anonymized requests; the spec also puts AI "unclear detail"
flags beside the rule-based gaps on the card. A small model flagged almost every request ("Does not specify...") with
nothing to back it up.
**Decision:**
- **Fixtures:** `tests/fixtures/ai/requests.json` holds ten invented requests (thin, rich, private, timing unknown, existing
  work unknown, a duplicate pair, an unrelated one, a Not-sure Function, a numbers trap). `tests/unit/aiFixtures.test.ts`
  runs them offline through the production pipeline with a good reply and the slips a small model really makes, in CI.
  `tests/unit/aiFixtures.live.test.ts` runs them against the configured model, only with `AI_FIXTURES_LIVE=true`
  (RUNBOOK "AI fixture run"). Run it after any model, prompt or provider change; it prints a table for a person to judge.
- **Card badge:** `PmCard.aiGaps` is the count of AI-flagged gaps, set only while AI is on (one query for the board). The
  card shows "N unclear" with the AI sparkle, in the same list as the rule-based gaps and never merged with them.
- **Gap rules (prompt `summary.v2`):** the AI only judges the written answers (title, problem, outcome, benefit). Timing and
  existing work stay rule-based, as the spec says. A gap is kept only if: a "missing" claim (no quote) is about an answer
  that really is empty, a "vague" claim quotes the vague text and that quote is in the request, the issue is a sentence that
  says more than its quote, and it is not a JSON dump. One bad gap is dropped alone; invented numbers still reject the answer.
**Observed:** gaps are now rare and cautious. Treat the badge as a hint, not a checklist.

## D27 — `EXTRA_ADMINS`: a second, unlocked admin list
**Context:** `BOOTSTRAP_ADMINS` is a locked secret in the deployment platform, so a team member without access to it could
not add or check their own email. Until the admin console existed (phase 7) this variable was the only way to grant admin.
**Decision:** add `EXTRA_ADMINS`, a separate comma-separated variable with exactly the same effect: listed emails become
Admins on their next request, unless an admin has since changed that user's role (the existing `role.change` rule). The
audit row records `BOOTSTRAP_ADMINS` or `EXTRA_ADMINS` as the reason. Emails must still be in `ALLOWED_EMAIL_DOMAIN` to sign
in, so the list cannot admit outsiders.
- Startup logs counts only: `bootstrapAdmins`, `extraAdmins` and `invalidAdminEntries` (entries that are not an email in the
  allowed domain, which is how a typo shows up). Emails are not logged.
- **Trust:** this does not widen who can grant admin. Anyone who can edit environment variables could already edit
  `BOOTSTRAP_ADMINS`; locking a variable only hides its value. Access to the deployment is the control to tighten, and the
  admin console replaces both variables for day-to-day use.

## D28 — Model licence, resource limits and a capped backfill (local model removed in D42)
**Context:** the first local model's licence was research/non-commercial only, not acceptable for a production internal
tool, and it ran on a small shared CPU host.
**Decision:**
- **Model licence:** only Apache-2.0 or MIT models. Models were compared on the ten fixtures (`aiFixtures.live.test.ts`):
  smaller models were fast enough on a few CPUs but sometimes missed the Function or related pair (the checks turned that into
  "no suggestion", never an invention); a 7B model was accurate but took minutes per call on 2 CPUs.
- **Limits:** the local-model service had memory and CPU limits, one parallel request and one loaded model, so it could never
  starve Postgres or the app.
- **Capped backfill (still in place):** at start only the newest `AI_BACKFILL_LIMIT` (50) open portal requests lacking current
  insights are queued; legacy, closed and older requests are filled in when a PM opens them (10 minute cooldown) or on submit
  and edit. A deploy or model swap therefore never queues hundreds of calls.

## D29 — Phase 7: dashboard definitions and charts
**Decision:** Recharts for charts, each with a table alternative and click-throughs that open the workbench with
the same filter. "Open" requests exclude delivered, rejected, duplicate and archived. Missing info uses the shared rule-based
gap logic (`computeGaps`), so it works with AI off. Confirmed duplicates are counted this quarter (calendar quarter when no
cycle covers today) and all time. Dashboard is PM and Admin only.

## D30 — Phase 7: admin console rules
**Decision:** every admin route requires `admin.manage` and writes its audit row in the same transaction.
Admins cannot change their own role and the last active Admin is locked (row lock). A `role.change` audit row stops the env
admin lists re-promoting someone an admin demoted. Quarters and picklist items are deactivated, never deleted. The audit log
merges `audit_log` and `status_events`, and the CSV export neutralises spreadsheet formulas and is itself audited.

## D31 — Phase 7: AI settings
**Decision:** `AI_ENABLED` stays the master switch; the admin page can only turn AI down (global and per call),
set a monthly call budget (default `AI_MONTHLY_CALL_BUDGET`) and shows the model read-only. Settings live in `app_settings`,
usage in `ai_usage` (UTC month, atomic increment, survives restarts). Settings are cached and refreshed on save and every
minute. At 80% a warning is shown and logged; at 100% jobs skip the model call and the drawer is filled in later. A switched-off
call shows "off" in the drawer but keeps results it already made. Migration `20261209130000_ai_settings`.

## D32 — Mock legacy dataset
**Context:** real legacy requests carry employee names, emails and free-text answers. Demos and triage still need realistic
legacy cards.
**Decision:**
- The app runs on `seed/mock/mock_requests.json`: **40 invented requests** in the cleaned legacy format, committed, loaded
  through **Admin › Data import** (dry run, then commit). The importer, review queue, duplicate suggestions and archived
  handling are unchanged.
- Everything is invented: free-text answers, titles, PM notes, business units, regions, Functions, systems, people
  (`first.last@intake-mock.invalid`, never able to sign in), ticket keys (`MOCK-1xx`) and links (`https://example.invalid/...`).
  IDs are `LEG-9001`–`LEG-9040` in submission order. See `seed/mock/README.md`.
- Real legacy exports are never committed and never imported into a deployed demo. This public repo ships only the mock set.

## D33 — One-off data cleanup (internal only)
A one-off data-cleanup migration was used internally to remove leftover data from the deployed prototype. It is not included
in the public version. The pattern it followed is worth keeping: every database change goes through a committed migration,
the migration is a single atomic block that never raises, it checks its own preconditions and writes a "skipped" audit row
instead of guessing, and its audit row holds counts only.

## D34 — One-off data cleanup, part two (internal only)
A second one-off data-cleanup migration, following the D33 pattern, was used internally. It is not included in the public
version.

## D35 — One definition per Function (supersedes D7's one-liner)
**Decision:** a Function has a single **Definition**, the text PMs supplied (stored in the picklist item's `description`).
The separate one-line definition (`metadata.one_line_definition`) was never filled in and is removed from Admin › Picklists,
the admin API and the seed. The request form shows the definition (plus the first two examples), so what people see does not
change; the AI already read only the definition, examples and confused-with notes. Existing database rows keep the unused
metadata key, which nothing reads; no migration.

## D36 — PM feedback: Request board, Review queue, Cancelled, public reason, release date, request history
**Context:** the PMs reviewed the prototype and asked for their own wording ("request", not "idea"), a sidebar split by
audience, board columns that are decision stages, honest closed states and a full trail for requesters.
**Decision (team, with the PMs):**

| Topic | Decision |
|---|---|
| Closed cards on board | Rejected / Cancelled / Merged stay on the board if they were published, behind "Show closed". Auto-unpublish on reject/duplicate is removed. Closed requests still cannot be newly published. |
| Reason on board | Separate `public_reason` (up to 280) written by the PM. The requester keeps seeing the full `decision_reason`. |
| Cancelled | New status `cancelled`. Accepted / Planned / In progress go to Cancelled (reason required). Rejected only from Submitted / Under review. Existing "Descoped:" rejected rows migrate to cancelled. |
| Word for "no" | Rejected everywhere (not "Declined"). |
| Cancelled on board | Yes, behind Show closed with its public reason. |
| Managers | No new role. The team sidebar group shows to PM and admin; each item stays gated by its own action. Managers get the PM role. |
| Release date | PM enters `released_on`; required when moving to Delivered, editable later in the drawer. |
| Requester trail | Dated history of steps that happened, behind a "Show history" toggle per request on My requests. |
| Demo data | A one-off data migration publishes ten mock requests so every board column has a card. The admin-import rule (legacy imports unpublished) is unchanged. |
| Closed requests in search | Shown, clearly marked, with status and public reason and no vote button; `/ideas/:ref` opens for closed requests. Board search hides them unless Show closed is on. |
| Cancel reason | Keep the descope dialog: optional pick from the reject-reason list plus required text, stored as `<Label>. <text>` (or `<text>`), no "Descoped:" prefix. Rejected unchanged. |

**Calls made (check while reading):**
- The requester sees "Under review", not the PMs' "In review", so one word means one thing.
- URLs and code identifiers are unchanged; only text users read changes.
- Public reason is required only when the request is published at the time of reject/cancel.
- Merged cards link to the original only if it is published.
- Business "All" and Region "Global" chips are hidden; every other chip is labelled.
- Closed cards cannot be voted on (votes are kept).
- Cancel keeps the descope dialog shape, without the "Descoped:" prefix.
- Button text: Approve becomes Accept, a late Reject becomes Cancel request, Mark duplicate becomes Merge into...

**Supersedes:**
- CLAUDE.md "Publishing": "rejected or duplicate -> auto-unpublish". Closed requests now stay published; CLAUDE.md is
  updated (status machine, Publishing, screen names).
- D20's descope: Approved / Planned / In progress -> rejected ("Descoped") is replaced by -> cancelled.

**Migrations (never edit a deployed one):**
- `20261209230000_cancelled_status`: adds enum value `cancelled`, `requests.public_reason` and `requests.released_on`.
- `20261209230100_descoped_to_cancelled`: rejected requests whose reason starts "Descoped" become cancelled; the prefix is
  stripped from `decision_reason` and the latest status event.
- `20261209230200_board_showcase`: publishes ten mock rows matched by `legacy_id` (LEG-9001, 9018 to 9023, 9027, 9030,
  9033) so each board column has a card. It does nothing on a database without the mock import and never overwrites a
  row a PM has touched. If the board is empty after a deploy, look for `board_showcase skipped` in the Postgres log.

**Also changed:** the `status` picklist notes in `seed/picklists/picklists.json` (rejected and duplicate: "stays
published if it was"; cancelled added).

## D37 — UI refresh (styling step)
**Decision:** apply a UI spec as tokens in `src/web/styles.css` so components keep using semantic classes. The palette is a
neutral stone base with a teal accent (`#0f766e`) for primary actions and active states; red stays for showstoppers and amber
for gaps. Inter (400–700) from Google Fonts (still the only third-party browser request; self-hosting stays a hardening item).
Radii 14/10/6 px, 44 px buttons and inputs, no drop shadows, a light 232 px sidebar, status colours for board column dots. The
dark theme is kept and re-skinned from the same tokens (CLAUDE.md requires light and dark). Layouts from the mockups were
applied where they fit the spec: My requests (tabs, progress track, status legend, needs-info badge in the nav), the Request
board header and filters, the New request stepper with a live "Your request" ready-check panel, the sidebar user card, and tab
tracks. Two mockup differences were NOT applied: the New request flow keeps its four steps (Search, Request, More detail,
Review), and the Review queue stays a Kanban with the drawer, as BUILD_SPEC and CLAUDE.md require, instead of a card list
beside a detail panel.

## D38 — AI Function suggestion for the person filling in the form (exception to D21's "PM only")
**Context:** choosing the Function is the biggest pain point for submitters. D21 said AI output is for PMs and admins only.
**Decision:** submitters may see one AI output, a Function suggestion, while filling in the form. The AI summary,
unclear-details check and related requests stay PM and admin only.
- **Advisory and the person's own choice:** the suggestion is labelled AI and carries two real quotes (their words, the
  Function's definition), checked in code exactly as for PMs. "Use" only fills the form field; the Function stays the person's
  selection, and PMs still confirm it. The model is not sent their current Function choice, so it judges the wording alone and
  the page says whether AI agrees or suggests a different one.
- **Not stored, not shared:** `POST /api/ai/function-suggestion` answers only the person who asked. Nothing is written to
  `ai_insights` or any request, and no one else sees it. The answers they typed, including any marked private, are sent to the
  model for this (as PM insights already do after submit).
- **When:** when the person presses "Check Function with AI", enabled once title, problem, desired outcome and expected
  benefit meet their minimum lengths (D40). Shown under the Function cards and on the Review step (same cached answer, no
  second call).
- **Limits and switches:** 10 asks per person per hour by default (`AI_SUGGESTIONS_PER_HOUR`; in memory, per container, like
  D17). Each call counts toward the monthly AI budget. It follows `AI_ENABLED`, the admin "Function suggestion" switch and the
  budget; when off the panel is hidden (`aiFunctionSuggestions` in form options) and the form behaves as before.

## D39 — Anthropic provider
**Context:** a CPU-only local model was too slow on a shared host (D28), and the app runs on mock data (D32).
**Decision:** add `AI_PROVIDER=anthropic` (`src/lib/ai/providers/anthropic.ts`, plain `fetch`, no SDK, no new dependency),
with `AI_MODEL` (e.g. `claude-haiku-5-5`) and `ANTHROPIC_API_KEY` as a locked secret. It follows the model's API rules: no
`temperature` (it returns a 400), content read by block type (thinking blocks come first), at least 4096 output tokens because
thinking shares `max_tokens`, `refusal` treated as a failed insight, 429, 5xx and 529 retried as "unavailable", and only the
status and the provider's error type in errors (the message can echo request content). `ANTHROPIC_EFFORT` (optional) sets
thinking effort. Prompts, quote checks, queue, budget and admin switches are unchanged. The Bedrock adapter stays.
**Risk:** request text leaves your network. Check the account's data terms before using it with real employee data.

## D40 — Function check runs on a button, and a dropped suggestion is retried once
**Context:** an automatic check on pauses in typing judged half-finished text, could use a person's hourly allowance while
they were still editing, and one unlucky model answer (a paraphrased quote, dropped by the checks) looked the same as
"nothing to suggest", so the form and the PM page could disagree for the same request.
**Decision:** (1) the form's Function check runs only when the person presses "Check Function with AI" (then
"Check again"), on the text as it is at that moment; a result is cached for that exact text; the panel says when the
answers changed since the last check. (2) For both the form and the PM page, when the model proposed Functions and every
proposal failed the quote checks, ask once more before accepting "no suggestion". The checks are unchanged, so the
second answer must pass in full. The log records counts only (`proposed`, `kept`), no content.

## D41 — Repo hygiene: local model to the dev overlay, no-new-privileges, CI permissions
**Decision:** production uses a hosted model (D39), so the local-model service moved from `docker-compose.yaml` to
`docker-compose.dev.yaml`. Every service in both compose files gets `security_opt: [no-new-privileges:true]`, and CI declares
`permissions: contents: read`. Safe Dependabot bumps were merged; major upgrades (Prisma, Vitest) were held until after the
demo. The API tests get a 20 s timeout (a concurrency test takes about 4 s). Also from the D37 mockup list: the New request
button moves to the top bar on the Request board and My requests, a count badge beside Review queue (new requests nobody has
picked up, `GET /api/triage/badge`), and the Request board's toggle reads "Show rejected, cancelled and merged". Code-scanning
alerts that conflict with the deployment rules (no compose healthcheck, no host ports in production) or would need brittle apt
version pins are dismissed with that reason.

## D42 — Local model removed entirely
**Context:** production runs a hosted model (D39); the local model was only a stand-in, was slow, and carried a licence
caveat (D28).
**Decision:** remove the local-model provider adapter and the serial wrapper that only existed to queue its calls, its env
vars, compose service, volume, tests and docs. `AI_PROVIDER` is now `anthropic`, `bedrock` or `mock`. Local development uses
`mock` by default, or a real provider with credentials in the git-ignored `.env`. D23 and D28 stay as history. Insights written
earlier by another model are re-queued automatically because their model name no longer matches (capped by
`AI_BACKFILL_LIMIT`).
