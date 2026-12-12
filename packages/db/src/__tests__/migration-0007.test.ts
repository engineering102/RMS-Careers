import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { splitStatements } from '../migration-runner';
import { batchLiveSessions, liveAttendance, liveSessionOccurrences, liveSessionRegistrants, liveSessionZoomSeries } from '../schema';

const drizzleDir = path.resolve(__dirname, '../../drizzle');
const journal = JSON.parse(readFileSync(path.join(drizzleDir, 'meta/_journal.json'), 'utf8')) as {
  entries: Array<{ idx: number; when: number; tag: string }>;
};
const TAG = '0007_zoom_live_sessions';
const sql = readFileSync(path.join(drizzleDir, `${TAG}.sql`), 'utf8');
const statements = splitStatements(sql);

describe('migration journal', () => {
  it('ends with 0007, after 0006', () => {
    expect(journal.entries.at(-1)?.tag).toBe(TAG);
    expect(journal.entries.at(-2)?.tag).toBe('0006_tutor_review_attribution_live_sessions');
  });
});

describe('0007 is additive and safe in one transaction', () => {
  const code = statements
    .join('\n')
    .replace(/^--.*$/gm, '')
    .replace(/ON (DELETE|UPDATE) (cascade|set null|no action|restrict)/gi, '');

  it('creates no enum and drops, renames, rewrites or deletes nothing', () => {
    expect(code).not.toMatch(/\bCREATE TYPE\b|\bALTER TYPE\b/i);
    expect(code).not.toMatch(/\bDROP (TABLE|COLUMN|INDEX|CONSTRAINT)\b|\bRENAME\b|\bTRUNCATE\b|\bDELETE\b|\bUPDATE\b|\bINSERT\b/i);
  });

  it('only relaxes meeting_url (no other column is altered)', () => {
    const alters = code.match(/ALTER COLUMN[^;]*/gi) ?? [];
    expect(alters).toEqual(['ALTER COLUMN "meeting_url" DROP NOT NULL']);
  });

  it('keeps a link required for pasted-link sessions and a host for Zoom-managed ones', () => {
    expect(sql).toContain(
      `CHECK (("delivery_mode" = 'manual_link' AND "meeting_url" IS NOT NULL) OR ("delivery_mode" = 'zoom_managed' AND "zoom_host_user" IS NOT NULL))`
    );
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS "delivery_mode" varchar\(16\) DEFAULT 'manual_link' NOT NULL/);
  });

  it('declares every CHECK constraint', () => {
    for (const name of [
      'bls_delivery_mode_chk',
      'bls_delivery_fields_chk',
      'bls_threshold_chk',
      'lszs_status_chk',
      'lszs_window_chk',
      'lso_status_chk',
      'lso_threshold_chk',
      'lsr_status_chk',
      'la_status_chk',
      'la_source_chk',
      'la_minutes_chk'
    ]) {
      expect(sql).toContain(`CONSTRAINT "${name}" CHECK`);
    }
  });

  it('splits into idempotent statements', () => {
    for (const s of statements) {
      const body = s.replace(/^--.*$/gm, '').trim();
      if (body.includes('DROP NOT NULL')) continue; // naturally idempotent
      expect(body).toMatch(/IF NOT EXISTS|EXCEPTION\s+WHEN duplicate_object/);
    }
  });
});

describe('schema.ts matches 0007', () => {
  const created = (table: string) => {
    const block = sql.slice(sql.indexOf(`CREATE TABLE IF NOT EXISTS "${table}"`));
    return [...block.slice(0, block.indexOf(');')).matchAll(/^\t"([a-z_]+)" /gm)].map((m) => m[1]).sort();
  };

  it.each([
    ['live_session_zoom_series', liveSessionZoomSeries],
    ['live_session_occurrences', liveSessionOccurrences],
    ['live_session_registrants', liveSessionRegistrants],
    ['live_attendance', liveAttendance]
  ] as const)('defines %s with the columns created by the migration', (name, table) => {
    const config = getTableConfig(table);
    expect(config.name).toBe(name);
    expect(config.columns.map((c) => c.name).sort()).toEqual(created(name));
  });

  it('adds the new batch_live_sessions columns and makes meeting_url nullable', () => {
    const columns = getTableConfig(batchLiveSessions).columns;
    for (const name of ['delivery_mode', 'zoom_host_user', 'attendance_threshold_percent', 'zoom_sync_error', 'zoom_synced_at']) {
      expect(sql).toContain(`ADD COLUMN IF NOT EXISTS "${name}"`);
      expect(columns.some((c) => c.name === name)).toBe(true);
    }
    expect(columns.find((c) => c.name === 'meeting_url')?.notNull).toBe(false);
  });
});
