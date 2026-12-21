# RUNBOOK

How to deploy and operate the Intake Triage Workbench on a Docker Compose host.

## Deployment model

- `docker-compose.yaml` defines two services: `app` (Express API + built React SPA, port 8000) and `db` (`postgres:16`
  with the named volume `db_data`). Production publishes `ports: ["8000"]` only; put a reverse proxy in front.
- **The app must sit behind an SSO proxy** (for example oauth2-proxy) that authenticates every request, including `/api/*`,
  and sets `X-Auth-Request-Email`. The app trusts that header (DECISIONS D2), so the container must never be reachable
  except through the proxy. Only emails in `ALLOWED_EMAIL_DOMAIN` are accepted.
- Local development: `docker compose -f docker-compose.yaml -f docker-compose.dev.yaml up -d` (app on
  http://localhost:3100, Postgres on localhost:5433, both bound to `127.0.0.1`; a dev identity switcher replaces SSO).

## First deploy (once)

1. Point your deployment platform (or a plain `docker compose up -d` on a host) at this repo, using the Docker Compose
   build.
2. Route your HTTPS domain through the SSO proxy to the `app` service on port 8000. Give `db` no public route.
3. Set the environment variables below. Store secrets as secrets, and make sure `NODE_ENV` is not a build-time variable.
4. Deploy. Watch the logs for `All migrations have been successfully applied` and `server listening`.
5. Open the domain. You should be signed in through SSO and see the empty Request board, with **Admin** in the menu if
   your email is in `BOOTSTRAP_ADMINS` or `EXTRA_ADMINS`.

### Environment variables

| Variable | Value | Secret |
|---|---|---|
| `POSTGRES_USER` | e.g. `intake` | yes |
| `POSTGRES_PASSWORD` | output of `openssl rand -hex 24` (hex only: it is embedded in a URL) | yes |
| `POSTGRES_DB` | e.g. `intake` | yes |
| `NODE_ENV` | `production` (runtime only) | no |
| `ALLOWED_EMAIL_DOMAIN` | your company domain (default `example.com`) | no |
| `BOOTSTRAP_ADMINS` | comma-separated admin emails | yes |
| `EXTRA_ADMINS` | more admin emails, comma-separated. Same effect as `BOOTSTRAP_ADMINS`, kept separate so it can be edited without touching the locked one (D27) | no |
| `AI_ENABLED` | `false` by default. `true` also needs `AI_PROVIDER` (`anthropic`, `bedrock` or `mock`) | no |
| `AI_PROVIDER`, `AI_MODEL` | `anthropic` + e.g. `claude-haiku-5-5`, or `bedrock` + a Bedrock model ID | no |
| `AI_BACKFILL_LIMIT` | `50` by default: how many of the newest requests are queued for AI at start | no |
| `ANTHROPIC_API_KEY` | Anthropic API key for `AI_PROVIDER=anthropic` | yes |
| `ANTHROPIC_EFFORT`, `ANTHROPIC_TIMEOUT_SECONDS` | optional. Effort `low`, `medium` or `high` (empty = the model's default); timeout `60` | no |
| `AI_MONTHLY_CALL_BUDGET`, `AI_SUGGESTIONS_PER_HOUR` | `5000`, `10` by default | no |
| `AWS_REGION` | Bedrock only | no |
| `AWS_BEARER_TOKEN_BEDROCK` | Bedrock API key | yes |
| `LOG_LEVEL` | `info` | no |

`DATABASE_URL` is built by `docker-compose.yaml` from the `POSTGRES_*` values. Don't set it separately.
`SEED_DEMO_DATA` is a local-dev setting only; `docker-compose.yaml` does not pass it, so production never loads demo data.

## Routine deploys

Merge to `main` and redeploy (or enable auto-deploy on push). Migrations run on start. If a migration fails, the app
container exits after 30 attempts and the error is in the app logs. Fix it with a new migration; never edit a deployed one.

## Health and logs

- `GET /api/health` returns `{"status":"ok","db":"ok","version":"…"}`. `GET /health` returns `ok`.
- Logs are JSON lines on stdout. Each request logs method, path, status, duration and user id (never the email).

On every start the app inserts any missing picklist items and planning cycles (existing rows, including admin
edits, are never overwritten), then logs `server listening` with `bootstrapAdmins: <count>`, `extraAdmins: <count>` and
`invalidAdminEntries: <count>`. A count of 0 means that variable did not reach the container. A non-zero
`invalidAdminEntries` means an entry is not an email in `ALLOWED_EMAIL_DOMAIN` (a typo such as `.co` for `.com`, or a
personal address): it can never sign in, so fix it. Emails are never logged, only counts.

## Legacy data import

The repo ships a **mock dataset** (DECISIONS D32): 40 invented requests in the legacy format at
`seed/mock/mock_requests.json` (LEG-9001 to LEG-9040). It is loaded through the app, never baked into the image. Real
legacy exports contain employee data: never commit them.

1. Use `seed/mock/mock_requests.json` from your checkout.
2. Sign in as an admin, open **Admin › Data import** and choose the file. A dry run runs automatically and shows
   the counts: new and updated requests, the review queue, untitled requests, values outside the picklists, and
   suggested duplicates. Expected: 40 total (15 archived, 11 approved, 7 submitted, 3 in triage, 2 needs info,
   1 delivered, 1 rejected), 14 needing review, 29 untitled, no new picklist items, 18 new requesters, 3 suggested
   duplicates.
3. Press **Import 40 requests**. Then open **Review queue › Needs review**.

Every legacy request arrives unpublished. Rows with a ticket key arrive approved and unassigned: a PM opens one in
the workbench and presses **Claim** to put it in their My queue. **Mark reviewed** takes a row out of Needs review.
Running the import again updates requests by legacy ID, and never overwrites a request a PM has already worked on
(DECISIONS D16). The `legacy.import` audit entry records counts only.

**Board showcase (D36).** Migration `20261209230200_board_showcase` publishes ten of the mock requests (LEG-9001,
9018 to 9023, 9027, 9030, 9033) with invented public summaries so the board shows every column, including a planned
quarter (FY28 Q1), a release date, two public reasons and one merged request. It changes only unpublished rows still
in their imported status, so it does nothing on a database without the mock import, and changes nothing a PM has
touched. Its status changes appear in the audit log as made by the system. A later re-import keeps the showcased
rows as they are, because published rows count as PM-edited. If the Request board columns are empty after a deploy,
check the Postgres log for `board_showcase skipped`.

## Roles and access

- Every signed-in user on the company domain is an Employee.
- `BOOTSTRAP_ADMINS` and `EXTRA_ADMINS` emails become Admins when they sign in (an existing Employee is promoted on their
  next request after a redeploy). The audit log records which variable did it. If an admin later changes such a user's
  role, it is never overridden again.
- Day to day, admins grant PM or Admin access, deactivate people, and give someone a role before their first sign-in in
  **Admin › Users and PM access**. The last active Admin cannot be demoted or deactivated, and you cannot change your own
  role. `BOOTSTRAP_ADMINS` and `EXTRA_ADMINS` are the break-glass route if no admin can sign in. Admins can do everything a
  PM can.
- Other admin pages: **Picklists** (including what each Function means, which also improves AI suggestions), **Planning
  cycles**, **AI settings** and **Audit log** (filterable, CSV export, itself audited). Startup only seeds picklist lists
  that are empty, so admin edits survive redeploys.

## Backups: none built in

The prototype configures **no backups** (DECISIONS D5). If the host or the `db_data` volume is lost:

- portal submissions, votes and PM decisions are lost;
- the mock legacy requests can be re-imported from `seed/mock/mock_requests.json`.

Before treating it as a system of record, schedule `pg_dump` (or volume snapshots) and test a restore.

## Security refresh

Rebuild without cache regularly to pick up Debian security patches: `docker compose build --pull --no-cache app`, then
redeploy.

## Rotate the database password

The app and Postgres read the same `POSTGRES_PASSWORD`, but Postgres only applies it when it first creates the
data volume. To rotate:

1. Change the password inside Postgres:
   `docker compose exec db psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "ALTER USER \"$POSTGRES_USER\" PASSWORD '<new>'"`.
2. Update `POSTGRES_PASSWORD` in your environment.
3. Redeploy.

## AI jobs

With `AI_ENABLED=true` the app starts a pg-boss queue in the same container and Postgres. pg-boss creates its own
tables in the `pgboss` schema on start. Check it with the `ai jobs started` and `queued AI insights` log lines.

- Local dev uses `AI_PROVIDER=mock` (set in `docker-compose.dev.yaml`): no credentials, deterministic output.
  To try Claude locally, set `DEV_AI_PROVIDER=anthropic`, `AI_MODEL=claude-haiku-5-5` and `ANTHROPIC_API_KEY` in your
  git-ignored `.env`, then `docker compose -f docker-compose.yaml -f docker-compose.dev.yaml up -d`.
- If AI cannot start (bad provider settings, queue error) the app logs `AI could not start; continuing with AI off`
  and keeps working.
- A failed insight shows "AI could not summarise this request" in the drawer. A PM can press **Re-run AI**.
- Turn AI off by setting `AI_ENABLED=false` and redeploying. Stored insights are kept but hidden.
- **Submitters see one AI output (D38):** a Function suggestion when they press "Check Function with AI" on the New
  request form. It is not stored, is limited to 10 asks per person per hour (`AI_SUGGESTIONS_PER_HOUR`; raise it for a
  demo, then set it back, since each ask is a model call on the monthly budget). The "Function suggestion" switch in
  Admin › AI settings turns it off for submitters too.
- **Admin › AI settings** switches AI off without a redeploy: globally and per call (summary and unclear details, related
  requests, Function suggestion). It can only turn AI down; `AI_ENABLED` stays the master switch, and the model is set by
  `AI_MODEL`. Changes apply at once and are audited.
- **Monthly budget:** every model call (retries included) counts toward a UTC-month total, starting from
  `AI_MONTHLY_CALL_BUDGET` and editable in the admin page. A warning shows and is logged at 80%; at 100% AI pauses (queued
  jobs finish without calling the model, and are filled in later when a PM opens the request) until next month or a
  higher budget.
- Only request content is sent to the provider (no names or emails). New portal submissions are real employee content,
  so check your provider's data terms before enabling AI in production.

### Claude (Anthropic)

1. Anthropic Console: create an API key for this app (its own workspace if possible) and set a monthly spend limit.
2. In your deployment's environment variables, add:
   - `ANTHROPIC_API_KEY` = the key, stored as a secret. Never put it in the repo or chat.
   - `AI_PROVIDER` = `anthropic`, `AI_MODEL` = e.g. `claude-haiku-5-5`, `AI_ENABLED` = `true`.
   - Optional: `ANTHROPIC_EFFORT` = `low` for faster, cheaper calls.
3. **Redeploy.** Variables are read at start, so a change only takes effect after a redeploy.
4. Check: Admin › AI settings shows provider `anthropic` and the model, "Running". Open a request in the Review queue
   (a summary appears within seconds), and in the `app` logs look for `ai jobs started`. A bad key logs
   `Anthropic request failed with status 401 (authentication_error)`.
5. Rotate or revoke the key: create a new key in the Console, replace `ANTHROPIC_API_KEY`, redeploy, then delete the
   old key. If the key leaks, revoke it in the Console first.
- Switching model or provider: change `AI_MODEL` or `AI_PROVIDER` and redeploy. On start the app re-queues every insight
  written by a different model (capped by `AI_BACKFILL_LIMIT`; older requests fill in when a PM opens them).
- The adapter sends no `temperature` and always allows at least 4096 output tokens, because thinking counts toward the
  output limit (D39). Cost is per token, so the monthly call budget in Admin › AI settings is the guard; also set a spend
  limit at Anthropic.

### AWS Bedrock

Set `AI_PROVIDER=bedrock`, `AI_MODEL` (a Bedrock model ID), `AWS_REGION` and `AWS_BEARER_TOKEN_BEDROCK` (secret), then
redeploy. The adapter calls the Bedrock Converse API with no AWS SDK.

### AI fixture run

Ten invented requests (`tests/fixtures/ai/requests.json`) check the AI pipeline. Offline they run with `npm test`.
After changing the model, a prompt or the provider, run them against the real model from your machine, with the key in
your shell only (never in a file):

```bash
AI_PROVIDER=anthropic AI_MODEL=claude-haiku-5-5 ANTHROPIC_API_KEY=... AI_FIXTURES_LIVE=true \
  npx vitest run --project unit tests/unit/aiFixtures.live.test.ts
```

It takes a minute or two and prints a table (accepted or rejected, gaps found, seconds per request) plus the
related-request and Function results. It fails only on invariants (a model that is unreachable, an unrelated request
matched, a wrong Function suggested, fewer than 7 in 10 summaries accepted); judge quality from the table.
