// Every page of hoprig.com as data, read at build time: by the Next pages (app/) for their HTML, and by the step after
// the Next build (scripts/after-build.mjs) for the Markdown twins, llms.txt, llms-full.txt and the sitemap. One place
// decides a page's address, title, description, body and twin, so the HTML and the Markdown cannot say different things.
//
// Pages come from site/content, the product's docs/*.md and README sections (sources.mjs), and the code itself
// (/tools/, reference.mjs). A content file's `<!-- name -->` line is a part the site fills: the install line, the
// use-case cards, the docs list, the skill's text.
import fs from 'node:fs';
import path from 'node:path';
import { imageSize } from './images.mjs';
import { escapeHtml as esc, makeSlugger, plainText, renderMarkdown } from './markdown.mjs';
import { toolsPage } from './reference.mjs';
import { INSTALLS } from './seo.mjs';
import { REPO, SITE, collect, describe } from './sources.mjs';
import { USE_CASE_GROUPS, useCaseRank, useCaseSlug } from './usecase-groups.mjs';
import { proofMarkdown, proofParts } from './proof.mjs';
import { releaseMarkdown, releasesOf } from './changelog.mjs';
import { chainPart } from './why.mjs';

export { USE_CASE_GROUPS };

export const NAV = [['/why/', 'Why Hoprig'], ['/use-cases/', 'Use cases'], ['/docs/', 'Docs'], ['/compare/', 'Compare'], ['/tools/', 'Tools'], ['/changelog/', 'Changelog']];
export const DOC_GROUPS = [
  ['Start and set up', ['install', 'chat', 'computer-setup', 'workspace', 'skills']],
  ['Several computers and the phone', ['computers', 'public-link', 'hub']],
  ['Keep going', ['usage-limits', 'work', 'automations', 'tia']],
  ['Reference', ['commands', 'facts', 'questions']],
  ['Trust', ['security', 'is-this-allowed', 'where-it-runs', 'not-proven-yet']],
];
// A doc that no group names goes under this one.
const DOC_REST = 'Reference';


// Shorter names for the docs menu than the pages' own titles.
export const SIDE_LABELS = { install: 'Install', work: 'Work: tasks and Do it', workspace: 'Workspace and AI brain', 'computer-setup': 'Computer setup', computers: 'Several computers', hub: 'A hub on a server' };

export const mdUrlOf = (url) => (url === '/' ? '/index.md' : url.endsWith('.html') ? url.replace(/\.html$/, '.md') : `${url.replace(/\/$/, '')}.md`);

// A search result shows about 60 characters: " · Hoprig" goes where it would cut the page's own title (a use case's
// question is kept whole).
export function pageTitle(page) {
  // The landing page has a title of its own for search results (searchTitle): its headline does not name the tools.
  if (page.url === '/') return page.data.searchTitle ? String(page.data.searchTitle) : `Hoprig: ${page.title.replace(/\.$/, '')}`;
  const full = `${page.title} · Hoprig`;
  return full.length > 60 ? page.title : full;
}

/** The docs in their menu's groups: [[group, [page…]]]; a doc no group names goes under "More". */
export function docGroups(pages) {
  const docs = pages.filter((p) => p.kind === 'doc');
  const placed = new Set(DOC_GROUPS.flatMap(([, s]) => s));
  const groups = DOC_GROUPS.map(([g, slugs]) => [g, slugs.map((s) => docs.find((p) => p.url === `/docs/${s}/`)).filter(Boolean)]);
  const rest = docs.filter((p) => !placed.has(p.url.split('/')[2]));
  if (rest.length) groups.find(([g]) => g === DOC_REST)[1].push(...rest);
  return groups.filter(([, l]) => l.length);
}

/** The use cases in the groups' order; a page no group names would come last (the site's test refuses one). */
export const useCasesOf = (pages) => {
  return pages.filter((p) => p.kind === 'usecase').sort((a, b) => useCaseRank(a.url) - useCaseRank(b.url));
};

/** The use cases in their groups: [{ id, name, pages }]. */
export const useCaseGroups = (pages) => {
  const list = useCasesOf(pages);
  return USE_CASE_GROUPS.map((g) => ({ id: g.id, name: g.name, pages: g.slugs.map((s) => list.find((p) => useCaseSlug(p.url) === s)).filter(Boolean) }));
};

const cardHtml = (p) => `<a class="card" href="${p.url}"><p class="who">${esc(p.data.who || '')}${p.data.coming ? ' <span class="badge">Coming</span>' : ''}</p><h3>${esc(p.title)}</h3><p>${esc(p.data.short || '')}</p></a>`;

export const installHtml = () => INSTALLS.map((s) => `<p class="install-how"><strong>${esc(s.name)}</strong>: ${esc(s.open)}.</p><div class="install"><code>${esc(s.command)}</code><button class="btn btn-primary btn-small copy" type="button" data-copy="${esc(s.command)}">Copy</button></div>`).join('');

/** `<!-- name -->` on a line of its own: a part the site fills, as HTML and as Markdown. */
function parts(ctx) {
  const groups = useCaseGroups(ctx.pages);
  return {
    install: { html: installHtml(), md: INSTALLS.map((s) => `${s.name}: ${s.open}.\n\n\`\`\`${s.id === 'windows' ? 'powershell' : 'sh'}\n${s.command}\n\`\`\``).join('\n\n') },
    usecases: {
      html: groups.map((g) => `<h2 id="${g.id}">${esc(g.name)}</h2><div class="cards">${g.pages.map(cardHtml).join('')}</div>`).join(''),
      md: groups.map((g) => `## ${g.name}\n\n${g.pages.map((p) => `- [${p.title}](${p.url})${p.data.coming ? ' (coming)' : ''}: ${p.data.short || ''}`).join('\n')}`).join('\n\n'),
    },
    docs: {
      html: docGroups(ctx.pages).map(([g, list]) => `<h2>${esc(g)}</h2><ul class="doclist">${list.map((p) => `<li><a href="${p.url}"><strong>${esc(p.title)}</strong><span>${esc(p.description)}</span></a></li>`).join('')}</ul>`).join(''),
      md: docGroups(ctx.pages).map(([g, list]) => `## ${g}\n\n${list.map((p) => `- [${p.title}](${p.url}): ${p.description}`).join('\n')}`).join('\n\n'),
    },
    // Only the landing page has one (its front matter holds the kept numbers).
    proof: (() => {
      const home = ctx.pages.find((p) => p.url === '/');
      if (!home) return { html: '', md: '' };
      const parts = proofParts(home.data);
      return { html: `<p class="proof">${parts.map((p) => (p.href ? `<a href="${esc(p.href)}">${esc(p.text)}</a>` : esc(p.text))).join(' · ')}</p>`, md: proofMarkdown(home.data) };
    })(),
    // The chain of the second reason (lib/why.mjs): the landing page and /why/ name the same steps.
    chain: chainPart(),
    'skill-text': (() => {
      const text = fs.readFileSync(path.join(ctx.root, 'templates/skills/hoprig/SKILL.md'), 'utf8').trim();
      return { html: `<pre><code class="language-markdown">${esc(text)}</code></pre>`, md: `~~~~markdown\n${text}\n~~~~` };
    })(),
  };
}

/** The page's Markdown with its parts filled in: placeholders for the HTML, plain Markdown for the twin. */
function expand(page, ctx) {
  const all = parts(ctx);
  const held = [];
  const forHtml = page.markdown.replace(/^<!--[ \t]*([\w-]+)[ \t]*-->[ \t]*$/gm, (line, name) => {
    if (!all[name]) return line;
    held.push({ name, html: all[name].html });
    return `@@PART${held.length - 1}@@`;
  });
  const forMd = page.markdown
    .replace(/^<!--[ \t]*([\w-]+)[ \t]*-->[ \t]*$/gm, (line, name) => (all[name] ? all[name].md : line))
    .replace(/^:::.*\n/gm, '')
    .replace(/(!?\[[^\]]*\]\()([^)\s]+)/g, (_, a, href) => a + page.link(href))
    .replace(/\b(src|href)="([^"]*)"/g, (_, a, v) => `${a}="${page.link(v)}"`);
  return { forHtml, held, forMd };
}

/** Where a picture of the site comes from in the repository: /screenshots/ is docs/screenshots/, /assets/ is assets/. */
export function sourceOf(root, src) {
  const p = src.split('?')[0];
  if (p.startsWith('/screenshots/')) return path.join(root, 'docs/screenshots', p.slice('/screenshots/'.length));
  if (p.startsWith('/story/')) return path.join(root, 'site/story', p.slice('/story/'.length));
  return path.join(root, p.startsWith('/assets/') ? p.slice(1) : path.join('web', p.slice(1)));
}

/** A list item that is only a link (a list of places to go) is marked, so a phone gets it as a full-height target. A
 * link inside a sentence is left as it is. */
export const linkItems = (html) => html.replace(/<li>(<a href="[^"]*">[^<]*<\/a>)<\/li>/g, '<li class="link-item">$1</li>');

/**
 * Width and height on every local image (no layout shift), lazy loading for all but the first. A screenshot is a link
 * to its full-size file with a visible hint (on a phone it is shown a few hundred pixels wide), and where the product
 * has a phone version of it (…-desktop-… and …-phone-…), a narrow screen gets that one.
 */
export function sizeImages(html, fileOf, { eager = false } = {}) {
  let n = 0;
  const sized = (src, attrs) => {
    const size = imageSize(fileOf(src));
    let a = attrs;
    if (size) {
      const w = /\bwidth="(\d+)"/.exec(a);
      if (w && !/\bheight=/.test(a)) a += ` height="${Math.round((Number(w[1]) * size.height) / size.width)}"`;
      else if (!w) a += ` width="${size.width}" height="${size.height}"`;
    }
    return a;
  };
  return html.replace(/(<a\b[^>]*>\s*)?<img\b([^>]*)>/g, (all, link, attrs) => {
    const src = /\bsrc="(\/[^"]+)"/.exec(attrs);
    if (!src) return all;
    const img = `<img${sized(src[1], attrs)}${n++ === 0 && eager ? ' fetchpriority="high"' : ' loading="lazy"'} decoding="async">`;
    if (link || !src[1].startsWith('/screenshots/')) return `${link || ''}${img}`;
    const phone = src[1].replace(/-desktop-/, '-phone-');
    const source = phone !== src[1] && fs.existsSync(fileOf(phone))
      ? `<source media="(max-width: 600px)" srcset="${phone}"${sized(phone, '')}>` : '';
    const picture = source ? `<picture>${source}${img}</picture>` : img;
    return `<a class="shot-link" href="${src[1]}">${picture}<span class="enlarge"><span class="on-narrow">Tap to enlarge</span><span class="on-wide">Open full size</span></span></a>`;
  });
}

/**
 * Every page, in the docs menu's order, as { url, mdUrl, file, kind, data, title, description, answer, markdown, link,
 * body (HTML with its parts filled), twin (the Markdown at the same address with .md) }.
 */
export async function loadPages(root) {
  const menu = DOC_GROUPS.flatMap(([, slugs]) => slugs);
  const rank = (p) => (p.kind === 'doc' ? (menu.indexOf(p.url.split('/')[2]) + 1 || 99) : 0);
  const pages = collect(root).sort((a, b) => rank(a) - rank(b));
  // Every release of the changelog at an address of its own (lib/changelog.mjs), from the same file.
  const changelog = pages.find((p) => p.url === '/changelog/');
  if (changelog) {
    for (const r of releasesOf(changelog.markdown).filter((x) => x.version)) {
      const plain = r.top.map((t) => plainText(t).replace(/[.:]$/, '')).join('; ');
      // The top, or where it is too short to say anything (one word in bold), the block's first lines.
      const said = plain.length >= 30 ? plain : plainText(r.block.replace(/^- /gm, '').split('\n')[0]);
      const text = `What changed in Hoprig ${r.version} (${r.date}): ${said.replace(/[.…]$/, '')}`;
      // 70 to 160 characters, as every page's description (site.test.mjs): cut at a word, marked.
      const description = text.length < 160 ? `${text}.` : `${text.slice(0, 158).replace(/\s+\S*$/, '')}…`;
      pages.push({ url: `/changelog/${r.version}/`, file: changelog.file, kind: 'release', data: { title: `Version ${r.version}`, description, version: r.version, date: r.date, anchor: r.id }, markdown: releaseMarkdown(r), link: (h) => h });
    }
  }
  const tools = await toolsPage(root);
  pages.push({ url: '/tools/', file: 'bin/hoprig.mjs', kind: 'tools', data: { title: 'Tools: the commands and Tia\'s tools', description: 'Every Hoprig command, the ones that answer in JSON, and the tools of Tia, the assistant, with their confirmation levels. Made from the code at every build.' }, markdown: tools.markdown, link: (h) => h, commands: tools.commands });

  // Titles and descriptions first: the parts (cards, docs lists) of other pages use them.
  for (const p of pages) {
    const h1 = /^#\s+(.*)$/m.exec(p.markdown);
    p.title = p.data.title || (h1 ? plainText(h1[1]) : 'Hoprig');
    p.description = p.data.description || describe(p.markdown);
    p.answer = p.data.answer || describe(p.markdown, 600); // the direct answer in full, for llms.txt and schema.org
    p.mdUrl = mdUrlOf(p.url);
  }
  const ctx = { root, pages };
  for (const page of pages) {
    const { forHtml, held, forMd } = expand(page, ctx);
    // The site's own pages mark a list of alternatives themselves; the product's docs are judged by content alone.
    const copy = page.file.startsWith('site/content/') ? 'site' : 'one';
    const { html } = renderMarkdown(forHtml, { link: page.link, slug: makeSlugger(), copy });
    page.body = html.replace(/<p>@@PART(\d+)@@<\/p>/g, (_, n) => held[Number(n)].html);
    page.twin = `${forMd.trim()}\n\n---\n\nThis page on the web: ${SITE}${page.url === '/404.html' ? '/' : page.url} · Every page: ${SITE}/llms.txt\n`;
    page.edit = page.kind === 'tools'
      ? { made: [['bin/hoprig.mjs', `${REPO}/blob/main/bin/hoprig.mjs`], ['src/assistant/tools.mjs', `${REPO}/blob/main/src/assistant/tools.mjs`]] }
      : { file: page.file, href: `${REPO}/edit/main/${page.file}` };
  }
  return pages;
}

/** The files of the bundled skill (templates/skills/hoprig), as paths relative to it: published under /skill/. */
export function skillFiles(root) {
  const dir = path.join(root, 'templates/skills/hoprig');
  return fs.readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => path.relative(dir, path.join(e.parentPath, e.name)).split(path.sep).join('/'))
    .sort();
}
