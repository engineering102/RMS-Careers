import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { splitStatements } from '../migration-runner';
import { liveUnmatchedParticipants } from '../schema';

const drizzleDir = path.resolve(__dirname, '../../drizzle');
const journal = JSON.parse(readFileSync(path.join(drizzleDir, 'meta/_journal.json'), 'utf8')) as {
  entries: Array<{ idx: number; when: number; tag: string }>;
};
const TAG = '0008_unmatched_participants';
const sql = readFileSync(path.join(drizzleDir, `${TAG}.sql`), 'utf8');
const statements = splitStatements(sql);

describe('migration journal', () => {
  it('ends with 0008, after 0007', () => {
    expect(journal.entries.at(-1)?.tag).toBe(TAG);
    expect(journal.entries.at(-2)?.tag).toBe('0007_zoom_live_sessions');
  });
});

describe('0008 is additive and safe in one transaction', () => {
  const code = statements
    .join('\n')
    .replace(/^--.*$/gm, '')
    .replace(/ON (DELETE|UPDATE) (cascade|set null|no action|restrict)/gi, '');

  it('only creates the new table, its keys and its index', () => {
    expect(code).not.toMatch(/\bCREATE TYPE\b|\bALTER TYPE\b|\bALTER COLUMN\b|\bADD COLUMN\b/i);
    expect(code).not.toMatch(/\bDROP (TABLE|COLUMN|INDEX|CONSTRAINT)\b|\bRENAME\b|\bTRUNCATE\b|\bDELETE\b|\bUPDATE\b|\bINSERT\b/i);
    expect([...code.matchAll(/ALTER TABLE "([a-z_]+)"/g)].every((m) => m[1] === 'live_unmatched_participants')).toBe(true);
  });

  it('declares every CHECK constraint', () => {
    for (const name of ['lup_status_chk', 'lup_source_chk', 'lup_minutes_chk']) {
      expect(sql).toContain(`CONSTRAINT "${name}" CHECK`);
    }
  });

  it('splits into idempotent statements', () => {
    for (const s of statements) {
      expect(s.replace(/^--.*$/gm, '').trim()).toMatch(/IF NOT EXISTS|EXCEPTION\s+WHEN duplicate_object/);
    }
  });
});

describe('schema.ts matches 0008', () => {
  it('defines live_unmatched_participants with the columns created by the migration', () => {
    const block = sql.slice(sql.indexOf('CREATE TABLE IF NOT EXISTS "live_unmatched_participants"'));
    const created = [...block.slice(0, block.indexOf(');')).matchAll(/^\t"([a-z_]+)" /gm)].map((m) => m[1]).sort();
    const config = getTableConfig(liveUnmatchedParticipants);
    expect(config.name).toBe('live_unmatched_participants');
    expect(config.columns.map((c) => c.name).sort()).toEqual(created);
  });
});
