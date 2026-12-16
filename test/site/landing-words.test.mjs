// The landing page's words against the product: one set of platform facts wherever the platforms are named, no
// offer of the demo command before the install, the Node.js floor, and the words other parts of the product use now
// (the main computer, End, the daily limit for paid use). Reads files only: no build, no demo.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const { frontMatter } = await import('../../site/lib/markdown.mjs');
const seo = await import('../../site/lib/seo.mjs');
const await_floor = await import('../../src/nodefloor.mjs');
const raw = read('site/content/index.md');
const { data, body } = frontMatter(raw);
const flat = (s) => s.replace(/\s+/g, ' ');
const section = (q) => flat(body.slice(body.indexOf(`### ${q}`), body.indexOf('\n### ', body.indexOf(`### ${q}`) + 4) >>> 0));

test('the first screen and the site\'s platform sentence say the same short facts: it works on three systems, Windows is new', () => {
  assert.equal(data.under, seo.PLATFORMS, 'the line under the install is the site\'s one platform sentence');
  assert.match(seo.PLATFORMS, /^Works on Windows, macOS and Linux\. /);
  assert.match(seo.PLATFORMS, /Windows is new: a real home Windows PC has seen less of it than a Linux computer has\.$/);
  assert.doesNotMatch(seo.PLATFORMS, /not ready/);
  assert.ok(seo.PLATFORMS.length <= 160, `short on the first screen (${seo.PLATFORMS.length} characters)`);
});

test('every other place of the landing page that names the platforms says the same facts', () => {
  const card1 = flat(body.slice(body.indexOf('### 1. It sets up the computer'), body.indexOf('### 2.')));
  assert.match(card1, /It asks nothing on a first run and leaves alone what is already there\. Works on Windows, macOS and Linux\./);
  const win = section('Does it work on Windows?');
  assert.match(win, /Yes, and it is new\. The install line and the tests run on GitHub's Windows machines \(with Node\.js 24 and 26\), and the first run was walked on Windows four ways: a new PC with scripts off, scripts allowed, an administrator window, and Git missing\./);
  assert.match(win, /A real home Windows PC has seen less of Hoprig than a Linux computer has\./);
  assert.match(win, /on a Mac the newer parts \(the chat, the editor, the desktop, Work\) have not been tried by hand on a real Mac\./);
  // Words a newcomer cannot place: a version number, the setup's inner checks, the workspace's groups.
  for (const old of [/since 0\.2/, /checked read-only/, /the workspace's groups/, /the providers and Auto mode were run there/, /not ready/i]) assert.doesNotMatch(win, old);
  assert.match(section('How ready is it?'), /Its tests run on Linux, macOS and Windows with Node\.js 24 and 26 on every change \(the Windows jobs are still allowed to fail\)\./);
  assert.match(section('How ready is it?'), /The newer parts \(the chat, the editor, the desktop, Work\) were tried by hand on Linux and not on a real Mac/);
  assert.doesNotMatch(raw, /since 0\.2/, 'no version number a first-time visitor cannot place');
  assert.doesNotMatch(seo.NOT_DONE.join('\n'), /since 0\.2/, 'what search engines read says the same');
  assert.match(body, /^\| Sets up a fresh computer for coding \| Yes, on Windows, macOS and Linux \|/m);
  assert.match(body, /^\| Windows \| Yes, new \|/m);
  // The old words that said less, or the same facts another way.
  assert.doesNotMatch(raw, /macOS partly|the tests run, but installs|checked, not run yet|Run on Linux;|Windows is not ready|Windows \| Not yet/);
  // What search engines read: the Mac's newer parts among what is not done, and no Windows entry that says it is not ready.
  const NOT = seo.NOT_DONE.join('\n');
  assert.match(NOT, /^macOS: .*not tried by hand on a real Mac/m);
  assert.match(NOT, /^Windows is new: /m);
  assert.doesNotMatch(NOT, /Windows is not ready/);
  const mac = seo.NOT_DONE.find((x) => x.startsWith('macOS: '));
  assert.match(mac, /but the newer parts \(.*\) were not tried by hand on a real Mac;/);
  for (const old of [/was not tried/, /checked read-only/, /the workspace's groups/, /the setup's installs/]) assert.doesNotMatch(mac, old);
});

test('a term is said in plain words before the page leans on it: session, skills, GitHub\'s program, Auto mode, the public link', () => {
  const intro = flat(body.slice(0, body.indexOf('## What does Hoprig do?')));
  assert.match(intro, /moves a session \(one conversation with a coding tool\) to another provider/);
  const card1 = flat(body.slice(body.indexOf('### 1. It sets up the computer'), body.indexOf('### 2.')));
  assert.match(card1, /GitHub's own program and your sign-in to it, Claude Code, your projects, and the skills \(short instructions for the AI\) that fit them\./);
  assert.doesNotMatch(card1, /GitHub's command line/);
  const card3 = flat(body.slice(body.indexOf('### 3. A session goes on'), body.indexOf('## Who it is for')));
  // web/accounts.js: the Providers page, its choice "Carry on with the next provider … This is called Auto mode."
  assert.match(read('web/accounts.js'), /registerPage\(\{ id: 'providers', title: 'Providers'/);
  assert.match(read('web/accounts.js'), /This is called Auto mode\./);
  assert.match(card3, /Auto mode, a choice on the Providers page, can do it for you, in Claude Code\./);
  assert.match(section('Do I need a server?'), /with the public link \(a free Cloudflare address that Hoprig turns on with one switch\)\./);
});

test('the answer about the Operator and Tia is three sentences: what each is, that both wait for you, and where to read on', () => {
  // W-04 (round of 16 Dec 2026): the answer was about 600 words; her levels, switches and money rules are on the docs
  // page it links (README "Tia (experimental, off by default)", built into /docs/tia/).
  const tia = section('What are the Operator and Tia?').replace(/^### .*?\? /, '').trim();
  const sentences = tia.replace(/\(\/[^)]*\)/g, '').split(/(?<=[.!?])\s+(?=\*\*|[A-Z])/);
  assert.equal(sentences.length, 3, `three sentences: ${JSON.stringify(sentences)}`);
  assert.match(tia, /The \*\*Operator\*\* is one page of the dashboard that lists what needs you now, the most urgent first, with one button for the recommended step, and it does nothing by itself/);
  assert.match(tia, /\*\*Tia\*\* is the dashboard's assistant: you tell her what you want/);
  assert.match(tia, /She is experimental and off until you turn her on, and so is everything she may do by herself/);
  for (const link of ['/docs/operator/', '/docs/tia/', '/use-cases/what-needs-you/']) assert.ok(tia.includes(`](${link})`), `links ${link}`);
  // No name a newcomer would have to look up: the levels and switches are explained where they are linked to.
  for (const name of ['Ask me', 'Do the work', 'On her own', 'Tia decides', 'limit rule']) assert.ok(!tia.includes(name), `${name} is left to the docs page`);
  // What it says of her cards is what the README says of every level.
  const readme = flat(read('README.md'));
  assert.match(readme, /What she asks to install, update, restart or power off on your computer, or to end a process there, comes to you as a card first, at every level\./);
  assert.match(tia, /what she asks to install, update or restart on your computer comes to you as a card first, at every level\./);
});

test('the landing page has no row of screenshots: the story shows those screens, and the page never drew the row', () => {
  assert.doesNotMatch(raw, /^:::shots?$/m);
});

test('the story says what the demo\'s screens show today: one main button at a limit, the paid way marked, the first run as one card', async () => {
  const { SHOTS, STEPS } = await import('../../site/app/(site)/story-data.mjs');
  const alt = (n) => SHOTS.find((s) => s.name === n).alt;
  // web/lib.js limitBox: one way in front, the others under "Other ways"; costWords: " · costs money per use".
  assert.match(read('web/lib.js'), /'Other ways'/);
  assert.match(read('web/lib.js'), /costs money per use/);
  assert.match(alt('limit-reached'), /one button to go on with the same conversation on another plan, the other ways folded under it/);
  const limit = STEPS.find((s) => s.id === 'limit').text;
  assert.match(limit, /one tap continues the same conversation on another plan or account of yours/);
  assert.match(limit, /A way that costs money per use says so\./);
  // web/firstrun.js on Home: one card, "Welcome to Hoprig", its steps and the three ways to a first chat.
  assert.match(alt('first-run'), /one card, Welcome to Hoprig, with Signed in to Claude and Start your first session, New project or My own folder/);
  assert.match(read('web/firstrun.js'), /Welcome to /);
  for (const s of SHOTS) assert.doesNotMatch(s.alt, /providers as buttons|each with its button/, s.name);
});

test('nothing offers the demo command to someone who has not installed: it exists only after the install', () => {
  assert.doesNotMatch(raw, /hoprig demo/, 'the landing page');
  assert.doesNotMatch(read('site/lib/seo.mjs'), /Just looking/);
});

test('the Node.js versions: the floor is 24.13.1, and the versions named are the ones the tests run on', () => {
  const { MIN_NODE_TEXT } = await_floor;
  const ready = section('How ready is it?');
  assert.ok(ready.includes(`Hoprig needs Node.js ${MIN_NODE_TEXT} or newer, and the install adds it.`), ready);
  const matrix = /os: \[ubuntu-latest, macos-latest\]\n\s+node: \[([\d, ]+)\]/.exec(read('.github/workflows/test.yml'))[1].split(/,\s*/);
  const named = /with Node\.js ([\d, and]+) on every change/.exec(ready)[1].split(/,\s*|\s+and\s+/);
  assert.deepEqual(named, matrix, 'the Node versions named are the blocking job\'s');
});

test('the words of today: the main computer (never "hub"), End (never "Close" for sessions), one name for the daily limit for paid use', () => {
  for (const [f, text] of [['site/content/index.md', raw], ['site/app/(site)/words.ts', read('site/app/(site)/words.ts')], ['site/app/(site)/story-data.mjs', read('site/app/(site)/story-data.mjs')], ['site/lib/seo.mjs', read('site/lib/seo.mjs')]]) {
    assert.doesNotMatch(text, /\bhub\b/i, `${f}: hub`);
    assert.doesNotMatch(text, /\bClose (them|\d+ sessions?)\b/, `${f}: Close for ending sessions`);
    assert.doesNotMatch(text, /spending cap|daily cap/i, `${f}: the old names of the limit`);
  }
  assert.match(section('Do I need a server?'), /always-on main computer/);
  // Since she answers out of the box on a subscription, nothing may say she waits for a limit there.
  assert.doesNotMatch(section('What are the Operator and Tia?'), /waits? for (a|the) limit/);
});
