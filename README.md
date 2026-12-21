# Intake Triage Workbench

An internal request-intake portal and PM triage workbench. Employees search existing ideas before submitting, upvote instead of duplicating, and follow published requests on a shared board. Product managers review every request from one Kanban workbench -- correcting fields, asking for missing information, confirming duplicates, approving, and publishing -- with every decision audited. AI can summarize requests and suggest related ones, but it never decides anything.

Built during a 48-hour hackathon by a four-person team to replace a Google Form feeding a wide spreadsheet, then carried phase by phase to a tested, documented prototype.

> **This is a sanitized portfolio version.** Company names, internal systems, people, org taxonomy and all real request data have been removed. The repo ships only invented demo data (`seed/demo`, `seed/mock`). There is no hosted demo -- run it locally with Docker (below).

---

## The Problem

Requests for internal systems work arrived through a Google Form into a spreadsheet. Each row spread the objective, business case, current and desired state, scope, risks and impacted teams across separate narrative columns, so PMs had to read and reconcile every submission by hand. Much of the data was inconsistent: most rows had no preferred timing or function, and timing mixed dates, quarters and "ASAP". Employees could not see what had already been asked for, so the same idea arrived more than once, and nobody could easily tell what happened to a request after it was submitted.

---

## What It Does

**Submit (employees).** A new request starts with a search of existing ideas, so a matching request can be upvoted instead of duplicated. If nothing matches, a short structured form captures the problem, desired outcome, expected benefit, timing and affected teams. The problem, outcome and benefit can each be marked private. Drafts can be saved, and a review step shows the whole request before it is submitted.

**Request board (everyone).** A board of published requests grouped by status, with search, filters and one upvote per person per request. Employees only ever see published requests, through an allowlist serializer that drops private answers.

**Review queue (PMs).** A Kanban of every request, with compact cards showing rule-based gap indicators (Function "Not sure", timing unknown, missing existing-work reference, open question). A drawer shows the summary, the submitter's original answers, related requests and the full activity history. PMs move requests through the status machine, ask for missing information, confirm or dismiss duplicate matches, approve into their own queue, and publish or unpublish to the board.

**Reports and admin.** A status × Function report, missing-information and duplicate views, and an admin console for PM access, picklists, planning cycles, AI settings and the audit log. A dry-run-then-commit importer brings legacy spreadsheet rows in unpublished, upserting by legacy id.

---

## Architecture

```mermaid
flowchart TB
    subgraph People
        E[Employee] --> S[Submit<br/>search first, then form]
        E --> B[Request board<br/>published only]
        P[PM] --> Q[Review queue<br/>Kanban + drawer]
        A[Admin] --> AD[Admin console<br/>access, picklists, cycles, audit]
    end

    subgraph Server["Express 5 API: authorize(user, action, resource) on every route"]
        S --> R[Requests + status machine]
        Q --> R
        AD --> R
        B --> PROJ[Request-board serializer<br/>allowlist, no private answers]
        PROJ --> R
        R --> GAP[Rule-based gap indicators]
    end

    subgraph Data["PostgreSQL 16 + pg_trgm (Prisma)"]
        R --> ORIG[(request_original<br/>immutable)]
        R --> FC[(field_changes)]
        R --> SE[(status_events)]
        R --> AL[(audit_log)]
        R --> V[(votes<br/>one per user per request)]
    end

    subgraph AI["Optional AI (app works fully with AI_ENABLED=false)"]
        R --> JOBS[Background jobs<br/>pg-boss]
        JOBS --> PROV[Provider: mock / Anthropic / Bedrock]
        PROV --> INS[(ai_insights<br/>labelled AI, never decides)]
    end
```

**Identity** -- there is no login screen. The app sits behind an SSO reverse proxy (oauth2-proxy pattern) that passes the signed-in email in `X-Auth-Request-Email`. Users are created on first visit as Employees; `BOOTSTRAP_ADMINS` seeds the first admins, who grant PM access in the console. Locally, a dev-only persona switcher stands in for SSO.

**Authorization** -- a single server-side `authorize(user, action, resource)` check runs on every route and query, including AI related-request results, so a viewer only ever sees requests they are allowed to see.

**Audit model** -- original answers are immutable (`request_original`); PM edits go to `field_changes` and are shown beside the originals. Every status change writes `status_events`; every role change, admin action and vote removal writes `audit_log`.

**AI layer** -- summaries, gap hints, related-request suggestions and Function suggestions for "Not sure" requests run as background jobs. Output lives only in `ai_insights` and is labelled AI in the UI. A Function suggestion must quote both the request and the Function definition, and is dropped if the quotes don't check out. AI never sets status, Function, priority or visibility.

---

## Key Features

- **Search-first submission** -- full-text and trigram search over existing requests before the form opens, to turn duplicates into upvotes
- **Private answers** -- problem, desired outcome and expected benefit can be private; employees get request data only through an allowlist serializer
- **Status machine** -- draft → submitted → in triage → needs info / approved → planned → in progress → delivered, plus rejected, duplicate, cancelled and archived, with required fields enforced per transition (reason, question, original, confirmed Function, planned quarter)
- **Publishing independent of status** -- a separate `is_published` flag with a public summary of up to 280 characters; rejected and duplicate requests auto-unpublish
- **One active vote per person** -- unique key on (request, user); votes never change status and never sort the review queue by default
- **Rule-based gap indicators** -- cards and reports work with AI switched off
- **Duplicate handling** -- suggested matches from search, shared ticket keys and AI; only PMs confirm or dismiss
- **Needs-info thread** -- PM questions and submitter answers move the request back into triage
- **Legacy import** -- dry run, then commit; upsert by `legacy_id`; the full source row kept in `legacy_payload`; everything imports unpublished
- **Admin console** -- users and PM access, picklists (DB rows, not enums), planning cycles with cut-off banners, AI settings and call budget, audit log with CSV export
- **Accessible boards** -- keyboard and menu moves as well as drag; empty, loading and error states everywhere; light and dark themes

---

## Tech Stack

| Layer | Technology |
|---|---|
| Backend | Node 26, Express 5, TypeScript, Zod (schemas shared with the web app) |
| Frontend | React 19, Vite, Tailwind CSS 4, shadcn/ui (Radix), TanStack Query, React Router, Lucide |
| Database | PostgreSQL 16 with `pg_trgm`, Prisma 5 (18 models, committed migrations applied on start) |
| Jobs and AI | pg-boss; mock, Anthropic and AWS Bedrock providers (all optional) |
| Quality | Vitest + Supertest (350+ unit and API tests), ESLint, Prettier, GitHub Actions, Dependabot |
| Deployment | Single Docker container behind an SSO proxy, Docker Compose |

---

## Getting Started

### Prerequisites

- Docker Desktop (for the dev stack)
- Node 26 (only for running the checks outside Docker)

### Run it locally

```bash
git clone https://github.com/mahdeen-reza/intake-triage-workbench.git
cd intake-triage-workbench
cp .env.example .env
docker compose -f docker-compose.yaml -f docker-compose.dev.yaml up -d
```

- App with hot reload: http://localhost:3100 (Vite serves the UI and proxies `/api` to Express)
- Postgres: `localhost:5433` (user `user`, password `password`, db `dbname`)

The dev stack loads invented demo users and requests on start. Use the switcher in the top bar to act as an Employee, a PM or an Admin. The switcher only exists when `NODE_ENV=development`, and the dev ports are bound to `127.0.0.1`.

To load the larger invented legacy dataset (40 requests), switch to the Admin persona, open **Admin › Data import**, and choose `seed/mock/mock_requests.json` -- dry run first, then commit.

### Checks

```bash
npm ci
npm run lint && npm run format:check && npm run typecheck
npm test        # unit + API tests; needs Postgres at TEST_DATABASE_URL
npm run build   # server -> dist/, web -> dist/web/
```

`TEST_DATABASE_URL` defaults to `postgresql://user:password@localhost:5433/is_intake_test`, which the dev stack's database provides.

---

## Repo Layout

```text
src/server.ts        process entry (port 8000)
src/app.ts           Express app: helmet, health, /api (identity required), static SPA
src/server/          domain logic, one folder per feature (auth, submit, board, triage, ai, admin, ...)
src/lib/             env, logger, db, AI providers, shared Zod schemas
src/web/             React SPA (routes, components, hooks)
prisma/              schema and committed migrations
seed/                picklists, invented demo and mock data
tests/{unit,api}/    Vitest suites
docs/                product summary, build spec, data standard, decisions, runbook, diagrams
```

---

## Design Decisions

- **PMs decide, AI assists** -- AI output is stored separately, labelled, and never writes status, Function, priority, visibility or duplicate links. The whole app works with `AI_ENABLED=false`.
- **Never guess** -- blank or ambiguous values stay visible as Unknown / "Not sure" rather than being inferred.
- **Originals are immutable** -- what the submitter wrote is never overwritten; PM corrections sit beside it with who and when.
- **Privacy by allowlist** -- the employee-facing serializer names the fields it returns, so a new column can't leak by default.
- **Popularity is a signal, not a priority** -- votes are visible to PMs but never reorder the queue or move a request.
- **Spec-first, phase by phase** -- a product summary, build spec, data standard and decisions log were written before code, and every phase ended with lint, typecheck, tests and an exit-gate checklist.

---

## License

MIT -- see [LICENSE](LICENSE).
