import { describe, it, expect, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { ZoomError, createZoomClient, encodeMeetingUuid, type ZoomClient } from '../zoom/client';
import { runAttendanceSync, syncClassAttendance } from '../zoom/attendance-sync';
import type { OccurrenceContext, ZoomAttendanceStore } from '../db/queries/zoom-attendance';
import type { ComputedAttendance, TicketAtClass } from '@rms/academic/live-attendance';

// Class on Mon 14 Dec 2026, 19:00–20:00 IST (13:30–14:30 UTC).
const occurrence = (overrides: Partial<OccurrenceContext> = {}): OccurrenceContext => ({
  id: 'occ-14',
  liveSessionId: 'sess',
  batchId: 'batch',
  seriesId: 'series',
  zoomMeetingId: '900',
  classDate: '2026-12-14',
  status: 'scheduled',
  occurrenceThreshold: null,
  startTime: '19:00',
  durationMinutes: 60,
  sessionThreshold: 60,
  zoomHostUser: 'host@rms.test',
  ...overrides
});

const tickets: TicketAtClass[] = [1, 2].map((studentId) => ({
  studentId,
  batchId: 'batch',
  zoomRegistrantId: `r${studentId}`,
  status: 'active',
  createdAt: new Date('2026-12-01T00:00:00Z'),
  cancelledAt: null
}));

function fakeStore(due: OccurrenceContext[] = []) {
  const saved: Array<{ occurrenceId: string; rows: readonly ComputedAttendance[] }> = [];
  const marks: Array<{ id: string; result: unknown }> = [];
  const store = {
    saved,
    marks,
    listUnsyncedOccurrences: vi.fn(async () => due),
    getOccurrenceContext: vi.fn(async () => null),
    listSeriesTickets: vi.fn(async () => tickets),
    saveClassAttendance: vi.fn(async (occurrenceId: string, rows: readonly ComputedAttendance[]) => {
      saved.push({ occurrenceId, rows });
    }),
    saveUnmatchedParticipants: vi.fn(async () => {}),
    markOccurrence: vi.fn(async (id: string, result: unknown) => {
      marks.push({ id, result });
    })
  };
  return store;
}
const asStore = (s: ReturnType<typeof fakeStore>) => s as unknown as ZoomAttendanceStore;

function fakeClient(overrides: Partial<ZoomClient> = {}): ZoomClient {
  return {
    getUser: vi.fn(),
    createRecurringMeeting: vi.fn(),
    deleteMeeting: vi.fn(),
    deleteOccurrence: vi.fn(),
    addRegistrant: vi.fn(),
    cancelRegistrant: vi.fn(),
    listPastInstances: vi.fn(async () => [{ uuid: 'u14', startTime: '2026-12-14T13:28:00Z' }]),
    listPastParticipants: vi.fn(async () => ({
      calls: 1,
      segments: [
        { registrantId: 'r1', email: null, joinTime: '2026-12-14T13:29:00Z', leaveTime: '2026-12-14T14:31:00Z' },
        { registrantId: 'r2', email: null, joinTime: '2026-12-14T13:30:00Z', leaveTime: '2026-12-14T13:45:00Z' },
        { registrantId: null, email: 'host@rms.test', joinTime: '2026-12-14T13:25:00Z', leaveTime: '2026-12-14T14:35:00Z' }
      ]
    })),
    ...overrides
  } as ZoomClient;
}

const AFTER = new Date('2026-12-14T14:45:00Z'); // 15 minutes after the class

describe('syncClassAttendance', () => {
  it('stores one row per ticket holder and stamps the threshold on the class', async () => {
    const store = fakeStore();
    const budget = { calls: 10 };
    expect(await syncClassAttendance(occurrence(), { client: fakeClient(), store: asStore(store), now: AFTER, budget })).toBe('held');
    expect(store.saved[0].rows.map((r) => [r.studentId, r.minutesAttended, r.status])).toEqual([
      [1, 60, 'present'],
      [2, 15, 'absent']
    ]);
    expect(store.marks).toEqual([{ id: 'occ-14', result: { status: 'held', thresholdPercent: 60, syncError: null } }]);
    expect(budget.calls).toBe(8);
  });

  it('keeps the threshold a class was first synced with', async () => {
    const store = fakeStore();
    await syncClassAttendance(occurrence({ occurrenceThreshold: 25, sessionThreshold: 80 }), { client: fakeClient(), store: asStore(store), now: AFTER, budget: { calls: 10 } });
    expect(store.saved[0].rows.map((r) => r.status)).toEqual(['present', 'present']);
  });

  it('waits until 10 minutes after the class, and skips cancelled classes', async () => {
    const client = fakeClient();
    const store = fakeStore();
    expect(await syncClassAttendance(occurrence(), { client, store: asStore(store), now: new Date('2026-12-14T14:35:00Z'), budget: { calls: 10 } })).toBe('not_ended');
    expect(await syncClassAttendance(occurrence({ status: 'cancelled' }), { client, store: asStore(store), now: AFTER, budget: { calls: 10 } })).toBe('cancelled');
    expect(client.listPastInstances).not.toHaveBeenCalled();
  });

  it('waits for a missing report, then marks the class as not held on Zoom after a day', async () => {
    const client = fakeClient({ listPastInstances: vi.fn(async () => { throw new ZoomError('zoom_not_found', 404); }) });
    const store = fakeStore();
    expect(await syncClassAttendance(occurrence(), { client, store: asStore(store), now: AFTER, budget: { calls: 10 } })).toBe('waiting');
    expect(await syncClassAttendance(occurrence(), { client, store: asStore(store), now: new Date('2026-12-15T15:00:00Z'), budget: { calls: 10 } })).toBe('no_data');
    expect(store.marks.map((m) => m.result)).toEqual([{ syncError: 'report_not_ready' }, { status: 'no_data', syncError: null }]);
    expect(store.saved).toEqual([]);
  });

  it('records a short code on a Zoom error and never Zoom’s text', async () => {
    const client = fakeClient({ listPastParticipants: vi.fn(async () => { throw new ZoomError('zoom_unavailable', 503); }) });
    const store = fakeStore();
    expect(await syncClassAttendance(occurrence(), { client, store: asStore(store), now: AFTER, budget: { calls: 10 } })).toBe('zoom_unavailable');
    expect(store.marks).toEqual([{ id: 'occ-14', result: { syncError: 'zoom_unavailable' } }]);
  });
});

describe('runAttendanceSync', () => {
  it('fetches each meeting’s instances once and stops when the budget runs out', async () => {
    const client = fakeClient({
      listPastInstances: vi.fn(async () => [
        { uuid: 'u14', startTime: '2026-12-14T13:28:00Z' },
        { uuid: 'u16', startTime: '2026-12-16T13:29:00Z' },
        { uuid: 'u18', startTime: '2026-12-18T13:29:00Z' }
      ])
    });
    const due = [occurrence(), occurrence({ id: 'occ-16', classDate: '2026-12-16' }), occurrence({ id: 'occ-18', classDate: '2026-12-18' })];
    const store = fakeStore(due);
    const summary = await runAttendanceSync({ client, store: asStore(store), now: new Date('2026-12-18T15:00:00Z'), budget: { calls: 3 } });
    expect(client.listPastInstances).toHaveBeenCalledTimes(1);
    expect(client.listPastParticipants).toHaveBeenCalledTimes(2);
    expect(summary).toEqual({ classesHeld: 2, classesWaiting: 0, classesNoData: 0, errors: 0, pending: true });
  });
});

describe('Zoom report calls', () => {
  it('double-encodes UUIDs that start with a slash or contain //', () => {
    expect(encodeMeetingUuid('abc+def==')).toBe('abc%2Bdef%3D%3D');
    expect(encodeMeetingUuid('/ab//c')).toBe('%252Fab%252F%252Fc');
  });

  it('reads every page of participants and keeps only ids, email, display name and times', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.startsWith('https://zoom.us/oauth/token')) return new Response(JSON.stringify({ access_token: 't', expires_in: 3600 }));
      const second = url.includes('next_page_token=p2');
      return new Response(
        JSON.stringify({
          participants: [
            { registrant_id: second ? 'r2' : 'r1', user_email: 'x@y.test', name: 'Someone', ip_address: '1.2.3.4', join_time: '2026-12-14T13:30:00Z', leave_time: '2026-12-14T14:00:00Z' },
            { name: 'No times' }
          ],
          next_page_token: second ? '' : 'p2'
        })
      );
    });
    const client = createZoomClient({ accountId: 'a', clientId: 'c', clientSecret: 's' }, fetchMock);
    const result = await client.listPastParticipants('/ab//c');
    expect(result.calls).toBe(2);
    expect(result.segments).toEqual([
      { registrantId: 'r1', email: 'x@y.test', name: 'Someone', joinTime: '2026-12-14T13:30:00Z', leaveTime: '2026-12-14T14:00:00Z' },
      { registrantId: 'r2', email: 'x@y.test', name: 'Someone', joinTime: '2026-12-14T13:30:00Z', leaveTime: '2026-12-14T14:00:00Z' }
    ]);
    expect(String(fetchMock.mock.calls[1][0])).toContain('/past_meetings/%252Fab%252F%252Fc/participants');
  });
});
