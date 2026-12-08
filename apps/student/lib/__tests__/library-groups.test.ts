import { describe, it, expect } from 'vitest';
import { libraryGroupRank, OTHER_GROUP_LABEL, resolveLibraryGroup } from '../data/library-groups';

const group = (subject: string, topic: string | null, title = '', section: string | null = null) =>
  resolveLibraryGroup({ subject, topic, title, section });

describe('Library sections inside a format', () => {
  it('splits Web Development into HTML, CSS, JavaScript, React and backend', () => {
    expect(group('web-development', 'HTTP & HTML5')).toBe('HTML');
    expect(group('web-development', 'CSS Fundamentals')).toBe('CSS');
    expect(group('web-development', 'Flexbox, Grid & Responsive Design')).toBe('CSS');
    expect(group('web-development', 'Async JavaScript & fetch')).toBe('JavaScript');
    expect(group('web-development', 'DOM & Events')).toBe('JavaScript');
    expect(group('web-development', 'React Styling & Catalogue Build')).toBe('React');
    expect(group('web-development', 'useState, Events & Lists')).toBe('React');
    expect(group('web-development', 'Node.js & Express')).toBe('Backend & APIs');
    expect(group('web-development', 'Mini Project 3')).toBe('Projects & deployment');
  });

  it('falls back to the title, then to More', () => {
    expect(group('web-development', 'Week 10 Reference', 'W10 · Cheat Sheet: JavaScript, Array Methods, the DOM')).toBe('JavaScript');
    expect(group('web-development', 'Week 99 Reference', 'Odds and ends')).toBe(OTHER_GROUP_LABEL);
  });

  it('lets an admin section win, and keeps DSA topics as they are', () => {
    expect(group('web-development', 'CSS Fundamentals', '', 'Styling')).toBe('Styling');
    expect(group('dsa', 'Binary search')).toBe('Binary search');
    expect(group('dsa', null)).toBeNull();
  });

  it('does not confuse short keywords inside longer words', () => {
    expect(group('dev-tools', 'Deployment & CI')).toBe('Deployment & CI');
    expect(group('dev-tools', 'Circuit notes')).toBe(OTHER_GROUP_LABEL);
    expect(group('programming-fundamentals', 'Python')).toBe('Python');
    expect(group('programming-fundamentals', 'Object-Oriented Python')).toBe('Object-oriented programming');
  });

  it('orders sections the subject way, unknown labels after, More last', () => {
    expect(libraryGroupRank('web-development', 'HTML')).toBeLessThan(libraryGroupRank('web-development', 'CSS'));
    expect(libraryGroupRank('web-development', 'Styling')).toBeLessThan(libraryGroupRank('web-development', OTHER_GROUP_LABEL));
    expect(libraryGroupRank('dsa', 'Arrays')).toBe(libraryGroupRank('dsa', 'Graphs'));
  });
});
