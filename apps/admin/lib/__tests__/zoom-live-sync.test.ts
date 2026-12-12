import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));

import { ZoomError, createZoomClient, type ZoomClient } from '../zoom/client';
import {
  syncZoomSession,
  cancelZoomClassDate,
  deleteZoomSessionMeetings,
  runLiveSessionJob,
  checkZoomHost
} from '../zoom/live-sync';
import type { ZoomLiveStore, SeriesRow } from '../db/queries/zoom-live';

// 2026-12-14 is a Monday; 12:00 IST.
const NOW = new Date('2026-12-14T06:30:00Z');
const SESSION = {
  id: 'sess-1',
  batchId: 'batch-1',
  title: 'Batch 01 · DSA',
  zoomHostUser: 'host@example.com',
  recurrenceDays: [1, 2, 3, 4, 5, 6],
  startTime: '19:00',
  durationMinutes: 60,
  startsOn: '2026-12-14',
  endsOn: null
};

function fakeStore(init: { series?: SeriesRow[]; enrolled?: number[]; registered?: Array<{ studentId: number; status: 'active' | 'cancelled' }> } = {}) {
  const series: SeriesRow[] = [...(init.series ?? [])];
  const registrations = new Map<string, Array<{ studentId: number; status: 'active' | 'cancelled'; zoomRegistrantId: string; email: string }>>();
  for (const s of series) {
    registrations.set(s.id, (init.registered ?? []).map((r) => ({ ...r, zoomRegistrantId: `zr-${r.studentId}`, email: `s${r.studentId}@example.com` })));
  }
  const store = {
    syncResults: [] as Array<string | null>,
    insertedSeries: [] as Array<{ zoomMeetingId: string; dates: string[]; occurrenceIds: Map<string, string> }>,
    cancelledOccurrences: [] as string[],
    getSession: vi.fn(async (id: string) => (id === SESSION.id ? SESSION : null)),
    listSessionIdsToSync: vi.fn(async () => [SESSION.id]),
    listSeries: vi.fn(async () => [...series].sort((a, b) => b.lastDate.localeCompare(a.lastDate))),
    markFinishedSeries: vi.fn(async () => {}),
    insertSeries: vi.fn(async (_sid: string, s: { zoomMeetingId: string; dates: string[]; occurrenceIds: Map<string, string> }) => {
      store.insertedSeries.push(s);
      const id = `series-${series.length + 1}`;
      series.push({ id, zoomMeetingId: s.zoomMeetingId, firstDate: s.dates[0], lastDate: s.dates[s.dates.length - 1], status: 'active' });
      registrations.set(id, []);
      return id;
    }),
    markSeriesDeleted: vi.fn(async (id: string) => {
      series.find((s) => s.id === id)!.status = 'deleted';
    }),
    listEnrolledStudents: vi.fn(async () =>
      (init.enrolled ?? []).map((studentId) => ({ studentId, email: `s${studentId}@example.com`, fullName: `Student ${studentId}` }))
    ),
    listRegistrations: vi.fn(async (seriesId: string) => registrations.get(seriesId) ?? []),
    saveRegistration: vi.fn(async (seriesId: string, _b: string, studentId: number, zoomRegistrantId: string) => {
      const list = registrations.get(seriesId)!;
      const existing = list.find((r) => r.studentId === studentId);
      if (existing) Object.assign(existing, { status: 'active', zoomRegistrantId });
      else list.push({ studentId, status: 'active', zoomRegistrantId, email: `s${studentId}@example.com` });
    }),
    markRegistrationCancelled: vi.fn(async (seriesId: string, studentId: number) => {
      registrations.get(seriesId)!.find((r) => r.studentId === studentId)!.status = 'cancelled';
    }),
    getOccurrence: vi.fn(async (_sid: string, classDate: string) =>
      classDate === '2026-12-20'
        ? { id: 'occ-1', status: 'scheduled', zoomOccurrenceId: '1797800000000', zoomMeetingId: '900' }
        : null
    ),
    markOccurrenceCancelled: vi.fn(async (id: string) => {
      store.cancelledOccurrences.push(id);
    }),
    recordSyncResult: vi.fn(async (_id: string, error: string | null) => {
      store.syncResults.push(error);
    })
  };
  return store;
}

function fakeClient(overrides: Partial<ZoomClient> = {}): ZoomClient & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    getUser: vi.fn(async () => ({ type: 2, status: 'active' })),
    createRecurringMeeting: vi.fn(async (_host, spec) => {
      calls.push(`create:${spec.recurrence.end_times}`);
      return { id: '900', occurrences: [{ occurrence_id: 'o1', start_time: '2026-12-14T13:30:00Z' }] };
    }),
    deleteMeeting: vi.fn(async (id) => {
      calls.push(`delete:${id}`);
    }),
    deleteOccurrence: vi.fn(async (id, occ) => {
      calls.push(`deleteOcc:${id}:${occ}`);
    }),
    addRegistrant: vi.fn(async (_m, p) => {
      calls.push(`register:${p.email}`);
      return { registrantId: `zr-${p.email}`, joinUrl: 'https://zoom.us/w/900?tk=secret' };
    }),
    cancelRegistrant: vi.fn(async (_m, r) => {
      calls.push(`cancel:${r.id}`);
    }),
    listPastInstances: vi.fn(async () => []),
    listPastParticipants: vi.fn(async () => ({ segments: [], calls: 1 })),
    ...overrides
  };
}

const asStore = (s: ReturnType<typeof fakeStore>) => s as unknown as ZoomLiveStore;

describe('syncZoomSession', () => {
  it('creates the first 60-class series and registers every enrolled student', async () => {
    const store = fakeStore({ enrolled: [1, 2, 3] });
    const client = fakeClient();
    const outcome = await syncZoomSession(SESSION.id, { client, store: asStore(store), now: NOW, budget: { calls: 100 } });

    expect(outcome).toMatchObject({ seriesCreated: 1, registered: 3, cancelled: 0, pending: false, error: null });
    expect(client.calls[0]).toBe('create:60');
    expect(store.insertedSeries[0].dates[0]).toBe('2026-12-14');
    expect(store.insertedSeries[0].occurrenceIds.get('2026-12-14')).toBe('o1');
    expect(store.syncResults).toEqual([null]);
  });

  it('only fills the gaps on a later run: new students in, students who left out', async () => {
    const series: SeriesRow = { id: 's1', zoomMeetingId: '900', firstDate: '2026-12-14', lastDate: '2027-02-24', status: 'active' };
    const store = fakeStore({
      series: [series],
      enrolled: [1, 3],
      registered: [
        { studentId: 1, status: 'active' },
        { studentId: 2, status: 'active' }
      ]
    });
    const client = fakeClient();
    const outcome = await syncZoomSession(SESSION.id, { client, store: asStore(store), now: NOW, budget: { calls: 100 } });

    expect(outcome).toMatchObject({ seriesCreated: 0, registered: 1, cancelled: 1 });
    expect(client.calls).toEqual(['cancel:zr-2', 'register:s3@example.com']);
  });

  it('stops when the budget runs out and reports the run as pending', async () => {
    const store = fakeStore({ enrolled: [1, 2, 3, 4] });
    const client = fakeClient();
    const outcome = await syncZoomSession(SESSION.id, { client, store: asStore(store), now: NOW, budget: { calls: 3 } });

    expect(outcome).toMatchObject({ seriesCreated: 1, registered: 2, pending: true });
  });

  it('skips a student Zoom rejects, carries on, and records registration_failed', async () => {
    const store = fakeStore({ enrolled: [1, 2] });
    const client = fakeClient({
      addRegistrant: vi.fn(async (_m, p) => {
        if (p.email === 's1@example.com') throw new ZoomError('zoom_bad_request', 400, 300);
        return { registrantId: 'zr', joinUrl: 'https://zoom.us/w/1?tk=x' };
      })
    });
    const outcome = await syncZoomSession(SESSION.id, { client, store: asStore(store), now: NOW, budget: { calls: 100 } });

    expect(outcome).toMatchObject({ registered: 1, failedRegistrations: 1, error: 'registration_failed' });
    expect(store.syncResults).toEqual(['registration_failed']);
  });

  it('records a short code, never a Zoom message, when Zoom fails', async () => {
    const store = fakeStore({ enrolled: [1] });
    const client = fakeClient({
      createRecurringMeeting: vi.fn(async () => {
        throw new ZoomError('zoom_unavailable', 503);
      })
    });
    const outcome = await syncZoomSession(SESSION.id, { client, store: asStore(store), now: NOW, budget: { calls: 100 } });

    expect(outcome.error).toBe('zoom_unavailable');
    expect(store.syncResults).toEqual(['zoom_unavailable']);
    expect(store.insertSeries).not.toHaveBeenCalled();
  });

  it('does nothing for a session that is not Zoom-managed', async () => {
    const store = fakeStore();
    const outcome = await syncZoomSession('other', { client: fakeClient(), store: asStore(store), now: NOW, budget: { calls: 10 } });
    expect(outcome.seriesCreated + outcome.registered).toBe(0);
    expect(store.recordSyncResult).not.toHaveBeenCalled();
  });
});

describe('cancelZoomClassDate', () => {
  it('cancels the occurrence in Zoom and in our records', async () => {
    const store = fakeStore();
    const client = fakeClient();
    expect(await cancelZoomClassDate(SESSION.id, '2026-12-20', { client, store: asStore(store), now: NOW })).toEqual({ ok: true });
    expect(client.calls).toEqual(['deleteOcc:900:1797800000000']);
    expect(store.cancelledOccurrences).toEqual(['occ-1']);
  });

  it('refuses past dates and unknown dates', async () => {
    const store = fakeStore();
    const deps = { client: fakeClient(), store: asStore(store), now: NOW };
    expect(await cancelZoomClassDate(SESSION.id, '2026-12-01', deps)).toEqual({ ok: false, error: 'in_past' });
    expect(await cancelZoomClassDate(SESSION.id, '2026-12-21', deps)).toEqual({ ok: false, error: 'not_found' });
  });
});

describe('deleteZoomSessionMeetings', () => {
  it('deletes every live series and tolerates meetings already deleted in Zoom', async () => {
    const store = fakeStore({
      series: [
        { id: 'a', zoomMeetingId: '1', firstDate: '2026-12-14', lastDate: '2027-02-24', status: 'active' },
        { id: 'b', zoomMeetingId: '2', firstDate: '2027-02-25', lastDate: '2027-05-06', status: 'active' }
      ]
    });
    const client = fakeClient({
      deleteMeeting: vi.fn(async (id: string) => {
        if (id === '2') throw new ZoomError('zoom_not_found', 404, 3001);
      })
    });
    expect(await deleteZoomSessionMeetings(SESSION.id, { client, store: asStore(store) })).toEqual({ ok: true });
    expect(store.markSeriesDeleted).toHaveBeenCalledTimes(2);
  });
});

describe('runLiveSessionJob', () => {
  it('summarises counts only', async () => {
    const store = fakeStore({ enrolled: [1, 2] });
    const summary = await runLiveSessionJob({ client: fakeClient(), store: asStore(store), now: NOW, budget: { calls: 50 } });
    expect(summary).toEqual({ sessions: 1, seriesCreated: 1, registered: 2, cancelled: 0, failedRegistrations: 0, errors: 0, pending: false });
    expect(JSON.stringify(summary)).not.toMatch(/@|zoom\.us/);
  });
});

describe('checkZoomHost', () => {
  it('requires an active, licensed host', async () => {
    expect(await checkZoomHost(fakeClient(), 'h')).toBeNull();
    expect(await checkZoomHost(fakeClient({ getUser: vi.fn(async () => ({ type: 1, status: 'active' })) }), 'h')).toBe('host_not_licensed');
    expect(
      await checkZoomHost(fakeClient({ getUser: vi.fn(async () => Promise.reject(new ZoomError('zoom_not_found', 404, 1001))) }), 'h')
    ).toBe('host_not_found');
  });
});

describe('createZoomClient', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    fetchMock = vi.fn(async (url: string) => {
      if (url.startsWith('https://zoom.us/oauth/token')) {
        return new Response(JSON.stringify({ access_token: 'tok', expires_in: 3600 }), { status: 200 });
      }
      if (url.includes('/registrants')) {
        return new Response(JSON.stringify({ code: 300, message: 'Invalid email s1@example.com' }), { status: 400 });
      }
      return new Response(JSON.stringify({ id: 123, occurrences: [] }), { status: 201 });
    });
  });

  it('fetches a token once and reuses it', async () => {
    const client = createZoomClient({ accountId: 'a', clientId: 'c', clientSecret: 's' }, fetchMock);
    await client.createRecurringMeeting('h@example.com', {
      topic: 't',
      start_time: '2026-12-14T19:00:00',
      timezone: 'Asia/Kolkata',
      duration: 60,
      recurrence: { type: 2, repeat_interval: 1, weekly_days: '2', end_times: 1 }
    });
    await client.deleteMeeting('123');
    expect(fetchMock.mock.calls.filter(([u]) => String(u).includes('oauth/token'))).toHaveLength(1);
    const createBody = JSON.parse(fetchMock.mock.calls[1][1].body);
    expect(createBody).toMatchObject({ type: 8, settings: { registration_type: 1, approval_type: 0, registrants_confirmation_email: false } });
  });

  it('throws a coded error without Zoom’s message (which can contain an email)', async () => {
    const client = createZoomClient({ accountId: 'a', clientId: 'c', clientSecret: 's' }, fetchMock);
    const error = await client.addRegistrant('123', { email: 's1@example.com', first_name: 'S', last_name: '1' }).catch((e) => e);
    expect(error).toBeInstanceOf(ZoomError);
    expect(error.code).toBe('zoom_bad_request');
    expect(error.message).not.toContain('@');
  });
});
