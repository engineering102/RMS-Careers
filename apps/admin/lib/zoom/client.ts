import 'server-only';

import type { ZoomRecurringMeetingSpec } from '@rms/academic/live-zoom';

/**
 * Minimal Zoom API client for Zoom-managed live sessions (docs/plans/live-attendance-plan.md §4). Server-to-Server
 * OAuth credentials live only in the rms-admin Worker secrets: ZOOM_ACCOUNT_ID, ZOOM_CLIENT_ID, ZOOM_CLIENT_SECRET.
 *
 * Safety: errors carry a short code and the HTTP status, never Zoom's message text, tokens, join links or emails, so
 * they are safe to store (zoom_sync_error) and to log.
 */

export type ZoomErrorCode =
  | 'zoom_not_configured'
  | 'zoom_auth_failed'
  | 'zoom_rate_limited'
  | 'zoom_not_found'
  | 'zoom_bad_request'
  | 'zoom_unavailable'
  | 'zoom_request_failed';

export class ZoomError extends Error {
  constructor(
    readonly code: ZoomErrorCode,
    readonly status: number | null,
    /** Zoom's numeric error code (e.g. 1001 user not found, 3001 meeting not found), when present. */
    readonly zoomCode: number | null = null
  ) {
    super(`${code}${status ? ` (${status})` : ''}${zoomCode ? ` [${zoomCode}]` : ''}`);
    this.name = 'ZoomError';
  }
}

export interface ZoomUser {
  /** 1 = Basic (free), 2 = Licensed. Registration needs a licensed host. */
  type: number;
  status: string;
}

export interface ZoomMeeting {
  id: string;
  occurrences: Array<{ occurrence_id: string; start_time: string; status?: string }>;
}

export interface ZoomRegistrant {
  registrantId: string;
  joinUrl: string;
}

/** One held class of a recurring meeting (GET /past_meetings/{id}/instances). */
export interface ZoomPastInstance {
  uuid: string;
  startTime: string;
}

/**
 * One join→leave segment from the past-meeting participant report. Only what attendance needs is kept: no names,
 * IP addresses, devices or locations. The host and walk-ins have no registrant id.
 */
export interface ZoomParticipantSegment {
  registrantId: string | null;
  email: string | null;
  /** Zoom display name; kept only for people who match no registration (unmatched list, plan D-9). */
  name?: string | null;
  joinTime: string;
  leaveTime: string;
}

export interface ZoomClient {
  getUser(userIdOrEmail: string): Promise<ZoomUser>;
  createRecurringMeeting(host: string, spec: ZoomRecurringMeetingSpec): Promise<ZoomMeeting>;
  deleteMeeting(meetingId: string): Promise<void>;
  deleteOccurrence(meetingId: string, occurrenceId: string): Promise<void>;
  addRegistrant(meetingId: string, person: { email: string; first_name: string; last_name: string }): Promise<ZoomRegistrant>;
  cancelRegistrant(meetingId: string, registrant: { id: string; email: string }): Promise<void>;
  listPastInstances(meetingId: string): Promise<ZoomPastInstance[]>;
  /** Every page of one held class's participants; one API call per page. */
  listPastParticipants(instanceUuid: string): Promise<{ segments: ZoomParticipantSegment[]; calls: number }>;
}

/** Zoom requires a UUID that starts with "/" or contains "//" to be URL-encoded twice. */
export function encodeMeetingUuid(uuid: string): string {
  return uuid.startsWith('/') || uuid.includes('//') ? encodeURIComponent(encodeURIComponent(uuid)) : encodeURIComponent(uuid);
}

const MAX_PARTICIPANT_PAGES = 20;

export interface ZoomCredentials {
  accountId: string;
  clientId: string;
  clientSecret: string;
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

const API = 'https://api.zoom.us/v2';
const TOKEN_URL = 'https://zoom.us/oauth/token';

function errorFor(status: number, zoomCode: number | null): ZoomError {
  if (status === 401) return new ZoomError('zoom_auth_failed', status, zoomCode);
  if (status === 404) return new ZoomError('zoom_not_found', status, zoomCode);
  if (status === 429) return new ZoomError('zoom_rate_limited', status, zoomCode);
  if (status === 400 || status === 409 || status === 412 || status === 422) return new ZoomError('zoom_bad_request', status, zoomCode);
  if (status >= 500) return new ZoomError('zoom_unavailable', status, zoomCode);
  return new ZoomError('zoom_request_failed', status, zoomCode);
}

export function createZoomClient(credentials: ZoomCredentials, fetchImpl: FetchLike = fetch): ZoomClient {
  let token: { value: string; expiresAt: number } | null = null;

  async function accessToken(): Promise<string> {
    if (token && token.expiresAt > Date.now() + 60_000) return token.value;
    const basic = btoa(`${credentials.clientId}:${credentials.clientSecret}`);
    const res = await fetchImpl(
      `${TOKEN_URL}?grant_type=account_credentials&account_id=${encodeURIComponent(credentials.accountId)}`,
      { method: 'POST', headers: { Authorization: `Basic ${basic}` } }
    );
    if (!res.ok) throw new ZoomError(res.status >= 500 ? 'zoom_unavailable' : 'zoom_auth_failed', res.status);
    const body = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!body.access_token) throw new ZoomError('zoom_auth_failed', res.status);
    token = { value: body.access_token, expiresAt: Date.now() + (body.expires_in ?? 3600) * 1000 };
    return token.value;
  }

  async function call<T>(method: string, path: string, body?: unknown, attempt = 0): Promise<T> {
    const res = await fetchImpl(`${API}${path}`, {
      method,
      headers: { Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    if (res.status === 401 && attempt === 0) {
      token = null; // expired early or revoked: fetch a new token once
      return call<T>(method, path, body, attempt + 1);
    }
    if (res.status === 429 && attempt < 2) {
      const wait = Math.min(Number(res.headers.get('retry-after')) || 1, 5);
      await new Promise((r) => setTimeout(r, wait * 1000));
      return call<T>(method, path, body, attempt + 1);
    }
    const text = await res.text();
    if (!res.ok) {
      let zoomCode: number | null = null;
      try {
        zoomCode = typeof JSON.parse(text).code === 'number' ? JSON.parse(text).code : null;
      } catch {
        // non-JSON error body
      }
      throw errorFor(res.status, zoomCode);
    }
    return (text ? JSON.parse(text) : {}) as T;
  }

  const enc = encodeURIComponent;
  return {
    async getUser(user) {
      const u = await call<{ type: number; status: string }>('GET', `/users/${enc(user)}`);
      return { type: u.type, status: u.status };
    },
    async createRecurringMeeting(host, spec) {
      const m = await call<{ id: number | string; occurrences?: ZoomMeeting['occurrences'] }>('POST', `/users/${enc(host)}/meetings`, {
        ...spec,
        type: 8,
        settings: {
          // "Register once, attend any occurrence", auto-approved, no Zoom emails (students join through RMS).
          approval_type: 0,
          registration_type: 1,
          registrants_email_notification: false,
          registrants_confirmation_email: false,
          join_before_host: false,
          meeting_authentication: false
        }
      });
      return { id: String(m.id), occurrences: m.occurrences ?? [] };
    },
    async deleteMeeting(meetingId) {
      await call('DELETE', `/meetings/${enc(meetingId)}?schedule_for_reminder=false&cancel_meeting_reminder=false`);
    },
    async deleteOccurrence(meetingId, occurrenceId) {
      await call(
        'DELETE',
        `/meetings/${enc(meetingId)}?occurrence_id=${enc(occurrenceId)}&schedule_for_reminder=false&cancel_meeting_reminder=false`
      );
    },
    async addRegistrant(meetingId, person) {
      const r = await call<{ registrant_id?: string; id?: string; join_url?: string }>('POST', `/meetings/${enc(meetingId)}/registrants`, person);
      const registrantId = r.registrant_id ?? r.id;
      if (!registrantId || !r.join_url) throw new ZoomError('zoom_request_failed', 201);
      return { registrantId, joinUrl: r.join_url };
    },
    async cancelRegistrant(meetingId, registrant) {
      await call('PUT', `/meetings/${enc(meetingId)}/registrants/status`, { action: 'cancel', registrants: [registrant] });
    },
    async listPastInstances(meetingId) {
      const r = await call<{ meetings?: Array<{ uuid?: string; start_time?: string }> }>('GET', `/past_meetings/${enc(meetingId)}/instances`);
      return (r.meetings ?? [])
        .filter((m): m is { uuid: string; start_time: string } => Boolean(m.uuid && m.start_time))
        .map((m) => ({ uuid: m.uuid, startTime: m.start_time }));
    },
    async listPastParticipants(instanceUuid) {
      const segments: ZoomParticipantSegment[] = [];
      let pageToken = '';
      let calls = 0;
      do {
        const query = `page_size=300${pageToken ? `&next_page_token=${enc(pageToken)}` : ''}`;
        const r = await call<{
          participants?: Array<{ registrant_id?: string; user_email?: string; name?: string; join_time?: string; leave_time?: string }>;
          next_page_token?: string;
        }>('GET', `/past_meetings/${encodeMeetingUuid(instanceUuid)}/participants?${query}`);
        calls++;
        for (const p of r.participants ?? []) {
          if (!p.join_time || !p.leave_time) continue;
          segments.push({
            registrantId: p.registrant_id || null,
            email: p.user_email || null,
            name: p.name?.trim().slice(0, 200) || null,
            joinTime: p.join_time,
            leaveTime: p.leave_time
          });
        }
        pageToken = r.next_page_token ?? '';
      } while (pageToken && calls < MAX_PARTICIPANT_PAGES);
      return { segments, calls };
    }
  };
}

let defaultClient: ZoomClient | null = null;

/** The client configured from Worker secrets, or null when Zoom is not configured (the feature then stays off). */
export function getZoomClient(): ZoomClient | null {
  const accountId = process.env.ZOOM_ACCOUNT_ID?.trim();
  const clientId = process.env.ZOOM_CLIENT_ID?.trim();
  const clientSecret = process.env.ZOOM_CLIENT_SECRET?.trim();
  if (!accountId || !clientId || !clientSecret) return null;
  defaultClient ??= createZoomClient({ accountId, clientId, clientSecret });
  return defaultClient;
}

export function isZoomConfigured(): boolean {
  return getZoomClient() !== null;
}
