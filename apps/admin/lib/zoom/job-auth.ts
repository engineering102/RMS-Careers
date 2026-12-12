import { hashToken, timingSafeEqual } from '@rms/auth';

/**
 * Checks the bearer token of a scheduled-job request against the LIVE_JOB_TOKEN Worker secret. Both sides are hashed
 * before the constant-time compare, so neither the token's content nor its length leaks through timing.
 * Returns 'not_configured' when the secret is unset (or too short to be safe), so the endpoint stays closed.
 */
export async function checkJobToken(
  authorization: string | null,
  secret: string | undefined
): Promise<'ok' | 'unauthorized' | 'not_configured'> {
  const expected = secret?.trim();
  if (!expected || expected.length < 32) return 'not_configured';
  const match = /^Bearer\s+(\S+)$/i.exec(authorization ?? '');
  if (!match) return 'unauthorized';
  const [given, wanted] = await Promise.all([hashToken(match[1]), hashToken(expected)]);
  return timingSafeEqual(given, wanted) ? 'ok' : 'unauthorized';
}
