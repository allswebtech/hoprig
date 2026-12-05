// Connectors K14: what docs/CONNECTORS.md and the README part "Connectors" say, held to the page's code (read as text
// and as its words: nothing runs). When a word of the page changes, the sentence here does too.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import '../test/chat/fakedom.mjs';

globalThis.localStorage ??= { getItem: () => null, setItem() {} };
globalThis.location ??= { hostname: '127.0.0.1', pathname: '/', hash: '', origin: 'http://127.0.0.1' };
globalThis.fetch = () => new Promise(() => {});
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const flat = (s) => s.replace(/\s+/g, ' ');
const doc = flat(read('docs/CONNECTORS.md'));
const page = await import('../web/connectors.js');
const sheet = await import('../web/connectorsheet.js');
const add = await import('../web/connectoradd.js');
const LIST = JSON.parse(read('test/connectors/fixtures/list.json'));
const by = (name) => LIST.connectors.find((c) => c.name === name);

test('CONNECTORS docs: the intro is the page\'s own, and the page is under More after Skills', () => {
  assert.ok(doc.includes(page.INTRO.split('. Each one')[0]), 'the first sentence of the page');
  // Must-fix 8: the intro says what the real run measured (tools named, loaded when a task needs them), as the guide does.
  assert.ok(page.INTRO.endsWith('Each one adds its tools to what the coding tool can call, so keep the ones you use.'), page.INTRO);
  assert.doesNotMatch(page.INTRO, /to every request/);
  assert.match(read('web/connectors.js'), /registerPage\(\{ id: 'connectors', title: 'Connectors', icon: 'plug', group: 'more', order: 22,/);
  assert.match(read('web/skillhub.js'), /group: 'more', order: 20/);
  assert.ok(doc.includes('**More → Connectors** (on a phone under **More**, after Skills)'));
});

test('CONNECTORS docs: the groups, the origins and the states are the page\'s words', () => {
  const groups = page.groupsOf(LIST.connectors, '/w/acme').map((g) => g.title);
  assert.ok(doc.includes(`groups: ${groups.slice(0, -2).map((g) => `**${g}**`).join(', ')}, ${groups.slice(-2).map((g) => `**${g}**`).join(' and ')} (the last two folded)`));
  for (const n of ['local-tool', 'shared', 'oc-own', 'brought']) assert.ok(doc.includes(`"${sheet.originOf(by(n))}"`), n);
  const states = [...new Set(LIST.connectors.map((c) => page.stateWord(c)))];
  for (const s of states) assert.ok(doc.includes(`**${s}**`), s);
  assert.ok(doc.includes('The number beside Connectors in the menu counts the rows under **Needs you**.'));
  assert.match(read('web/connectors.js'), /badge: \(\) => count/);
});

test('CONNECTORS docs: the sheet\'s rows and buttons are the sheet\'s', () => {
  const rows = new Set(LIST.connectors.flatMap((c) => sheet.sheetRows(c, { projectName: 'acme' }).map(([k]) => k)));
  for (const r of rows) assert.ok(doc.includes(`**${r}**`), r);
  const labels = new Set(LIST.connectors.flatMap((c) => sheet.sheetActions({ ...c, state: c.state === 'key' ? 'key' : c.state }, { project: '/w/acme', chat: 'c1', computers: [{ machine: 'x', label: 'X' }] }).map((a) => a.label)));
  labels.add('Sign out');
  labels.add('Replace its key');
  for (const l of labels) {
    if (l === 'Review') continue; // a waiting entry's yes: said under the review card
    assert.ok(doc.includes(`**${l}**`), l);
  }
  assert.ok(doc.includes('**Turn off in this chat**') && read('web/chat/rail.js').includes('#/connectors/c/'), 'a chat\'s row opens the sheet');
});

test('CONNECTORS docs: the review card says what the card says', () => {
  assert.ok(doc.includes(`"${add.RUN_WORDS}"`));
  assert.ok(doc.includes('A program connector runs with your coding tool\'s own environment, the provider\'s key among it.'), 'the honest limit, where the card\'s words are explained');
  assert.ok(doc.includes(`"${add.CALL_WORDS}"`));
  assert.ok(doc.includes('"This command takes the newest version at every start, so what runs can change without you seeing it."'));
  assert.ok(add.packageWords({ package: { name: 'x' }, pinned: false }).startsWith('This command takes the newest version at every start, so what runs can change without you seeing it.'));
  assert.ok(add.PLAIN_WORDS.startsWith('This address is not encrypted'));
  assert.ok(doc.includes('(started directly, not through a shell: no pipes, no &&)') && add.COMMAND_HINT.includes('It is started directly, not through a shell: no pipes, no &&.'));
  assert.ok(doc.includes('(a-z, 0-9 and hyphens, 32 at most: it is part of every tool\'s name)'));
  assert.equal(add.NAME_HINT, 'a-z, 0-9, hyphen, 32 at most: it is part of every tool\'s name');
  assert.ok(doc.includes('the pasted text is cleared at once and never kept'));
  assert.match(read('web/connectoradd.js'), /paste\.value = ''; \/\/ cleared at once and never kept/);
  assert.ok(doc.includes('Copy its config** (without its key)') && add.COPIED === 'Copied, without its key.');
});

test('CONNECTORS docs: the sign-in steps and their table are the sheet\'s sentences', () => {
  const s = sheet.signinSteps('x', 'https://auth.example.com/a');
  assert.ok(doc.includes('("It opens <host>: check that this is the service you expect.")') && s.steps[1].endsWith(': check that this is the service you expect.'));
  assert.ok(doc.includes('On a phone or away from the server that page does not load: that is expected.') && s.steps[3].includes('On a phone or away from the server that page does not load: that is expected.'));
  assert.ok(doc.includes(`**${sheet.PASTE_LABEL}**`));
  assert.equal(sheet.pastedCheck('https://auth.example.com/x?code=1') !== '', true, 'refused on the page');
  const tool = sheet.sheetNote({ ...by('local-tool'), state: 'signin', secret: 'signin' }).replace('local-tool', '<name>');
  assert.ok(doc.includes(`"${tool.replace('claude mcp login <name> --no-browser', '`claude mcp login <name> --no-browser`')}"`));
  const oc = sheet.sheetNote({ ...by('oc-own'), state: 'signin', secret: 'signin' }).replace('oc-own', '<name>');
  assert.ok(doc.includes(`"${oc.replace('opencode mcp auth <name>', '`opencode mcp auth <name>`')}"`));
});

test('CONNECTORS docs: the cost line is the page\'s, the one Claude Code 2.1.333 was measured for', () => {
  const line = page.costLine([by('tickets'), by('broken'), by('fresh-one'), by('tracker')], { tools: 31, tokens: 5200 }, 'acme');
  assert.ok(doc.includes(`for example: "${line}"`), line);
  assert.ok(doc.includes('With the real Claude Code 2.1.333 the first request of a chat only names a connector\'s tools'));
  assert.ok(page.costLine([by('tickets')], { tools: 1, tokens: 1, measured: { tokens: 2 } }, '').endsWith(' Measured in your last chat here: 2.'));
  assert.ok(doc.includes('"Measured in your last chat here: …"'));
});

test('CONNECTORS: the README part says what the page does and links the guide', () => {
  const readme = read('README.md');
  const at = readme.indexOf('\n### Connectors\n');
  assert.ok(at > 0);
  const part = flat(readme.slice(at, readme.indexOf('\n## ', at)));
  assert.ok(part.includes(page.INTRO.split('. Each one')[0]));
  for (const w of ['**More → Connectors**', '**Add connector**', '**Suggested**', 'password field, sent once', '[docs/CONNECTORS.md](docs/CONNECTORS.md)']) assert.ok(part.includes(w), w);
  assert.ok(read('web/connectors.js').includes("label: 'Add connector'"));
});
