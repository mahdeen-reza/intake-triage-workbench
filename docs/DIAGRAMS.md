# Diagrams (Mermaid versions of the two drawings in the build spec doc)

## Request lifecycle
```mermaid
stateDiagram-v2
  direction LR
  state "PM triage board (PMs, admins; requester sees own)" as private {
    Draft --> Submitted: requester submits
    Submitted --> InTriage: PM
    InTriage --> NeedsInfo: PM asks question
    NeedsInfo --> InTriage: requester answers
    Submitted --> Rejected: reason required
    InTriage --> Rejected: reason required
    Submitted --> Duplicate: original required
    InTriage --> Duplicate: original required
  }
  state "PM queue (approved work, assigned to the approving PM)" as public {
    Approved --> Planned: planned quarter
    Planned --> InProgress
    InProgress --> Delivered
  }
  InTriage --> Approved: PM approves (confirmed function) -> approver's queue
  note right of Approved: Publish / Unpublish is a separate flag:\nany status from Submitted on puts the card on the idea board
  Approved --> Rejected: descoped
  Planned --> Rejected: descoped
  InProgress --> Rejected: descoped
```

## Architecture
```mermaid
flowchart LR
  U[People in a browser<br/>Employee, PM, Admin] --> UI
  subgraph C[App container - Docker Compose]
    UI[Web UI<br/>portal, boards, analytics, admin] <--> S[Server layer<br/>authorize, status machine, projections]
    S --> W[Job worker<br/>pg-boss: summary + gaps, related]
  end
  S <--> DB[(PostgreSQL 16<br/>Compose service, named volume)]
  W <--> DB
  S --> SSO[Company SSO proxy<br/>X-Auth-Request-Email, company domain only]
  S --> AI[AI provider API<br/>suggests, never decides]
  W --> AI
  S -. key linked by PM .-> J[Issue tracker]
  L[Legacy export JSON<br/>admin Data import, dry run then commit] --> DB
```
