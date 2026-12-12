/** Plain-language admin messages for the short codes the Zoom helpers return and store (never Zoom's own text). */
export const ZOOM_MESSAGES: Record<string, string> = {
  zoom_not_configured: 'Zoom is not connected yet. Add the Zoom credentials to the admin Worker first.',
  zoom_auth_failed: 'Zoom refused the RMS credentials. Check the Server-to-Server OAuth app is active.',
  zoom_rate_limited: 'Zoom asked us to slow down. The rest will be done by the next automatic run.',
  zoom_unavailable: 'Zoom is not responding right now. Try again in a few minutes.',
  zoom_not_found: 'Zoom could not find that meeting or user.',
  zoom_bad_request: 'Zoom rejected the request.',
  zoom_request_failed: 'The Zoom request failed.',
  host_not_found: 'That email is not a user in the RMS Zoom account.',
  host_not_licensed: 'That Zoom user has no paid licence. Registration needs a licensed host.',
  host_inactive: 'That Zoom user is not active.',
  registration_failed: 'Zoom rejected some students (usually an invalid email). The others were registered.',
  sync_failed: 'Syncing with Zoom failed.',
  in_past: 'Only future classes can be cancelled.',
  not_found: 'There is no class on that date.',
  already_cancelled: 'That class is already cancelled.',
  report_not_ready: 'Zoom has not published this class’s attendance yet. It is fetched again automatically.',
  not_ended: 'This class has not ended yet. Attendance can be fetched 10 minutes after it ends.',
  cancelled: 'This class was cancelled, so there is no attendance to fetch.',
  pending: 'Zoom’s limit for this request was reached. The rest is fetched by the next automatic run.'
};
export const zoomMessage = (code: string): string => ZOOM_MESSAGES[code] ?? 'Syncing with Zoom failed.';
