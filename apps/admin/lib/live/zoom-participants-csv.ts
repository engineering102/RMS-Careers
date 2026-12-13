import Papa from 'papaparse';

/**
 * Parses the participant CSV a Zoom admin exports for one past meeting (Zoom web portal: Reports → Usage →
 * Participants → Export), the fallback when the automatic fetch fails (live-attendance plan §6).
 *
 * The export may start with a meeting summary block (Meeting ID, Topic, …) before the participant table, so the
 * participant header is found by its columns: an email column plus join and leave times. Zoom writes times in the
 * exporting account's time zone without saying which; the RMS Zoom account runs on IST, so they are read as IST.
 * Rows without both times are skipped. The display name is kept only to list people who match no registration; the
 * file's other columns (IP data, location, …) are ignored and never stored.
 */

export interface CsvParticipant {
  /** Lower-cased email, or null for a guest without one. */
  email: string | null;
  /** Display name, kept only to describe someone who matches no registration. */
  name: string | null;
  joinTime: string;
  leaveTime: string;
}

export type ParticipantCsvResult =
  | { ok: true; participants: CsvParticipant[]; skippedRows: number }
  | { ok: false; error: 'empty' | 'no_participant_table' | 'no_valid_rows' | 'too_many_rows' };

export const MAX_CSV_ROWS = 5000;
const IST_OFFSET_MS = 330 * 60_000;

const normalise = (h: string) => h.replace(/^﻿/, '').trim().toLowerCase().replace(/\s+/g, ' ');
const isEmailHeader = (h: string) => h === 'email' || h === 'user email' || h === 'participant email' || h === 'e-mail';
const isJoinHeader = (h: string) => h.startsWith('join time');
const isLeaveHeader = (h: string) => h.startsWith('leave time');
const isNameHeader = (h: string) => h.startsWith('name') || h === 'participant' || h === 'user name';

/**
 * '12/15/2026 07:01:23 PM', '12/15/2026 19:01', '2026-12-15 19:01:23' or '2026-12-15T19:01:23' (IST) → ISO instant.
 * Null for anything else.
 */
export function parseZoomTime(raw: string): string | null {
  const text = raw.trim();
  let y: number, mo: number, d: number, h: number, mi: number, s: number;
  const us = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})[ ,]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp][Mm])?$/);
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (us) {
    [mo, d, y, h, mi] = [Number(us[1]), Number(us[2]), Number(us[3]), Number(us[4]), Number(us[5])];
    s = Number(us[6] ?? 0);
    const meridiem = us[7]?.toUpperCase();
    if (meridiem) {
      if (h < 1 || h > 12) return null;
      if (meridiem === 'AM' && h === 12) h = 0;
      if (meridiem === 'PM' && h !== 12) h += 12;
    }
  } else if (iso) {
    [y, mo, d, h, mi] = [Number(iso[1]), Number(iso[2]), Number(iso[3]), Number(iso[4]), Number(iso[5])];
    s = Number(iso[6] ?? 0);
  } else {
    return null;
  }
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return null;
  const utc = Date.UTC(y, mo - 1, d, h, mi, s) - IST_OFFSET_MS;
  const check = new Date(utc + IST_OFFSET_MS);
  if (check.getUTCDate() !== d || check.getUTCMonth() !== mo - 1) return null; // e.g. 31 Feb
  return new Date(utc).toISOString();
}

export function parseZoomParticipantsCsv(text: string): ParticipantCsvResult {
  if (!text.trim()) return { ok: false, error: 'empty' };
  const parsed = Papa.parse<string[]>(text, { skipEmptyLines: 'greedy' });
  const lines = parsed.data.filter((row) => Array.isArray(row));
  if (lines.length === 0) return { ok: false, error: 'empty' };

  const headerIndex = lines.findIndex((row) => {
    const cells = row.map(normalise);
    return cells.some(isEmailHeader) && cells.some(isJoinHeader) && cells.some(isLeaveHeader);
  });
  if (headerIndex < 0) return { ok: false, error: 'no_participant_table' };
  const header = lines[headerIndex].map(normalise);
  const emailAt = header.findIndex(isEmailHeader);
  const joinAt = header.findIndex(isJoinHeader);
  const leaveAt = header.findIndex(isLeaveHeader);
  const nameAt = header.findIndex(isNameHeader);

  const body = lines.slice(headerIndex + 1);
  if (body.length > MAX_CSV_ROWS) return { ok: false, error: 'too_many_rows' };

  const participants: CsvParticipant[] = [];
  let skippedRows = 0;
  for (const row of body) {
    const joinTime = parseZoomTime(row[joinAt] ?? '');
    const leaveTime = parseZoomTime(row[leaveAt] ?? '');
    if (!joinTime || !leaveTime || leaveTime < joinTime) {
      skippedRows += 1;
      continue;
    }
    const email = (row[emailAt] ?? '').trim().toLowerCase();
    const name = nameAt >= 0 ? (row[nameAt] ?? '').trim().slice(0, 200) || null : null;
    participants.push({ email: email.includes('@') ? email : null, name, joinTime, leaveTime });
  }
  if (participants.length === 0) return { ok: false, error: 'no_valid_rows' };
  return { ok: true, participants, skippedRows };
}
