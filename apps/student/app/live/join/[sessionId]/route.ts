import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { requireStudentEntitlement } from '@/lib/db/queries/entitlements';
import { resolveZoomJoin } from '@/lib/db/queries/live-join';

/**
 * The permanent Join link of a Zoom-managed live session (live-attendance plan, Phase 2). Signed-in students only
 * (the middleware sends everyone else to /login); a student of the session's batch is forwarded to their own Zoom
 * link, everyone else gets the same 404. The personal link only ever leaves the server in this redirect.
 */
export const dynamic = 'force-dynamic';

const sessionIdSchema = z.string().uuid();

function noStore<T extends NextResponse>(response: T): T {
  response.headers.set('Cache-Control', 'no-store');
  // The Zoom link carries the student's ticket; do not hand it on as a referrer.
  response.headers.set('Referrer-Policy', 'no-referrer');
  return response;
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ sessionId: string }> }) {
  const context = await requireStudentEntitlement();
  const { sessionId } = await params;
  const parsed = sessionIdSchema.safeParse(sessionId);
  if (!context.student || !parsed.success) return noStore(new NextResponse('Not found', { status: 404 }));

  const outcome = await resolveZoomJoin(context.student.id, parsed.data, new Date());
  if (outcome.kind === 'zoom') return noStore(NextResponse.redirect(outcome.url, 302));
  if (outcome.kind === 'not_found') return noStore(new NextResponse('Not found', { status: 404 }));

  const target = new URL(`/batches/${outcome.batchId}/live`, request.nextUrl.origin);
  target.searchParams.set('join', outcome.notice);
  if (outcome.date) target.searchParams.set('date', outcome.date);
  return noStore(NextResponse.redirect(target, 303));
}
