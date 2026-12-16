// The landing page's words from site/content/index.md, read at build time (the content stays the one source).
import fs from 'node:fs';
import path from 'node:path';
import { frontMatter, plainText } from '../../lib/markdown.mjs';
import { USE_CASE_GROUPS, useCaseRank, useCaseSlug } from '../../lib/usecase-groups.mjs';

export const ROOT = path.resolve(process.cwd(), '..');

export type Landing = { title: string; description: string; kicker: string; lead: string; under: string; heroAlt: string; body: string; data: Record<string, unknown> };

export function landing(): Landing {
  const { data, body } = frontMatter(fs.readFileSync(path.join(ROOT, 'site/content/index.md'), 'utf8')) as unknown as { data: Record<string, string>; body: string };
  for (const k of ['title', 'description', 'lead', 'under']) if (!data[k]) throw new Error(`site/content/index.md has no "${k}" in its front matter`);
  return { title: data.title, description: data.description, kicker: data.kicker || '', lead: data.lead, under: data.under, heroAlt: data.heroAlt || '', body, data };
}

export type UseCase = { url: string; title: string; who: string; short: string; coming: boolean };

/** The use cases (site/content/use-cases/*.md) in the groups' order (lib/usecase-groups.mjs). */
export function useCases(): UseCase[] {
  const dir = path.join(ROOT, 'site/content/use-cases');
  return fs.readdirSync(dir).filter((f) => f.endsWith('.md') && f !== 'index.md').map((f) => {
    const { data, body } = frontMatter(fs.readFileSync(path.join(dir, f), 'utf8'));
    const h1 = /^#\s+(.*)$/m.exec(body);
    return { url: `/use-cases/${f.replace(/\.md$/, '')}/`, title: String(data.title || (h1 ? plainText(h1[1]) : f)), who: String(data.who || ''), short: String(data.short || ''), coming: data.coming === true };
  }).sort((a, b) => useCaseRank(a.url) - useCaseRank(b.url));
}

/** The use cases in their four groups, for the landing page: each group's cards in order. */
export function useCaseGroups(): { id: string; name: string; cases: UseCase[] }[] {
  const all = useCases();
  return USE_CASE_GROUPS.map((g) => ({ id: g.id, name: g.name, cases: g.slugs.map((s) => all.find((u) => useCaseSlug(u.url) === s)!).filter(Boolean) }));
}
