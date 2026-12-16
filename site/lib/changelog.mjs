// The changelog in parts, at build time: site/content/changelog.md stays one file (the released text is history and
// is not rewritten). Each "## <version> (<date>)" block is a release: its top is the bold titles of its first points,
// taken as they are (no new words), at most TOP of them; /changelog/ shows each release's top and folds the rest, and
// every release also gets its own page, /changelog/<version>/, with its whole block.
import { renderMarkdown } from './markdown.mjs';

export const TOP = 5;
const VERSION = /^(\d+\.\d+\.\d+)\s+\(([^)]+)\)$/;

/** [{ heading, id, version, date, block, top }] in the file's order (newest first); version is null for a block that
 * is not a release (an "Unreleased" heading, say), which then has no page of its own. */
export function releasesOf(markdown) {
  return markdown.split(/^(?=## )/m).slice(1).map((part) => {
    const heading = /^## (.*)$/m.exec(part)[1].trim();
    const block = part.replace(/^## .*\n/, '').trim();
    const m = VERSION.exec(heading);
    const top = [...block.matchAll(/^- \*\*(.+?)\*\*/gm)].slice(0, TOP).map((x) => x[1].trim());
    return { heading, id: renderMarkdown(`## ${heading}`).headings[0].id, version: m ? m[1] : null, date: m ? m[2] : null, block, top };
  });
}

/** A release's own page as Markdown: its block under one h1, its headings one level up. */
export function releaseMarkdown(r) {
  const block = r.block.replace(/^(#{3,6})(\s)/gm, (_, h, sp) => `${h.slice(1)}${sp}`);
  return `# Version ${r.version}\n\nReleased on ${r.date}. [Every version](/changelog/#${r.id})\n\n${block}\n`;
}

/** The changelog page's HTML (as the content layer rendered it), cut at its release headings, with each release's top
 * over its folded block and a link to its own page. The headings and every id inside stay as they were. */
export function splitChangelog(body, markdown) {
  const releases = releasesOf(markdown);
  const [intro, ...parts] = body.split(/(?=<h2 id=")/);
  if (parts.length !== releases.length) throw new Error(`the changelog has ${parts.length} release headings in its HTML and ${releases.length} in its Markdown`);
  return intro + parts.map((part, i) => {
    const r = releases[i];
    const end = part.indexOf('</h2>') + 5;
    const top = r.top.length ? renderMarkdown(r.top.map((t) => `- ${t}`).join('\n')).html.replace(/^<ul>/, '<ul class="release-top">') : '';
    const own = r.version ? `<p class="release-own"><a href="/changelog/${r.version}/">Version ${r.version} on its own page</a></p>` : '';
    return `<section class="release" aria-labelledby="${r.id}">${part.slice(0, end)}${top}<details class="release-all"><summary>Everything in ${r.version ?? r.heading}</summary>${part.slice(end)}</details>${own}</section>`;
  }).join('');
}
