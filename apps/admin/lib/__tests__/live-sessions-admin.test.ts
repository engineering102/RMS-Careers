import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  getBatchById: vi.fn(),
  getBatchLiveSession: vi.fn(),
  getZoomClient: vi.fn(),
  createLiveSession: vi.fn(),
  updateLiveSession: vi.fn(),
  setLiveSessionPublished: vi.fn(),
  deleteLiveSession: vi.fn()
}));
vi.mock('@/lib/authz', () => ({ requireAdmin: mocks.requireAdmin }));
vi.mock('@/lib/db/queries', () => ({
  getBatchById: mocks.getBatchById,
  getBatchLiveSession: mocks.getBatchLiveSession,
  zoomLiveStore: {},
  createLiveSession: mocks.createLiveSession,
  updateLiveSession: mocks.updateLiveSession,
  setLiveSessionPublished: mocks.setLiveSessionPublished,
  deleteLiveSession: mocks.deleteLiveSession
}));
vi.mock('@/lib/zoom/client', () => ({ getZoomClient: mocks.getZoomClient, ZoomError: class extends Error {} }));

import { liveSessionSchema } from '../../app/(admin)/batches/[batchId]/live-lectures/schema';
import {
  createLiveSessionAction,
  updateLiveSessionAction,
  setLiveSessionPublishedAction,
  deleteLiveSessionAction
} from '../../app/(admin)/batches/[batchId]/live-lectures/actions';

const BATCH = '9d2e3f1c-1111-4222-8333-444444444444';
const SESSION = 'ae3f4a2d-1111-4222-8333-444444444444';

const valid = {
  title: '  DSA Live  ',
  description: '',
  meetingUrl: 'https://us06web.zoom.us/j/12345678901?pwd=abc',
  joiningInstructions: 'Join 5 minutes early',
  recurrenceDays: [5, 1, 3],
  startTime: '19:00',
  durationMinutes: 90,
  startsOn: '',
  endsOn: '',
  isPublished: true
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAdmin.mockResolvedValue({ ok: true, userId: 'admin-1', role: 'admin' });
  mocks.getBatchById.mockResolvedValue({ id: BATCH });
  mocks.getBatchLiveSession.mockResolvedValue({ id: SESSION, deliveryMode: 'manual_link' });
  mocks.getZoomClient.mockReturnValue(null);
});

describe('liveSessionSchema', () => {
  it('normalises a valid session', () => {
    const parsed = liveSessionSchema.safeParse(valid);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data).toEqual({
        title: 'DSA Live',
        description: null,
        deliveryMode: 'manual_link',
        meetingUrl: 'https://us06web.zoom.us/j/12345678901?pwd=abc',
        zoomHostUser: null,
        attendanceThresholdPercent: 60,
        joiningInstructions: 'Join 5 minutes early',
        recurrenceDays: [1, 3, 5],
        startTime: '19:00',
        durationMinutes: 90,
        startsOn: null,
        endsOn: null,
        isPublished: true
      });
    }
  });

  it.each([
    ['meetingUrl', { meetingUrl: 'https://meet.google.com/abc-defg-hij' }],
    ['recurrenceDays', { recurrenceDays: [] }],
    ['startTime', { startTime: '25:00' }],
    ['durationMinutes', { durationMinutes: 10 }],
    ['endsOn', { startsOn: '2026-11-10', endsOn: '2026-11-01' }],
    ['recurrenceDays', { recurrenceDays: [1], startsOn: '2026-11-04', endsOn: '2026-11-04' }],
    ['title', { title: '   ' }]
  ])('reports a %s error on that field', (field, overrides) => {
    const parsed = liveSessionSchema.safeParse({ ...valid, ...overrides });
    expect(parsed.success).toBe(false);
    if (!parsed.success) expect(Object.keys(parsed.error.flatten().fieldErrors)).toContain(field);
  });
});

describe('live session actions', () => {
  it('creates with the admin as creator', async () => {
    expect(await createLiveSessionAction(BATCH, valid)).toEqual({ success: true });
    expect(mocks.createLiveSession).toHaveBeenCalledWith(BATCH, expect.objectContaining({ title: 'DSA Live', recurrenceDays: [1, 3, 5] }), 'admin-1');
  });

  it('returns field errors without saving', async () => {
    const res = await createLiveSessionAction(BATCH, { ...valid, meetingUrl: 'http://zoom.us/j/1234567890' });
    expect(res.success).toBe(false);
    if (!res.success) expect(res.fieldErrors?.meetingUrl?.[0]).toMatch(/https/);
    expect(mocks.createLiveSession).not.toHaveBeenCalled();
  });

  it('refuses non-admins, invalid ids and unknown batches', async () => {
    mocks.requireAdmin.mockResolvedValueOnce({ ok: false, error: 'Forbidden.' });
    expect((await createLiveSessionAction(BATCH, valid)).success).toBe(false);
    expect((await deleteLiveSessionAction(BATCH, 'nope')).success).toBe(false);
    mocks.getBatchById.mockResolvedValueOnce(null);
    expect(await setLiveSessionPublishedAction(BATCH, SESSION, true)).toEqual({ success: false, error: 'Batch not found.' });
    expect(mocks.createLiveSession).not.toHaveBeenCalled();
    expect(mocks.deleteLiveSession).not.toHaveBeenCalled();
    expect(mocks.setLiveSessionPublished).not.toHaveBeenCalled();
  });

  it('reports a session that is not in this batch', async () => {
    mocks.getBatchLiveSession.mockResolvedValue(null);
    mocks.updateLiveSession.mockResolvedValue(false);
    mocks.deleteLiveSession.mockResolvedValue(false);
    mocks.setLiveSessionPublished.mockResolvedValue(false);
    expect(await updateLiveSessionAction(BATCH, SESSION, valid)).toEqual({ success: false, error: 'Live session not found.' });
    expect(await deleteLiveSessionAction(BATCH, SESSION)).toEqual({ success: false, error: 'Live session not found.' });
    expect(await setLiveSessionPublishedAction(BATCH, SESSION, false)).toEqual({ success: false, error: 'Live session not found.' });
  });

  it('updates, publishes and deletes within the batch', async () => {
    mocks.updateLiveSession.mockResolvedValue(true);
    mocks.setLiveSessionPublished.mockResolvedValue(true);
    mocks.deleteLiveSession.mockResolvedValue(true);
    expect(await updateLiveSessionAction(BATCH, SESSION, valid)).toEqual({ success: true });
    expect(mocks.updateLiveSession).toHaveBeenCalledWith(BATCH, SESSION, expect.any(Object));
    expect(await setLiveSessionPublishedAction(BATCH, SESSION, false)).toEqual({ success: true });
    expect(await deleteLiveSessionAction(BATCH, SESSION)).toEqual({ success: true });
  });

  it('refuses Zoom-managed sessions while Zoom is not connected, and never switches delivery type', async () => {
    const zoom = { ...valid, meetingUrl: null, deliveryMode: 'zoom_managed' as const, zoomHostUser: 'tutor@example.com' };
    const created = await createLiveSessionAction(BATCH, zoom);
    expect(created.success).toBe(false);
    if (!created.success) expect(created.error).toMatch(/Zoom is not connected/);
    expect(mocks.createLiveSession).not.toHaveBeenCalled();

    const switched = await updateLiveSessionAction(BATCH, SESSION, zoom);
    expect(switched.success).toBe(false);
    if (!switched.success) expect(switched.error).toMatch(/cannot be changed/);
    expect(mocks.updateLiveSession).not.toHaveBeenCalled();
  });

  it('keeps the schedule and host of a Zoom-managed session fixed', async () => {
    mocks.getBatchLiveSession.mockResolvedValue({
      id: SESSION,
      deliveryMode: 'zoom_managed',
      zoomHostUser: 'tutor@example.com',
      recurrenceDays: [1, 3, 5],
      startTime: '19:00',
      durationMinutes: 90,
      startsOn: null,
      endsOn: null
    });
    mocks.updateLiveSession.mockResolvedValue(true);
    const zoom = { ...valid, meetingUrl: null, deliveryMode: 'zoom_managed' as const, zoomHostUser: 'tutor@example.com' };
    expect(await updateLiveSessionAction(BATCH, SESSION, { ...zoom, attendanceThresholdPercent: 75 })).toEqual({ success: true });
    const moved = await updateLiveSessionAction(BATCH, SESSION, { ...zoom, startTime: '20:00' });
    expect(moved.success).toBe(false);
    if (!moved.success) expect(moved.error).toMatch(/fixed/);
    expect(mocks.updateLiveSession).toHaveBeenCalledTimes(1);
  });
});
