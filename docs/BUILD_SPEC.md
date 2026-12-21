# Intake Portal & Triage Board — Claude Code Build Spec

Dec 8, 2026 · hackathon team

> This is the original hackathon build spec, kept as written apart from removing company-specific details. Where the
> implementation diverged (for example Express + React/Vite instead of Next.js, identity from SSO proxy headers instead
> of Auth.js, the Cancelled status), `docs/DECISIONS.md` records what changed and why.

## Executive summary

We build one internal web app that replaces the Google Form and spreadsheet with a structured intake portal. Any employee can search existing ideas, upvote one, or submit a new request. IS PMs triage every request from a Kanban workbench. Approving a request moves it to the approving PM’s own queue; publishing it, a separate action, puts it on a company-wide Request board. Data is structured at the point of entry, so new requests never need mapping or cleaning.

The app has four surfaces:

1. **New request** — search published ideas first, then a short guided form: title, request type, business, region, problem, desired outcome, expected benefit, Function (with a one-line definition per option, or “Not sure”) and timing (No deadline, Unknown, target quarter or target date with a reason). Submitters can mark specific answers private.
2. **Request board** — a read-only Kanban of the requests PMs have published, each in its current status column, with search, filters and upvotes (one active vote per person per idea). It never shows PM-only or private information.
3. **PM Review queue** — a Kanban of every request with search, filters and grouping by type, timing, Function, business, region and status. Compact cards show the ask, expected outcome, tags and gap indicators; a detail drawer shows the submitter’s original answers, the AI summary, related requests and the triage actions. Approve sends a request to the approving PM’s queue; Publish shows it on the Request board.
4. **Admin and PM Reports** — admins manage PM access and picklists; Reports shows requests by status and Function, submissions missing key information, and duplicates confirmed by PMs.

AI summarizes each request, flags missing or unclear details without guessing, and suggests related requests with a reason. PMs decide everything: Function, status, approval, publishing, duplicates and priority. Votes are one signal of demand and never rank the triage queue by default.

The deliverable is a deployed, near-production prototype on a Docker Compose host that a developer hardens rather than rebuilds. The legacy spreadsheet submissions are migrated into the app through an admin import. Live Sheets or issue-tracker sync, ticket creation on approval, and automated ranking are out of scope for the hackathon.

This spec is written to be read by Claude Code. The PMs’ product summary is the authority on product scope; the starter template the repo is created from is the authority on stack, auth, structure and deployment.

## What the inputs tell us

The legacy intake sheet (~280 submissions over about 18 months) showed that almost every structural problem traces to free-text fields that should have been picklists, and to long answers with no internal structure.

| Finding | Evidence (legacy sheet) | Design decision |
| --- | --- | --- |
| Business/Region is two dimensions in one free-text box | Many distinct spellings mixing business and region in one answer | Two required multi-selects: Business unit and Region |
| Requester identity is inconsistent | Name spellings differ from the email-derived name | Identity comes from SSO; requester never types their name |
| Director+ rule is not enforced | Some submitters answered No and submitted anyway; older rows have no answer | Any employee can submit; a Director sponsor is an optional detail field shown to PMs |
| Function is set by PMs after the fact, inconsistently | Blank on archived rows; free-text values outside the Function list | Submitter picks from the Function list with a one-line definition each, or "Not sure"; PM corrects or assigns |
| No title on any request | Ticket summaries are the only titles that exist | Required title (≤ 90 chars) |
| TMO initiative is unusable for grouping | Mostly unique free-text values, many N/A | Optional detail field: admin-managed TMO list + None + Other |
| Preferred timing exists in the sheet but not in the form | Few answers, in many formats ("ASAP", dates, durations) | Timing dropdown: No deadline, Unknown, Target quarter, Target date; reason required when date-driven; blank never guessed |
| Business case is rarely quantified | Few answers contain a number; some are only a link | Required "Expected benefit" field; quantified impact optional |
| Desired state lacks measurable KPIs | Many answers are one line ("Time Saving") | Required "Desired outcome" field; success metric optional |
| Scope answers are a yes/no hidden in prose | Many thin answers, often just "In Scope" | Optional detail fields: in scope, out of scope |
| Teams impact mixes Y/N with team names | Short answers that are only Y/N | Optional detail rows: team, role, informed (Y/N) |
| Duplicates are found by memory | Shared ticket keys or identical objectives; PM notes saying "same request submitted by…" | Search and upvote before submitting; AI related-request suggestions for PMs |
| Systems are implicit | Salesforce, the support desk and chat named in free text; many name none | Optional "Systems impacted" multi-select (admin-managed) |
| Triage outcome lives in a free-text ticket column | Ticket keys mixed with notes like "Won't do" and "requires discussion" | Explicit status, decision reason and ticket key fields |

The routing design contributes the logic we keep, minus the issue-tracker routing: the Functions with definitions, typical requests and "often confused with" notes; the squads and their leads; the AI-suggests, human-decides rule with both picks saved; the success contract; missing information marked missing, never filled; the planning-cutoff banner; the Workstream Lead hand-off message (copy only); and the hand-off/routing ledger idea, which becomes a function-change history in the app.

The current form contributes the field set and its guidance text, which the portal keeps as inline help. The quarterly planning lock and showstopper exceptions (outage, major bug, security/legal/compliance) carry over as inline guidance; Director+ sponsorship and Workstream Lead notification become optional detail fields, because the PM product summary opens submission to every employee. The next cutoff on the form: FY28 Q1 on 12 Mar 2027.

## Scope, roles and requirements

Three roles cover every user, enforced on the server. Every signed-in employee on the company domain is an Employee by default; admins grant PM and Admin.


| Capability | Employee | PM | Admin |
| --- | --- | --- | --- |
| Search the idea board; open an idea’s public view | Yes | Yes | Yes |
| Upvote or remove a vote (one active vote per idea) | Yes | Yes | Yes |
| Submit requests; edit own drafts; see own requests in full, including private answers | Yes | Yes | Yes |
| Answer “needs info” questions on own requests | Yes | Yes | Yes |
| Triage workbench: every request in full, including private answers | — | Yes | Yes |
| Correct or assign Function, set status, confirm or dismiss related matches, link issue tracker, approve into own queue, publish or unpublish, write the public summary | — | Yes | Yes |
| PM dashboard | — | Yes | Yes |
| Manage PM and admin access, picklists, planning cycles, AI settings; audit log | — | — | Yes |

### PM product summary requirements

Every requirement in the PMs’ product summary maps to a part of this spec.

| PM requirement | Where it is built |
| --- | --- |
| Search published ideas before starting a request | Submit step 0 (UX and card design) |
| Upvote or remove a vote, one active vote per user per idea | `votes` table with a unique key; idea board cards |
| Collect title, request type, business/region, problem, desired outcome, expected benefit | Core fields, Portal Intake Standard v2 |
| Short definition per Function option; “Not sure” | Function picker; PM assigns when “Not sure” |
| Existing work reference for scope or timing changes, when known | Conditional field with an “Unknown” option |
| “No deadline” or “Unknown”; reason when date-driven | Timing dropdown with conditional reason |
| Search, filter and group by type, timing, Function, business/region, status | Triage workbench toolbar |
| Compact cards with ask, outcome, tags, gap indicators; detail drawer with original answers, related requests, triage actions | PM card and drawer |
| PMs correct or assign Function, set status, confirm or dismiss matches | Decision bar and related panel |
| Admins manage PM access | Admin console, Users |
| Dropdowns for type, Function, business, region, timing; written answers in their own fields; triage status and ticket links PM-managed | Data model |
| AI summary and gaps without guessing; related requests with reasons; only accessible requests; original always available | AI layer |
| Dashboard: counts by status and Function, missing key information, confirmed duplicates | PM dashboard |
| Submitter can mark information private | Per-field Private toggle; public projection excludes it |
| Votes never rank the queue by default | Default sort is newest; votes are an opt-in sort and a card badge |

### Hackathon scope, in PM roadmap order

1. **Foundation and core flows:** the portal request as the source of truth with stable IDs (IS-REQ-0001); votes and PM decisions stored separately from AI output; server-side permissions; submission with search-first; idea board with voting; PM triage workbench with drawer and decisions; admin PM-access management; migration of the legacy spreadsheet submissions.
2. **Intelligence and insight:** AI summary and gap flags, related-request suggestions, and the PM dashboard.

### Stretch (only if both are done by hour 38)

- AI Function suggestion for requests marked “Not sure”, shown to PMs only.
- AI completeness check shown to the submitter before submit.
- Status-change notifications by email or chat.
- CSV export of the filtered workbench; saved views.

### Out of scope

Ticket creation in the issue tracker on approval (a later phase); live Google Sheets or issue-tracker sync; automated ranking or scoring; vote thresholds that advance requests; custom reports and advanced AI matching; users outside the company domain.

## Request lifecycle

One status field drives the Review queue workflow, and a separate published flag drives the Request board. Accept moves a request to Accepted (stored as approved) and assigns it to the accepting PM, so it appears in that PM’s queue; Publish shows a request on the Request board in its current status column. A PM can do either without the other.

&#91;embedded content: request lifecycle · PM triage board and public board\]

Requests flow left to right; rejected, cancelled and merged cards stay on the Request board behind Show closed if they were published (D36), and needs-info loops with the requester until the PM has what they need.

| Transition | Who | Required |
| --- | --- | --- |
| Draft → Submitted | Requester | All core fields valid; reason given when timing is date-driven |
| Submitted → In triage | PM (or drag) | — |
| In triage → Needs info | PM | A question to the requester |
| Needs info → In triage | Requester answers, or PM | Answer recorded in the thread |
| In triage → Approved | PM | Confirmed function; assigned to the approving PM and shown in their queue |
| Submitted or In triage → Rejected | PM | Reason from the list + text, visible to requester |
| Submitted or In triage → Duplicate | PM | Confirm a suggested or found match; link to the original |
| Approved → Planned → In progress → Delivered | PM | Planned quarter when moving to Planned; release date when moving to Delivered; ticket key recommended |
| Approved, Planned or In progress → Cancelled | PM | Reason (and a public reason when published); the card stays on the Request board behind Show closed (D36) |

Showstoppers follow the same path with a red badge and a pinned position at the top of each column; the PM decides whether the exception applies. Every transition writes a `status_events` row, which powers time-in-status and time-to-decision analytics.

**Publish and unpublish** are PM actions independent of status. Publishing requires a public summary (≤ 280 chars) and is allowed from Submitted onward; unpublishing hides the card and keeps its votes. Rejecting, cancelling or merging a request no longer unpublishes it (D36); a published rejected or cancelled request needs a public reason, and closed requests cannot be newly published. **Approve** will later also create a ticket in the issue tracker; in the prototype the PM pastes the ticket key.

Votes never change a status and never move a card between columns. Employees can vote only on published requests; a request confirmed as a duplicate keeps its own votes, and the original shows both counts. Rejected, cancelled and merged requests stay on the Request board behind Show closed if they were published (D36); they cannot be voted on, and their votes are kept.

## Portal Intake Standard v2

Every request has nine core fields, all dropdowns or single-purpose text, plus an optional detail section that keeps the old form’s questions in their own fields. Picklists are admin-managed rows, not enums in code. A blank or ambiguous answer stays visible as Unknown; nothing is guessed.

### Core fields (the submit form)

| Field | Type and rule | Required |
| --- | --- | --- |
| Title | Text, 10–90 chars | Yes |
| Request type | New · Scope change · Reprioritization/timing | Yes |
| Existing work reference | Request ID, ticket key or link; or “Unknown”. Shown only for Scope change and Reprioritization/timing | Shown when relevant; “Unknown” allowed |
| Business | Multi-select from the admin-managed business-unit picklist (e.g. SMB, Mid-Market, Enterprise, Online, Marketplace, Payments, All) | Yes |
| Region | Multi-select: NA, EMEA, APAC, Global | Yes |
| Problem | What is wrong or missing today and for whom; 60–2,000 chars; can be marked Private | Yes |
| Desired outcome | What success looks like; 40–2,000 chars; can be marked Private | Yes |
| Expected benefit | Who benefits and how, with numbers if known; 40–2,000 chars; can be marked Private | Yes |
| Function | One of the Functions in the picklist, each shown with a one-line definition, or “Not sure” | Yes |
| Timing | No deadline · Unknown · Target quarter (pick from planning cycles) · Target date (date + reason required) | Yes |
| Timing reason | Why the quarter or date matters | Required for Target date; optional for Target quarter |

### Optional detail (collapsed section, PM-only by default)

Current state, In scope, Out of scope, Risks if not done, Implementation risks, Teams impacted (rows: team, role, informed Y/N), Systems impacted (picklist), TMO initiative (picklist, None, Other), Director sponsor (email), Workstream Lead (email), quantified impact (value, unit, period), success metric (metric, baseline, target, date), and a Showstopper flag (Outage, Major bug, Security/Legal/Compliance + justification). These are never shown on the idea board.

### Privacy

Problem, Desired outcome and Expected benefit each carry a Private toggle. A private answer is visible only to its submitter and to PMs and admins. The idea board shows the PM-written public summary and the three core answers that are not marked private; everything else is PM-only.

### Owned by PMs, not submitters

Status, confirmed Function, assigned PM, public summary (≤ 280 chars, required to publish), published flag, planned quarter, ticket key(s), decision reason, duplicate-of link, confirmed or dismissed related matches, internal notes. PM edits to core answers are stored as edits; the submitter’s original answers are kept unchanged and always one click away.

### Owned by AI, stored separately

One-line and three-line summary, missing or unclear details, related-request suggestions with reasons, model name and prompt version. AI output never overwrites a human field, and the request is fully usable when AI is off.

### Gap indicators (rules, not AI)

A request counts as **missing key information** when any of these hold: Function is “Not sure”; Timing is Unknown; Existing work reference is Unknown on a Scope change or Reprioritization; a PM has an open needs-info question. These rules drive the card badge and the dashboard count, so both work without AI. AI “unclear detail” flags appear beside them on the card, labelled as AI.

Validation runs identically in the browser and the API through one shared Zod schema; minimum lengths stop one-word answers such as “Time Saving” or “In Scope”.

## UX and card design

The app is a dashboard shell with a left navigation (Requests group: New request, My requests, Request board; IS team group: Review queue, Reports, Admin) that shows only what the user’s role can open, and a top bar with global search and the planning-cutoff banner. Desktop-first at 1280 px and above, usable on tablet.

### Screens

| Route | Who | Purpose |
| --- | --- | --- |
| `/` Request board | Everyone | Kanban of published ideas; search; filters (type, Function, business, region, timing); upvote on each card; card opens the public view |
| `/submit` New request | Everyone | Step 0: type the problem in a search box and see matching ideas, each with Upvote and Open; “None of these fit” opens the form. Steps 1–3: core fields, optional detail, review |
| `/requests/mine` | Everyone | Own requests with status, PM questions to answer, decisions and vote counts |
| `/triage` Review queue | PM, Admin | Kanban of every request with an All / My queue toggle (My queue = requests I approved); search; filters and group-by (type, timing, Function, business, region, status); sort newest (default), oldest, most votes |
| `/triage/[id]` (drawer and full page) | PM, Admin | Summary, Original answers, Related requests, Activity; decision bar |
| `/dashboard` Reports | PM, Admin | Status × Function counts, missing-information count, merged duplicates |
| `/admin/*` | Admin | Users and PM access, picklists, planning cycles, AI settings, audit log |

### Submit flow

The search-first step is the main defence against duplicates: matching uses the same full-text and trigram search as the workbench and shows only published ideas. The form shows the Function list as cards, each with its one-line definition and two example requests, and “Not sure” last. Timing reveals the quarter or date picker and the reason box only when needed. Each of the three narrative answers has a lock toggle labelled “Private: only you and IS PMs see this.”

### One card, two projections

Each request is one database record rendered through two server-side projections. The idea-board projection is an allowlist serializer, so PM-only and private fields never leave the server for an Employee.

| Element | Idea board card | PM workbench card |
| --- | --- | --- |
| Title, type, Function (or “Not sure”), business, region, timing chips | Yes | Yes |
| Summary | PM-written public summary | Ask and expected outcome in one line each (AI summary if available, else first line of the answer) |
| Status column, planned quarter, ticket key | Yes | Yes |
| Vote count and your vote | Yes, with Upvote / Remove vote | Count only, as a badge |
| Gap indicators | — | Rule-based badges + AI unclear flags |
| Related-request count | — | Yes |
| Requester | Department | Name and email |
| Age in column | — | Yes |

### PM detail drawer

The **Summary** tab shows the AI summary, gaps and Function (with “Not sure” highlighted for assignment). The **Original answers** tab shows every answer exactly as submitted, private ones marked, with any PM edits shown beside the original. The **Related** tab lists suggested and confirmed matches, each with its reason and Confirm duplicate, Related, or Dismiss. The **Activity** tab shows status changes, edits and the needs-info thread. A sticky decision bar holds Move to triage, Needs info (question required), Approve (confirmed Function required; moves the request to my queue), Publish or Unpublish (public summary required), Reject (reason required) and Mark duplicate (original required). When AI is off, the drawer opens on Original answers.

### Design system

Use the template’s component library if it ships one; otherwise Tailwind with shadcn/ui, Lucide icons and Recharts. Brand colours as tokens with light and dark themes. Colour carries meaning only: Function chip hue, showstopper red, gap amber. Boards are keyboard-operable (dnd-kit keyboard sensor), every move is also available from a card menu, and the vote button announces its state to screen readers.

## Architecture

The whole app is one container and one PostgreSQL database in Docker Compose, which is the least the platform has to host and the least the developer has to harden. The job worker runs in the same container in the MVP and can move to its own service later without code changes.

&#91;embedded content: architecture · one app container, one database, three external services\]

The browser only talks to the app; the server layer is the single gate to the database and to every external service.

### Stack decisions

| Concern | Choice | Why |
| --- | --- | --- |
| Framework | Next.js App Router, TypeScript, server actions + route handlers | One codebase for UI and API; first-class Claude Code support; easy single-container deploy |
| Database | PostgreSQL 16 with pg\_trgm and full-text search | Relational data with history; related-request search without a vector store |
| ORM and migrations | Prisma (or the template's) | Typed queries; migrations run on container start |
| Background jobs | pg-boss on the same Postgres | Retries and scheduling with no Redis to host |
| Auth | Auth.js with Google, domain-restricted (or the template's SSO) | Matches the company's Google Workspace identity |
| UI | Tailwind, shadcn/ui, dnd-kit, Recharts, TanStack Table | Accessible Kanban, fast dashboards, consistent design |
| Forms and validation | React Hook Form + Zod, shared client/server schemas | One source of truth for Standard v2 |
| AI | Anthropic Messages API behind `lib/ai`; model in env | Swap provider or model without touching features |
| Testing | Vitest (units, status machine, projections), Playwright (happy paths) | Developer can trust the prototype as a base |
| Deploy | Dockerfile, Docker Compose app + Postgres service, health check | Platform standard; per-phase deploys from main |

The issue tracker stays outside the MVP flow: PMs paste the key on approval. That keeps the hackathon free of issue-tracker API permissions and leaves one-click ticket creation as a clean stretch item.

## Data model

PostgreSQL with 16 tables. Submitter answers, PM decisions, votes and AI output live in separate tables, so an AI re-run or a PM edit can never overwrite what the submitter wrote. All ids are UUIDs; every request also gets a stable human ID (IS-REQ-0001) that never changes; requests are soft-deleted only.

| Table | Holds | Key columns |
| --- | --- | --- |
| `users` | Everyone who has signed in | email (unique), name, department, role (employee, pm, admin), is\_active, last\_seen\_at |
| `requests` | One row per request: core fields + PM-owned fields | ref\_code, title, type, existing\_work\_ref, existing\_work\_unknown, business\_units\[\], regions\[\], problem, desired\_outcome, expected\_benefit, private\_fields\[\], function\_id (null = Not sure), timing\_kind (none, unknown, quarter, date), target\_cycle\_id, target\_date, timing\_reason, requester\_id, status, confirmed\_function\_id, assigned\_pm\_id, public\_summary, is\_published, published\_at, published\_by, planned\_quarter, ticket\_keys\[\], decision\_reason, duplicate\_of\_id, vote\_count (cached), source (portal, legacy), legacy\_id, legacy\_payload jsonb, search\_tsv |
| `request_details` | Optional detail section, one row per request | current\_state, in\_scope, out\_of\_scope, risk\_if\_not\_done, impl\_risks, systems\[\], tmo\_item\_id, tmo\_other, sponsor\_email, workstream\_lead\_email, showstopper\_category, showstopper\_justification |
| `request_original` | Immutable snapshot of the answers as submitted | request\_id, answers jsonb, submitted\_at |
| `request_teams`, `request_metrics`, `request_impacts` | Optional detail rows | team, role, informed · metric, baseline, target, target\_date · value, unit, period |
| `votes` | One active vote per user per request | request\_id, user\_id, created\_at; unique (request\_id, user\_id); removing a vote deletes the row and writes an audit event |
| `ai_insights` | Latest AI output per request and kind | request\_id, kind (summary, gaps, related), payload jsonb, model, prompt\_version, input\_hash |
| `request_relations` | Related and duplicate candidates | request\_id, related\_id, score, method (search, ai, ticket\_link), reason, status (suggested, confirmed\_duplicate, confirmed\_related, dismissed), decided\_by |
| `status_events` | Every status change | request\_id, from\_status, to\_status, actor\_id, reason |
| `field_changes` | Every PM edit to a submitter answer | request\_id, field, old\_value, new\_value, actor\_id |
| `comments` | Needs-info threads and PM notes | request\_id, author\_id, body, visibility (internal, requester) |
| `picklist_items` | Managed lists | list (business, region, function, system, tmo, team, reject\_reason), label, description, metadata jsonb (definition, examples, squad), sort, is\_active |
| `planning_cycles` | Quarters for the timing dropdown and cutoff banner | label, cutoff\_date, quarter\_start, quarter\_end, is\_open |
| `audit_log` | Admin, access and vote events | actor\_id, action, entity, entity\_id, diff jsonb |

`search_tsv` covers title, problem, desired outcome and expected benefit, with a GIN index; a `pg_trgm` index on title supports fuzzy matching. Search for Employees runs only over published ideas and never indexes private answers into the public result. The Functions are seeded from the routing design with their definitions, so the Function picker and the AI read the same source.

## AI layer

Two AI calls in the hackathon scope, both for PMs, both stored in `ai_insights`, and both optional: with AI off, every card, drawer and dashboard tile still works from the original answers and the rule-based gaps. AI runs server-side only behind one `lib/ai` module, so provider and model are configuration.

| Call | Trigger | Reads | Returns | Shown to |
| --- | --- | --- | --- | --- |
| 1. Summary and gaps | On submit and after any edit (background job) | The request’s core answers and optional detail | One-line ask, one-line expected outcome, three-line summary, missing or unclear details with the field each refers to, draft public summary | PMs: card and drawer Summary tab |
| 2. Related requests | On submit (background job); re-run from the drawer | Top 20 candidates from full-text and trigram search, plus any request sharing a ticket key or existing-work reference | Up to 5 related requests, each with a score and a one-line reason naming the shared problem, goal or ticket link | PMs: drawer Related tab, to confirm or dismiss |

### Guardrails

1. AI never sets status, Function, priority or visibility, never marks a duplicate, and never sends a message. PMs confirm or dismiss every suggestion.
2. Missing stays missing: prompts forbid inventing numbers, teams, systems or dates, and any output citing text that is not in the request fails validation and is discarded.
3. Related suggestions are filtered through `authorize()` before they are stored or shown, so AI only suggests requests the viewing PM can access.
4. Only request content goes to the model: no names, emails or sponsor details.
5. Low temperature; JSON validated by Zod; one retry, then the insight is marked failed and the UI falls back to the original answers.
6. Every insight stores model, prompt version and input hash; unchanged input is never re-sent.
7. Prompts are versioned files in `src/lib/ai/prompts/` with fixture tests on 10 anonymized example requests covering thin, rich, duplicate and timing-unknown cases.

### Stretch

A Function suggestion for requests marked “Not sure” (PM-only, top match and runner-up with quoted reasons from the Function definitions), and a completeness check shown to the submitter before submit.

### Provider and jobs

Default provider is Anthropic’s Messages API with the model in `AI_MODEL`; the provider is configuration (`mock`, `anthropic` or `bedrock` in the final build). Both calls run through a Postgres-backed job queue (pg-boss), so there is no Redis to host.

## Admin console, access and security

Access is decided on the server for every route, server action and search query; the UI only hides what the server already refuses.

### Admin console pages

| Page | What an admin can do |
| --- | --- |
| Users and PM access | Search users; grant or revoke PM and Admin; deactivate; pre-assign a role by email before first sign-in |
| Picklists | Add, rename, reorder, deactivate business units, regions, systems, TMO initiatives, teams and reject reasons; edit each Function’s one-line definition and examples |
| Planning cycles | Add quarters and cutoff dates; these feed the Timing dropdown and the cutoff banner |
| AI settings | AI on/off globally and per call; model name; monthly call budget |
| Audit log | Filter role changes, status changes and vote events by actor, action and date; export CSV |

Deactivated picklist items stay on old requests and drop out of new forms, so history never breaks. A Data import page loads a cleaned legacy file (JSON, one record per sheet row): dry-run report first, then commit; reruns update rows by legacy ID instead of duplicating them.

### Security baseline

1. Google OAuth (or the template’s SSO) restricted to the company Google Workspace domain via the `hd` claim and a server-side email-domain check.
2. `BOOTSTRAP_ADMINS` lists the first admin emails; everyone else starts as Employee.
3. One `authorize(user, action, resource)` helper guards every server action, route and query. Employees receive request data only through the idea-board serializer, which returns only published requests and drops PM-only fields and any answer marked private (unless the Employee is the submitter).
4. Votes are written only by the server for the signed-in user; the unique key enforces one active vote per idea.
5. Every role change, status change, vote removal and admin action writes to `audit_log` or `status_events`.
6. Secrets live only in the deployment platform's secret store; `.env.example` lists names only.
7. Rate limits on voting, search and AI endpoints per user; input length caps match the schema.
8. Legacy records carry real employee names and emails: the import file stays out of git and is loaded only through the admin Data import page; demo users are invented. The public repo ships only an invented dataset (`seed/mock/`).

## PM dashboard

The hackathon dashboard has three measures, as the PM summary specifies; each clicks through to the workbench with the matching filter applied. All counts come from rules and PM decisions, never from AI, so the dashboard is correct with AI off.

| Tile | Measure | Source | Chart |
| --- | --- | --- | --- |
| Requests by status and Function | Count per status × Function, “Not sure” as its own row | `requests.status`, `confirmed_function_id` or `function_id` | Stacked horizontal bar |
| Missing key information | Open requests with at least one rule-based gap, split by gap type | Gap rules in Portal Intake Standard v2 | KPI tile + breakdown bar |
| Confirmed duplicates | Relations PMs marked as confirmed duplicates, this quarter and all time | `request_relations.status = confirmed_duplicate` | KPI tile |

A date-range filter and the workbench filters (type, business, region, timing) apply to all three. Time to decision, vote trends, theme analysis and custom reports come after the hackathon, on the same tables.

## Legacy data migration

Legacy submissions are migrated into the app in phase 2 through the admin Data import page, from a file already cleaned to the new fields by a deterministic, rerunnable cleaner. Rows with no problems load with no human review; flagged rows land in a PM review queue. Blank or ambiguous legacy values become Unknown or “Not sure”, never guesses. The public repo ships only the invented dataset in `seed/mock/` (40 requests, LEG-9001 to LEG-9040) in the same format.

### What the cleaner does

| Step | Rule |
| --- | --- |
| Identity | Requester name derived from email; “on behalf of” captured |
| Business and region | Keyword rules split the free text into two lists; unmapped strings flagged |
| Function | Mapped to the Function list; blank becomes “Not sure”; non-standard values flagged |
| Timing | Parsed to Unknown, target date or quarter hint; raw text kept |
| Narrative answers | Objective → Problem; Desired state → Desired outcome; Business case → Expected benefit; the rest → optional detail; placeholders emptied and flagged as missing or thin |
| Ticket key and status | Keys extracted; PM notes classified into a status |
| Duplicates | Shared ticket key or identical objective, loaded as suggested relations |
| Systems | Detected from text |

### How legacy records behave

| Aspect | Rule |
| --- | --- |
| IDs | Each keeps its LEG-0001 legacy ID beside a new IS-REQ ID; reruns update by legacy ID |
| Status | ticket key → Approved, unassigned until a PM claims it into their queue; done or operational → Delivered; won’t do → Rejected; no item or requires discussion → Needs info; Function set without a ticket key → In triage; nothing set → Submitted; archive column TRUE → Archived (read-only, previous cycles) |
| Publishing | Every legacy record imports unpublished; PMs publish selectively after adding a public summary |
| Originals | The full sheet row is kept in `legacy_payload` and shown in the Original answers tab |
| Review | Flagged rows (no business unit, no region, no Function, non-Director submitter, noted duplicates) open as a filtered workbench view |
| Votes | None; legacy ideas start at zero when published |

AI summaries and related-request suggestions run over legacy records through the same job queue as new requests. A handful of invented demo requests cover edge cases the legacy data lacks, such as private answers and target dates with reasons.

## Starter template and deployment requirements

The starter template and its docs are the authority on stack, auth, folder layout, CI and deployment. Phase 0 reads them and records any conflict with this spec in `docs/DECISIONS.md`.

The build assumes these minimums, which hold for any containerized app on a Docker Compose host:

| Requirement | How this app meets it |
| --- | --- |
| Reproducible build | Multi-stage `Dockerfile`; Node LTS; lockfile committed |
| Listens on the platform port | Server binds `0.0.0.0:${PORT}` |
| Health check | `GET /api/health` returns 200 with DB connectivity and version |
| Stateless container | No files written to local disk; uploads (if any) go to object storage; sessions in the DB or signed cookies |
| Configuration by environment | All config via env vars; `.env.example` documents each one |
| Database | PostgreSQL 16 as a Compose service with a named volume, with the `pg_trgm` extension enabled |
| Migrations | Run automatically on container start before the server boots; idempotent; seed runs only when tables are empty |
| Logs | Structured JSON to stdout/stderr |
| HTTPS and domain | Reverse proxy with SSO in front of the app |
| Backups | Scheduled Postgres backups; restore tested once before demo |
| Secrets | Only in the deployment platform's secret store; never in the image or the repo |

### Environment variables

`DATABASE_URL`, `AUTH_SECRET`, `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`, `ALLOWED_EMAIL_DOMAIN` (example.com), `BOOTSTRAP_ADMINS`, `APP_URL`, `AI_ENABLED`, `AI_PROVIDER`, `ANTHROPIC_API_KEY`, `AI_MODEL`, `AI_MONTHLY_CALL_BUDGET`, `LOG_LEVEL`. Rename to match the template's conventions if they differ. (The final build uses SSO headers, so the `AUTH_*` variables were dropped; see `.env.example`.)

## Project structure

One Next.js (App Router, TypeScript) app with feature folders; the template's layout overrides this where they differ. Domain logic lives in `src/server`, never in components, so the developer can lift it into a separate service later without rewriting the UI.

```text
intake-board/
├─ CLAUDE.md                     # agent rules for Claude Code (from the starter pack)
├─ Dockerfile  .dockerignore  .env.example
├─ docs/
│  ├─ PRODUCT_SUMMARY.md         # PMs' product summary (product authority)
│  ├─ BUILD_SPEC.md              # this document, exported
│  ├─ DATA_STANDARD.md           # Portal Intake Standard v2
│  ├─ DIAGRAMS.md                # Mermaid lifecycle + architecture
│  ├─ DECISIONS.md               # short ADRs, one per decision
│  └─ RUNBOOK.md                 # deploy, backup, restore, rotate secrets
├─ prisma/  (or the template's ORM)
│  ├─ schema.prisma
│  ├─ migrations/
│  └─ seed.ts                    # picklists, 17 functions, cycles, demo users + requests + votes
├─ seed/
│  ├─ picklists/picklists.json
│  ├─ demo/demo_requests.json    # a few invented edge-case requests
│  └─ mock/mock_requests.json    # invented legacy-format requests for the import
├─ src/
│  ├─ app/
│  │  ├─ (board)/page.tsx        # idea board
│  │  ├─ submit/                 # search-first step + form
│  │  ├─ requests/mine/
│  │  ├─ triage/ triage/[id]/
│  │  ├─ dashboard/
│  │  ├─ admin/{users,picklists,cycles,ai,import,audit}/
│  │  └─ api/{health,auth,requests,votes,search,ai,dashboard,admin}/
│  ├─ components/{ui,board,card,drawer,submit,charts,layout}/
│  ├─ server/
│  │  ├─ auth/                   # session, authorize(), roles
│  │  ├─ requests/               # service, status machine, gap rules, projections (board, pm)
│  │  ├─ votes/                  # toggle vote, counts
│  │  ├─ search/                 # FTS + trigram, scoped by role
│  │  ├─ dashboard/              # SQL views + queries
│  │  ├─ admin/                  # users, picklists, cycles, audit
│  │  └─ jobs/                   # pg-boss: summary + gaps, related
│  ├─ lib/
│  │  ├─ ai/{client.ts,calls/,prompts/,schemas/}
│  │  ├─ schema/                 # shared Zod schemas (Standard v2)
│  │  └─ db.ts  logger.ts  env.ts
│  └─ styles/
└─ tests/{unit,e2e,fixtures}/    # Vitest + Playwright; 10 anonymized AI fixtures
```

## Build plan and team split

Claude Code builds in nine phases that follow the PMs' roadmap order (foundation and core flows first, then AI and the dashboard), each ending with a working, committed, deployable state; the team reviews and runs the app at every exit gate before starting the next phase. Deploy at the end of phase 1, not at the end, so hosting problems surface on day one.

1. **Phase 0 — Template read (hour 0–2).** Read the starter template and its docs, record conflicts with this spec, scaffold from the template. Exit: template app runs locally; conflicts listed.
2. **Phase 1 — Skeleton and deploy (2–5).** Auth with domain restriction, roles (Employee, PM, Admin), app shell, health route, Postgres, migrations, Dockerfile, first deploy. Exit: you sign in on the deployed URL and see an empty idea board.
3. **Phase 2 — Foundation (5‐9).** Full schema with stable IDs, votes, original-answer snapshots and AI kept separate; picklists with the Functions and definitions; planning cycles; status machine and gap rules with tests; `authorize()` and both projections with tests; demo seed; legacy import through the admin Data import page. Exit: tests prove an Employee never receives a private, PM-only or unpublished record; legacy cards show on the workbench.
4. **Phase 3 — Submit (9–16).** Search-first step, core form with Function definitions and “Not sure”, timing dropdown with conditional reason, existing-work reference, private toggles, optional detail, review, My requests. Exit: a new request lands as Submitted with its original snapshot.
5. **Phase 4 — Idea board and voting (16–21).** Published-ideas Kanban, search, filters, upvote and remove vote, public view. Exit: two users vote on one idea; the count is 2; removing a vote makes it 1; private answers are absent.
6. **Phase 5 — PM triage workbench (21–30).** Kanban with drag and menu moves; search, filters, group-by; compact cards with gap badges; drawer with Summary, Original answers, Related, Activity; decision bar; Function correction; confirm or dismiss matches; needs-info thread. Exit: a PM approves a request and it appears in their queue; a PM publishes a request and it appears on the idea board; a PM confirms a duplicate.
7. **Phase 6 — AI (30–35).** Summary and gaps, related requests with reasons, job queue, AI-off fallback. Exit: every demo request has a summary; turning AI off changes nothing but the AI panel.
8. **Phase 7 — Dashboard and admin (35–40).** Three dashboard tiles; Users and PM access, picklists, cycles, AI settings, audit log. Exit: an admin grants PM access and that user sees the workbench.
9. **Phase 8 — Harden and demo (40–48).** Playwright tests for the two success scenarios in the PM summary, empty and error states, accessibility pass, backup and restore check, README and RUNBOOK, demo script. Exit: code freeze at hour 44; rehearse twice.

### Who does what

| Role | Hours 0–4 | Hours 4–40 | Hours 40–48 |
| --- | --- | --- | --- |
| Build lead | Run phase 0–1 with Claude Code | Drive phases 2–6; merge daily | Fix list from rehearsal |
| Developer | Deployment project, Postgres service, SSO, domain, secrets | Review each phase's PR; own auth, migrations, Dockerfile and security review; write the hardening backlog | Production-readiness notes for the final version |
| PM 1 (captain) | Sign off Standard v2 fields, Function one-line definitions and picklists | Card content rules, public-summary policy, reject reasons; review the flagged legacy rows; write a few edge-case demo requests | Demo narrative and pitch |
| PM 2 | Confirm function owners and confused-with notes; 10 test fixtures | Test every flow as Requester and PM; analytics questions leadership asks | Run the live demo as the PM |

Work rules: one feature branch per phase, PR reviewed by the developer, main always deployable. If phase 6 (AI) slips past hour 33, ship AI call 1 only and keep related requests on search and ticket-link matching without AI reasons.

## Maintenance and operations

The app is designed so that the routine changes IS will need (new quarter, new TMO, new system, a renamed function, a new PM) are admin-console tasks, not code changes. What remains for engineering is small and listed here.

| Area | Practice | Owner after hackathon |
| --- | --- | --- |
| Configuration drift | Picklists, functions, cycles and AI settings in the admin console; deactivate instead of delete | IS PM lead (admin) |
| Quarterly routine | Add the next planning cycle; review the function-change history and update definitions; review theme list | PM lead, squad leads |
| Schema changes | Versioned migrations only; a `schema_version` column and the immutable `request_original` snapshot keep old records readable | Developer |
| AI quality | Prompt files versioned; fixture tests run in CI; function-agreement tile watched monthly; model change = env var + fixture run | Developer + PM lead |
| AI cost | Input-hash cache; monthly call budget with an admin alert at 80% | Admin |
| Observability | JSON logs on stdout; health check; error tracking if the template provides it; daily job-failure count on the admin page | Developer |
| Backups | Daily Postgres backup; quarterly restore test; RUNBOOK documents restore | Platform / developer |
| Dependencies | Renovate or Dependabot weekly; Node LTS only | Developer |
| Access hygiene | Quarterly review of PM and admin roles from the Users page; deactivate leavers | Admin |
| Data retention | Archive cycles older than 8 quarters to read-only; no hard deletes without admin action logged | PM lead |
| Documentation | README (run locally), RUNBOOK (operate), DECISIONS (why), DATA\_STANDARD (what each field means) | Whoever changes the thing |

The form-to-portal switch also needs a retirement plan for the Google Form: close it at the FY28 Q1 cutoff (12 Mar 2027) or earlier and point its description to the portal. Form submissions that arrive after the migration go through the same cleaner and Data import page.

## Prerequisites and open decisions

Six things must exist before Claude Code writes its first line, and most of them belong to the developer and PMs, not the build lead. Tick them off before hour 0.

### Before hour 0

- [ ] Access to the starter template and its docs; Claude Code installed and signed in
- [ ] Deployment project created; PostgreSQL 16 provisioned with `pg_trgm`; internal domain assigned
- [ ] SSO in front of the app (or a Google OAuth client restricted to the company workspace)
- [ ] AI provider chosen for intake data and an API key stored as a secret
- [ ] New GitHub repo created from the template; developer added as reviewer
- [ ] Fresh export of the intake sheet run through the cleaner; a few edge-case demo requests with invented requesters

### Tools

| Need | Tool |
| --- | --- |
| Build agent | Claude Code (terminal or desktop) |
| App | Next.js, TypeScript, Tailwind, shadcn/ui, dnd-kit, Recharts, TanStack Table, React Hook Form + Zod |
| Data | PostgreSQL 16, Prisma (or the template's ORM), pg-boss, pg\_trgm |
| Auth | Auth.js with Google provider (or the template's SSO) |
| AI | Anthropic Messages API (plain `fetch`, no SDK, D39) behind `lib/ai` |
| Quality | ESLint, Prettier, Vitest, Playwright, GitHub Actions (or the template's CI) |
| Hosting | Docker, Docker Compose |
| Design | Figma or a quick sketch of the card and board, optional |

### Decisions the team must make

| Decision | Recommendation | Owner |
| --- | --- | --- |
| What makes an idea visible on the idea board | A PM Publish action, separate from Approve; legacy records import unpublished | PM captain |
| What Employees see in an idea’s public view | PM-written public summary plus the three core answers not marked private | PM captain |
| Who can vote on what | Any employee, only on ideas they can see; one active vote each | PM captain |
| Who can submit | Any employee, per the PM summary; Director sponsor is an optional field (today’s form requires Director+) | PM captain with IS leadership |
| One-line Function definitions | Shorten each of the 17 Function definitions to one line plus two examples | PMs |
| Triage status names | Submitted, In triage, Needs info, Approved, Planned, In progress, Delivered, Rejected, Duplicate, Archived (legacy only) | PMs |
| Owner for AI & Automation and the boundary cases (routing, cadences, segmentation, contract-to-live vs contract-to-value) | Carry the routing design’s open questions into the Function definitions | Squad leads |
| AI provider for intake data | Decide before phase 6 | Team |
| Issue-tracker linkage | Manual ticket key field in the prototype; Approve creates a ticket in a later phase | Developer |
| Notifications | None in the hackathon; email or chat as stretch | Team |

## Starting Claude Code

Start Claude Code in a new repo created from the starter template, add the starter pack files (`CLAUDE.md`, `docs/PRODUCT_SUMMARY.md`, `docs/DATA_STANDARD.md`, `docs/DIAGRAMS.md`, `seed/picklists/picklists.json` and a demo-request template), and export this doc as Markdown to `docs/BUILD_SPEC.md`. Legacy employee data never goes into git; it is loaded in phase 2 through the admin Data import page.

### First prompt (summary)

Read `CLAUDE.md`, `docs/BUILD_SPEC.md`, `docs/DATA_STANDARD.md` and `docs/PRODUCT_SUMMARY.md` (which wins on product scope). Do phase 0 only: read the starter template and its docs, list every place they differ from this spec with a recommended resolution (the template wins unless the team says otherwise), propose the final project structure and dependency list, list open questions, then stop and wait for "go".

For every later phase: post a short plan first and wait for "go"; build; run lint, typecheck and tests; commit on branch `phase-N-<name>`; then give the exit-gate checklist from the spec so it can be verified in the browser. Deploy at the end of phase 1 and keep main deployable after every phase.

### Phase prompts

After each exit gate passes, send one line: `Phase N is verified. Start phase N+1 from BUILD_SPEC.md: post your plan and wait for go.` When something breaks, give Claude Code the exact error, the URL and what you clicked, and ask it to write a failing test before the fix.

### CLAUDE.md rules (summary)

- Source of truth: the product summary, then this spec; conflicts are raised, not guessed, and logged in `DECISIONS.md`.
- AI never decides or fills gaps; AI output is stored separately, labeled, and accepted by a person; the app works with AI off.
- Server-side authorization on every route; Employees get data only through the public projection.
- Shared Zod schemas; picklists in the database; audit everything that changes state.
- Stateless container on `$PORT`, health check, migrations on start, secrets only in the deployment platform, seed data with personal information kept out of git.
- Plan, wait for go, build, test, commit per phase; ask before adding dependencies; never edit deployed migrations.
- The status machine is written out in the file and enforced in `src/server/requests/status.ts`.
