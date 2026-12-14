import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import {
  heroContent,
  tourContent,
  journeyContent,
  deliveryContent,
  classroomContent,
  faqContent,
  partnerEnquiryContent
} from '../data/homepage-content';
import { metadata } from '../../app/layout';

const webRoot = path.resolve(__dirname, '../..');
const allCopy = JSON.stringify({ heroContent, tourContent, journeyContent, deliveryContent, classroomContent, faqContent });

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return name === '__tests__' ? [] : sourceFiles(full);
    return /\.(ts|tsx)$/.test(name) ? [full] : [];
  });
}

describe('Homepage (2026-12 redesign)', () => {
  it('keeps the agreed headline and two actions', () => {
    const { before, emphasis, after } = heroContent.headline;
    expect(before + emphasis + after).toBe('From classroom to offer letter: a career readiness program your college runs.');
    expect(heroContent.primaryCta).toEqual({ label: 'Bring RMS to your college', href: '#partner' });
    expect(heroContent.secondaryCta.href).toBe('https://student.rms-careers.com');
  });

  it('tours five real portal screens, each with alt text, and says the data is demo data', () => {
    expect(tourContent.steps.map((s) => s.id)).toEqual(['overview', 'curriculum', 'dsa', 'live', 'report']);
    for (const step of tourContent.steps) {
      expect(existsSync(path.join(webRoot, 'public', step.screen.src))).toBe(true);
      expect(existsSync(path.join(webRoot, 'public', step.screen.phoneSrc))).toBe(true);
      expect(step.short.length).toBeLessThanOrEqual(14);
      expect(step.screen.alt.length).toBeGreaterThan(20);
    }
    expect(tourContent.note).toMatch(/demo data/);
  });

  it('tells the six-month program once, as five ordered stages', () => {
    expect(journeyContent.stages.map((s) => s.id)).toEqual(['01', '02', '03', '04', '05']);
    for (const stage of journeyContent.stages) expect(stage.topics.length).toBeGreaterThan(0);
  });

  it('lists the five weekly components', () => {
    expect(deliveryContent.items.map((i) => i.title)).toEqual([
      'Live classes',
      'Assignments',
      'Project work',
      'Mentorship',
      'Career preparation'
    ]);
  });

  it('only uses local photos that exist, each with a caption', () => {
    for (const photo of classroomContent.photos) {
      expect(photo.src.startsWith('/images/')).toBe(true);
      expect(existsSync(path.join(webRoot, 'public', photo.src))).toBe(true);
      expect(photo.caption.length).toBeGreaterThan(0);
    }
  });

  it('makes no pricing, guarantee, invented-metric or retired-page claims', () => {
    expect(allCopy).not.toMatch(/₹|\bINR\b|\$\d|price|guarantee|100% placement|\d+%/i);
    expect(allCopy).not.toMatch(/\/learn|\/programs|\/curriculum/);
  });

  it('names no degree anywhere on the public site', () => {
    const files = [...sourceFiles(path.join(webRoot, 'app')), ...sourceFiles(path.join(webRoot, 'components')), ...sourceFiles(path.join(webRoot, 'lib'))];
    for (const file of files) {
      expect(readFileSync(file, 'utf8'), path.relative(webRoot, file)).not.toMatch(/B\.?\s?Tech|BCA|B\.Sc|MCA/);
    }
    expect('institutionTypes' in partnerEnquiryContent.formConfig).toBe(false);
  });

  it('renders every section in order on the homepage', () => {
    const page = readFileSync(path.join(webRoot, 'app/page.tsx'), 'utf8');
    const order = ['<HeroSection', '<TourSection', '<JourneySection', '<WeekSection', '<OriginSection', '<FaqSection', '<PartnerFormSection'];
    const positions = order.map((tag) => page.indexOf(tag));
    expect(positions.every((p) => p >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });

  it('links only the student portal from the header; staff portals live in the footer', () => {
    const header = readFileSync(path.join(webRoot, 'components/header.tsx'), 'utf8');
    expect(header).toMatch(/STUDENT_PORTAL_URL/);
    expect(header).not.toMatch(/ADMIN_PORTAL_URL|TUTOR_PORTAL_URL|admin\.rms-careers|tutor\.rms-careers/);
    const footer = readFileSync(path.join(webRoot, 'components/footer.tsx'), 'utf8');
    expect(footer).toMatch(/ADMIN_PORTAL_URL/);
    expect(footer).toMatch(/TUTOR_PORTAL_URL/);
  });

  it('sets canonical domain and default title', () => {
    expect(metadata.metadataBase?.toString()).toBe('https://www.rms-careers.com/');
    const title = metadata.title as { default: string };
    expect(title.default).toContain('From Classroom to Offer Letter');
  });
});

describe('Retired public pages', () => {
  it.each(['app/programs', 'app/learn', 'app/curriculum'])('%s no longer exists', (dir) => {
    expect(existsSync(path.join(webRoot, dir))).toBe(false);
  });

  it('redirects the old routes to the homepage', async () => {
    const { default: config } = await import('../../next.config');
    const redirects = await config.redirects!();
    const sources = redirects.map((r) => r.source);
    expect(sources).toEqual(['/programs', '/programs/:path*', '/learn', '/learn/:path*', '/curriculum']);
    for (const r of redirects) expect(r.destination).toBe('/');
  });

  it('header and footer link to none of them', () => {
    for (const rel of ['components/header.tsx', 'components/footer.tsx', 'app/not-found.tsx', 'app/manifest.ts']) {
      const source = readFileSync(path.join(webRoot, rel), 'utf8');
      expect(source).not.toMatch(/['"]\/(learn|programs|curriculum)/);
    }
  });
});
