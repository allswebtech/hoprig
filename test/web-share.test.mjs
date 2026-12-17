// Share to Hoprig: on a phone where the dashboard is on the Home screen, Share from any app (a text, a link) offers
// Hoprig and opens New session with the words; the chat it starts has them in its box, and nothing is sent by itself.
// The manifest's share target, the address read once and cleared, the words made data (web/share.js), the draft filled
// at the start (web/chat/start.js, the box's key in web/chat/composer.js), and a share made while signed out that is
// still there after the sign-in (src/server/server.mjs, web/login.js backTarget).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { sandbox } from './server/helpers.mjs';

const box = sandbox('web-share');
test.after(() => box.cleanup());
const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const realFetch = globalThis.fetch;
const wordsOf = (to) => new URLSearchParams(to.slice('#/new?'.length)).get('text');

// The browser's parts the page modules touch, put in after the server's test (it runs without them).
const kept = new Map();
let browser = null;
async function asBrowser() {
  if (browser) return browser;
  const { FakeElement } = await import('./chat/fakedom.mjs');
  globalThis.document.documentElement = new FakeElement('html');
  globalThis.document.querySelector = () => null;
  globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)), removeItem: (k) => kept.delete(k) };
  Object.assign(globalThis.window, { dispatchEvent() {}, scrollTo() {} });
  globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
  // The sessions list asks again every few seconds: those timers do not keep the test running.
  const realTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms, ...a) => {
    const t = realTimeout(fn, ms, ...a);
    t.unref?.();
    return t;
  };
  const loc = { pathname: '/', search: '', protocol: 'http:', host: 'localhost', hostname: 'localhost', origin: 'http://localhost', went: [], draftAtGo: [] };
  Object.defineProperty(loc, 'hash', {
    get: () => loc._hash || '',
    set: (v) => {
      loc._hash = v;
      loc.went.push(v);
      loc.draftAtGo.push([...kept.keys()].filter((k) => k.startsWith('pref:chat.draft.')));
    },
  });
  loc.replace = (v) => (loc.hash = v);
  globalThis.location = loc;
  globalThis.history = { replaceState() {} };
  const posts = [];
  globalThis.fetch = async (u, o = {}) => {
    if (o.method === 'POST') posts.push([String(u).split('?')[0], JSON.parse(o.body)]);
    return { ok: true, status: 200, json: async () => ({ id: 'c1' }) };
  };
  browser = { loc, posts };
  return browser;
}

test('signed out, a share goes through the sign-in and comes back with its words and nothing else of the address', async () => {
  const { saveConfig } = await import('../src/config.mjs');
  const { hashPassword } = await import('../src/server/auth.mjs');
  const { createServer } = await import('../src/server/server.mjs');
  saveConfig({ server: { passwordHash: await hashPassword('right-password') } });
  const backend = { list: async () => [], capture: async () => '', kind: 'pty', capabilities: {} };
  const app = createServer({ backend, watch: false, dashboardFile: false, addons: { addons: [] }, accounts: { gateways: [] } });
  const { port } = await app.listen(0, '127.0.0.1');
  try {
    const go = (p) => realFetch(`http://127.0.0.1:${port}${p}`, { redirect: 'manual' });
    let r = await go('/');
    assert.equal(r.status, 302);
    assert.equal(r.headers.get('location'), '/login', 'a plain visit signs in as before');
    r = await go('/?title=Docs&text=see%20this&url=https%3A%2F%2Fx.test%2Fa&dir=%2Fetc&tool=x');
    assert.equal(r.status, 302);
    const to = r.headers.get('location');
    assert.match(to, /^\/login\?back=/);
    assert.equal(r.headers.get('referrer-policy'), 'no-referrer', 'the words are not handed to another site');
    assert.equal(r.headers.get('cache-control'), 'no-store');
    // The sign-in page sends the person on to that address, a path of this dashboard.
    const doc = globalThis.document;
    const el = () => ({ textContent: '', classList: { remove() {} }, replaceWith() {}, addEventListener() {}, querySelector: () => ({}) });
    globalThis.document = { title: '', getElementById: el, createElement: el };
    globalThis.window ||= { addEventListener() {}, removeEventListener() {} };
    globalThis.location ||= { protocol: 'http:', hostname: 'localhost', hash: '', search: '', pathname: '/login', origin: 'http://h', replace() {} };
    globalThis.history ||= { replaceState() {} };
    globalThis.fetch = async () => ({ json: async () => ({ authed: false }) });
    const { backTarget } = await import('../web/login.js');
    globalThis.document = doc;
    globalThis.fetch = realFetch;
    const back = backTarget(new URL(to, 'http://h').search, 'http://h');
    assert.equal(back, '/?title=Docs&text=see+this&url=https%3A%2F%2Fx.test%2Fa', 'the share only, no folder, no tool');
    const { shareToNew } = await import('../web/share.js');
    assert.equal(wordsOf(shareToNew(new URL(back, 'http://h').search)), 'Docs\nsee this\nhttps://x.test/a');
  } finally {
    await app.close();
  }
});

test('the manifest offers Hoprig as a share target: GET to the dashboard with the title, the text and the link', () => {
  const m = JSON.parse(read('web/manifest.webmanifest'));
  assert.deepEqual(m.share_target, { action: './', method: 'GET', params: { title: 'title', text: 'text', url: 'url' } });
  assert.equal(m.start_url, './');
});

test('a share becomes the New session address once: title, text and link each once, cleaned, capped, never a command', async () => {
  await asBrowser();
  const { shareToNew, SHARE_MAX } = await import('../web/share.js');
  const q = (o) => `?${new URLSearchParams(o)}`;
  assert.equal(shareToNew(''), null, 'no share');
  assert.equal(shareToNew('?foo=1'), null, 'no share');
  assert.equal(shareToNew('?text='), '#/new', 'an empty share opens New session with nothing in it');
  assert.equal(shareToNew(q({ text: 'hi', dir: '/etc', tool: 'x', back: '/y' })), '#/new?text=hi', 'every other part is dropped');
  // A link from a browser: its title, and the link in the text; a link that is also in the text is said once.
  assert.equal(wordsOf(shareToNew(q({ title: 'Docs', text: 'https://x.test/a' }))), 'Docs\nhttps://x.test/a');
  assert.equal(wordsOf(shareToNew(q({ title: 'Docs', text: 'Docs https://x.test/a', url: 'https://x.test/a' }))), 'Docs https://x.test/a');
  assert.equal(wordsOf(shareToNew(q({ text: 'look', url: 'https://x.test/b' }))), 'look\nhttps://x.test/b');
  assert.equal(wordsOf(shareToNew(q({ title: 'https://x.test/b', url: 'https://x.test/b' }))), 'https://x.test/b');
  // Hidden characters go (controls, direction overrides, zero-width spaces, tag letters); line breaks and emoji stay.
  assert.equal(wordsOf(shareToNew(q({ text: 'a\u202Eb\u200Bc\u0007d\u{E0041}e\r\nf\tg 👩‍💻' }))), 'abcde\nf\tg 👩‍💻');
  assert.equal([...wordsOf(shareToNew(q({ text: 'é'.repeat(SHARE_MAX + 50) })))].length, SHARE_MAX);
  assert.equal(SHARE_MAX, 4000);
  // Words that would start as a shell line or a slash command are put in as a quote: data, never run.
  assert.equal(wordsOf(shareToNew(q({ text: '!rm -rf ~' }))), '> !rm -rf ~');
  assert.equal(wordsOf(shareToNew(q({ text: ' /clear\nmore' }))), '> /clear\n> more');
});

test('the page reads the share from its address once and takes it out of the address', async () => {
  await asBrowser();
  const { takeShare } = await import('../web/share.js');
  const calls = [];
  const loc = { pathname: '/base/', search: '?title=T&text=x', hash: '' };
  const hist = { replaceState: (s, t, u) => {
    calls.push(u);
    loc.search = '';
    loc.hash = u.slice(u.indexOf('#'));
  } };
  assert.equal(takeShare(loc, hist), true);
  assert.deepEqual(calls, ['/base/#/new?text=T%0Ax'], 'one replace: the same page, its search gone, New session with the words');
  assert.equal(takeShare(loc, hist), false, 'read once: a reload does not ask again');
  assert.equal(calls.length, 1);
  assert.equal(takeShare({ pathname: '/', search: '?x=1', hash: '#/work' }, hist), false, 'another address is left as it is');
  // app.js does it once, at load, before the first route.
  const appJs = read('web/app.js');
  assert.match(appJs, /^import \{ takeShare \} from '\.\/share\.js';$/m);
  const at = appJs.indexOf('takeShare(location, history);');
  assert.ok(at > 0 && at < appJs.lastIndexOf('\nroute();'), 'before the first route');
  assert.equal(appJs.split('takeShare(').length, 2, 'called in one place');
});

test('a start with shared words fills the new chat box before it opens, and sends nothing', async () => {
  const { loc, posts } = await asBrowser();
  const { startSession } = await import('../web/newsession-start.js');
  const pc = { profiles: [], recommended: 'max', recommendedIn: {}, toolDefaults: {} };
  const said = 'Fix this error: https://x.test/e';
  await startSession({ path: '/w/a', name: 'a' }, { st: { m: null, tool: 'claude', text: said }, pc, way: 'chat', toolName: 'Claude Code', busy() {}, failed: (e) => assert.fail(e.message), leave() {}, picking() {} });
  assert.deepEqual(posts.map((p) => p[0]), ['/api/chats'], 'only the chat is made: no message is posted');
  assert.equal('text' in posts[0][1], false, 'the words are not the first message');
  assert.equal('draft' in posts[0][1], false, 'and not sent to the computer at all');
  assert.equal(JSON.parse(kept.get('pref:chat.draft.c1')), said, 'the box of the new chat holds them');
  assert.equal(loc.went.at(-1), '#/chat/c1');
  assert.deepEqual(loc.draftAtGo.at(-1), ['pref:chat.draft.c1'], 'filled before the chat opens');
  // The box reads that key (web/chat/composer.js).
  const composer = read('web/chat/composer.js');
  assert.match(composer, /const draftKey = `chat\.draft\.\$\{o\.id\}`;/);
  assert.match(composer, /textarea\.value = prefs\.get\(draftKey, ''\);/);
  // A box that has words already keeps them, the shared ones after them.
  const { putDraft } = await import('../web/share.js');
  putDraft('c1', '!ls');
  assert.equal(JSON.parse(kept.get('pref:chat.draft.c1')), `${said}\n\n> !ls`);
  // A start without shared words leaves the box as it was.
  posts.length = 0;
  kept.clear();
  await startSession({ path: '/w/a', name: 'a' }, { st: { m: null, tool: 'claude' }, pc, way: 'chat', toolName: 'Claude Code', busy() {}, failed: (e) => assert.fail(e.message), leave() {}, picking() {} });
  assert.equal(kept.has('pref:chat.draft.c1'), false);
});

test('New session opened with shared words shows them, starts in the App, and hands them to the chat it opens', () => {
  const popup = read('web/newsession-popup.js');
  const from = popup.slice(popup.indexOf('export function newFromAddress('));
  assert.match(from, /const text = sharedText\(query\.get\('text'\) \|\| ''\);/, 'the link form #/new?text= is cleaned the same way');
  assert.match(from, /openNewSession\(\{ \.\.\.\(m !== null \? \{ m \} : \{\}\), address: true, text \}\)/);
  assert.match(from, /startChat\(asked, \{ \.\.\.\(tool \? \{ tool \} : \{\}\), \.\.\.\(text \? \{ draft: text \} : \{\}\) \}, m\)/);
  assert.match(popup, /openAs: text \? 'app' : openAsDefault\(/, 'only the App has a box: a share starts there, not remembered');
  assert.match(popup, /h\('blockquote\.ns-shared', \{ 'aria-label': 'Shared with Hoprig' \}, st\.text\)/, 'the words are shown as text');
  assert.match(popup, /if \(st\.text\) putDraft\(empty\.chatId, st\.text\);/, 'an empty chat opened instead of a new one gets them too');
  assert.match(popup, /function runningRow\(f, sub\) \{\n    if \(st\.text\) return null;/, 'a tap on a project with a session running starts the chat, it does not continue that session');
  assert.match(read('web/newsession-start.js'), /\.\.\.\(st\.text \? \{ draft: st\.text \} : \{\}\)/);
  assert.match(read('web/newsession-options.js'), /st\.text \? \[\] : \[toggle\('terminal'/, 'no terminal to choose: it has no box');
});
