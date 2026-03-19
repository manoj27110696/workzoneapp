# Business Requirements Document (BRD)

**Project:** Roadwork Impact Planner
**Version:** 1.0
**Date:** March 18, 2026
**Status:** Draft

---

## 1. Executive Summary

The Roadwork Impact Planner is a web-based tool designed for Department of Transportation (DOT) personnel to manage planned maintenance schedules and automatically produce stakeholder impact briefs. The system ingests project schedule data, visualizes road segment impacts on an interactive map, and leverages AI-driven summarization to generate one-page stakeholder briefs — reducing manual drafting effort and improving communication accuracy.

---

## 2. Business Problem

DOT planners currently spend significant time manually drafting impact briefs and public notices for roadwork projects. There is no centralized tool to:
- Ingest and manage project schedules
- Visualize affected road segments
- Automatically estimate traffic impacts
- Generate public-facing communication documents

This results in inconsistent outputs, high manual effort, and delayed stakeholder communication.

---

## 3. Objectives

| # | Objective |
|---|-----------|
| O-1 | Provide a centralized tool for DOT planners to input and manage roadwork project schedules |
| O-2 | Automate traffic impact estimation using heuristics and AI |
| O-3 | Visualize affected road segments on an interactive map |
| O-4 | Auto-generate one-page impact briefs and draft public notices |
| O-5 | Reduce manual drafting time for planners and communications staff |

---

## 4. Stakeholders

| Role | Responsibility |
|------|---------------|
| DOT Planner | Primary user; inputs project data, reviews and exports AI-generated outputs |
| Communications Staff | Reviews and distributes public notices and impact briefs |
| District Manager | Reviews impact summaries for decision-making |
| System Administrator | Manages project metadata via admin controls |

---

## 5. Functional Requirements

### 5.1 Data Input

| ID | Requirement | Priority |
|----|-------------|----------|
| FR-1.1 | The system shall allow users to upload project schedule data via a CSV file | Must Have |
| FR-1.2 | The system shall allow users to manually enter project details through a form interface | Must Have |
| FR-1.3 | The system shall validate uploaded CSV data for format and completeness | Must Have |

### 5.2 Traffic Impact Estimation

| ID | Requirement | Priority |
|----|-------------|----------|
| FR-2.1 | The system shall include a traffic-impact estimator using heuristics based on project location, duration, and scope | Must Have |
| FR-2.2 | The system shall use an AI summarizer to interpret and present estimated traffic impacts | Must Have |
| FR-2.3 | The system shall predict congestion windows based on project schedule and road type | Must Have |

### 5.3 Interactive Mapping

| ID | Requirement | Priority |
|----|-------------|----------|
| FR-3.1 | The system shall display an interactive map highlighting affected road segments | Must Have |
| FR-3.2 | The map shall allow users to visually inspect the geographic scope of each project | Must Have |
| FR-3.3 | The map shall update dynamically when project data is changed | Should Have |

### 5.4 Brief Generation

| ID | Requirement | Priority |
|----|-------------|----------|
| FR-4.1 | The system shall auto-generate a one-page stakeholder impact brief per project | Must Have |
| FR-4.2 | The impact brief shall include predicted congestion windows | Must Have |
| FR-4.3 | The impact brief shall include suggested detour routes | Must Have |
| FR-4.4 | The impact brief shall include a draft public notice | Must Have |
| FR-4.5 | The system shall allow planners to review and export the generated brief | Must Have |

### 5.5 Administrative Controls

| ID | Requirement | Priority |
|----|-------------|----------|
| FR-5.1 | The system shall provide an admin page for editing project metadata | Must Have |
| FR-5.2 | Admin access shall be restricted to authorized users | Must Have |

---

## 6. AI Capabilities

| ID | Capability | Description |
|----|------------|-------------|
| AI-1 | Impact Summarization | Summarize traffic and community impacts in plain language |
| AI-2 | Public Notice Drafting | Generate a draft public-facing notice based on project data |
| AI-3 | Detour Suggestion | Suggest viable detour routes based on project location and duration |

---

## 7. Non-Functional Requirements

| ID | Requirement |
|----|-------------|
| NFR-1 | The system shall be accessible via modern web browsers |
| NFR-2 | AI-generated content shall be clearly labeled as AI-drafted and subject to human review |
| NFR-3 | The system shall support role-based access control |
| NFR-4 | Exported documents shall be in a portable format (PDF or Word) |

---

## 8. System Workflow

```
1. DOT Planner uploads CSV or manually enters project details
         ↓
2. System estimates traffic impact (heuristics + AI)
         ↓
3. Interactive map displays affected road segments
         ↓
4. AI generates one-page impact brief + draft public notice
         ↓
5. DOT Planner reviews outputs
         ↓
6. Planner exports and distributes to stakeholders
```

---

## 9. Success Criteria

| # | Criteria | Measurement |
|---|----------|-------------|
| SC-1 | Impact briefs are accurate and readable | Stakeholder feedback / review cycle reduction |
| SC-2 | Road segment visualization is clear and interactive | User acceptance testing |
| SC-3 | Manual drafting time is measurably reduced | Time-tracking comparison before/after deployment |

---

## 10. Out of Scope

- Real-time traffic data integration
- Mobile native applications
- Specific mandatory mapping technology (selection deferred to development team)
- Exact CSV column schema definition (to be determined during design phase)

---

## 11. Open Items

| # | Item | Owner |
|---|------|-------|
| OI-1 | Define required CSV column schema | DOT Planner / BA |
| OI-2 | Select mapping technology (e.g., Leaflet, OpenLayers) | Development Team |
| OI-3 | Define AI model/provider for summarization and notice generation | Technical Architect |
| OI-4 | Define export format requirements (PDF, DOCX, etc.) | Communications Staff |

---

*Document prepared for internal planning purposes. All open items must be resolved prior to design phase completion.*
