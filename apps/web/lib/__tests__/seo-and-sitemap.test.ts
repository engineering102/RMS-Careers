import { describe, it, expect } from 'vitest';
import robots from '../../app/robots';
import sitemap from '../../app/sitemap';

describe('SEO, Sitemap & Robots Validation (@rms/web)', () => {
  describe('robots.ts', () => {
    it('configures permissive public crawler rules with production sitemap URI', () => {
      const result = robots();
      expect(result.sitemap).toBe('https://www.rms-careers.com/sitemap.xml');
      expect(Array.isArray(result.rules)).toBe(true);

      const rules = result.rules as any[];
      expect(rules[0].userAgent).toBe('*');
      expect(rules[0].allow).toBe('/');
      expect(rules[0].disallow).toContain('/api/');
    });
  });

  describe('sitemap.ts', () => {
    it('lists the homepage, login and legal pages only', () => {
      const urls = sitemap().map((r) => r.url);

      expect(urls).toContain('https://www.rms-careers.com');
      expect(urls).toContain('https://www.rms-careers.com/login');
      expect(urls).toContain('https://www.rms-careers.com/legal/privacy-policy');

      for (const url of urls) {
        // Retired public pages
        expect(url).not.toMatch(/\/(programs|learn|curriculum)(\/|$)/);
        // Never leak private application surfaces into the public sitemap
        expect(url).not.toMatch(/\/admin(\/|$)/);
        expect(url).not.toMatch(/\/student(\/|$)/);
        expect(url).not.toMatch(/\/tutor(\/|$)/);
      }
    });
  });
});
