// The landing page's proof line: the GitHub stars, the licence, the three systems and the tests, each fact dated.
// The stars are read once at build time (scripts/build.mjs) from GitHub's API; when that fails, the number and date
// kept in site/content/index.md's front matter (stars, starsRead) are shown. Nothing runs in the visitor's browser.
// The test count is the last whole run's (front matter tests, testsRun).
import { REPO } from './sources.mjs';

const API = `https://api.github.com/repos/${new URL(REPO).pathname.slice(1)}`;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "16 Dec 2026", in UTC. */
export const dayOf = (d) => `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;

/** { stars, read } from GitHub's API, or null (no network, a limit, an answer without the number). */
export async function readStars({ fetch = globalThis.fetch, timeoutMs = 4000, now = () => new Date() } = {}) {
  try {
    const r = await fetch(API, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'hoprig-site-build' }, signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) return null;
    const n = (await r.json())?.stargazers_count;
    return Number.isInteger(n) && n >= 0 ? { stars: n, read: dayOf(now()) } : null;
  } catch {
    return null;
  }
}

/** The stars the build read (SITE_STARS, set by scripts/build.mjs as JSON), else the front matter's. */
export function starsOf(data, env = process.env) {
  try {
    const live = env.SITE_STARS ? JSON.parse(env.SITE_STARS) : null;
    if (live && Number.isInteger(live.stars) && live.read) return live;
  } catch { /* the front matter's */ }
  const stars = Number(String(data.stars ?? '').replace(/,/g, ''));
  if (!Number.isInteger(stars) || !data.starsRead) throw new Error('site/content/index.md needs stars and starsRead in its front matter');
  return { stars, read: String(data.starsRead) };
}

/** The line's parts in order: [{ text, href? }]. */
export function proofParts(data, env = process.env) {
  const { stars, read } = starsOf(data, env);
  if (!data.tests || !data.testsRun) throw new Error('site/content/index.md needs tests and testsRun in its front matter');
  return [
    { text: `★ ${stars.toLocaleString('en-US')} on GitHub (${read})`, href: REPO },
    { text: 'Apache-2.0', href: `${REPO}/blob/main/LICENSE` },
    { text: 'Windows, macOS and Linux', href: '/docs/where-it-runs/' },
    { text: `${String(data.tests)} tests, run on every change (${String(data.testsRun)})` },
  ];
}

/** The same line as Markdown, for the page's twin. */
export const proofMarkdown = (data, env = process.env) => proofParts(data, env).map((p) => (p.href ? `[${p.text}](${p.href})` : p.text)).join(' · ');
