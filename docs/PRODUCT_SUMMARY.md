# **Hackathon \- Intake Triage Workbench**

**Team:** a four-person hackathon squad

**Date:** Dec 8, 2026

## **Executive summary**

Today, IS (internal business systems) feature requests go from a Google Form into a wide spreadsheet that PMs must read and reconcile row by row. We recommend using the 48-hour hackathon to prototype a new internal intake portal: employees can submit, discover, and upvote ideas; IS reviewers can triage them from a searchable workbench. AI helps summarize requests and surface gaps or possible duplicates. PMs retain ownership of triage and prioritization. The goal would be to shift from the current spreadsheet model to a new intake flow.

## **Problems/Opportunity**

* **Slow first-pass review.** The current tracker spreads the objective, business case, current and desired states, scope, risks, and impacted teams across separate narrative columns.  
* **Inconsistent queue data.** The tracker (~280 submissions) has many rows with no preferred timing or no function, and timing mixes dates, quarters, and “ASAP.” A blank or ambiguous value should stay visible as unknown, not be guessed.  
* **Limited visibility after submission.** Employees cannot easily discover related asks or signal that an existing idea would help their team. IS has to spot overlap manually.

## **Business opportunity and benefits**

Capture cleaner data at submission so PMs spend less time interpreting rows and more time deciding what needs clarification or follow-up. An internal idea board gives employees a way to see existing demand and support it. Value-driven requests give IS a better view of demand across teams without treating popularity as priority.

## **Objectives**

* Help PMs review new requests and decide what to do next faster than they can in the spreadsheet.  
* Help PMs quickly see what the requester wants to achieve, what information is missing, and which requests may be related. Let PMs review the original answers directly from the submitter’s request card.  
* Let employees discover and support shared ideas without exposing information restricted to PMs.

## **Requirements**

**In Scope:**

* **Idea Submitter: find, vote, or submit.** Search published ideas before starting a request; upvote or remove a vote, with one active vote per user per idea. Collect title, request type, business/region, problem, desired outcome, and expected benefit. Show a short definition for each Function option in the form so submitters can select the best fit. Offer “Not sure” when none is clear. Capture existing work references for scope or timing changes when known. Allow “No deadline” or “Unknown”; ask for a reason when timing is date-driven.  
* **PMs: scan and triage.** Search, filter, and group by type, timing, function, business/region, or status. Use compact cards with the ask, expected outcome, key tags, and gap indicators, plus a detail drawer with original answers, related requests, and triage actions. Let authorized PMs correct the selected Function or assign one when the submitter chose “Not sure,” set a triage status, and confirm or dismiss a suggested match. Let authorized admins manage PM access.  
* **Data contract:** Use dropdowns for request type, Function, business, region, and timing. Let submitters add a target date or quarter and explain why it matters. Keep the written answers in their own fields. PMs manage triage status and ticket links separately.  
* **AI summaries and related requests:** Give PMs a short summary and flag missing or unclear details without guessing. Suggest requests with a similar problem, goal, or ticket link, and explain why each is related. PMs decide whether requests are duplicates. Only suggest requests the PM can access, and keep the original request easy to find and review even when AI is unavailable.  
* **PM dashboard.** Show request counts by status and Function, how many submissions are missing key information, and the number of requests that PMs confirmed as duplicates.

**Out of Scope:** Legacy migration, live Sheets/issue-tracker sync, or automated ranking.

**High-level Roadmap:**

1. Define the portal request as the source of truth for new submissions. Give requests stable IDs, store votes and PM decisions separately from AI output, and enforce permissions server-side. Build submission, the idea board for submitters, and the PM triage queue first.  
2. Add AI summaries and related-request suggestions, plus a PM dashboard for request volume, missing information, and confirmed duplicates.

## **Indicators of success**

* PMs can review a new request and record a clear next step in the workbench, such as asking for more detail, linking it to an existing request, or moving it forward for review.  
* The submitter can find and vote on an idea, and a PM can open the original request, identify the gap, and confirm or dismiss the idea.

## **Design**

The routing design (Function definitions, examples and common confusions) is reflected in `seed/picklists/picklists.json`.

## **Risks and mitigation**

* **Sensitive data exposure:** A request may contain details that should not appear on the public idea board. **Mitigation:** Let submitters mark specific information as private. Only the submitter and authorized PMs can see it.  
* **Popularity bias:** Larger teams can drive more votes, while urgent requests that affect a small group may get few. **Mitigation:** Show vote counts as one signal of demand. Do not rank the PM triage queue by votes by default or use a vote threshold to advance requests. PMs consider votes alongside business impact, urgency, risk, and the teams affected.  
* **Scope creep:** We may not have time to build every dashboard view or AI feature. **Mitigation:** Build a simple PM dashboard with request counts by status and Function, submissions missing key information, and duplicates confirmed by PMs. Save custom reports and more advanced AI matching for after the hackathon.
