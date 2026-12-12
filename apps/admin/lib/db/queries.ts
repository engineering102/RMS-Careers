/**
 * @file lib/db/queries.ts
 *
 * Barrel re-export for all domain query modules.
 *
 * All existing imports from '@/lib/db/queries' continue to work unchanged.
 * Domain logic lives in:
 *   - lib/db/queries/programs.ts
 *   - lib/db/queries/students.ts
 *   - lib/db/queries/enrollments.ts
 */
import 'server-only';

export * from './queries/programs';
export * from './queries/students';
export * from './queries/enrollments';
export * from './queries/users';
export * from './queries/colleges';
export * from './queries/batches';
export * from './queries/tokens';
export * from './queries/student-provisioning';
export * from './queries/content';
export * from './queries/content-assignments';
export * from './queries/curriculum';
export * from './queries/quiz-authoring';
export * from './queries/batch-assessments';
export * from './queries/batch-projects';
export * from './queries/batch-external-assessments';
export * from './queries/batch-analytics';
export * from './queries/student-period-analytics';
export * from './queries/student-report-card';
export * from './queries/college-analytics';
export * from './queries/live-sessions';
export * from './queries/zoom-live';
export * from './queries/zoom-attendance';
export * from './queries/tutors';
export * from './queries/overview';
export * from './queries/global-search';
