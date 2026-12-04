import { NextResponse } from 'next/server';
import { db, tutors } from '@rms/db';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };

/**
 * Unauthenticated health check for the post-deploy smoke test (scripts/ci/smoke.mjs). One read of `tutors` proves the
 * Worker reaches the database and the tutor schema is there. The answer is only `{ ok }`: no rows, counts, timings or
 * driver errors. /api/* is outside the middleware matcher.
 */
export async function GET() {
  if (!process.env.POSTGRES_URL) return NextResponse.json({ ok: false }, { status: 503, headers: NO_STORE });
  try {
    await db.select({ id: tutors.id }).from(tutors).limit(1);
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  } catch (error) {
    console.error(JSON.stringify({ evt: 'tutor.health', outcome: 'error', name: error instanceof Error ? error.name : 'unknown' }));
    return NextResponse.json({ ok: false }, { status: 503, headers: NO_STORE });
  }
}
