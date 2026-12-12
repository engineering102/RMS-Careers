import { describe, it, expect } from 'vitest';
import { checkJobToken } from '../zoom/job-auth';
import { liveSessionSchema } from '../../app/(admin)/batches/[batchId]/live-lectures/schema';

const TOKEN = 'x'.repeat(40);

describe('checkJobToken', () => {
  it('stays closed until a long enough secret is configured', async () => {
    expect(await checkJobToken(`Bearer ${TOKEN}`, undefined)).toBe('not_configured');
    expect(await checkJobToken('Bearer short', 'short')).toBe('not_configured');
  });

  it('accepts only the exact bearer token', async () => {
    expect(await checkJobToken(`Bearer ${TOKEN}`, TOKEN)).toBe('ok');
    expect(await checkJobToken(`bearer ${TOKEN}`, TOKEN)).toBe('ok');
    expect(await checkJobToken(`Bearer ${TOKEN}y`, TOKEN)).toBe('unauthorized');
    expect(await checkJobToken(TOKEN, TOKEN)).toBe('unauthorized');
    expect(await checkJobToken(null, TOKEN)).toBe('unauthorized');
  });
});

describe('liveSessionSchema delivery modes', () => {
  const base = {
    title: 'DSA',
    recurrenceDays: [1, 3],
    startTime: '19:00',
    durationMinutes: 60,
    startsOn: '2026-12-14',
    endsOn: null
  };

  it('keeps the 0006 behaviour for pasted links', () => {
    const r = liveSessionSchema.safeParse({ ...base, meetingUrl: 'https://zoom.us/j/1234567890', zoomHostUser: 'ignored@example.com' });
    expect(r.success && r.data).toMatchObject({ deliveryMode: 'manual_link', meetingUrl: 'https://zoom.us/j/1234567890', zoomHostUser: null });
  });

  it('requires a host email instead of a link for Zoom-managed sessions, and defaults the threshold to 60', () => {
    const ok = liveSessionSchema.safeParse({ ...base, deliveryMode: 'zoom_managed', zoomHostUser: ' Tutor@Example.com ' });
    expect(ok.success && ok.data).toMatchObject({ meetingUrl: null, zoomHostUser: 'tutor@example.com', attendanceThresholdPercent: 60 });

    const missing = liveSessionSchema.safeParse({ ...base, deliveryMode: 'zoom_managed', zoomHostUser: '' });
    expect(missing.success).toBe(false);
    if (!missing.success) expect(missing.error.flatten().fieldErrors.zoomHostUser).toBeDefined();
  });

  it('accepts a changed threshold between 1 and 100 only', () => {
    const zoom = { ...base, deliveryMode: 'zoom_managed' as const, zoomHostUser: 'h@example.com' };
    expect(liveSessionSchema.safeParse({ ...zoom, attendanceThresholdPercent: 75 }).success).toBe(true);
    expect(liveSessionSchema.safeParse({ ...zoom, attendanceThresholdPercent: 0 }).success).toBe(false);
    expect(liveSessionSchema.safeParse({ ...zoom, attendanceThresholdPercent: 101 }).success).toBe(false);
  });
});
