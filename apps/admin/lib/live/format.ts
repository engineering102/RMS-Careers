const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const IST_OFFSET_MS = 330 * 60_000;

/** 'Mon, 14 Dec 2026' for an IST calendar date ('YYYY-MM-DD'); independent of the server's locale and time zone. */
export function formatClassDate(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  return `${DAYS[d.getUTCDay()]}, ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** '19:02' in IST, or '–'. */
export function formatIstClock(instant: Date | null): string {
  if (!instant) return '–';
  return new Date(instant.getTime() + IST_OFFSET_MS).toISOString().slice(11, 16);
}
