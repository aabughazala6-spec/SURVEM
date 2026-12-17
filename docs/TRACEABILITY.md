# SURVEM Traceability (Baseline 8.1–8.2)

Updated 2026-12-17 with owner-supplied FS titles (Baseline v3.4 §8.1).
Controlling docs: Functional Spec v2.4, Engineering Baseline v3.4,
Development Cycle v1.3. Sub-IDs (FS-xx-C) pending owner adding the
three controlled docs to `docs/controlled/`.

Rules: every mapping below is **proposed, owner to confirm**.
planned / implemented / tested / accepted tracked separately.
Every accepted cell = **not accepted** (no owner-signed evidence file
exists; ACCEPTANCE-PS-*.md are agent reports, not signatures).

| FS | Title | Proposed mapping (PS / migrations / tests) | Planned | Implemented | Tested | Accepted |
|---|---|---|---|---|---|---|
| FS-01 | Product Identity & Mission | README, PS-01 | proposed | partial — identity doc not evidenced | not evidenced | not accepted |
| FS-02 | Product Principles | README, PS-01..21 | proposed | partial | not evidenced | not accepted |
| FS-03 | Global Application Shell | PS-11, PS-18; app/, AppHeader | proposed | yes | yes — component tests | not accepted |
| FS-04 | Project Management | PS-01; 0001/0003 | proposed | yes | yes — ACCEPTANCE-PS-01 | not accepted |
| FS-05 | Operations & Task Management | PS-18; 0011 | proposed | yes | yes — run 11 | not accepted |
| FS-06 | Dataset Management: Multi-Dataset Support | PS-01, PS-02; 0001 | proposed | yes — 4-value enum D-02 | yes — versioning tests | not accepted |
| FS-07 | Field/Mobile Experience | PS-18; 0011 | proposed | yes | yes — run 11 | not accepted |
| FS-08 | Office/Engineering Workspace | PS-03..PS-17 | proposed | yes | yes — panel tests | not accepted |
| FS-09 | Engineering Data Engine | PS-02, PS-04..06 | proposed | yes | yes | not accepted |
| FS-10 | Point & Observation Management | PS-02; 0001 | proposed | yes | yes — ACCEPTANCE-PS-02 | not accepted |
| FS-11 | Import & Guided Data Intake | PS-03; 0004, 0015 | proposed | yes | yes — benchmark | not accepted |
| FS-12 | COGO & Geometry Engine | PS-04 | proposed | yes | yes — benchmark | not accepted |
| FS-13 | CRS & Coordinate Intelligence | PS-09 | proposed | partial — Red Belt only, Purple/Blue missing, Egypt 1907 unvalidated D-99 | partial | not accepted |
| FS-14 | Traverse Engine | PS-05; 0004, 0016 | proposed | yes — Compass + LSQ | yes | not accepted |
| FS-15 | Leveling Engine | PS-12; 0005 | proposed | yes | yes — run 5 | not accepted |
| FS-16 | Control & Network Engine | PS-05/PS-12 partial | proposed | partial — no dedicated spec evidenced | partial | not accepted |
| FS-17 | Stakeout & As-Built Engine | PS-15; 0008 | proposed | yes | yes — run 8 | not accepted |
| FS-18 | Mapping/GIS Engine | PS-08, PS-19 | proposed | yes — Esri key pending owner | yes | not accepted |
| FS-19 | Terrain/Surface Engine | PS-16; 0009 | proposed | yes | yes — run 9 | not accepted |
| FS-20 | Volume/Earthwork Engine | PS-17; 0010 | proposed | yes | yes — run 10 | not accepted |
| FS-21 | Drone/Photogrammetry/LiDAR/Point Cloud (EXCLUDED from Beta) | PS-20; 0012 | proposed | yes — built 2026-12-14 decision, not recorded vs v3.4; task 4 draft | yes — run 12 | not accepted |
| FS-22 | QA/QC Engine | PS-06; 0004 | proposed | yes — 14 checks | yes | not accepted |
| FS-23 | Review & Approval | PS-14; 0007 | proposed | yes | yes — run 7; task 8 proofs pending | not accepted |
| FS-24 | Reports & Deliverables | PS-13; 0006 | proposed | yes — 9 types | yes — run 6 | not accepted |
| FS-25 | Export & Interoperability | PS-07; 0004, 0015 | proposed | yes | yes | not accepted |
| FS-26 | AI Assistant & Data Intelligence | PS-21; 0013 not applied | proposed | partial — deterministic only, cloud undeployed | partial | not accepted |
| FS-27 | Collaboration & Team Workflow | PS-14, PS-18, 0014 | proposed | yes | yes | not accepted |
| FS-28 | Users, Roles & Permissions | PS-01; 0001, 0014, 0017 draft | proposed | yes — 3 roles, task 7 ADR pending | yes — RLS tests | not accepted |
| FS-29 | Cloud, Organization & SaaS Functions | PS-10; 0001-0017 | proposed | partial — org/billing not evidenced | partial — runs 3-12 | not accepted |
| FS-30 | Settings & Administration | PS-11, members | proposed | partial | partial | not accepted |
| FS-31 | Localization | PS-11 | proposed | yes — Arabic RTL | yes — i18n tests | not accepted |
| FS-32 | Security & Trust Requirements | PS-10, 0017 draft, CSP | proposed | partial | partial — 0017 not live-tested | not accepted |
| FS-33 | Performance & Reliability Expectations | benchmark docs | proposed | partial — sync bench over bar declared | partial | not accepted |
| FS-34 | End-to-End User Journeys | e2e/ specs | proposed | partial | partial | not accepted |
| FS-35 | Core Navigation Map | PS-18, dashboard | proposed | yes | yes | not accepted |
| FS-36 | Engineering Toolbox: Functional Inventory | PS-04..PS-21 | proposed | yes | yes | not accepted |
| FS-37 | Product Scope Boundaries | Baseline 2.3 | proposed | partial | not evidenced | not accepted |
| FS-38 | Approved Product Definition | — | proposed | not evidenced | not evidenced | not accepted |

## Open for owner
1. Confirm/correct every proposed mapping.
2. Add controlled docs to `docs/controlled/` for FS-xx-C.
3. Sign acceptance to change any "not accepted".
