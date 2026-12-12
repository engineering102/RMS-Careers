import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('server-only', () => ({}));
const mocks = vi.hoisted(() => ({ requireStudentEntitlement: vi.fn(), resolveZoomJoin: vi.fn() }));
vi.mock('@/lib/db/queries/entitlements', () => ({ requireStudentEntitlement: mocks.requireStudentEntitlement }));
vi.mock('@/lib/db/queries/live-join', () => ({ resolveZoomJoin: mocks.resolveZoomJoin }));

import { GET } from '../../app/live/join/[sessionId]/route';

const SESSION = 'ae3f4a2d-1111-4222-8333-444444444444';
const BATCH = '9d2e3f1c-1111-4222-8333-444444444444';
const call = (id: string) =>
  GET(new NextRequest(`https://student.rms-careers.com/live/join/${id}`), { params: Promise.resolve({ sessionId: id }) });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireStudentEntitlement.mockResolvedValue({ student: { id: 7 } });
});

describe('GET /live/join/[sessionId]', () => {
  it('forwards to the personal Zoom link without caching it or passing a referrer', async () => {
    mocks.resolveZoomJoin.mockResolvedValue({ kind: 'zoom', url: 'https://us06web.zoom.us/w/91234567890?tk=abc' });
    const res = await call(SESSION);
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('https://us06web.zoom.us/w/91234567890?tk=abc');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    expect(mocks.resolveZoomJoin).toHaveBeenCalledWith(7, SESSION, expect.any(Date));
  });

  it('sends the student back to the batch calendar with a notice', async () => {
    mocks.resolveZoomJoin.mockResolvedValue({ kind: 'notice', batchId: BATCH, notice: 'cancelled', date: '2026-12-16' });
    const res = await call(SESSION);
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`https://student.rms-careers.com/batches/${BATCH}/live?join=cancelled&date=2026-12-16`);
  });

  it('answers 404 for a malformed id or a session the student cannot use', async () => {
    expect((await call('not-a-uuid')).status).toBe(404);
    expect(mocks.resolveZoomJoin).not.toHaveBeenCalled();
    mocks.resolveZoomJoin.mockResolvedValue({ kind: 'not_found' });
    const res = await call(SESSION);
    expect(res.status).toBe(404);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });
});
