# Live-lecture attendance: plan

Status: **Approved in principle** (drafted 2026-12-04, owner decisions recorded 2026-12-12, §11). **Phase 0 passed on
2026-12-12** ([evidence](live-attendance-phase0-evidence.md)), so migration 0007 is approved (D-7). **Phase 1 is built**
(migration 0007, Zoom-managed sessions in admin, registration sync, scheduled job); it stays off until the Zoom secrets
are set. **Phase 2 is built** (`/live/join/<session id>` on the student portal, Join button, registered/cancelled
states). Phases 3–4 (attendance fetch, tutor/admin views, reports) are not built. Only D-1 (licence count) is open.

## 1. Summary

Colleges need daily attendance for the live Zoom classes. Today the platform cannot record it: every student of a
batch gets the same pasted Zoom link, so Zoom only sees whatever name a person types, and the college report says
"live-lecture attendance is not recorded".

The plan uses Zoom's **registration** feature, which works like a guest list. Every enrolled student gets a
personal Zoom ticket, reached through **one permanent RMS link per student per class slot** that stays the same for the
whole 6 months. After each class the platform asks Zoom which tickets were used and for how long, and marks each
student present or absent for that date. Tutors, admins and the college report see the result.

It needs a **paid Zoom licence** for each host, because registration and attendance reports are not available on free
accounts. Classes over 100 people also need the Large Meeting add-on. Phase 0 is a short test on the real Zoom
account that confirms every Zoom behaviour this plan relies on, before any production code is written.

## 2. How it works, end to end

Example: Batch 01, 100 students, class Monday to Saturday at 19:00, 60 minutes, taught by tutor Ravi.

1. **Admin sets up the class once.** On Batch 01 → Live lectures, admin creates a *Zoom-managed* session: days, time,
   duration, start and end date, and the Zoom host (Ravi's licensed Zoom user). Admin does not paste a link.
2. **The platform creates the Zoom meeting.** It creates a recurring Zoom meeting with registration ("register once,
   attend any occurrence"). Zoom caps a recurring meeting at **60 occurrences** (confirmed in Phase 0), so 6 months of
   Monday–Saturday classes (about 150) become 3 back-to-back Zoom *series*. The platform creates each next series
   automatically before the current one runs out.
3. **The platform registers every enrolled student.** For each active student of Batch 01 it adds a Zoom registrant
   (name and email) and stores the personal join link Zoom returns. A student enrolled later is registered on the next
   sync. Zoom refuses batch registration for recurring meetings, so each student is one API call, throttled and spread
   across job runs. A student removed from the batch has their registration cancelled.
4. **The student joins through one permanent RMS link.** The student portal shows a **Join** button that opens
   `student.rms-careers.com/live/join/<session id>`. The platform checks the student is signed in and enrolled in that
   batch, then forwards them to their personal Zoom link for the current series. The RMS link never changes, even
   when the series rolls over, and it is useless to anyone else because it needs the student's own sign-in.
5. **After class, the platform fetches attendance.** About 10–15 minutes after a class ends (Phase 0 saw Zoom's report within seconds),
   the platform asks Zoom for that occurrence's participants. Zoom lists each ticket with its join and leave
   times. The platform adds up a student's segments (reconnects count), caps the total at the class length, and
   marks them **present** if they stayed at least the threshold share (for example 60%) of the scheduled time.
6. **People see it.** Ravi sees each class's attendance list and each student's attendance % on the roster. Admin
   sees the same plus a CSV export. The college report gains a real attendance section. Students optionally see
   their own record.

Holidays and cancelled classes: admin cancels a date, and the platform removes that Zoom occurrence and does not
count it against anyone.

## 3. Scope

**In scope**
- Zoom-managed live sessions (admin), alongside the existing pasted-link sessions, which keep working unchanged.
- Automatic Zoom meeting and series creation, rollover, cancellation of single dates.
- Automatic student registration and cancellation, following enrollments.
- Permanent student join link and Join button.
- Attendance sync after each class, attendance rules, manual override with a reason.
- Views: tutor (per class, per student, roster column), admin (same plus CSV), college report, optionally student.
- Fallback: import Zoom's participant CSV for a class when the automatic fetch fails.

**Out of scope**
- Zoom webinars, breakout-room attendance, in-class polls or engagement metrics.
- Recording links and "live now" status.
- Attendance-based nudges, emails or WhatsApp messages (tutors use the attendance list on WhatsApp themselves).
- Any Zoom feature for tutors to start meetings from the tutor portal. Tutors start class from their Zoom app as host,
  as today.

## 4. Architecture and trust boundaries

| Concern | Where it lives | Why |
|---|---|---|
| Zoom API credentials (Server-to-Server OAuth: account id, client id, client secret) | `rms-admin` Worker secrets only | Only admin creates meetings, registers students and fetches reports. Student and tutor Workers never hold Zoom credentials. |
| Zoom API client and attendance sync | `apps/admin` server code (`lib/zoom/*`, `server-only`) | Same as above. |
| Pure rules: series splitting, segment merging, threshold, occurrence dates | `@rms/academic` (`live-attendance.ts`), extending `live-sessions.ts` | Shared by admin, tutor and student; unit-tested without a clock or database, like the existing schedule rules. |
| Personal join links | Database (`live_session_registrants.join_url`), read by the student app | The student app only forwards to a stored link; it never calls Zoom. Join links are treated like secrets: never logged, never shown to tutors or admins. |
| Attendance records | Database, read by tutor, admin and student apps | Tutor sees only its assigned batches (existing tutor scope). |

**Scheduled sync.** The repository has no scheduled jobs today (no Cloudflare cron triggers, no scheduled GitHub
workflows). Recommended (D-6):

1. A **scheduled GitHub Actions workflow** (every 30 minutes, 06:00–24:00 IST) that calls an admin endpoint
   `POST /api/jobs/live-attendance` with a bearer token. The endpoint compares the token in constant time against a
   Worker secret. Each run: fetch attendance for classes that ended 30+ minutes ago and are not yet synced; roll over
   series running low; register new enrollments; cancel removed ones. The job is idempotent, so a late or doubled
   run is harmless. This needs no change to the OpenNext Worker entry or the deploy pipeline.
2. **Fetch on view.** When a tutor or admin opens a class's attendance that has ended but is not synced, the admin
   app syncs it then. Tutors see a "Waiting for Zoom" state instead (they have no Zoom access).
3. **"Fetch from Zoom again" button** for admins, per class.

Alternative: a Cloudflare Cron Trigger on `rms-admin`. It keeps everything inside Cloudflare, but needs a custom
OpenNext Worker entry with a `scheduled` handler in the protected admin app and its deploy pipeline.

## 5. Data model (migration 0007, needs approval)

Additive only; no change to existing columns.

**`batch_live_sessions`** (existing) gains:
- `delivery_mode` text, `'manual_link'` (default, current behaviour) or `'zoom_managed'`.
- `zoom_host_user` text, null for manual sessions: the Zoom user (email or id) that hosts the meeting.
- `meeting_url` becomes nullable for `zoom_managed` sessions (a CHECK keeps it required for `manual_link`).
- `attendance_threshold_percent` smallint, default 60, between 1 and 100 (D-3): the present threshold for this
  session, editable by an admin at any time.

**`live_session_zoom_series`**: one Zoom recurring meeting, at most 60 occurrences.
- `id`, `live_session_id` → `batch_live_sessions` (cascade), `zoom_meeting_id` text, `first_date`, `last_date`,
  `occurrence_count`, `status` (`active` | `finished` | `deleted`), `created_at`.

**`live_session_occurrences`**: one class on one date.
- `id`, `live_session_id`, `series_id`, `class_date` date, `zoom_occurrence_id` text, `status` (`scheduled` |
  `cancelled` | `held` | `no_data`), `threshold_percent` smallint (snapshot at sync), `synced_at`, `sync_error`
  (a short code, never a raw Zoom message), unique (`live_session_id`, `class_date`).

**`live_session_registrants`**: one student's ticket for one series.
- `id`, `series_id`, `student_id`, `batch_id`, `zoom_registrant_id` text, `join_url` text (secret: never logged),
  `status` (`active` | `cancelled`), `created_at`, `cancelled_at`, unique (`series_id`, `student_id`).

**`live_attendance`**: one student, one class.
- `id`, `occurrence_id`, `student_id`, `batch_id`, `minutes_attended` int, `first_join_at`, `last_leave_at`,
  `status` (`present` | `absent` | `excused`), `source` (`zoom` | `csv` | `manual`), `override_reason`,
  `overridden_by_user_id`, `updated_at`, unique (`occurrence_id`, `student_id`).
- Rows exist only for students enrolled in the batch on that class date. A student who joined the batch later has no
  row for earlier dates ("not enrolled yet", never "absent").

Stored from Zoom: minutes and first/last times only. Not stored: IP addresses, devices, locations, the raw report.

## 6. Attendance rules

- **Minutes:** sum of the student's join→leave segments for that occurrence, overlaps merged, capped at the scheduled
  duration. Time before the scheduled start counts only from the start.
- **Present:** minutes ≥ threshold % of scheduled duration (D-3: 60% to start, changeable later). The threshold is
  set per session and edited by an admin. The value in force is snapshotted on each occurrence, so a change applies
  to classes from then on and doesn't silently rewrite past days. When saving a new threshold, the admin can tick
  **"Also apply to past classes"**: the platform recalculates past statuses from the stored minutes (no Zoom call
  needed). Manual overrides are never changed by a recalculation.
- **Absent:** registered and enrolled, below the threshold or not seen.
- **Excused:** set manually by the batch's tutor or an admin, with a reason (network failure, college event). An
  override can also set present or absent. Every override keeps who and why.
- **Unmatched participants:** people in the Zoom report without a ticket of ours (for example, someone the host let
  in). They are listed per class for an admin to assign to a student or ignore. They never become attendance on their
  own.
- **Attendance %** for a student in a batch = present ÷ (classes held while enrolled − excused).

## 7. Who sees what

| Viewer | Sees |
|---|---|
| Tutor (assigned batches only) | Per class: list with minutes and status, override with reason. Per student: attendance % and history. Roster: attendance % column. |
| Admin | Everything tutors see for all batches, CSV export per batch and date range, unmatched participants, sync status per class, "Fetch from Zoom again". |
| College report | Attendance % per student and batch average for the report period. The "not recorded" note is removed. |
| Student (D-4) | Own attendance % and per-class status. Never other students'. |

Join links and Zoom ids are never shown to tutors, admins or in exports.

## 8. Phases

**Phase 0: Zoom test on the real account (no production code).** A throwaway script in the session scratchpad,
against one test meeting, confirms:
1. A daily recurring meeting with "register once, attend any occurrence" can be created by API, and its cap
   (50 occurrences).
2. Registrants can be added by API (and in batches), with approval, and each gets a join link that works for every
   occurrence.
3. Two devices on one link: what Zoom does.
4. After an occurrence, the past-meeting participant report lists each participant with the registrant id or email,
   join and leave times. How long it takes to appear. How long Zoom keeps it.
5. Cancelling a single occurrence, and cancelling a registrant.
6. Rate limits for registering 100–500 students and for fetching reports.

Exit: a short evidence note in this folder. **If 2 or 4 fails, stop and revisit the approach** (the fallback is the
CSV import alone).

**Phase 1: schema and Zoom-managed sessions (admin).** Migration 0007, Zoom client, create/edit/cancel Zoom-managed
sessions, series creation and rollover, registration following enrollments, the scheduled job endpoint and workflow.

**Phase 2: student join.** Permanent join route, Join button for Zoom-managed sessions, clear states ("You're not
registered yet, try again in a few minutes", "This class was cancelled").

**Phase 3: attendance.** Sync after class, rules, tutor and admin views, overrides, unmatched list, CSV export, CSV
import fallback.

**Phase 4: reporting.** College report section, student's own attendance (if D-4), roster column.

Each phase is one or two PRs. Merging any of them is a production deploy.

## 9. Tests

- Pure rules in `@rms/academic`: series splitting at 60, rollover point, occurrence dates with cancellations,
  segment merging and caps, threshold and snapshot, late-enrolment exclusion, attendance %.
- Zoom client: request shapes and error handling against recorded fixtures from Phase 0; no live Zoom calls in CI.
- Integration (NonProd test database): registration sync following enrollments, attendance write and override,
  tutor scope (a tutor never reads another batch's attendance), student sees only their own.
- Job endpoint: rejects a missing or wrong token, is idempotent across repeated runs.
- No log line contains a join link, Zoom token or student email (asserted like the existing log-safety tests).

## 10. Risks

| Risk | Mitigation |
|---|---|
| Zoom behaves differently from the community reports this plan relies on (50 cap, register-once links, report fields) | Phase 0 confirms all of it before any production code |
| A student shares their Zoom link (visible after the redirect), so a friend's attendance credits them | One device at a time per link; tutors can override. Residual risk, accepted |
| Zoom outage or API change; report not available | Classes still run; sync retries; CSV import fallback; manual override |
| Zoom rate limits when registering 500 students | One call per student (batch is not allowed for recurring meetings), throttled and spread across job runs |
| Wrong attendance shown to a college | Admin checks a batch's attendance (and unmatched list) before sharing a report; overrides fix mistakes. Report delivery itself is still manual today |
| Privacy: student names and emails go to Zoom | Terms/Privacy text at activation names Zoom (D-8); only minutes stored |

## 11. Owner decisions

Decided by the owner on 2026-12-12.

| # | Decision | Outcome |
|---|---|---|
| D-1 | Zoom plan and hosts | **Open.** RMS has one Zoom plan with registration. Phase 0 runs on it first; the number of licensed hosts and the Large Meeting add-on are decided after Phase 0 |
| D-2 | Class days | **Agreed:** set per session (existing weekday model) |
| D-3 | Present threshold | **Decided:** 60% to start, changeable later by an admin per session, optionally applied to past classes (§5, §6) |
| D-4 | Students see their own attendance | **Agreed:** yes |
| D-5 | Who can override | **Agreed:** the batch's tutors and admins, with a required reason |
| D-6 | Scheduled sync mechanism | **Decided:** GitHub Actions schedule plus fetch on view (see below) |
| D-7 | Approve migration 0007 (§5) | **Agreed:** approved once Phase 0 passes |
| D-8 | Terms/Privacy wording naming Zoom as a processor | **Agreed:** added to the activation Terms/Privacy step |
| D-9 | Unmatched participants | **Agreed:** listed for admin to assign or ignore, never counted automatically |

**D-6 in plain terms.** Something has to wake the platform every 30 minutes to collect attendance from Zoom. There are
two alarm clocks to choose from:

| | GitHub Actions schedule (recommended) | Cloudflare Cron Trigger |
|---|---|---|
| What it is | A workflow in the GitHub repo that calls a protected admin URL every 30 minutes | Cloudflare runs a function inside the admin Worker every 30 minutes |
| Cost | Free (the repository is public, so Actions minutes are free) | Free on the current Workers plan |
| Change to the admin app's deploy | None; the admin app only gains one endpoint | Needs a custom OpenNext Worker entry in the protected admin app and its deploy pipeline |
| Timing | Can start 5–15 minutes late when GitHub is busy | On time |
| Where you see runs | GitHub → Actions tab, each run with pass/fail | Cloudflare dashboard logs |
| Caveats | GitHub pauses schedules after 60 days without repository activity (not an issue while the repo is active). Logs are public, so the job prints counts only, never names, emails or links | More moving parts in the admin app, which is a protected surface |

A late run costs nothing: attendance isn't needed to the minute, the job is idempotent, and opening a class's
attendance fetches it on the spot. So the GitHub schedule is the simpler, lower-risk choice. It can move to Cloudflare
later without changing anything else.

## 12. Owner actions (not code)

1. For Phase 0, use the existing RMS Zoom plan, which has registration. Buy more licences and add tutors as
   licensed users only after Phase 0 (D-1).
2. Create a Server-to-Server OAuth app in the Zoom Marketplace with the meeting, registrant and report scopes that
   Phase 0 confirms. Store its three credentials as `rms-admin` Worker secrets.
3. Create the job token (Worker secret and GitHub Actions secret) if D-6 is the GitHub schedule.
4. Run Phase 0 with me on a test meeting.
