# Clinician web app: functional completeness audit

**Date:** 2026-12-28 · **Scope:** `apps/web` and the API routes it depends on · **Commit audited:** `30d2a0e` · **Environment checked live:** cope.acumenus.net (database `copedemo`)

This is a checklist of what is broken, misleading, incomplete or missing in the clinician web app. It does not cover visual design, the mobile apps, accessibility, performance or load.

## How the audit was done

1. **Route cross-reference.** Every API call in `apps/web/src` was matched against every route registered in `apps/api/src/routes`. The API registers about 160 routes; the web app calls about 60 of them.
2. **Live crawl.** Every page was loaded on production, signed in through each of the two demo buttons on the login page. Failed API calls and page errors were recorded. Only read requests were made; no button that changes data was clicked.
3. **Code review.** Four reviewers each read one slice of the web app in full, together with the API handlers it calls: the patient chart; admin and sign-in; dashboard, patients, alerts and shell; messages, trends, reports and cohort.
4. **Verification.** The most serious claims were re-checked by the lead against the code, the production database (read-only) and the API log.

## How to read an item

Each item carries a severity and an evidence label.

| Severity | Meaning |
|---|---|
| **Blocker** | A feature is unusable, or shows something clinically misleading |
| **Major** | A workflow is incomplete, wrong in common cases, or fails silently |
| **Minor** | Wrong in edge cases, or a small gap |

| Evidence | Meaning |
|---|---|
| **Live** | Observed on production, in the production database, or in the API log |
| **Code** | Read on both the web and the API side; not executed |
| **Likely** | Follows from the code but depends on runtime behaviour that was not executed |

File references are relative to the repository root. `web/` means `apps/web/src/`, `api/` means `apps/api/src/`, `mig/` means `packages/db/migrations/`.

## Summary

| Area | Blocker | Major | Minor | Missing capabilities |
|---|---|---|---|---|
| A. Sign-in, session and roles | 2 | 12 | 5 | 4 |
| B. Admin panel | 2 | 7 | 7 | 6 |
| C. Dashboard | 0 | 4 | 2 | 3 |
| D. Patient list and invites | 0 | 3 | 5 | 3 |
| E. Alerts | 1 | 6 | 2 | 5 |
| F. Patient chart | 4 | 9 | 6 | 12 |
| G. Messages | 0 | 4 | 5 | 5 |
| H. Trends | 1 | 4 | 3 | 4 |
| I. Reports | 2 | 3 | 5 | 5 |
| J. Cohort builder | 2 | 4 | 5 | 5 |
| K. Shell, search and notes | 0 | 4 | 4 | 2 |
| L. Cross-cutting and data integrity | 1 | 6 | 2 | 0 |
| **Total** | **15** | **66** | **51** | **54** |

### The fifteen blockers

1. `A-01` Administrators who sign in with a password cannot use any admin function.
2. `A-02` Administrators who turn on MFA lose the Admin Panel altogether.
3. `B-01` The Admin Panel fails to load for every demo administrator (same cause as A-01).
4. `B-02` Staff cannot be added: there is no screen, and the API route behind it cannot succeed.
5. `E-01` An escalated alert has no recipient view, no notification and no further actions.
6. `F-01` Saving a patient's status or risk level corrupts the open chart and crashes the Overview tab.
7. `F-02` An acknowledged alert can never be resolved from the chart.
8. `F-03` "Escalate Alert" on the chart does not escalate an alert; it silently sets the patient to Crisis.
9. `F-04` Mood Trends claims 90 days but only ever receives 30.
10. `H-01` The Trends page gets a server error on every load, hiding three panels.
11. `I-01` Population Summary and Handover reports always fail.
12. `I-02` The Individual Patient report queries tables and columns that do not exist; no report has ever been generated.
13. `J-01` Cohort Builder is refused by the API for every demo administrator (same cause as A-01).
14. `J-02` Cohort results probably crash the app on the first successful search.
15. `L-01` 147 of 156 active patients are in Crisis status, and nothing ever returns a patient from Crisis.

### One root cause behind four blockers

`A-01`, `B-01` and `J-01` share one defect, and `A-02` is the same field going wrong on the MFA path. Password and MFA sign-in write `role: 'clinician'` into the token whatever the person's real role, while the web app decides what to show from the real role in the response body. Fixing the token role (already authorised, plan item `P0-W1-03`) clears all four.

---

## A. Sign-in, session and roles

- [x] `A-01` **Blocker · Live** — Password sign-in signs every token as `clinician`. A real administrator sees the Admin Panel and Cohort Builder links, then every call behind them returns 403. `api/routes/auth.ts:198-203` (token) vs `:229` (response body); gate at `api/plugins/auth.ts:81-96`. Seen live: `403 GET /admin/stats`, "Role 'clinician' is not permitted".
- [x] `A-02` **Blocker · Code** — MFA sign-in returns `role: 'clinician'` in both token and body, so an administrator with MFA gets no Admin link and "Access Denied" on `/admin`. `api/routes/auth.ts:703-714, 734`; `web/pages/MfaPage.tsx:64-72`.
- [ ] `A-03` **Major · Code** — Token refresh copies the wrong role forward, so the lock-out never corrects itself. `api/services/refresh-tokens.ts:86-91`, `api/routes/auth.ts:864`.
- [ ] `A-04` **Major · Code** — The API client does nothing on a 401. Refresh is one timer in the shell that is not rescheduled after a network error. After laptop sleep or one failed refresh, every panel shows load errors while the user still appears signed in. `web/services/api.ts:42-49`, `web/components/AppShell.tsx:147-176`.
- [ ] `A-05` **Major · Code** — "Remember me" does not survive more than about 15 minutes away: a stored session is discarded when the access token has expired, although a 7-day refresh token sits beside it. `web/stores/auth.ts:209-216`.
- [ ] `A-06` **Major · Likely** — Two tabs on one remembered session each run their own refresh; the second presents an already-rotated token, which the API treats as theft and signs both out. `web/stores/auth.ts:147-159`, `api/services/refresh-tokens.ts:79-83`.
- [ ] `A-07` **Major · Code** — Sign Out clears the browser only. `POST /auth/logout` exists and is never called, so the refresh token stays valid for 7 days and no logout is audited. `web/components/AppShell.tsx:317`, `api/routes/auth.ts:878-888`.
- [ ] `A-08` **Major · Code** — There is no idle or session timeout. `clinicians.session_timeout_min` exists in the schema and nothing reads it.
- [ ] `A-09` **Major · Live** — MFA cannot be enrolled from the web. The enrol and activate routes exist (`api/routes/auth.ts:756-820`) and no screen calls them. The login page says "HIPAA · MFA Required" (`web/pages/LoginPage.tsx:420-424`). In production, 0 of 10 clinician accounts have MFA.
- [ ] `A-10` **Major · Code** — There is no forgotten-password or reset flow, on the login page or for an administrator. A demo registrant whose credentials email fails is locked out for good: the failure is swallowed (`api/routes/auth.ts:385-393`) and registering again does nothing (`:331-334`).
- [ ] `A-11` **Major · Code** — There is no profile page and no voluntary password change. `/auth/change-password` is reachable only from the forced modal.
- [ ] `A-12` **Major · Code** — The forced password change is skipped for MFA users (`web/pages/MfaPage.tsx:15-21, 64-72`) and is enforced only in the browser: the flag is not in the token and no API route checks it.
- [ ] `A-13` **Major · Code** — A failed single sign-on returns to a blank login page. The API redirects to `/login?oidc_error=…` (`api/routes/auth-oidc.ts:99, 147, 152, 183`); the login page never reads it.
- [ ] `A-14` **Major · Live** — The login page ships two demo buttons with their passwords in the bundle, and both accounts are organisation administrators in the database (`dr.kim@copedemo.com` and `admin`). The second signs in with the password `admin` on production. `web/pages/LoginPage.tsx:389-413`. Decide whether public demo access should be an administrator, and whether the `admin` account should exist outside development.
- [ ] `A-15` **Minor · Code** — "Remember me" is ignored on the MFA path (`web/pages/MfaPage.tsx:70`).
- [ ] `A-16` **Minor · Code** — Registration collects a phone number that the API validates and then discards (`web/pages/RegisterPage.tsx:75-80`, `api/routes/auth.ts:351-367`).
- [ ] `A-17` **Minor · Code** — A patient who signs in on the web sees "Unexpected response from server" (`web/pages/LoginPage.tsx:147, 164`).
- [ ] `A-18` **Minor · Code** — The web hard-codes a 900-second token life in four places; the server value is configurable.
- [ ] `A-19` **Minor · Code** — The API client parses JSON before checking the status, so a proxy error page or an empty 204 surfaces as a parse error (`web/services/api.ts:40`).

**Missing altogether**
- [ ] `A-M1` MFA enrolment, reset and recovery codes.
- [ ] `A-M2` Forgotten-password and administrator-initiated reset.
- [ ] `A-M3` Own profile, own password change, own notification preferences.
- [ ] `A-M4` Idle timeout, cross-tab session sync, recovery after a 401.

## B. Admin panel

- [x] `B-01` **Blocker · Live** — The panel shows "Failed to load dashboard data" and every tab that calls the API fails, for both demo administrators. Cause: `A-01`.
- [x] `B-02` **Blocker · Code** — No way to add staff. The Users tab has no create or invite control. `POST /admin/users` accepts only the roles `clinician` and `admin` (`api/routes/admin/index.ts:38`), but the database allows psychiatrist, psychologist, gp, care_coordinator, nurse, researcher and admin (`mig/001_initial.sql:47-50`). The default role would violate the constraint; `admin` would create an account with no password that can never sign in.
- [ ] `B-03` **Major · Code** — A role cannot be changed. The edit form has no role field, and the update schema has the same wrong role list (`api/routes/admin/index.ts:46`).
- [ ] `B-04` **Major · Code** — The Roles & RBAC tab shows a permission model that does not exist: roles `system` and `readonly` that nobody can hold, real roles missing, permission names nothing enforces, and a "HIPAA §164.312(a)(1) compliant" header. `web/pages/AdminPage.tsx:118-125, 806`.
- [ ] `B-05` **Major · Code** — The audit log shows every event as "Success". The badge keys on an action value the database forbids, and the API does not return the outcome. `web/pages/AdminPage.tsx:273-277`, `api/routes/admin/index.ts:360-371`.
- [ ] `B-06` **Major · Live** — Failed sign-ins never appear in the audit log or the "Audit Errors (24h)" tile. They are stored with no organisation, and the queries filter by organisation. Production holds 8 such rows. `api/routes/auth.ts:142`, `api/routes/admin/index.ts:106, 374`.
- [ ] `B-07` **Major · Likely** — The "PHI access" count is always about zero: it counts resource names that the audit hook never writes (`api/routes/admin/index.ts:103` vs `api/plugins/audit.ts:62-65`).
- [ ] `B-08` **Major · Code** — The OMOP tab swallows every error: "Run OMOP Export" and "Confirm Reset" can fail with no feedback (`web/pages/AdminPage.tsx:1452-1454, 1466-1468, 1509-1511, 1524-1526`).
- [ ] `B-09` **Major · Likely** — OMOP exports are not limited to the administrator's organisation (`api/routes/research/index.ts:566-569, 683-693`).
- [ ] `B-10` **Minor · Code** — Audit log filters offer the action only, though the API supports actor, patient, date and resource. The header states "immutable, 6-year retention, AES-256 encrypted" as fact. CSV export stops at 10,000 rows without saying so.
- [ ] `B-11` **Minor · Code** — Patient actions in the audit log are attributed to "system".
- [ ] `B-12` **Minor · Code** — The FHIR Endpoints tab is a static placeholder; nothing can be configured.
- [ ] `B-13` **Minor · Code** — The Security tab is static text; nothing is read from or written to the server.
- [ ] `B-14` **Minor · Code** — The OMOP schedule label ("02:00 EST") is hard-coded and an hour off in summer; the concept map shown is a hand copy that repeats concept ids.
- [ ] `B-15` **Minor · Likely** — OMOP download links in the history expire after 48 hours and are still shown.
- [ ] `B-16` **Minor · Code** — Clearing a user's title or NPI stores an empty string; a failed user list shows an empty table with pagination under the error; the palette picker exists only here and is saved per browser.

**Missing altogether**
- [ ] `B-M1` Staff lifecycle: create, invite, role change, password reset, resend credentials, MFA reset. Only deactivate works, and it does not end a live session.
- [ ] `B-M2` Care-team assignment from the panel.
- [ ] `B-M3` Organisation settings: name, time zone, session timeout, MFA policy.
- [ ] `B-M4` Alert threshold configuration.
- [ ] `B-M5` Patient invite oversight across the organisation.
- [ ] `B-M6` Audit detail view (changed values, failure reason) and roster export.

## C. Dashboard

- [ ] `C-01` **Major · Live** — Two patient totals on one screen: the header says 146, the tiles say 156. The header reads last night's snapshot for the clinician's own care team; the tiles read the live caseload. `web/components/AppShell.tsx:205`, `web/pages/DashboardPage.tsx:667`, `api/routes/clinicians/index.ts:129-145, 216-222`.
- [ ] `C-02` **Major · Code** — "Avg Mood · Today's caseload" is a 7-day mean from last night. Its own drill-down shows a different, today-only number. `web/pages/DashboardPage.tsx:641, 681`.
- [ ] `C-03` **Major · Code** — "Check-In Activity" never reports more than "8 logged": the list is cut to 8 before it is counted, and the 8 are not the most recent (`web/pages/DashboardPage.tsx:553, 560`).
- [ ] `C-04` **Major · Code** — The mood grid colours a patient who has not checked in by their risk level, while the legend explains colours only as mood scores (`web/pages/DashboardPage.tsx:355-357, 374-386`).
- [ ] `C-05` **Minor · Code** — Check-In Rate is always styled as "safe", even at 0%.
- [ ] `C-06` **Minor · Code** — The engagement card shows "unavailable" with no retry, and is an organisation-wide figure on a personal dashboard.

**Missing altogether**
- [ ] `C-M1` A work queue: follow-ups due, overdue assessments, patients silent for N days.
- [ ] `C-M2` Today's appointments. The `appointments` table holds 3,384 rows in production and has no API route and no screen.
- [ ] `C-M3` A "last updated" indicator; a patient check-in does not refresh the dashboard.

## D. Patient list and invites

- [ ] `D-01` **Major · Code** — The worst-alert badge is wrong. The view takes the alphabetical maximum of the severity text, so `warning` outranks `critical`; a patient with one critical and one warning alert gets an amber badge. `mig/001_initial.sql:953-957`, `web/pages/PatientsPage.tsx:151-158`.
- [ ] `D-02` **Major · Likely** — Streak and last check-in are not maintained by the API for real patients; only the demo seeders and the simulator set them. The "Streak 7d+" filter and the streak sort depend on them.
- [ ] `D-03` **Major · Code** — Topbar search fails on a full name: "Jane Doe" matches neither first name, last name nor MRN (`web/pages/PatientsPage.tsx:327-333`).
- [ ] `D-04` **Minor · Likely** — The Alerts column probably shows a "0" badge instead of a dash, because the count arrives as text and is compared with the number zero.
- [ ] `D-05` **Minor · Code** — "High risk (N)" counts high only; its filter selects high and critical.
- [ ] `D-06` **Minor · Code** — A pending invite's expiry always reads "just now". Resend and cancel failures are swallowed, cancel has no confirmation, and an invite sent from the sidebar does not refresh the list.
- [ ] `D-07` **Minor · Code** — Sorting by last check-in uses today's submission time only. Column headers cannot reverse direction. Filter, sort and search reset on returning from a chart.
- [ ] `D-08` **Minor · Code** — The drill-down CSV is malformed: unquoted "Last, First" names produce three columns under two headers, with no MRN.

**Missing altogether**
- [ ] `D-M1` Filters for status (inactive, discharged), assigned clinician and diagnosis; saved views.
- [ ] `D-M2` Caseload export and print.
- [ ] `D-M3` Editing a patient's demographics. The API accepts name and MRN changes; no screen offers them.

## E. Alerts

- [x] `E-01` **Blocker · Code** — Escalation is a dead end. Once escalated, an alert shows no actions. The recipient gets no notification and has no "escalated to me" view. The API does not check that the recipient is on the care team or in the organisation. `web/pages/AlertsPage.tsx:61, 174-204`, `api/routes/alerts/index.ts:353, 370-377`.
- [ ] `E-02` **Major · Code** — Resolve is one click with no note, and is stored as an automatic resolution. There is no record of who resolved an alert or why. Acknowledge accepts a note that no screen offers. `api/routes/alerts/index.ts:321-329`.
- [ ] `E-03` **Major · Code** — The alert's body and rule context are returned by the API and never shown; the card has title, patient, rule key and age only (`web/pages/AlertsPage.tsx:149-170`).
- [ ] `E-04` **Major · Code** — Live alert events go to everyone in the organisation, including the alert title, with no care-team filter (`api/plugins/websocket.ts:63-71, 136-144`). A clinician on the Alerts page is notified about patients who are not theirs, with no name or link.
- [ ] `E-05` **Major · Code** — Outside the Alerts page a new critical alert only changes the badge number: no toast, no sound, no desktop notification.
- [ ] `E-06` **Major · Code** — No catch-up after the live connection drops. Alerts raised while offline appear only after a manual refresh. A colleague's acknowledgement never updates other open lists, because that event is never published. `web/hooks/useAlertSocket.ts:53-57`.
- [ ] `E-07` **Major · Code** — An administrator's alert list has no organisation filter, while the actions require the alert to be in the administrator's organisation; cross-organisation alerts are listed and then fail with "Action unconfirmed". Production has two organisations. `api/routes/alerts/index.ts:64-76` vs `:279, 327, 376`.
- [ ] `E-08` **Minor · Code** — Filter chips are ambiguous, and no chip reaches the `acknowledged` or `escalated` state.
- [ ] `E-09` **Minor · Code** — The dashboard and the Alerts page each open a second live connection alongside the shell's.

**Missing altogether**
- [ ] `E-M1` Bulk acknowledge and resolve. Production has 273 unacknowledged alerts, shown 20 to a page.
- [ ] `E-M2` Snooze or remind-later.
- [ ] `E-M3` Filter by patient, rule or type; group by patient; sort control.
- [ ] `E-M4` Alert history: who acknowledged or resolved, when, with what note.
- [ ] `E-M5` An "escalated to me" inbox with acceptance.

## F. Patient chart

- [x] `F-01` **Blocker · Code** — Saving status or risk level corrupts the open chart. The API returns five fields; the page replaces the whole patient with them. The header then shows "MRN undefined" and the Overview tab throws on a missing date of birth. There is no error boundary, so the app goes blank until reload. `web/pages/PatientDetailPage.tsx:2551-2555, 2805-2807`; `api/routes/patients/index.ts:216`.
- [x] `F-02` **Blocker · Code** — An acknowledged alert can never be resolved from the chart: Resolve is drawn only for alerts that are not yet acknowledged (`web/pages/PatientDetailPage.tsx:1124, 1154-1160`). The API allows it.
- [x] `F-03` **Blocker · Code** — The "Escalate Alert" button sets the patient to Crisis in one click, with no confirmation, and swallows any failure. It never calls the escalation route and no alert reaches anyone. `web/pages/PatientDetailPage.tsx:2797-2814`.
- [x] `F-04` **Blocker · Code** — Mood Trends draws a "90-Day Activity Grid" and a "Compare prev. 30 days" option, but the API supplies 30 days. Days 31 to 90 always read "No entry" even when the patient checked in, and the comparison never draws. `web/pages/PatientDetailPage.tsx:627-629`; `mig/001_initial.sql:966-984`.
- [ ] `F-05` **Major · Code** — Every tab swallows fetch errors and shows an "all clear" instead: "No alerts — This patient has no clinical alerts", "No medications on file", "No clinical notes yet", "No shared journal entries". `web/pages/PatientDetailPage.tsx:2430-2486`. For Alerts this is clinically misleading.
- [ ] `F-06` **Major · Live** — An administrator who is not on the patient's care team gets a half-working chart with no explanation: notes read as empty and fail to save silently, AI Insights is refused, and the visit focus returns 404 ("This focus is unavailable to you", with a retry that cannot succeed). Seen live: `404 GET /pre-visit/patient/<id>/takeaway`. `api/routes/clinicians/index.ts:359-367, 400-408`; `api/routes/pre-visit/responses.ts:27-31`.
- [ ] `F-07` **Major · Code** — AI Insights shows a false empty state on any error other than 503 ("Not yet computed", "No AI insights generated yet"). `web/pages/PatientDetailPage.tsx:2496-2499`.
- [ ] `F-08` **Major · Code** — All three "Generate Report" buttons lose the patient: they pass a patient id that the Reports page never reads.
- [ ] `F-09` **Major · Code** — The Medications tab can only view and discontinue. Its empty state says "Add the patient's first medication above" and there is no add form. Discontinue collects no reason and fails silently. "Adherence (x/y days)" counts log rows, not days. `web/pages/PatientDetailPage.tsx:1218-1273, 2537-2543`.
- [ ] `F-10` **Major · Code** — A note that fails to save says nothing. The API rejects notes over 5,000 characters and callers off the care team; the box has no limit or counter (`web/pages/PatientDetailPage.tsx:2527-2529`).
- [ ] `F-11` **Major · Code** — For an administrator, the Journal tab lists every entry, including ones the patient did not share, under a "shared" label with a nonsense date (`api/routes/journal/index.ts:446-451`, `web/pages/PatientDetailPage.tsx:932`).
- [ ] `F-12` **Major · Code** — Administrator branches skip the organisation check. An administrator of one organisation can read, and in one case change, another organisation's patient by id: patient update, mood heat map, assessments, patient alerts and shared journal. `api/routes/patients/index.ts:180-184, 275-293, 398-423`; `api/routes/alerts/index.ts:176-198`. Production has two organisations.
- [ ] `F-13` **Major · Code** — The header alert badge and the tab counts are absent until the Alerts tab is opened, and then count every alert ever raised, in the critical style.
- [ ] `F-14` **Minor · Code** — Assessment chart: the section vanishes when there is no data or the fetch failed; an ASRM cut-off line is drawn with no ASRM data and cannot be turned off; the PHQ-9 cut-offs omit 15; two results on one day overwrite each other; there is no table.
- [ ] `F-15` **Minor · Code** — The Invite Status card can never appear, because the API does not return the field it waits for (`web/pages/PatientDetailPage.tsx:2395`).
- [ ] `F-16` **Minor · Code** — Any failure to load the patient, including a network error, reads "Patient not found or access denied".
- [ ] `F-17` **Minor · Code** — "Generate Insight" promises results in about two minutes, then refreshes once after five seconds and never again. The promised PHQ-9 and GAD-7 sparklines are not implemented.
- [ ] `F-18` **Minor · Code** — A Quick Note saved while the Notes tab is open does not appear until the tab is reopened.
- [ ] `F-19` **Minor · Likely** — Heat-map days are keyed in UTC and may be off by one in the evening, US time.

**Missing altogether**
- [ ] `F-M1` Safety plan. Read, write and history routes exist (`api/routes/safety/index.ts:133-288`); no screen calls them.
- [ ] `F-M2` Diagnoses. Production holds 1,440 diagnosis rows; the chart neither shows nor edits them.
- [ ] `F-M3` Care-team management. Add and remove routes exist; the chart is read-only.
- [ ] `F-M4` Adding and editing medications, and adherence history. The routes exist and are unused.
- [ ] `F-M5` Note lifecycle: edit, delete, sign, co-sign. No routes and no signature columns.
- [ ] `F-M6` Assessment detail: item-level answers (PHQ-9 item 9, C-SSRS), severity band, score table, and the list of requests sent and still pending.
- [ ] `F-M7` Risk review: a "mark risk reviewed" action, and the risk history that the API already returns.
- [ ] `F-M8` Daily check-in detail. Sleep, exercise, anxiety, coping, symptoms and triggers have no clinician route; the chart shows mood only.
- [ ] `F-M9` Appointments for the patient.
- [ ] `F-M10` Consent status. The clinician cannot see whether the patient consented to AI insights or journal sharing; the first sign is a refusal when generating an insight.
- [ ] `F-M11` Chart access history.
- [ ] `F-M12` Escalating an alert to a named clinician, and acknowledgement notes, from the chart.

## G. Messages

- [ ] `G-01` **Major · Code** — A clinician cannot start a conversation. The route exists and no screen calls it; "Open messages" from a chart dead-ends at "No care-team message threads yet" when the patient has no thread. `api/routes/messages/index.ts:321-553`, `web/pages/MessagesPage.tsx:362-365`.
- [ ] `G-02` **Major · Code** — A long thread opens at its oldest 20 messages and reloads that page after sending, so in a thread of more than 20 the clinician's own new message is not shown, and unread never clears. `web/pages/MessagesPage.tsx:232, 310`.
- [ ] `G-03` **Major · Code** — New patient messages appear only on reload. The API publishes the event; the web ignores it and does not poll. The Messages menu item has no unread badge. `web/hooks/useAlertSocket.ts:66`.
- [ ] `G-04` **Major · Code** — The "Read" marker shows on one message only, and on none if the patient replied afterwards (`web/pages/MessagesPage.tsx:322, 428`).
- [ ] `G-05` **Minor · Code** — The thread list loads the first 20 threads and ignores the rest; opening a thread does not refresh its unread count.
- [ ] `G-06` **Minor · Code** — A message the API flagged for crisis language is not marked in the thread.
- [ ] `G-07` **Minor · Code** — Threads cannot be closed, reopened or filtered; a closed thread just disables the box with no explanation.
- [ ] `G-08` **Minor · Code** — "Acknowledged by" never shows a name; the API returns only an id.
- [ ] `G-09` **Minor · Code** — Every send failure shows one generic message; the 5,000-character limit is not checked before sending.

**Missing altogether**
- [ ] `G-M1` New-thread composer.
- [ ] `G-M2` Real-time delivery and an unread badge in the menu.
- [ ] `G-M3` Search across messages.
- [ ] `G-M4` Attachments.
- [ ] `G-M5` Multi-line composer, and close or reopen a thread.

## H. Trends

- [x] `H-01` **Blocker · Live** — Every load of the page gets a server error from `GET /clinicians/population-breakdown`. The API log gives the cause: `column mal.log_date does not exist`; the real column is `entry_date`. Medication adherence, assessment completion and mood distribution silently disappear.
- [ ] `H-02` **Major · Live** — Risk distribution double-counts. Production showed Crisis 147 (94%), High 24 (15%), Moderate 39 (25%) and Low 86 (55%) for 156 patients. `web/pages/TrendsPage.tsx:201-208`.
- [ ] `H-03` **Major · Live** — Contradictory figures on one screen: "Active Patients 0 of 156" beside "Active patients 9".
- [ ] `H-04` **Major · Code** — Mislabelled figures. "Avg Mood — Today" is a trailing 7-day mean. "Check-In Rate this period", "7-day avg" and "Average check-in rate" are one single-day figure. "Alert counts are live" refers to last night's snapshot. `web/pages/TrendsPage.tsx:253-275, 552-563, 598`.
- [ ] `H-05` **Major · Code** — The 7d/14d/30d/90d selector changes two panels only. The mood trend is fixed at 30 days; the whole page reloads on every click.
- [ ] `H-06` **Minor · Code** — Fetch failures show dashes and zeros with no message.
- [ ] `H-07` **Minor · Code** — The "Avg streak" bar width is an arbitrary multiple; a critical-alerts series is built and never drawn.
- [ ] `H-08` **Minor · Code** — For an administrator, some panels span every organisation while the trend chart covers only their own care team.

**Missing altogether**
- [ ] `H-M1` Outcome measures: PHQ-9 and GAD-7 response and remission rates, time to improvement, measurement-based-care adherence. A per-patient reliable-change figure is already computed and never aggregated.
- [ ] `H-M2` Filter by clinician, care team or cohort.
- [ ] `H-M3` Drill-down from any chart to the patients behind it.
- [ ] `H-M4` Export.

## I. Reports

- [x] `I-01` **Blocker · Code** — Population Summary and Handover always fail. The page offers both; the worker rejects every job without a patient, and no renderer exists for either. `web/pages/ReportsPage.tsx:69-81`, `api/workers/report-generator.ts:689`.
- [x] `I-02` **Blocker · Live** — The Individual Patient report cannot run. Its queries name tables and columns that are not in the production database: `users`, `notification_prefs`, `medication_schedules`, `medication_logs`, `patients.diagnosis`, `clinical_alerts.status`, `journal_entries.is_shared_with_care_team`. `api/workers/report-generator.ts:120-200`. Production holds no report rows at all.
- [ ] `I-03` **Major · Code** — A failed report gives no reason and no retry; the table has no error column.
- [ ] `I-04` **Major · Code** — If the worker is down a report stays "Queued" forever; the page polls every five seconds with no timeout or cancel.
- [ ] `I-05` **Major · Code** — The download link is signed once for seven days and cannot be renewed, though the file is kept for 90. The page shows "Link expired" with no way to regenerate. The link carries the only authorisation and is also sent by email. `api/workers/report-generator.ts:574, 723-735`.
- [ ] `I-06` **Minor · Code** — Arriving from a chart does not preselect the patient (see `F-08`).
- [ ] `I-07` **Minor · Code** — A failed list reads "No reports yet"; a failed caseload gives an empty patient list.
- [ ] `I-08` **Minor · Code** — The card promises triggers and symptoms that the template does not contain, and the PDF header reads "Weekly Summary" whatever the range. The date range is not validated.
- [ ] `I-09` **Minor · Code** — An administrator's report list crosses organisations, and the care-team check is skipped for administrators with no organisation check.
- [ ] `I-10` **Minor · Code** — A clinical document (CDA) handover is supported by the API and absent from the page.

**Missing altogether**
- [ ] `I-M1` Working population and handover reports.
- [ ] `I-M2` Outcomes and quality reporting.
- [ ] `I-M3` Billing support: no time tracking, no CPT 99484, collaborative-care 99492–99494 or remote-monitoring codes, no billing export.
- [ ] `I-M4` Regenerate, delete, schedule or recur a report; CSV output.
- [ ] `I-M5` Reports scoped to a cohort or a clinician.

## J. Cohort builder

- [x] `J-01` **Blocker · Live** — Every call is refused for the demo administrators. Seen live: `403 GET /research/…`. The saved list is empty, the live count reads "--", and Search raises a role error. Cause: `A-01`.
- [x] `J-02` **Blocker · Likely** — Once access is fixed, the results panel probably crashes on the first search: averages arrive as text and the page calls a number method on them. There is no error boundary, so the app would go blank. `web/components/CohortResultsPanel.tsx:90-93, 200, 332`; `api/services/cohortQueryEngine.ts:223-227`.
- [ ] `J-03` **Major · Code** — "Export Cohort Data" ignores the cohort. The filter is stripped by the request schema, so the export contains every active patient's entries for the last year, whatever was built. `packages/shared/src/schemas/index.ts:452-463`, `api/routes/research/index.ts:789-817`.
- [ ] `J-04` **Major · Live** — Cohort data is frozen. The table it reads is refreshed only by a route nothing calls. Production: 146 rows against 156 patients, so the ten reference patients cannot be found.
- [ ] `J-05` **Major · Code** — The "FHIR Bundle" export produces newline-delimited JSON, not a bundle.
- [ ] `J-06` **Major · Code** — A new rule sends an empty value until its control is touched, giving "Query failed"; a list left at "Select…" silently returns nothing (`web/components/CohortFilterBuilder.tsx:196-201, 247-248, 278, 327`).
- [ ] `J-07` **Minor · Code** — ICD-10 "contains" is an exact match: F32 does not find F32.1.
- [ ] `J-08` **Minor · Code** — "Snapshot" saves data that no screen can display.
- [ ] `J-09` **Minor · Code** — Saved cohorts: only the first 20 are listed; description and pin are supported and not offered; delete is immediate, permanent and unconfirmed.
- [ ] `J-10` **Minor · Code** — Export polling never stops, and shows "Processing…" indefinitely if the worker is down.
- [ ] `J-11` **Minor · Code** — Loading an older saved cohort fails with a server error; `CohortFilterRow.tsx` is unused.

**Missing altogether**
- [ ] `J-M1` De-identified access for the researcher role. Results include names and link to charts; researchers have no access at all.
- [ ] `J-M2` Filters for medication, severity band, date period, score change, assigned clinician, alerts, and the C-SSRS, ISI and WHODAS scales.
- [ ] `J-M3` Snapshot history and trend, and cohort comparison.
- [ ] `J-M4` Acting on a cohort: report on it, message it.
- [ ] `J-M5` A scheduled refresh of the cohort data.

## K. Shell, search and notes

- [ ] `K-01` **Major · Code** — Quick Note is a dead end everywhere except a chart: the topbar Note button opens a panel saying "Navigate to a patient first", with no patient picker, and closing it discards typed text without warning (`web/components/QuickNotePanel.tsx:43-45, 55, 78`).
- [ ] `K-02` **Major · Likely** — Global search hides failures as "No results found" (`web/components/GlobalSearch.tsx:139-141`). A name with an apostrophe, such as O'Brien, probably fails the whole search, patients included (`api/routes/search/index.ts:95, 109-114`).
- [ ] `K-03` **Major · Code** — `/admin` and `/cohort` have no route guard; each page checks the role itself, from a value kept in browser storage. The server check is what protects the data.
- [ ] `K-04` **Major · Code** — No error boundary anywhere in the web app. Any rendering error blanks the whole application until reload.
- [ ] `K-05` **Minor · Code** — Clicking a note in search opens the patient rather than the note, and probably leaves the overlay open. A clinician's own private notes are excluded from their search.
- [ ] `K-06` **Minor · Code** — Single-letter shortcuts fire with Ctrl or Cmd held, so Ctrl-A or Cmd-P navigates away. The help text promises "Esc closes any modal"; the help overlay, drill-down and invite dialogs do not close on Esc.
- [ ] `K-07` **Minor · Code** — If the clinician's profile fails to load, the sidebar shows "Loading…" forever.
- [ ] `K-08` **Minor · Code** — The role label has no entry for `gp` or `researcher`; the "All Patients" badge is a head count drawn as a warning and capped at "99+".

**Missing altogether**
- [ ] `K-M1` Keyboard access to table rows, filter chips and metric cards.
- [ ] `K-M2` A visible entry point for the server-backed search, which is reachable only by keyboard shortcut.

## L. Cross-cutting and data integrity

- [x] `L-01` **Blocker · Live** — 147 of 156 active patients are in Crisis status, and 144 of them have no open critical alert. A daily check-in with any suicidal ideation sets the patient to Crisis, and nothing ever returns them. Crisis has lost its meaning on every screen that shows it. Needs a clinical decision on when and how a patient leaves Crisis.
  - Partly fixed 2026-12-28: the chart now shows what the Crisis status rests on and a clinician can end it with a recorded reason. The owner then decided the rule (only a clinician clears Crisis; COPE lists stale Crisis statuses for review) and confirmed the correction: 145 patients returned to Active, 2 remain in Crisis.
- [ ] `L-02` **Major · Code** — Errors are swallowed as "no data" across the app: chart tabs, Reports, Trends, global search, the OMOP tab, invites. Plan item `P0-W2-05` covers this; it is done for Alerts, Dashboard and Patients only.
- [ ] `L-03` **Major · Code** — Administrator paths cross organisations in several routes: alerts list, caseload, trends, reports list, OMOP exports, and the chart routes in `F-12`.
- [ ] `L-04` **Major · Code** — Two different ideas of "administrator" are in use. Some routes ask the token; others look the person up in the database. That is why the demo administrators are refused by the Admin Panel yet can open every patient.
- [ ] `L-05` **Major · Code** — Nightly snapshot figures are presented as "today" or "live" on the dashboard and on Trends (`C-02`, `H-04`).
- [ ] `L-06` **Major · Code** — Queued work has no failure path in the interface: reports, cohort exports and AI insights can wait forever if the worker is down.
- [ ] `L-07` **Major · Code** — Unverified compliance claims are stated as fact in the interface: "HIPAA-Compliant Administration", "HIPAA §164.312(a)(1) compliant", "immutable, 6-year retention, AES-256 encrypted", "MFA Required".
- [ ] `L-08` **Minor · Code** — Counts and averages arrive from the database as text in several places and are compared or formatted as numbers (`D-04`, `J-02`).
- [ ] `L-09` **Minor · Code** — About 100 of 160 API routes are not called by the web app. Most serve the mobile app; the clinician-facing ones that are unused are listed under "Missing altogether" above.

---

## What this audit did not cover

- **A non-administrator clinician, live.** Both demo accounts are administrators, so care-team scoping was checked in code only.
- **Anything that changes data on production.** No save, acknowledge, send, invite or export was clicked; write paths were checked by reading.
- **Chart tabs, live.** The patient chart was reviewed in code; only its first load was observed live.
- **Dark mode, narrow screens, accessibility, performance.**
- **Files not read in full:** `ChangePasswordModal.tsx`, `RegisterPage.tsx` and `MfaPage.tsx` were read for handlers and API calls only; the CDA generator, the OMOP export worker, the AI gate middleware and the rules engine were not opened.
- **Items marked Likely** were not executed and should be reproduced before work is scheduled.

## Relation to the overhaul plan

This checklist supplements `2026-12-28-clinician-web-overhaul-plan.md`. Items already covered there: `A-01`/`A-02` (`P0-W1-03`), the swallowed-error class (`P0-W2-05`), and the researcher restriction (`P0-W4-04`). The remaining blockers were added to Phase 0 on 2026-12-28: `F-03` and `F-04` map to `P0-W1-05` and `P0-W1-08`, and the other nine are Wave 0.5 (`P0-W5-01` to `P0-W5-09`). `A-01`, `A-02`, `B-01` and `J-01` were fixed and confirmed against the live API on 2026-12-28 (admin and research routes return 200 for both demo administrators); the Admin Panel tabs and a cohort search have not yet been watched in a browser.
