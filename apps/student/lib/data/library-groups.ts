// Sections inside a Library format: Web Development > Notes splits into HTML, CSS, JavaScript ... rather than one
// pile, or one section per session topic. Pure data and helpers (no database), used by the catalog query and the
// browser, and unit-tested directly.
//
// An item's section is, in order: the section an admin set (content_items.metadata.section); else the first rule
// of its subject that matches its topic; else the first that matches its title; else "More". Subjects without rules
// (DSA, whose topics are already patterns) use the topic itself.

export interface LibraryGroupRule {
  label: string;
  /**
   * Regular-expression fragments over lowercased text, each matched at the start of a word ("css" matches
   * "css3" but not "accss"). Add \b for an exact word ("ci\b").
   */
  keywords: string[];
}

interface SubjectGroups {
  /** Section labels in the order students see them. */
  order: string[];
  /** Rules in the order they are tried: more specific first ("React Styling" is React, not CSS). */
  rules: LibraryGroupRule[];
}

/** Section for items a subject's rules do not recognise. Always shown last. */
export const OTHER_GROUP_LABEL = 'More';

const GROUPS: Record<string, SubjectGroups> = {
  'web-development': {
    order: ['HTML', 'CSS', 'JavaScript', 'React', 'Backend & APIs', 'Projects & deployment'],
    rules: [
      { label: 'Projects & deployment', keywords: ['mini project', 'portfolio', 'app build', 'deploy', 'hardening'] },
      { label: 'React', keywords: ['react', 'jsx', 'use(state|effect|reducer|context)', 'hooks?\\b', 'forms, effects'] },
      {
        label: 'Backend & APIs',
        keywords: ['node', 'express', 'rest\\b', 'apis?\\b', 'backend', 'back-end', 'authentication', 'jwt', 'full stack', 'database']
      },
      { label: 'HTML', keywords: ['html', 'http', 'how the web works', 'semantic'] },
      { label: 'CSS', keywords: ['css', 'flexbox', 'grid', 'responsive', 'tailwind', 'sass'] },
      { label: 'JavaScript', keywords: ['javascript', 'typescript', 'dom\\b', 'async', 'fetch', 'closure', 'promise', 'event loop', 'es6'] }
    ]
  },
  'programming-fundamentals': {
    order: ['Python', 'Object-oriented programming', 'JavaScript', 'Data analysis', 'Machine learning', 'Generative AI', 'Projects'],
    rules: [
      { label: 'Object-oriented programming', keywords: ['object-oriented', 'object oriented', 'oop\\b', 'class(es)?\\b', 'inheritance'] },
      { label: 'Generative AI', keywords: ['generative', 'llms?\\b', 'rag\\b', 'prompt', 'ai app', 'ai coding', 'embedding'] },
      { label: 'Machine learning', keywords: ['machine learning', 'regression', 'classification', 'unsupervised', 'scikit', 'k-means'] },
      { label: 'Data analysis', keywords: ['numpy', 'pandas', 'matplotlib', 'seaborn', 'exploratory', 'eda\\b', 'data cleaning', 'data storytelling'] },
      { label: 'JavaScript', keywords: ['javascript', 'closure', 'array method'] },
      { label: 'Projects', keywords: ['mini project', 'capstone'] },
      {
        label: 'Python',
        keywords: ['python', 'control flow', 'functions?\\b', 'strings?\\b', 'lists?\\b', 'tuples?', 'dictionar', 'sets?\\b', 'files?\\b', 'exceptions?', 'loops?\\b', 'variables?', 'debugg']
      }
    ]
  },
  'core-cs': {
    order: ['SQL & relational databases', 'NoSQL & MongoDB', 'Operating systems', 'Computer networks'],
    rules: [
      { label: 'NoSQL & MongoDB', keywords: ['nosql', 'mongo'] },
      { label: 'Operating systems', keywords: ['operating system', 'process', 'thread', 'scheduling', 'deadlock', 'memory management'] },
      { label: 'Computer networks', keywords: ['network', 'tcp', 'osi\\b', 'dns\\b', 'routing'] },
      {
        label: 'SQL & relational databases',
        keywords: ['sql', 'relational', 'ddl', 'dml', 'select', 'joins?\\b', 'subquer', 'aggregat', 'ctes?\\b', 'window function', 'normalis', 'normaliz', 'er model', 'index', 'transaction', 'database', 'keys?\\b']
      }
    ]
  },
  'dev-tools': {
    order: ['Command line', 'Git & GitHub', 'Packages & tooling', 'Team workflow & testing', 'Deployment & CI'],
    rules: [
      { label: 'Team workflow & testing', keywords: ['team', 'testing', 'code review', 'bug', 'sprint', 'pair programming'] },
      { label: 'Deployment & CI', keywords: ['deploy', 'ci\\b', 'ci/cd', 'github actions', 'monitoring', 'docker'] },
      { label: 'Packages & tooling', keywords: ['npm', 'vite', 'lint', 'pip\\b', 'virtual env', 'modules?\\b', 'packages?\\b'] },
      { label: 'Git & GitHub', keywords: ['git', 'github', 'version control'] },
      { label: 'Command line', keywords: ['command line', 'terminal', 'linux', 'bash', 'shell', 'vs code'] }
    ]
  },
  'system-design': {
    order: ['Fundamentals', 'Capstone design', 'Documentation'],
    rules: [
      { label: 'Documentation', keywords: ['documentation', 'readme', 'api docs'] },
      { label: 'Capstone design', keywords: ['capstone', 'prd\\b', 'design pack', 'user stor'] },
      { label: 'Fundamentals', keywords: ['scal', 'caching', 'load balanc', 'microservice', 'distributed', 'design pattern', 'architecture', 'low level design', 'high level design'] }
    ]
  },
  aptitude: {
    order: ['Quantitative aptitude', 'Logical reasoning', 'Verbal ability', 'Placement tests'],
    rules: [
      { label: 'Placement tests', keywords: ['online assessment', 'placement', 'mock test'] },
      { label: 'Quantitative aptitude', keywords: ['quant', 'percentage', 'profit', 'ratio', 'time and work', 'speed', 'probability', 'number system'] },
      { label: 'Logical reasoning', keywords: ['logical', 'reasoning', 'puzzle', 'seating', 'blood relation', 'syllogism', 'coding-decoding'] },
      { label: 'Verbal ability', keywords: ['verbal', 'grammar', 'reading comprehension', 'vocabulary'] }
    ]
  },
  career: {
    order: ['Getting started', 'Résumé & portfolio', 'Interviews', 'Projects & demos', 'SAP & ERP'],
    rules: [
      { label: 'SAP & ERP', keywords: ['sap\\b', 'erp\\b', 'ledger', 'procure', 'order-to-cash', 'p2p\\b', 'o2c\\b', 'controlling', 'accounts payable', 'ap, ar', 'fi\\b', 'mm\\b', 'mm–fi', 'mp5'] },
      { label: 'Interviews', keywords: ['interview', 'hr\\b', 'group discussion', 'mock'] },
      { label: 'Résumé & portfolio', keywords: ['r[eé]sum[eé]', 'portfolio', 'github profile', 'linkedin', 'job search'] },
      { label: 'Projects & demos', keywords: ['demo', 'capstone', 'documentation', 'presentation'] },
      { label: 'Getting started', keywords: ['orientation', 'learning strategy', 'how this programme'] }
    ]
  }
};

const compiled = new Map(
  Object.entries(GROUPS).map(([subject, groups]) => [
    subject,
    groups.rules.map((rule) => ({
      label: rule.label,
      pattern: new RegExp(`(^|[^a-z0-9])(${rule.keywords.join('|')})`)
    }))
  ])
);

/** True when the subject's formats are split by these rules rather than by raw topic. */
export function hasGroupRules(subject: string): boolean {
  return compiled.has(subject);
}

/**
 * The section an item sits in inside its format. An admin's explicit section wins; subjects without rules use the
 * topic (null when there is none).
 */
export function resolveLibraryGroup(item: {
  subject: string;
  section?: string | null;
  topic?: string | null;
  title: string;
}): string | null {
  const explicit = item.section?.trim();
  if (explicit) return explicit;
  const rules = compiled.get(item.subject);
  if (!rules) return item.topic?.trim() || null;
  for (const text of [item.topic, item.title]) {
    if (!text) continue;
    const lower = text.toLowerCase();
    const hit = rules.find((rule) => rule.pattern.test(lower));
    if (hit) return hit.label;
  }
  return OTHER_GROUP_LABEL;
}

const UNRANKED = 1_000_000;

/**
 * Where a section sorts among its subject's sections: the rule order for known labels; after them any other label
 * (then ordered by series or A to Z); "More" last of all.
 */
export function libraryGroupRank(subject: string, label: string): number {
  if (label === OTHER_GROUP_LABEL) return UNRANKED + 1;
  const index = GROUPS[subject]?.order.indexOf(label) ?? -1;
  return index === -1 ? UNRANKED : index;
}
