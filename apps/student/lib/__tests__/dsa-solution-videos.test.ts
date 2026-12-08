import { describe, it, expect } from 'vitest';
import { DSA_SOLUTION_VIDEOS, solutionVideoFor } from '../data/dsa-solution-videos';
import { PATTERN_PATH_SHEET } from '../data/dsa-pattern-path';

describe('DSA solution videos', () => {
  const pathSlugs = new Set(PATTERN_PATH_SHEET.groups.flatMap((g) => g.slugs));

  it('every video belongs to a Pattern Path problem', () => {
    const orphans = Object.keys(DSA_SOLUTION_VIDEOS).filter((slug) => !pathSlugs.has(slug));
    expect(orphans).toEqual([]);
  });

  it('carries YouTube ids and a length', () => {
    for (const video of Object.values(DSA_SOLUTION_VIDEOS)) {
      expect(video.videoId).toMatch(/^[A-Za-z0-9_-]{11}$/);
      expect(video.durationSeconds).toBeGreaterThan(0);
    }
    expect(Object.keys(DSA_SOLUTION_VIDEOS)).toHaveLength(97);
  });

  it('looks a problem up by slug', () => {
    expect(solutionVideoFor('two-sum')?.videoId).toBe('bUd8j06emoE');
    expect(solutionVideoFor('two-sum-ii-sorted-array')).not.toBeNull();
    expect(solutionVideoFor('no-such-problem')).toBeNull();
  });
});
