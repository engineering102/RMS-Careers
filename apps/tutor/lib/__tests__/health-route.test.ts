import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const { limit } = vi.hoisted(() => ({ limit: vi.fn() }));

vi.mock('@rms/db', () => ({
  tutors: { id: 'tutors.id' },
  db: { select: () => ({ from: () => ({ limit }) }) }
}));

import { GET } from '../../app/api/health/route';

describe('GET /api/health', () => {
  const saved = process.env.POSTGRES_URL;
  beforeEach(() => {
    process.env.POSTGRES_URL = 'postgres://unit:unit@db.invalid/unit';
    limit.mockReset();
  });
  afterEach(() => {
    if (saved === undefined) delete process.env.POSTGRES_URL;
    else process.env.POSTGRES_URL = saved;
  });

  it('answers 200 { ok: true } when the database read succeeds, never cached', async () => {
    limit.mockResolvedValue([{ id: 'secret-row-id' }]);
    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ ok: true });
    expect(limit).toHaveBeenCalledWith(1);
  });

  it('answers 503 without the driver error when the read fails', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    limit.mockRejectedValue(new Error('password authentication failed for user "x" at ep-host'));
    const res = await GET();
    expect(res.status).toBe(503);
    const body = await res.text();
    expect(JSON.parse(body)).toEqual({ ok: false });
    expect(body).not.toContain('password');
    expect(log.mock.calls.flat().join(' ')).not.toContain('password');
    log.mockRestore();
  });

  it('answers 503 without touching the database when POSTGRES_URL is unset', async () => {
    delete process.env.POSTGRES_URL;
    const res = await GET();
    expect(res.status).toBe(503);
    expect(limit).not.toHaveBeenCalled();
  });
});
