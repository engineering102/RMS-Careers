# Live-lecture attendance: Phase 0 evidence

Run on 2026-12-12 against RMS's Zoom account (one licensed host, Server-to-Server OAuth app), with one throwaway
recurring meeting and three test registrants. One real 35-minute class was held. The test meeting was deleted
afterwards. Plan: [live-attendance-plan.md](live-attendance-plan.md).

## Results

| # | Question (plan §8) | Result |
|---|---|---|
| 1 | Daily recurring meeting with "register once, attend any occurrence" by API; occurrence cap | **Pass.** Type 8, daily, `registration_type` 1, `approval_type` 0. Zoom accepted **60** occurrences and returned all 60 (the plan assumed 50). |
| 2 | Registrants by API, each with a join link valid for every occurrence | **Pass, with a change.** Single registration returns a registrant id and join link; the link is identical on the first, middle and last occurrence for every registrant. **Batch registration is refused for recurring meetings** ("only for meeting type 2"), so students are registered one call each. |
| 3 | Two devices on one link | **Not tested.** |
| 4 | Past-meeting participants: registrant id/email, join and leave times; delay; retention | **Pass.** The report was available about 10 seconds after the class ended. `GET /past_meetings/{uuid}/participants` returns `registrant_id`, `user_email`, `join_time`, `leave_time`, `duration`; every test student matched their registrant id. `GET /report/meetings/{uuid}/participants` has the same times and email but **no `registrant_id`**. Retention not measured. |
| 5 | Cancel one occurrence; cancel one registrant | **Pass.** A cancelled occurrence stays in the list with status `deleted`. A cancelled registrant leaves the approved list and appears under `denied`. What a cancelled link shows when used was not checked. |
| 6 | Rate limits for registering 100–500 students and fetching reports | **Partly.** Registrant add = "Light" category, report = "Heavy", registrant lists = "Medium". The bulk registration run was not done. |

Other observations:
- The host appears in the participant list without a registrant id. The sync must recognise and skip the host
  rather than listing them as unmatched.
- A participant who stays past the scheduled end is counted to the end of the meeting (35 minutes for a 30-minute
  class), so the cap at the scheduled duration (§6) is needed.
- Each test student had one row (nobody left and rejoined), so merging of several segments is not yet evidenced.

## Changes to the plan

1. Series hold up to **60** occurrences (§2 step 2, §9 tests).
2. Registration is **one API call per student**, spread across job runs and throttled (§2 step 3, §10).
3. Attendance uses the **past-meeting participants** endpoint, matched on `registrant_id`; the host is skipped.
4. Attendance can be fetched soon after a class ends; the job keeps a short delay (10–15 minutes) for safety.

## Still open (to check during Phase 1 on the first real classes, or in a short repeat test)

- Leaving and rejoining: one row per segment, and whether the endpoint pages them.
- Two devices on one personal link.
- What a cancelled registrant sees when using the old link.
- Registration throughput for 100–500 students (`bulk` run).
- How long Zoom keeps past-meeting participant data.
