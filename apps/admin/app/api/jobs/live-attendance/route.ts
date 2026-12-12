import { NextResponse } from 'next/server';
import { zoomLiveStore } from '@/lib/db/queries';
import { getZoomClient } from '@/lib/zoom/client';
import { checkJobToken } from '@/lib/zoom/job-auth';
import { runLiveSessionJob } from '@/lib/zoom/live-sync';

/**
 * Scheduled live-session job (live-attendance plan §4, D-6), called every 30 minutes by the GitHub Actions workflow
 * .github/workflows/live-attendance-sync.yml with `Authorization: Bearer <LIVE_JOB_TOKEN>`.
 * Phase 1: creates and rolls over Zoom series, and keeps student registrations in step with enrolments.
 * Idempotent: a late, doubled or interrupted run is harmless. The response holds counts only (the workflow log is
 * public): no names, emails, links or Zoom ids.
 * Not covered by the admin auth middleware (its matcher excludes /api); the bearer token is the only way in.
 */

export const dynamic = 'force-dynamic';

const DEFAULT_BUDGET = 300;

export async function POST(request: Request) {
  const auth = await checkJobToken(request.headers.get('authorization'), process.env.LIVE_JOB_TOKEN);
  if (auth === 'not_configured') return NextResponse.json({ ok: false, error: 'not_configured' }, { status: 503 });
  if (auth !== 'ok') return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 });

  const client = getZoomClient();
  if (!client) return NextResponse.json({ ok: true, skipped: 'zoom_not_configured' });

  const budget = Number(process.env.LIVE_JOB_ZOOM_BUDGET) || DEFAULT_BUDGET;
  try {
    const summary = await runLiveSessionJob({ client, store: zoomLiveStore, now: new Date(), budget: { calls: budget } });
    return NextResponse.json({ ok: true, ...summary });
  } catch (error) {
    console.error('Live session job failed:', error instanceof Error ? error.name : 'unknown');
    return NextResponse.json({ ok: false, error: 'job_failed' }, { status: 500 });
  }
}
