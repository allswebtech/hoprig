// Hoprig's public listing, held to the repository: what a search snippet, a package page and an AI assistant read
// first. One sentence says what Hoprig is in every place a listing shows it (the README, the package, the site's title
// and description, llms.txt, the schema.org data); the README's first screen has that sentence before anything else;
// the keywords are few and true; the site carries what search engines and AI assistants read. Reads files only: no
// build, no network.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const pkg = JSON.parse(read('package.json'));
const README = read('README.md');
const { frontMatter } = await import('../../site/lib/markdown.mjs');
const { SITE } = await import('../../site/lib/sources.mjs');
const { loadPages, pageTitle } = await import('../../site/lib/pages.mjs');
const seo = await import('../../site/lib/seo.mjs');
const { OFFERED } = await import('../../src/codetools/offered.mjs');
const pages = await loadPages(root);
const { siteFiles } = await import('../../site/scripts/after-build.mjs');
const { files } = await siteFiles(root);
const home = pages.find((p) => p.url === '/');
const landing = frontMatter(read('site/content/index.md')).data;
const ld = (page) => JSON.parse(seo.jsonLd(page, { version: pkg.version }))['@graph'];
const TOOL_NAMES = { claude: 'Claude Code', opencode: 'OpenCode' };

// The README up to its first "## " part: what GitHub and npm show first.
const firstScreen = README.slice(0, README.indexOf('\n## '));

test('A. one true sentence: the README, the package, the site title and description and llms.txt say the same', () => {
  const s = pkg.description;
  assert.ok(s.length <= 160, `the sentence is ${s.length} characters`);
  assert.match(s, /^Hoprig /, 'it names the product first');
  for (const id of OFFERED) assert.ok(s.includes(TOOL_NAMES[id]), `it names ${TOOL_NAMES[id]}, a coding tool this version offers`);
  assert.doesNotMatch(s, /Codex/, 'no coding tool this version does not offer');
  // The owner's reasons (16 Dec 2026): the set-up made and kept, a computer or a server, projects through GitHub, a phone.
  for (const want of [/sets up and keeps/, /computer or server/, /through GitHub/, /one dashboard, also on a phone/]) assert.match(s, want);
  assert.ok(firstScreen.includes(`\n${s}\n`), 'the README says it on a line of its own on the first screen');
  assert.equal(landing.description, s, 'the site\'s meta description');
  assert.equal(home.description, s);
  assert.match(seo.llmsTxt(pages, { version: pkg.version }), new RegExp(`^> ${s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'm'), 'llms.txt');
  assert.equal(ld(home).find((x) => x['@type'] === 'SoftwareApplication').description, s, 'the schema.org data');
  // The title a search result shows: at most 60 characters, the product's name and the coding tools.
  const title = pageTitle(home);
  assert.ok(title.length <= 60, `the landing page's title is ${title.length} characters`);
  assert.match(title, /^Hoprig: .*Claude Code and OpenCode/);
  assert.ok(s.includes(title.replace(/^Hoprig: /, '')), 'the title is in the words of the description line (W-17)');
});

test('A. the schema.org data names every system Hoprig runs on, and its licence, package and repository', () => {
  const app = ld(home).find((x) => x['@type'] === 'SoftwareApplication');
  assert.equal(app.operatingSystem, 'Windows, macOS, Linux', 'the README\'s "Where it runs" names all three');
  assert.match(read('README.md'), /^\| Windows \|/m);
  assert.equal(app.softwareVersion, pkg.version);
  assert.equal(app.license, 'https://www.apache.org/licenses/LICENSE-2.0');
  assert.equal(pkg.license, 'Apache-2.0');
  assert.equal(app.downloadUrl, `https://www.npmjs.com/package/${pkg.name}`);
  assert.deepEqual(app.sameAs, ['https://github.com/allswebtech/hoprig', `https://www.npmjs.com/package/${pkg.name}`]);
  assert.equal(app.name, 'Hoprig');
});

// ---------- C. Questions: the README part and its page on the site ----------

/** The README's part under `## heading`, up to the next `## `. */
const part = (heading) => {
  const at = README.indexOf(`\n## ${heading}\n`);
  assert.ok(at >= 0, `the README has a part "${heading}"`);
  const end = README.indexOf('\n## ', at + 4);
  return README.slice(at + 1, end < 0 ? undefined : end);
};
const flat = (s) => s.replace(/\s+/g, ' ').trim();
const asked = () => part('Questions').split(/^### /m).slice(1).map((c) => {
  const [q, ...rest] = c.split('\n');
  return { q: q.trim(), a: flat(rest.join('\n')) };
});
// A sentence ends at ". " (or "? ", "! ") before a capital, a mark or a code span, or at the end; dots inside code do not count.
const sentences = (a) => a.replace(/`[^`]*`/g, 'CODE').split(/(?<=[.?!])\s+(?=[A-Z*`[])/).filter(Boolean);

test('C. eight to twelve questions, each answered in two or three sentences that name Hoprig', () => {
  const qs = asked();
  assert.ok(qs.length >= 8 && qs.length <= 12, `${qs.length} questions`);
  for (const want of ['What is Hoprig?', 'Who is Hoprig for?', 'What does Hoprig need?', 'How do I install Hoprig?', 'Does Hoprig work with Claude Code and OpenCode?', 'What does Hoprig cost?', 'Does Hoprig send my data anywhere?', 'How do I update Hoprig?', 'How do I remove Hoprig?']) {
    assert.ok(qs.some((x) => x.q === want), `the question "${want}"`);
  }
  for (const { q, a } of qs) {
    assert.match(q, /\?$/, q);
    assert.match(a, /Hoprig/, `${q}: the answer names Hoprig, so it stands alone when quoted`);
    const n = sentences(a).length;
    assert.ok(n >= 1 && n <= 3, `${q}: ${n} sentences`);
    assert.doesNotMatch(a, /\b(best|first-ever|leading|revolutionary)\b/i, q);
  }
});

test('C. every answer says what the code does: the install lines, the floor, the tools, the price, the data, updates', async () => {
  const qs = Object.fromEntries(asked().map((x) => [x.q, x.a]));
  for (const s of seo.INSTALLS) assert.ok(qs['How do I install Hoprig?'].includes(`\`${s.command}\``), s.name);
  const { MIN_NODE_TEXT } = await import('../../src/nodefloor.mjs');
  assert.ok(qs['What does Hoprig need?'].includes(`Node.js ${MIN_NODE_TEXT} or newer`));
  const { tmuxNewEnough } = await import('../../src/server/backends/tmuxversion.mjs');
  assert.ok(tmuxNewEnough('tmux 3.2') && !tmuxNewEnough('tmux 3.1'), 'tmux 3.2 is the floor');
  assert.match(qs['What does Hoprig need?'], /tmux 3\.2 or newer/);
  assert.deepEqual(OFFERED, ['claude', 'opencode']);
  assert.match(qs['Does Hoprig work with Claude Code and OpenCode?'], /Codex is not offered in this version/);
  const presets = JSON.parse(read('src/providers/presets.json')).presets.map((p) => p.label);
  assert.ok(qs['Which AI providers can Hoprig use?'].includes(`ready rows for ${presets.slice(0, -1).join(', ')} and ${presets.at(-1)}`), presets.join(', '));
  assert.match(qs['What does Hoprig cost?'], /Apache License 2\.0/);
  assert.equal(pkg.license, 'Apache-2.0');
  // Field reports: nothing is sent while the address is empty, and it is empty after an install.
  assert.match(read('src/field/settings.mjs'), /const blank = \(\) => \(\{ sendTo: '',/);
  assert.match(qs['Does Hoprig send my data anywhere?'], /no report to its developers while the address for reports is empty/);
  // Updates: Automatic at first, and Hoprig puts the old version back when the new one does not start.
  const { readUpdateSettings } = await import('../../src/automation/updates.mjs');
  assert.equal(readUpdateSettings({}).mode, 'auto');
  const { hoprigItem } = await import('../../src/automation/updateitems.mjs');
  assert.equal(hoprigItem().installable, false);
  assert.match(qs['How do I update Hoprig?'], /it is Automatic at first, and Hoprig then updates itself at a quiet moment and puts the old version back when the new one does not start/);
  assert.equal(hoprigItem().autoOk({ method: 'git checkout' }), false, 'a git checkout never by itself');
  for (const line of ['hoprig service uninstall', 'npm uninstall -g hoprig']) {
    assert.ok(qs['How do I remove Hoprig?'].includes(`\`${line}\``), line);
    assert.ok(read('docs/INSTALL.md').includes(`\n${line}\n`), `docs/INSTALL.md has ${line}`);
  }
});

test('C. the questions are a page of the site, with schema.org FAQPage data of the same questions and answers', () => {
  const page = pages.find((p) => p.url === '/docs/questions/');
  assert.ok(page, 'a page /docs/questions/');
  assert.equal(page.file, 'README.md');
  const faq = ld(page).find((x) => x['@type'] === 'FAQPage');
  assert.ok(faq, 'FAQPage data');
  assert.deepEqual(faq.mainEntity.map((x) => x.name), asked().map((x) => x.q));
  for (const e of faq.mainEntity) assert.ok(e.acceptedAnswer.text.length > 60 && !/[`*]/.test(e.acceptedAnswer.text), `${e.name}: plain text`);
  assert.ok(page.description.length >= 70 && page.description.length <= 160, page.description);
});

// ---------- F. Facts: each line held to the code ----------

test('F. the Facts part says what the code says, line by line', async () => {
  const facts = flat(part('Facts'));
  assert.match(facts, /the command is `hoprig`, or `hop` for short/);
  assert.deepEqual(pkg.bin, { hoprig: 'bin/hoprig.mjs', hop: 'bin/hoprig.mjs' });
  for (const s of seo.INSTALLS) assert.ok(facts.includes(`\`${s.command}\``), s.name);
  const { installLine, MIN_NODE_TEXT } = await import('../../src/nodefloor.mjs');
  assert.ok(facts.includes(installLine('win32')) && facts.includes(installLine('linux')), 'the installers the command itself names');
  assert.ok(facts.includes(`**Systems**: ${seo.PLATFORMS}`));
  assert.ok(facts.includes(`Node.js ${MIN_NODE_TEXT} or newer`));
  assert.equal(pkg.engines.node, `>=${MIN_NODE_TEXT}`);
  assert.match(facts, /\*\*Coding tools\*\*: Claude Code, and OpenCode as a second one\. Codex is not offered in this version\./);
  const presets = JSON.parse(read('src/providers/presets.json')).presets;
  assert.ok(facts.includes(`ready rows for ${presets.slice(0, -1).map((p) => p.label).join(', ')} and ${presets.at(-1).label}`));
  assert.ok(presets.every((p) => p.provenLive === false), 'no ready row was tried with a real key yet; the line says so');
  assert.match(facts, /their addresses were not yet tried with a real key/);
  // Read from the server's own file as text: importing it would load the whole dashboard into this test.
  const server = read('src/server/server.mjs');
  const DEFAULT_HOST = /export const DEFAULT_HOST = '([^']+)';/.exec(server)[1];
  const DEFAULT_PORT = /export const DEFAULT_PORT = (\d+);/.exec(server)[1];
  assert.ok(facts.includes(`\`http://${DEFAULT_HOST}:${DEFAULT_PORT}\``), 'the dashboard\'s default address');
  // Where the data is kept, with none of the folders moved by an environment variable.
  const paths = await import('../../src/paths.mjs');
  const keep = {};
  for (const k of ['HOPRIG_CONFIG_DIR', 'XDG_CONFIG_HOME', 'HOPRIG_STATE_DIR', 'XDG_STATE_HOME']) { keep[k] = process.env[k]; delete process.env[k]; }
  try {
    if (process.platform !== 'win32') {
      assert.equal(paths.tilde(paths.configDir()), '~/.config/hoprig');
      assert.equal(paths.tilde(paths.stateDir()), '~/.local/state/hoprig');
    }
    assert.equal(paths.tilde(paths.defaultWorkspaceDir()), path.join('~', 'Workspace'));
  } finally {
    for (const [k, v] of Object.entries(keep)) if (v !== undefined) process.env[k] = v;
  }
  assert.match(read('src/paths.mjs'), /path\.join\(env\.APPDATA, 'hoprig'\)/);
  assert.match(read('src/paths.mjs'), /path\.join\(e\.LOCALAPPDATA, 'hoprig', 'state'\)/, 'stateDirOf, the rule stateDir uses');
  assert.match(facts, /settings in `~\/\.config\/hoprig` \(Windows: `%APPDATA%\\hoprig`\), state in `~\/\.local\/state\/hoprig` \(Windows: `%LOCALAPPDATA%\\hoprig\\state`\), projects in `~\/Workspace` at first/);
  assert.match(facts, /\*\*Licence and price\*\*: Apache-2\.0; free/);
  assert.match(read('LICENSE'), /Apache License\s+Version 2\.0/);
  const skill = JSON.parse(read('packages/hoprig-skill/package.json'));
  assert.ok(facts.includes(`\`${pkg.name}\`, and \`${skill.name}\``));
  assert.ok(facts.includes('`npx hoprig-skill --claude`'));
  assert.ok(facts.includes('[Not built, or not proven yet](#not-built-or-not-proven-yet)'));
  assert.match(README, /^## Not built, or not proven yet$/m);
});

test('F. the facts are a page of the site too', () => {
  const page = pages.find((p) => p.url === '/docs/facts/');
  assert.ok(page, 'a page /docs/facts/');
  assert.ok(page.description.length >= 70 && page.description.length <= 160, page.description);
});

// ---------- D. Keywords: few, searched, and each one backed by what the README says ----------

// Each keyword and where the README says it is true.
const BACKED = {
  'claude-code': /Claude Code/, claude: /Claude/, opencode: /OpenCode/, 'ai-coding': /coding with AI/,
  'coding-agent': /coding tool/, dashboard: /dashboard/, 'self-hosted': /runs on your own computers/,
  'web-terminal': /terminal opens under the chat/, 'remote-development': /From anywhere: the public link/,
  mobile: /also on your phone|on a phone/, 'usage-limit': /usage limit/, failover: /goes on with another provider/,
  'multi-account': /another Claude account/, 'llm-gateway': /A gateway is a program/, 'dev-environment': /The set-up is done and kept for you/,
  setup: /`hop setup`|hoprig setup/, workspace: /The workspace and the AI brain/, 'agent-skills': /skills/,
  mcp: /Hoprig's tools as an MCP server/, tmux: /tmux/, 'multi-machine': /Several computers in one place/, cli: /`hop` for short|`hop`/,
};

test('D. the package keywords are at most 25 searched terms, each true by the README', () => {
  const k = pkg.keywords;
  assert.ok(k.length <= 25, `${k.length} keywords`);
  assert.equal(new Set(k).size, k.length, 'no keyword twice');
  for (const w of k) {
    assert.match(w, /^[a-z0-9]+(-[a-z0-9]+)*$/, w);
    assert.ok(BACKED[w], `${w}: no line of the README backs it (add it to BACKED with the words that do)`);
    assert.match(README, BACKED[w], w);
  }
  for (const w of ['claude-code', 'opencode', 'usage-limit', 'self-hosted', 'dashboard']) assert.ok(k.includes(w), w);
  assert.ok(!k.includes('codex'), 'no coding tool this version does not offer');
  const skill = JSON.parse(read('packages/hoprig-skill/package.json'));
  assert.ok(skill.keywords.length <= 25 && skill.keywords.includes('claude-code') && skill.keywords.includes('agent-skills'));
  assert.ok(skill.description.length <= 200, `${skill.description.length} characters`);
});

// ---------- E. What search engines and AI crawlers read: robots.txt, the sitemap with dates, llms.txt ----------

const text = (f) => String(files.get(f));

test('E. robots.txt lets the common search and AI crawlers read every page, and names the sitemap', () => {
  const r = text('robots.txt');
  for (const bot of ['Googlebot', 'Bingbot', 'GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'ClaudeBot', 'Claude-SearchBot', 'PerplexityBot', 'Google-Extended', 'Applebot-Extended', 'CCBot']) {
    assert.ok(r.includes(`User-agent: ${bot}\nAllow: /\n`), bot);
  }
  assert.doesNotMatch(r, /Disallow/);
  assert.ok(r.split('\n').includes(`Sitemap: ${SITE}/sitemap.xml`), 'the sitemap line');
});

test('E. the sitemap has every page with the day its source last changed in git, and no made-up day in a shallow clone', async () => {
  const { spawnSync } = await import('node:child_process');
  const shallow = spawnSync('git', ['rev-parse', '--is-shallow-repository'], { cwd: root, encoding: 'utf8' }).stdout.trim() !== 'false';
  const sm = text('sitemap.xml');
  const listed = pages.filter((p) => p.url !== '/404.html');
  const day = shallow ? '' : '<lastmod>\\d{4}-\\d{2}-\\d{2}</lastmod>';
  const lines = sm.split('\n').map((l) => l.trim());
  for (const p of listed) {
    const loc = `<url><loc>${SITE}${p.url}</loc>`;
    const line = lines.find((l) => l.startsWith(loc));
    assert.ok(line, p.url);
    assert.match(line.slice(loc.length), new RegExp(`^${day}</url>$`), p.url);
  }
  assert.equal((sm.match(/<url>/g) || []).length, listed.length);
  // The README's pages carry the README's own last change.
  const { lastChange } = await import('../../site/scripts/after-build.mjs');
  const readmeDay = spawnSync('git', ['log', '-1', '--format=%cs', '--', 'README.md'], { cwd: root, encoding: 'utf8' }).stdout.trim();
  if (!shallow) assert.equal(lastChange(root)({ file: 'README.md' }), readmeDay);
  else assert.equal(lastChange(root)({ file: 'README.md' }), '');
});

test('E. llms.txt and llms-full.txt are made from the pages at every build, so a new page is in both', () => {
  const llms = text('llms.txt');
  const full = text('llms-full.txt');
  for (const p of pages.filter((x) => x.kind === 'doc')) {
    assert.ok(llms.includes(`(${SITE}${p.mdUrl})`), `llms.txt lists ${p.url}`);
    assert.ok(full.includes(`<!-- ${SITE}${p.url} -->`), `llms-full.txt holds ${p.url}`);
  }
  assert.ok(llms.includes(`(${SITE}/docs/questions.md)`) && llms.includes(`(${SITE}/docs/facts.md)`));
  // Not kept in the repository, so they cannot go stale there: the build writes them (site/.gitignore leaves out out/).
  for (const f of ['llms.txt', 'llms-full.txt', 'site/public/llms.txt']) assert.ok(!fs.existsSync(path.join(root, f)), `${f} is not a kept copy`);
});

// ---------- G. No dead link in what a listing shows: the first screen, the questions and the facts ----------

/** Every link of a piece of the README: Markdown links and the href and src of its HTML. */
const linksOf = (md) => [...md.matchAll(/\]\(([^)\s]+)\)|\b(?:href|src)="([^"]+)"/g)].map((m) => m[1] || m[2]);

test('G. every link of the first screen, the questions and the facts leads to a file, a heading or a page that exists', async () => {
  const { makeSlugger, plainText } = await import('../../site/lib/markdown.mjs');
  const slug = makeSlugger();
  const anchors = new Set([...README.matchAll(/^#{1,6}\s+(.*)$/gm)].map((m) => slug(plainText(m[1]))));
  const urls = new Set(pages.map((p) => p.url));
  const links = [firstScreen, part('Questions'), part('Facts')].flatMap(linksOf);
  assert.ok(links.length >= 8, `${links.length} links`);
  for (const href of links) {
    if (href.startsWith('#')) assert.ok(anchors.has(href.slice(1)), `${href}: no such heading in the README`);
    else if (href.startsWith(`${SITE}/`) || href === SITE) {
      const u = new URL(href);
      assert.ok(urls.has(u.pathname), `${href}: the site has no page ${u.pathname}`);
    } else if (/^https?:/.test(href)) assert.match(href, /^https:\/\/(github\.com\/allswebtech\/hoprig\/|img\.shields\.io\/)/, `${href}: an outside address of another site (the listing paper checks those by hand)`);
    else {
      const [file, hash] = href.split('#');
      assert.ok(fs.existsSync(path.join(root, file)), `${href}: no file ${file}`);
      if (hash) assert.match(read(file), new RegExp(`^#+ ${hash.replace(/-/g, '[ -]')}$`, 'im'), `${href}: no heading #${hash}`);
    }
  }
});
