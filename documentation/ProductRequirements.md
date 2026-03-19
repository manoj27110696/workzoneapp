# PRD: Roadwork Impact Planner

## 1. Product overview

### 1.1 Document title and version

- PRD: Roadwork Impact Planner
- Version: 0.1

### 1.2 Product summary

The Roadwork Impact Planner helps DOT planners, communications staff, and district managers turn planned maintenance schedules into stakeholder-ready briefings. Users upload or enter project timelines, and the system estimates traffic impacts using deterministic heuristics enriched by AI summarization before presenting those impacts on an interactive map and in a one-page impact brief.

The application combines GIS visualization, heuristic traffic modeling, and AI-driven narrative generation so planners can quickly share congestion windows, detour suggestions, and public notices with stakeholders while keeping project metadata current.

## 2. Goals

### 2.1 Business goals

- Reduce the time DOT staff spend writing impact briefs by automating congestion/detour analysis and drafting notices.
- Improve stakeholder alignment by coupling visual context (map) with concise, accurate briefs.
- Enable consistent public communication through AI-assisted notice generation.

### 2.2 User goals

- DOT planners want to import schedules, see traffic impacts geographically, and export a polished brief in minutes.
- Communications staff need a customizable public notice draft tied to the latest project impact data.
- District managers require visibility into upcoming congestion windows and detour plans for their region.

### 2.3 Non-goals

- Real-time traffic modeling or sensor integration beyond heuristic timelines.
- Full GIS authoring tools (the focus is displaying affected segments rather than editing base maps).
- Replacing formal legal review—public notices remain drafts needing human approval.

## 3. User personas

### 3.1 Key user types

- DOT planner
- Communications staff
- District manager

### 3.2 Basic persona details

- **DOT planner**: Creates and maintains maintenance schedules, configures impact assumptions, and exports stakeholder briefs.
- **Communications staff**: Reviews AI-generated public notice drafts, applies branding/tone guidance, and publishes notices.
- **District manager**: Oversees multiple projects, approves impact statements, and shares summaries with leadership.

### 3.3 Role-based access

- **Planner role**: Create/edit projects, run impact estimation, approve map highlights, trigger brief export.
- **Communication role**: Access briefing queue, customize notices, and export/publish drafts without altering core schedule data.
- **Manager role**: Read-only view of projects per region with ability to approve or comment on briefs before release.

## 4. Functional requirements

- **Schedule ingestion** (Priority: High)
  - Accept CSV uploads and manual form entry for project metadata and timelines.
  - Validate timelines (start/end dates) and required fields before saving.
  - Persist metadata for later editing on an admin page.

- **Traffic impact estimator** (Priority: High)
  - Apply heuristics (lanes impacted, duration, location) plus AI summarization to compute congestion windows.
  - Track detour options and flag probable high-impact windows.

- **Interactive map & visualization** (Priority: High)
  - Highlight affected segments by project and date range using Azure Maps tile rendering and Azure Maps Data Service layers.
  - Allow layer filters by district, project type, and timing with Azure Maps filters and styling rules, and surface Azure Maps traffic/routing overlays for detour context.

- **One-page impact brief generator** (Priority: High)
  - Compile congestion windows, detour recommendations, and AI-generated public notice text into a single exportable page (PDF/Word).
  - Allow communications staff to edit the notice before finalizing.

- **Admin metadata management** (Priority: Medium)
  - Provide a page for DOT staff to edit project metadata, update statuses, and manage district assignments.
  
- **AI-supported capabilities** (Priority: High)
  - Heuristics + AI summarization to compute congestion windows, detour recommendations, and narrative context.
  - The AI-generated public notice draft and its editability.
  - How detour suggestions are derived from project location and timing (the same way the use case describes).

## 5. User experience

### 5.1 Entry points & first-time user flow

- Planner logs in, accesses the dashboard, and uploads a schedule or builds a project manually.

### 5.2 Core experience

- **Stitching schedule to story**: Each project node links from the schedule viewer to the map and the brief, enabling a single workflow from upload to export.
  - Keeps planners focused by surfacing confirmation of estimated congestion windows before generating notices.

### 5.3 Advanced features & edge cases

- Allow planners to override AI-generated notice text before publishing.
- Support manual detour suggestions when heuristics are insufficient.
- Handle overlapping projects by merging affected segments while noting compounded congestion.

### 5.4 UI/UX highlights

- Map with time slider to scrub through congestion windows.
- Brief preview pane that updates as project details change.
- Notification banner reminding users to review AI-written public notice drafts.

### 5.5 Workflow summary

- Plan upload / project entry.
- Traffic-impact estimation.
- Interactive map highlighting each segment.
- AI-generated brief and public notice.
- Planner review/export for stakeholders.

## 6. Narrative

DOT planners upload maintenance timelines, the system estimates the traffic ripple effects, and communications teams receive a ready-to-edit one-page brief plus a map-driven summary. Managers stay informed via approvals, and stakeholders get faster, clearer notice drafts—reducing drafting time and improving consistency.

## 7. Success metrics

### 7.1 User-centric metrics

- Average time to publish an impact brief (goal: < 30 minutes).
- Ratio of briefs requiring manual rewriting (goal: < 25%).
- Planner satisfaction score for map and brief workflow.

### 7.2 Business metrics

- Number of maintenance projects processed per month.
- Reduction in communication lead time compared to previous manual process.

### 7.3 Technical metrics

- Brief generator uptime (target 99.5%).
- Map rendering latency (goal: < 2 seconds per view change).

### 7.4 Success metrics

- Accurate and readable impact briefs” (e.g., communications QA score ≥ 90%).
- Clear visualization of affected segments” (e.g., planner satisfaction with the map view or visualization accuracy ≥ 95%).
- Reduced manual drafting time” (e.g., target 50% faster brief creation compared to today).
- Keep the existing goals (time to publish, ratio of rewrites, uptime) so the full picture is preserved.

## 8. Technical considerations

### 8.1 Integration points

- CSV uploads and manual input surfaces for project data.
- GIS map service (e.g., ArcGIS tile service or similar) for segment rendering.
- AI summarization service (Azure OpenAI or comparable) for public notice drafting.
- Azure Maps services for interactive map rendering, geocoding, routing, and traffic overlays to keep map data synchronized with project timelines.
- CSV uploads and manual input surfaces for project data.
- GIS map service (e.g., ArcGIS tile service or similar) for segment rendering.
- AI summarization service (Azure OpenAI or comparable) for public notice drafting.

### 8.2 Data storage & privacy

- Project metadata stored per district; access controlled by role-based permissions.
- Public notice drafts retained for audit trail yet editable prior to publication.

### 8.3 Scalability & performance

- Support concurrent briefs (batch processing) for large scheduled deployments.
- Cache map tiles and precompute heuristics for long-running corridors.

### 8.4 Potential challenges

- Ensuring AI-generated notices align with brand tone and legal constraints.
- Visualizing overlapping projects without confusing stakeholders.
- Coordinating uploads across districts with different approval processes.

## 8.5 AI specific technical considerations

- Deterministic heuristics + AI summarizer: Combine lane-impact heuristics with the Azure OpenAI summarization endpoint (or equivalent) to translate structured congestion data into readable, brand-tone public notices and impact briefs.
- Detour generator tooling: Surface detour options by querying routing services (Azure Maps or similar) using the project location/timing profile, then feed those structured recommendations into the AI brief so planners can see “where” and “why” each diversion is suggested.
- Validation & guardrails: Automatically run consistency checks (e.g., sanity-check congestion windows vs. schedule ranges, flagging deviations) before the AI output reaches the editor, and log scores/diagnostics so communications staff can audit why the model included or omitted specific detours.
- Traceability & tooling integration: Retain diagnostic metadata (heuristic inputs, summarizer prompts, Azure OpenAI request IDs) for every generated notice so reviewers can trace statements back to the source data if legal or stakeholder questions arise.

## 9. Milestones & sequencing

### 9.1 Project estimate

- Size: Medium (4–6 sprints)

### 9.2 Team size & composition

- Team size: 5 (5 FSD)

### 9.3 Suggested phases

- **Phase 1**: Schedule ingestion + estimation engine (2 sprints)
  - Key deliverables: CSV/manual entry flows, heuristic estimator, brief preview placeholders.
- **Phase 2**: Map visualization + AI brief generation (2 sprints)
  - Key deliverables: Interactive map, AI notice draft integration, brief export, role-based gating.
- **Phase 3**: Admin tooling + polish (1–2 sprints)
  - Key deliverables: Metadata admin page, approval hooks, performance tuning, documentation.

## 10. User stories

### 10.1 Upload schedule and estimate impacts

- **ID**: GH-001
- **Description**: As a DOT planner, I want to upload a schedule or input a project so the system can record metadata and estimate congestion windows.
- **Acceptance criteria**:
  - Upload flow accepts CSV with date range, location, and contact person.
  - Manual form allows entering the same fields when CSV is unavailable.
  - Estimator runs automatically upon save and surfaces a summary of predicted congestion windows.

### 10.2 Visualize affected segments and brief

- **ID**: GH-002
- **Description**: As a planner, I want to see the impacted segments on an interactive map and preview the one-page brief so I can confirm accuracy before sharing.
- **Acceptance criteria**:
  - Map highlights segments by project, with timeline slider to inspect dates.
  - Brief preview shows congestion windows, suggested detours, and AI-generated public notice text.
  - Changes to schedule (e.g., dates) trigger updates to both map and brief.

### 10.3 Review and publish public notice draft

- **ID**: GH-003
- **Description**: As communications staff, I want to edit the AI-generated public notice and export the brief so I can deliver a vendor-ready message.
- **Acceptance criteria**:
  - Editor exposes notice for manual edits with save/revert controls.
  - Exportable brief includes edited notice plus congestion/detour summaries.
  - Audit trail notes who approved or modified the notice.
