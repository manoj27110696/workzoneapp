# Business requirements: Roadwork Impact Planner

## Business problem

- DOT planners are overloaded with manual stakeholders’ briefs every time a maintenance schedule changes; drafting congestion windows, detour guidance, and public notices eats hours and risks inconsistent tone.
- Communications staff struggle to keep public messaging aligned with the latest segment data, so notices either lag or require multiple revisions.
- District managers lack a consolidated view of impacts across their region, which slows approvals and leaves leadership with stale information.

## Goals

1. Automate the end-to-end conversion of schedule data into stakeholder-ready outputs (map, impacts, notice) so planners spend less time writing and more time validating.
2. Deliver a consistent, AI-enhanced one-page brief and notice that communications teams can customize without rebuilding context from scratch.
3. Give district managers a real-time view of upcoming congestion windows and detours so they can approve or adjust plans proactively.

## Success criteria (derived from AIUseCases.md)

- Deploy a solution that produces accurate, readable impact briefs measured by a communications QA score ≥ 90%.
- Ensure the interactive visualization clearly highlights affected segments with planner satisfaction/accuracy ≥ 95%.
- Cut the manual drafting time for briefs and notices by at least 50% compared to the previous process.

## Key stakeholders

- **DOT planners**: upload schedules (CSV or manual) and trigger impact estimates.
- **Communications staff**: edit AI-generated notices, export briefs, and publish stakeholder messaging.
- **District managers**: review consolidated impact summaries, approve detour guidance, and monitor regional status.

## Functional scope

### Included

1. **Schedule ingestion**: Accept CSV uploads or manual project entry, validate dates, and persist metadata for editing.
2. **Traffic impact estimator**: Apply deterministic heuristics (duration, lanes, location) plus the AI summarizer to compute congestion windows and highlight high-impact segments.
3. **Interactive map**: Highlight affected segments per project and timeline; allow filters by district/project type and overlay detour guidance from routing services.
4. **One-page brief & notice**: Combine congestion windows, suggested detours, and an AI-generated public notice draft into exportable formats (PDF/Word). Communications staff can edit text before finalizing.
5. **Admin metadata page**: Let DOT staff update project details, statuses, and district assignments post-ingestion.
6. **AI-supported capabilities**: Summarize impacts, generate public-facing notices, and suggest detours based on project location/timing using Azure OpenAI (or equivalent) plus Azure Maps routing data.

### Excluded

- Real-time traffic modeling, sensor ingestion, or full GIS editing capabilities are out of scope for this phase.
- The tool will not publish notices automatically; communications staff must approve exports.

## Workflow summary (from AIUseCases)

1. Planner uploads or manually enters project details.
2. System estimates traffic impact via heuristics and AI summarization.
3. Interactive map displays affected segments with detour overlays.
4. AI produces a one-page brief and public notice draft.
5. Planner/communications staff reviews, edits, and exports the final deliverable for stakeholders.

## AI & tooling expectations

- **Summarization**: Use Azure OpenAI (or another approved model) to translate structured congestion data into readable impact statements and notices.
- **Detour suggestions**: Leverage routing services (e.g., Azure Maps) to propose detour paths tied to project timing/location and send that context into the AI brief.
- **Validation**: Run automated consistency checks (date span vs. congestion windows, detour plausibility) before the notice reaches the editor.
- **Traceability**: Store diagnostic metadata such as heuristics inputs and AI request IDs so reviewers can audit how each notice was generated.

## Metrics & monitoring

- Measure the QA score on AI briefs (target ≥ 90%) and visualize acceptance over time.
- Track planner satisfaction with the map view (target ≥ 95%) via in-app feedback or survey.
- Monitor the average time from schedule ingestion to export (goal: < 30 minutes) and alert if the ratio of manual rewrites exceeds 25%.

## Constraints & dependencies

- Azure Maps (or equivalent) must be available for GIS rendering and detour computations.
- Azure OpenAI or a comparable summarization service must be provisioned with retry/guardrails for fairness and reliability.
- Role-based access controls are required so managers, planners, and communications staff see only their permitted data.
