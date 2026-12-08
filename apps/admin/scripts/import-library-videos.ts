/**
 * Imports the YouTube video pack (ops/library-videos/videos.json) into the student Library as lectures.
 *
 *   pnpm --filter @rms/admin videos:import --target=test [--dry-run]
 *   pnpm --filter @rms/admin videos:import --target=production --confirm-production=<endpoint> [--dry-run]
 *
 * Each pack item becomes GLOBAL, PUBLISHED lecture content (program_id NULL) with inLibrary=true, its subject and
 * topic (the Library shelf and the section inside Lectures) and a sequence that keeps a series in order. Rows are
 * matched by slug and tagged metadata.videoPack, so a re-run updates them in place. It never touches content it
 * did not create: a slug taken by other content stops the run, and a video already linked from other content is
 * skipped with a warning so it is not listed twice. One transaction, all or nothing.
 * Target rules (pins, production confirmation, CI refusal) come from @rms/db/guard-env.
 */
import fs from 'node:fs';
import path from 'node:path';
import { findRepoRoot, resolveMigrationTarget } from '@rms/db/guard-env';
import { verifyLiveIdentity } from '@rms/db/migration-runner';
import { connectExecutor, promptVisible } from '@rms/db/node-tooling';
import { isContentSubject } from '@rms/db/content-subjects';

const has = (name: string) => process.argv.includes(`--${name}`);

interface PackVideo {
  slug: string;
  title: string;
  description: string;
  subject: string;
  topic: string;
  sequence: number;
  videoId: string;
  durationSeconds: number;
  difficulty: 'beginner' | 'intermediate' | 'advanced' | null;
}

interface VideoPack {
  pack: string;
  items: PackVideo[];
}

function loadPack(root: string): VideoPack {
  const file = path.join(root, 'ops', 'library-videos', 'videos.json');
  const pack = JSON.parse(fs.readFileSync(file, 'utf8')) as VideoPack;
  const problems: string[] = [];
  const slugs = new Set<string>();
  const ids = new Set<string>();
  for (const v of pack.items) {
    if (!/^[a-z0-9-]+$/.test(v.slug)) problems.push(`${v.slug}: slug must be lowercase letters, digits and hyphens`);
    if (slugs.has(v.slug)) problems.push(`${v.slug}: duplicate slug`);
    if (ids.has(v.videoId)) problems.push(`${v.slug}: video ${v.videoId} listed twice`);
    if (!/^[A-Za-z0-9_-]{11}$/.test(v.videoId)) problems.push(`${v.slug}: "${v.videoId}" is not a YouTube video id`);
    if (!isContentSubject(v.subject)) problems.push(`${v.slug}: unknown subject "${v.subject}"`);
    if (!v.title?.trim() || !v.topic?.trim()) problems.push(`${v.slug}: title and topic are required`);
    if (!Number.isFinite(v.sequence) || !(v.durationSeconds > 0)) problems.push(`${v.slug}: sequence and durationSeconds must be numbers`);
    slugs.add(v.slug);
    ids.add(v.videoId);
  }
  if (problems.length > 0) throw new Error(`video pack has ${problems.length} problem(s):\n  - ${problems.join('\n  - ')}`);
  return pack;
}

function metadataFor(pack: string, v: PackVideo): Record<string, unknown> {
  return {
    provider: 'youtube',
    videoId: v.videoId,
    videoUrl: `https://www.youtube.com/watch?v=${v.videoId}`,
    durationSeconds: v.durationSeconds,
    durationMinutes: Math.max(1, Math.round(v.durationSeconds / 60)),
    subject: v.subject,
    topic: v.topic,
    sequence: v.sequence,
    ...(v.difficulty ? { difficulty: v.difficulty } : {}),
    inLibrary: true,
    videoPack: pack
  };
}

async function main(): Promise<void> {
  const resolved = resolveMigrationTarget({ argv: process.argv });
  if (resolved.target !== 'test' && resolved.target !== 'production') {
    throw new Error('--target must be test or production.');
  }
  const dryRun = has('dry-run');
  const pack = loadPack(findRepoRoot());
  console.log(
    `[videos] target=${resolved.target} endpoint=${resolved.db.endpoint} database=${resolved.db.database} ` +
      `pack=${pack.pack} videos=${pack.items.length}${dryRun ? ' (dry run)' : ''}`
  );

  const exec = await connectExecutor(resolved.url);
  try {
    await verifyLiveIdentity(exec, resolved.live);
    if (resolved.target === 'production' && !dryRun) {
      const typed = await promptVisible(`Write ${pack.items.length} Library videos to PRODUCTION endpoint ${resolved.db.endpoint}? Type the endpoint id: `);
      if (typed !== resolved.db.endpoint) throw new Error('Confirmation did not match; nothing was changed.');
    }

    await exec.query('BEGIN');
    const warnings: string[] = [];
    const counts = { created: 0, updated: 0, skipped: 0 };

    for (const v of pack.items) {
      const [existing] = await exec.query('SELECT id, metadata FROM content_items WHERE program_id IS NULL AND slug = $1', [v.slug]);
      const existingMeta = (existing?.metadata ?? null) as Record<string, unknown> | null;
      if (existing && existingMeta?.videoPack !== pack.pack) {
        throw new Error(`Slug "${v.slug}" already belongs to content this pack did not create. Rename it in the pack.`);
      }
      const [elsewhere] = await exec.query(
        `SELECT title FROM content_items
          WHERE (metadata->>'videoId' = $1 OR metadata->>'videoUrl' LIKE '%' || $1 || '%')
            AND coalesce(metadata->>'videoPack', '') <> $2 LIMIT 1`,
        [v.videoId, pack.pack]
      );
      if (elsewhere) {
        warnings.push(`"${v.title}": video already linked from "${elsewhere.title}", skipped`);
        counts.skipped++;
        continue;
      }
      const metadata = JSON.stringify(metadataFor(pack.pack, v));
      if (existing) {
        await exec.query(
          `UPDATE content_items SET title = $2, description = $3, content_type = 'lecture', metadata = metadata || $4::jsonb,
             is_published = true, updated_at = now() WHERE id = $1`,
          [existing.id, v.title, v.description, metadata]
        );
        counts.updated++;
      } else {
        await exec.query(
          `INSERT INTO content_items (program_id, title, slug, content_type, description, metadata, is_published)
           VALUES (NULL, $1, $2, 'lecture', $3, $4::jsonb, true)`,
          [v.title, v.slug, v.description, metadata]
        );
        counts.created++;
      }
    }

    await exec.query(dryRun ? 'ROLLBACK' : 'COMMIT');
    for (const w of warnings) console.warn(`[videos] warning: ${w}`);
    console.log(
      `[videos] ${dryRun ? 'dry run, rolled back' : 'committed'}: ${counts.created} created, ${counts.updated} updated, ${counts.skipped} skipped.`
    );
  } catch (error) {
    await exec.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await exec.close();
  }
}

main().catch((err) => {
  // Driver errors are not always Error instances; print message/code/detail without connection strings.
  const e = (err ?? {}) as { message?: unknown; code?: unknown; detail?: unknown };
  const text = [e.message ?? String(err), e.code, e.detail].filter((v) => v !== undefined && v !== null && v !== '').join(' | ');
  console.error(`video import failed: ${String(text).replace(/postgres(ql)?:\S+/g, '<redacted>')}`);
  process.exit(1);
});
