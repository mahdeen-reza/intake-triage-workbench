# Portal Intake Standard v2

Aligned with docs/PRODUCT_SUMMARY.md. Nine core fields (dropdowns or single-purpose text) + optional detail.
Picklists are `picklist_items` rows (seed: seed/picklists/picklists.json). One shared Zod schema
(src/lib/schema/request.ts) validates in browser and API. Blank or ambiguous = Unknown / "Not sure", never guessed.

## 1. Core fields (submit form)
| Field (column) | Type | Rule | Required |
|---|---|---|---|
| title | text | 10-90 chars | yes |
| type | new / scope_change / reprioritization | - | yes |
| existing_work_ref, existing_work_unknown | text (request ID, ticket key or link) + boolean | shown only when type != new; ref OR unknown=true | when shown |
| business_units[] | picklist business_unit | >= 1 | yes |
| regions[] | picklist region | >= 1 | yes |
| problem | text | 60-2000; private toggle | yes |
| desired_outcome | text | 40-2000; private toggle | yes |
| expected_benefit | text | 40-2000; private toggle | yes |
| function_id | picklist function (17 + "Not sure" = null) | each option shows a one-line definition | yes |
| timing_kind | none / unknown / quarter / date | - | yes |
| target_cycle_id | FK planning_cycles | required when timing_kind = quarter | cond. |
| target_date + timing_reason | date + text | both required when timing_kind = date (reason >= 20 chars); reason optional for quarter | cond. |
| private_fields[] | subset of problem, desired_outcome, expected_benefit | - | no |

## 2. Optional detail (table request_details + row tables; PM-only, never on the idea board)
current_state, in_scope, out_of_scope, risk_if_not_done, impl_risks, systems[], tmo_item_id / tmo_other,
sponsor_email (Director sponsor), workstream_lead_email, showstopper_category + showstopper_justification;
request_teams (team, role, informed), request_metrics (metric, baseline, target, target_date, data_source),
request_impacts (value, unit, period, assumption).

## 3. PM-owned
status, confirmed_function_id, assigned_pm_id (set to the approver on approve -> "My queue"), is_published,
published_at, published_by, public_summary (<= 280, required to publish), planned_quarter
(required for planned), ticket_keys[], decision_reason (required for rejected), duplicate_of_id (required for duplicate),
request_relations decisions (confirmed_duplicate / confirmed_related / dismissed), internal comments,
legacy_reviewed_at / legacy_reviewed_by (legacy rows only; takes the row out of the Needs review view, D20).
PM edits to submitter answers -> field_changes; originals stay in request_original (immutable jsonb snapshot).

## 4. Votes
votes(request_id, user_id, created_at), unique(request_id, user_id). Toggle = insert/delete.
Only on published requests (is_published = true). requests.vote_count cached. Never a default sort.

## 5. AI-owned (ai_insights)
kind = summary (one_line_ask, one_line_outcome, three_line, public_summary_draft) | gaps (field, issue)[] |
related (request_id, score, reason, method)[] ; plus model, prompt_version, input_hash. Never copied into human fields
without a PM action.

## 6. Gap rules (deterministic; drive card badges and the dashboard "missing key information" count)
- function_id is null ("Not sure") and no confirmed_function_id
- timing_kind = unknown
- type != new and existing_work_unknown = true
- an open needs-info question exists

## 7. Idea-board projection (allowlist; only is_published = true)
ref_code, title, type, function label, business_units, regions, timing (kind + quarter/date), status, planned_quarter,
ticket_keys, public_summary, problem/desired_outcome/expected_benefit unless in private_fields, requester department,
vote_count, viewer_has_voted.

## 8. Statuses
draft, submitted, in_triage, needs_info, approved, planned, in_progress, delivered, rejected, duplicate, archived (legacy only).
Publishing is a separate flag, independent of status.

## 10. Legacy import
Sheet column -> field: Key objective -> problem; Desired state -> desired_outcome; Business case -> expected_benefit;
Current state, Scope, Risks, Teams impact, TMO -> optional detail; Function -> function_id (blank = Not sure);
Preferred Timing -> timing (blank = unknown); Ticket reference -> ticket_keys + status; full row -> legacy_payload.
All legacy records import unpublished; source = legacy; legacy_id = LEG-0001...; upsert by legacy_id.
The public repo ships only the invented dataset in seed/mock/ (40 requests, LEG-9001..LEG-9040).

## 9. Assumptions to verify
- Fiscal year ends 31 March (planning_cycles seed).
- Business unit list (seed/picklists) - confirm with PMs. Function definitions - PMs to review (one definition per Function, DECISIONS D35).
