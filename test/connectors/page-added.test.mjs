// Connectors K10: the part Added and a connector's sheet (web/connectors.js, web/connectorsheet.js), painted from the
// seam's fixture: the groups in their order, each row's two lines, its state at the end, its origin when it is not
// Hoprig's; the cost line; the sheet's rows and buttons and the sentences of Test, Remove and Move.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { byClass, texts } from '../chat/fakedom.mjs';

globalThis.localStorage ??= { getItem: () => null, setItem() {} };
globalThis.location ??= { hostname: '127.0.0.1', pathname: '/', hash: '', origin: 'http://127.0.0.1' };
globalThis.fetch = () => new Promise(() => {});
const page = await import('../../web/connectors.js');
const sheet = await import('../../web/connectorsheet.js');
const LIST = JSON.parse(fs.readFileSync(new URL('./fixtures/list.json', import.meta.url), 'utf8'));
const by = (name) => LIST.connectors.find((c) => c.name === name);
const css = fs.readFileSync(new URL('../../web/page-connectors.css', import.meta.url), 'utf8');

test('K10: the groups come in their order, only those that hold something; Off here and Hoprig\'s own are folded', () => {
  const g = page.groupsOf(LIST.connectors, '/w/acme');
  assert.deepEqual(g.map((x) => [x.title, x.folded, x.rows.map((c) => c.name)]), [
    ['Needs you', false, ['tickets-web', 'tracker', 'broken', 'shared']],
    ['New', false, ['from-tool']],
    ['For this project', false, ['tickets']],
    ['For every project', false, ['fresh-one', 'local-tool', 'oc-own', 'brought']],
    ['Off here', true, ['quiet']],
    ['Hoprig\'s own', true, ['hoprig-setup']],
  ]);
  assert.deepEqual(page.groupsOf([by('tickets')], '/w/acme').map((x) => x.title), ['For this project'], 'an empty group is not drawn');
  assert.equal(page.needsCount(LIST.connectors), 4, 'a new one has nothing to press: not counted');
});

test('K10: a row says what it is, its tools and their cost on one line, then its origin when it is not Hoprig\'s', () => {
  assert.deepEqual(page.rowLines(by('tickets')), ['A program on this computer · 2 tools · about 310 tokens']);
  assert.deepEqual(page.rowLines(by('tickets-web')), ['mcp.example.com']);
  assert.deepEqual(page.rowLines(by('local-tool')), ['A program on this computer · 2 tools · about 310 tokens', 'Added in Claude Code']);
  assert.deepEqual(page.rowLines(by('from-tool')), ['mcp.example.com', 'Added in Claude Code']);
  assert.deepEqual(page.rowLines(by('shared')), ['A program on this computer', 'From this project\'s file .mcp.json']);
  assert.deepEqual(page.rowLines(by('oc-own')), ['A program on this computer', 'OpenCode\'s own']);
  assert.deepEqual(page.rowLines(by('brought')), ['mcp.example.com · 2 tools · about 310 tokens', 'Claude Code brought this one itself (a plugin or your Claude account)']);
  assert.deepEqual(page.rowLines({ ...by('tickets'), brings: { ...by('tickets').brings, tools: 1, tokens: 2300, how: 'measured' } }), ['A program on this computer · 1 tool · 2,300 tokens']);
  const words = Object.fromEntries(LIST.connectors.map((c) => [c.state, page.stateWord(c)]));
  assert.deepEqual(words, { works: 'Works', signin: 'Needs a sign-in', key: 'Needs its key', failed: 'Failed', untested: 'Not tested yet', off: 'Off here', waiting: 'Waiting for your yes', fresh: 'New' });
});

test('K10: the list draws each row as one button that opens its sheet, the sentence only from 600 px, nothing sideways', () => {
  const el = page.addedPart({ connectors: LIST.connectors, cost: LIST.cost }, { project: '/w/acme', projectName: 'acme', open: () => {} });
  const rows = byClass(el, 'cn-row');
  assert.equal(rows.length, LIST.connectors.length);
  assert.ok(rows.every((r) => r.tag === 'button'), 'the whole row opens the sheet');
  assert.ok(byClass(el, 'cn-for').length > 0);
  assert.match(css, /\.cn-for \{ display: none;/);
  assert.match(css, /@media \(min-width: 600px\) \{[^}]*\.cn-for \{ display: block;/);
  assert.match(css, /\.cn-row \.row-title, \.cn-row \.row-sub \{[^}]*white-space: normal; overflow-wrap: anywhere;/);
  const all = texts(el).join(' ');
  for (const w of ['Needs you', 'For this project', 'For every project', 'Off here', 'Hoprig\'s own']) assert.ok(all.includes(w), w);
  const empty = texts(page.addedPart({ connectors: [], cost: null }, { project: null, projectName: '', open: () => {}, suggested: true })).join(' ');
  // E1: one sentence on what the list is for, and one button on (a new install).
  assert.ok(empty.includes('No connector yet. Suggested shows what fits your projects.'), empty);
  const ways = byClass(page.addedPart({ connectors: [], cost: null }, { project: null, projectName: '', open: () => {}, suggested: true }), 'btn');
  assert.deepEqual(ways.map((b) => [b.tag, texts(b).join(''), b.getAttribute('href')]), [['a', 'See suggested', '#/connectors/suggested']]);
  const before = texts(page.addedPart({ connectors: [], cost: null }, { project: null, projectName: '', open: () => {} })).join(' ');
  assert.ok(before.includes('No connector yet.') && !before.includes('Suggested'), 'no pointer to a part that is not shown yet');
  assert.ok(!empty.includes('tokens'), 'no connector: no cost line');
});

test('K10: the cost line says the connectors, tools and tokens, loaded when a task needs them (K1), with a measure', () => {
  // K1 with the real Claude Code: a connector's tools are named in the first request and loaded when a task uses them.
  assert.equal(page.costLine(LIST.connectors, LIST.cost, 'acme'), 'In acme: 9 connectors, 12 tools, about 5,200 tokens when their tools are used; Claude Code loads them when a task needs them.');
  assert.equal(page.costLine(LIST.connectors, { ...LIST.cost, count: 4 }, 'acme'), 'In acme: 4 connectors, 12 tools, about 5,200 tokens when their tools are used; Claude Code loads them when a task needs them.', 'the server\'s count when it gives one');
  assert.equal(page.costLine(LIST.connectors, { ...LIST.cost, measured: { tokens: 5180, at: 1 } }, 'acme'), 'In acme: 9 connectors, 12 tools, about 5,200 tokens when their tools are used; Claude Code loads them when a task needs them. Measured in your last chat here: 5,180.');
  assert.equal(page.costLine(LIST.connectors, { ...LIST.cost, onDemand: false }, 'acme'), 'In acme: 9 connectors, 12 tools, about 5,200 tokens in every request.');
  assert.equal(page.costLine(LIST.connectors, LIST.cost, ''), 'In every project: 9 connectors, 12 tools, about 5,200 tokens when their tools are used; Claude Code loads them when a task needs them.');
  assert.equal(page.costLine([], null, 'acme'), null);
});

test('K10: the sheet\'s rows, each in its words', () => {
  const rows = (c, o = {}) => Object.fromEntries(sheet.sheetRows(c, { projectName: 'acme', ...o }).map(([k, ...v]) => [k, v.filter(Boolean).join(' | ')]));
  const t = rows(by('tickets'));
  assert.deepEqual(Object.keys(t), ['Runs', 'Source', 'For', 'Brings', 'Can reach', 'Added']);
  assert.equal(t.Runs, 'A program on this computer | npx -y @example/tickets-mcp@1.4.2');
  assert.equal(t.Source, '@example/tickets-mcp 1.4.2 from npm · github.com/example/tickets-mcp | Typed by you');
  assert.equal(t.For, 'acme');
  assert.equal(t.Brings, '2 tools, about 310 tokens (estimated from its tool list)');
  assert.equal(t['Can reach'], 'Everything your account on this computer can: files, the network, other programs.');
  assert.match(t.Added, /^By you on [A-Z][a-z]{2} \d{1,2} [A-Z][a-z]{2} 2025$/);
  const w = rows(by('tickets-web'));
  assert.equal(w.Runs, 'An address on the internet | https://mcp.example.com/tickets-web');
  assert.match(w.Source, /^github\.com\/example\/tickets-web-mcp \| Reviewed for Hoprig's list on Wed 2 Dec( 2026)?$/, 'the year only once it is another year');
  assert.equal(w.For, 'Every project');
  assert.equal(w.Brings, 'Not known yet: Test shows it.');
  assert.equal(rows({ ...by('tickets-web'), can: { test: false } }).Brings, 'Not known yet.', 'no Test button: the sheet does not send him to one');
  assert.equal(w['Can reach'], 'Only what your coding tool sends it, and the account you sign in with.');
  assert.equal(w.Key, 'A sign-in through a browser: not signed in yet.');
  assert.equal(rows({ ...by('tickets-web'), signedIn: true, state: 'works' }).Key, 'Signed in through a browser.');
  assert.equal(rows(by('tracker')).Key, 'It needs a key, kept on this computer once you type it.');
  assert.equal(rows({ ...by('tracker'), state: 'works' }).Key, 'A key, kept on this computer.');
  assert.equal(rows({ ...by('tracker'), runs: { address: 'https://mcp.example.com/t?token=abc' } }).Runs, 'An address on the internet | https://mcp.example.com/t?…', 'a query is never shown');
  assert.match(rows(by('broken'))['Last error'], /^[A-Z][a-z]{2} \d{1,2} [A-Z][a-z]{2}( \d{4})? \d\d:\d\d: the program ended at once: no such file$/);
  assert.equal(rows(by('broken')).Source, '@example/broken-mcp 1.4.2 from npm · github.com/example/broken-mcp | From your own list');
  assert.equal(rows(by('local-tool')).Source, '@example/local-tool-mcp 1.4.2 from npm · github.com/example/local-tool-mcp | Added in Claude Code');
  assert.match(rows(by('local-tool')).Added, /^Outside Hoprig, first seen on /);
  assert.equal(rows({ ...by('tickets'), tools: ['claude', 'opencode'] })['Used by'], 'Claude Code, OpenCode');
  assert.equal(rows({ ...by('tickets'), brings: { ...by('tickets').brings, how: 'measured' } }).Brings, '2 tools, 310 tokens (measured in a chat)');
  assert.deepEqual(sheet.toolList(by('tickets')).title, 'The 2 tools');
});

test('K10: the sheet\'s buttons follow what the connector can do; its notes say why one is missing', () => {
  const names = (c, o = {}) => sheet.sheetActions(c, { project: '/w/acme', ...o }).map((a) => a.label);
  // K11 FOLLOWS ON PURPOSE: Copy its config on every row that is not Hoprig's own; Copy to another computer with one.
  assert.deepEqual(names(by('tickets')), ['Test', 'Turn off for this project', 'Copy its config', 'Remove']);
  assert.deepEqual(names(by('tickets'), { computers: [{ machine: 'box2', label: 'Box 2' }] }), ['Test', 'Turn off for this project', 'Copy to another computer', 'Copy its config', 'Remove']);
  assert.deepEqual(names(by('quiet')), ['Test', 'Turn on for this project', 'Copy its config', 'Remove']);
  // K12 FOLLOWS ON PURPOSE: Sign in, a key, and Review of a waiting project entry are held in page-suggest.test.mjs.
  assert.deepEqual(names(by('tickets'), { project: null }), ['Test', 'Copy its config', 'Remove'], 'a project switch only with a project picked');
  assert.deepEqual(names(by('tickets'), { chat: 'c1' }), ['Test', 'Turn off for this project', 'Turn off in this chat', 'Copy its config', 'Remove']);
  assert.deepEqual(names(by('local-tool')), ['Test', 'Copy its config', 'Remove', 'Move to Hoprig']);
  assert.deepEqual(names(by('hoprig-setup')), []);
  assert.ok(!names(by('shared')).includes('Test'), 'a project\'s entry waiting for his yes is never started, not even by Test (D3)');
  // Must-fix 1: an entry he allowed offers to take the yes back; the waiting one says how to give it.
  assert.ok(names({ ...by('shared'), state: 'works', yes: true }).includes('Take your yes back'));
  assert.equal(sheet.sheetNote(by('shared')), 'This one is in the project\'s file .mcp.json, which belongs to the project. Review it to give your yes; remove it there.');
  assert.equal(sheet.sheetNote({ ...by('shared'), state: 'works', yes: true }), 'This one is in the project\'s file .mcp.json, which belongs to the project. Remove it there; here you can take your yes back.');
  assert.equal(sheet.sheetNote(by('local-tool')), 'Claude Code holds this one itself, so it is on in every project. Move it to Hoprig to switch it per project.');
  assert.equal(sheet.sheetNote(by('tickets')), null);
});

test('K10: Test, Remove and Move say what happens in their sentences', () => {
  assert.equal(sheet.TESTING, 'Testing… Hoprig starts it once and asks for its tools.');
  assert.equal(sheet.testWords({ state: 'works', tools: 12, tokens: 2300 }), 'Works: 12 tools, about 2,300 tokens.');
  assert.equal(sheet.testWords({ state: 'works', tools: 1, tokens: 90 }), 'Works: 1 tool, about 90 tokens.');
  assert.equal(sheet.testWords({ state: 'signin' }), 'Needs a sign-in.');
  assert.equal(sheet.testWords({ state: 'failed', error: { text: 'no answer in 20 seconds' } }), 'Failed: no answer in 20 seconds.');
  assert.equal(sheet.removeWords(by('tickets')), 'Remove tickets? Hoprig forgets it and deletes its key from this computer. Running chats keep it until their reply ends.');
  assert.equal(sheet.removeWords(by('local-tool')), 'Remove local-tool from Claude Code\'s own list? Hoprig runs claude mcp remove local-tool for you. It is then gone for Claude Code outside Hoprig too.');
  assert.equal(sheet.moveWords(by('local-tool')), 'Move local-tool to Hoprig? Hoprig copies it with its key into its own list and runs claude mcp remove local-tool. It then works in chats and terminals Hoprig starts, not in a claude started elsewhere.');
  assert.equal(sheet.switchWords({ on: false, when: 'reply-end' }, 'acme'), 'Off for acme. It takes effect with the next reply.');
  assert.equal(sheet.switchWords({ on: true, when: 'now' }, 'acme'), 'On for acme.');
  assert.equal(sheet.switchWords({ on: false, when: 'now', chat: true }, 'acme'), 'Off in this chat.');
});

test('K10: the page reads its addresses: the list, a sheet by name, a project and a chat in the query', () => {
  assert.deepEqual(page.placeOf('', new URLSearchParams('')), { part: 'added', sheet: null, project: null, chat: null });
  assert.deepEqual(page.placeOf('c/tickets', new URLSearchParams('project=%2Fw%2Facme&chat=c1')), { part: 'added', sheet: 'tickets', project: '/w/acme', chat: 'c1' });
  assert.deepEqual(page.placeOf('suggested', new URLSearchParams('')), { part: 'suggested', sheet: null, project: null, chat: null });
  assert.equal(page.placeOf('c/my_server', new URLSearchParams('')).sheet, 'my_server', 'a name of the tool\'s own list may hold more than Hoprig\'s names');
  assert.equal(page.placeOf(`c/${'x'.repeat(81)}`, new URLSearchParams('')).sheet, null, 'longer than any name: no sheet');
  assert.equal(page.addressOf({ part: 'added', sheet: 'tickets', project: '/w/acme' }), '#/connectors/c/tickets?project=%2Fw%2Facme');
  assert.equal(page.addressOf({ part: 'added' }), '#/connectors');
});

test('K10: the menu entry\'s number is the rows under Needs you, counted by the page from the list (seen: 3 beside 5)', () => {
  const src = fs.readFileSync(new URL('../../web/connectors.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /setCount\([^)]*\.needs\)/, 'not the server\'s own number, which can say another');
  assert.match(src, /setCount\(needsCount\(data\.connectors \|\| \[\]\)\)/);
  assert.match(src, /setCount\(needsCount\(\(await api\('\/api\/connectors'\)\)\.connectors \|\| \[\]\)\)/);
});
