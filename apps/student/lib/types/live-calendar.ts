import type { CalendarView, LectureOccurrence } from '@/lib/live/calendar';
import type { StudentClassState } from '@/lib/live/student-attendance';

/**
 * Why a session has no Join link: the batch is completed ('read_only'), the schedule is over ('ended'), the stored
 * link failed re-validation ('unavailable'), or, for a Zoom-managed session, the student has no Zoom registration yet
 * ('not_registered'). The meeting URL is only sent to the browser when it is joinable; a Zoom-managed session's
 * joinUrl is the RMS join route, never the personal Zoom link.
 */
export type LectureLinkState = 'available' | 'unavailable' | 'ended' | 'read_only' | 'not_registered';

export interface CalendarLecture {
  id: string;
  title: string;
  description: string | null;
  joiningInstructions: string | null;
  /** e.g. "Every Mon, Wed, Fri · 7:00 pm – 8:30 pm IST" */
  scheduleLabel: string;
  /** Index into the event colour palette, stable per session. */
  tone: number;
  joinUrl: string | null;
  linkState: LectureLinkState;
}

export interface CalendarEvent extends LectureOccurrence {
  /** True once the occurrence is over (relative to the page's `now`). */
  ended: boolean;
  /** An admin cancelled this class (Zoom-managed sessions only). */
  cancelled: boolean;
  /** This student's attendance at the class once it has ended (Zoom-managed sessions only), else null. */
  attendance: StudentClassState | null;
  /** Minutes counted from Zoom, when there is an attendance row. */
  attendanceMinutes: number | null;
}

export interface LiveCalendarData {
  view: CalendarView;
  days: string[];
  /** For month view: the month the anchor is in ('YYYY-MM'), so days outside it can be muted. */
  month: string;
  today: string;
  nowIso: string;
  startHour: number;
  endHour: number;
  events: CalendarEvent[];
  lectures: CalendarLecture[];
}
