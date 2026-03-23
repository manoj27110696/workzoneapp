# GitHub Issues for Roadwork Impact Planner

---

## Schedule Ingestion

### Implement CSV Upload for Project Schedules

**Description:**

- Accept CSV uploads for project metadata and timelines
- Validate required fields and date ranges
- Persist metadata for later editing
- Acceptance Criteria: Upload flow accepts CSV with date range, location, and contact person

---

### Manual Project Entry Form

**Description:**

- Allow manual entry of project metadata and timelines
- Validate required fields and date ranges
- Persist metadata for later editing
- Acceptance Criteria: Manual form allows entering the same fields as CSV

---

## Traffic Impact Estimator

### Build Traffic Impact Estimator (Heuristics + AI)

**Description:**

- Apply heuristics (lanes, duration, location) to estimate congestion
- Integrate AI summarization for impact windows
- Track detour options and flag high-impact windows
- Acceptance Criteria: Estimator runs automatically and surfaces summary

---

## Interactive Map & Visualization

### Interactive Map: Highlight Affected Segments

**Description:**

- Highlight affected segments by project and date range
- Use Azure Maps tile rendering and Data Service layers
- Allow layer filters by district, project type, and timing
- Overlay Azure Maps traffic/routing for detour context

---

### Map Timeline Slider

**Description:**

- Add a time slider to scrub through congestion windows
- Update map highlights as the slider moves

---

## One-Page Impact Brief Generator

### Generate One-Page Impact Brief

**Description:**

- Compile congestion windows, detour recommendations, and AI-generated public notice
- Export as PDF/Word
- Allow communications staff to edit notice before finalizing

---

## Admin Metadata Management

### Admin Page for Project Metadata

**Description:**

- Edit project metadata, update statuses, manage district assignments
- Role-based access for planners, communications, and managers

---

## AI-Supported Capabilities

### Integrate AI Summarization for Notices

**Description:**

- Use Azure OpenAI (or equivalent) to generate public notice drafts
- Allow manual override and editing
- Store diagnostic metadata for traceability

---

### Detour Suggestion Generator

**Description:**

- Use Azure Maps routing to suggest detours based on project location/timing
- Feed detour suggestions into AI brief

---

## User Experience & Workflow

### Dashboard Entry Point

**Description:**

- Planner logs in, accesses dashboard, uploads schedule or builds project manually

---

### Brief Preview Pane

**Description:**

- Show live preview of impact brief as project details change

---

### Notification Banner for AI Notice Review

**Description:**

- Remind users to review AI-generated public notice drafts before publishing

---

## Technical/DevOps

### Set Up CI/CD Pipeline

**Description:**

- Automate build, test, and deploy for frontend and backend
- Use GitHub Actions or Azure DevOps

---

### Implement Role-Based Access Control

**Description:**

- Restrict access to features based on user role (planner, communications, manager)

---

### Add Metrics & Monitoring

**Description:**

- Track QA score, planner satisfaction, and time to export
- Alert if manual rewrite ratio exceeds 25%

---

*You can copy-paste these into GitHub's issue importer or create them manually. For further breakdowns or CSV format, let me know!*
