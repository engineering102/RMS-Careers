import { describeSchedule, hasEnded, istDateOf, parseZoomMeetingUrl } from '@rms/academic/live-sessions';
import { nextHeldClass } from '@rms/academic/live-zoom';
import type { StudentLiveSession, ZoomSessionStudentState } from '@/lib/db/queries/live-sessions';
import type { CalendarLecture, LectureLinkState, LiveCalendarData } from '@/lib/types/live-calendar';
import type { StudentClassAttendance } from './student-attendance';
import { expandOccurrences, gridHours, visibleDays, type CalendarView } from './calendar';

/** The permanent RMS join link of a Zoom-managed session (app/live/join/[sessionId]/route.ts). */
export function zoomJoinPath(sessionId: string): string {
  return `/live/join/${sessionId}`;
}

const NO_ZOOM_STATE: ZoomSessionStudentState = { registered: false, cancelledDates: [] };

/**
 * Builds the serialisable data the Live Lectures calendar renders. A pasted meeting URL is re-validated here and only
 * passed on when the student can join (active batch, schedule not over, valid Zoom link); otherwise it never
 * reaches the browser. A Zoom-managed session gets the RMS join route instead, once the student is registered.
 */
export function buildLiveCalendar(
  sessions: readonly StudentLiveSession[],
  options: {
    view: CalendarView;
    anchor: string;
    now: Date;
    isReadOnly: boolean;
    zoomStates?: ReadonlyMap<string, ZoomSessionStudentState>;
    /** This student's past classes (getStudentAttendance), shown on the matching calendar events. */
    attendance?: readonly StudentClassAttendance[];
  }
): LiveCalendarData {
  const { view, anchor, now, isReadOnly, zoomStates } = options;
  const attendanceByKey = new Map((options.attendance ?? []).map((c) => [`${c.sessionId}:${c.classDate}`, c]));
  const days = visibleDays(view, anchor);
  const nowMs = now.getTime();

  const lectures: CalendarLecture[] = sessions.map((session, index) => {
    let linkState: LectureLinkState;
    let joinUrl: string | null = null;
    if (isReadOnly) linkState = 'read_only';
    else if (hasEnded(session, now)) linkState = 'ended';
    else if (session.deliveryMode === 'zoom_managed') {
      linkState = (zoomStates?.get(session.id) ?? NO_ZOOM_STATE).registered ? 'available' : 'not_registered';
      if (linkState === 'available') joinUrl = zoomJoinPath(session.id);
    } else {
      const meeting = parseZoomMeetingUrl(session.meetingUrl ?? '');
      linkState = meeting.ok ? 'available' : 'unavailable';
      if (meeting.ok) joinUrl = meeting.url;
    }
    return {
      id: session.id,
      title: session.title,
      description: session.description,
      joiningInstructions: session.joiningInstructions,
      scheduleLabel: describeSchedule(session),
      tone: index,
      joinUrl,
      linkState
    };
  });

  const cancelledKeys = new Set<string>();
  for (const session of sessions) {
    for (const date of zoomStates?.get(session.id)?.cancelledDates ?? []) cancelledKeys.add(`${session.id}:${date}`);
  }
  const events = expandOccurrences(sessions, days).map((occurrence) => ({
    ...occurrence,
    ended: new Date(occurrence.end).getTime() <= nowMs,
    cancelled: cancelledKeys.has(occurrence.key),
    attendance: attendanceByKey.get(occurrence.key)?.state ?? null,
    attendanceMinutes: attendanceByKey.get(occurrence.key)?.minutesAttended ?? null
  }));
  const { startHour, endHour } = gridHours(sessions);

  return {
    view,
    days,
    month: anchor.slice(0, 7),
    today: istDateOf(now),
    nowIso: now.toISOString(),
    startHour,
    endHour,
    events,
    lectures
  };
}

/** The soonest current-or-upcoming lecture across all sessions, for the "Up next" strip. Cancelled classes are skipped. */
export function nextLecture(
  sessions: readonly StudentLiveSession[],
  now: Date,
  zoomStates?: ReadonlyMap<string, ZoomSessionStudentState>
): { session: StudentLiveSession; start: Date; end: Date } | null {
  let best: { session: StudentLiveSession; start: Date; end: Date } | null = null;
  for (const session of sessions) {
    const { next } = nextHeldClass(session, now, zoomStates?.get(session.id)?.cancelledDates ?? []);
    if (next && (!best || next.start < best.start)) best = { session, ...next };
  }
  return best;
}
