/**
 * Public links to the authenticated portals.
 *
 * The Tutor Portal launched on 2026-10-31 (tutor.rms-careers.com; launch-readiness L-5 resolved). This flag shows its
 * header, footer and /login links and the FAQ mention. Setting it back to false hides every public tutor link again
 * without touching the tutor app itself.
 */
export const TUTOR_PORTAL_LIVE = true;

export const TUTOR_PORTAL_URL = 'https://tutor.rms-careers.com';
export const STUDENT_PORTAL_URL = 'https://student.rms-careers.com';
export const ADMIN_PORTAL_URL = 'https://admin.rms-careers.com';

export type PortalId = 'student' | 'tutor' | 'admin';

/** Whether a portal may be linked from the public website. Student and Admin are always live. */
export function isPortalVisible(id: PortalId, tutorLive: boolean = TUTOR_PORTAL_LIVE): boolean {
  return id !== 'tutor' || tutorLive;
}
