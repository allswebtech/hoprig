// The panel link on the Connectors page (HG6): Review of SixPanel asks first for the panel's line (another panel of his
// own for its address), the review card says that a code is traded and by whom the entry is made, and a row whose key
// ends within seven days is under Needs you with Link again first on its sheet.
import assert from 'node:assert/strict';
import test from 'node:test';
import { texts } from '../chat/fakedom.mjs';

globalThis.localStorage ??= { getItem: () => null, setItem() {} };
globalThis.location ??= { hostname: '127.0.0.1', pathname: '/', hash: '', origin: 'http://127.0.0.1' };
const sent = [];
globalThis.fetch = async (u, o = {}) => {
  sent.push({ u: String(u), body: o.body ? JSON.parse(o.body) : undefined });
  return { status: 200, ok: true, json: async () => ({ ok: true }) };
};
const add = await import('../../web/connectoradd.js');
const page = await import('../../web/connectors.js');
const sheet = await import('../../web/connectorsheet.js');
const { pickLines } = await import('../../web/connectorsuggest.js');

const DAY = 24 * 3600_000;
const six = { id: 'sixpanel', name: 'SixPanel', for: 'Put this project live on your own SixPanel server.', kind: 'address', needs: 'code', host: 'yours', authors: true, why: 'sixpanel.json found' };

test('Review of an entry whose host he gives asks first for the panel\'s line, or its address; Cancel sends nothing', async () => {
  const asked = [];
  const answer = (v) => async (o) => (asked.push(o), v);
  assert.deepEqual(await add.pickBody(six, answer('  https://panel.example.com K7QM-4XPA ')), { from: 'catalog', id: 'sixpanel', line: 'https://panel.example.com K7QM-4XPA' });
  assert.equal(asked[0].title, 'Link SixPanel');
  assert.equal(asked[0].text, add.LINE_WORDS);
  assert.equal(asked[0].check(''), 'Paste the line first.');
  assert.deepEqual(await add.pickBody({ ...six, needs: 'key', name: 'Own' }, answer('panel.example.com')), { from: 'catalog', id: 'sixpanel', address: 'panel.example.com' });
  assert.equal(asked[1].text, add.HOST_WORDS);
  assert.equal(await add.pickBody(six, answer(null)), null);
  assert.deepEqual(await add.pickBody({ id: 'github', name: 'GitHub', needs: 'key' }, () => assert.fail('asked')), { from: 'catalog', id: 'github' });
  assert.equal(sent.length, 0);
});

test('the row and the card: needs a code, made by the authors with another way named, the panel on his own server', () => {
  assert.deepEqual(pickLines(six), [six.for, six.why, 'Needs a code from your panel · An address', 'Made by the authors of Hoprig']);
  assert.match(add.AUTHORS_WORDS, /^Made by the authors of Hoprig\. Any other panel .*Plesk, Hostinger/);
  const card = { id: 0, name: 'sixpanel', title: 'SixPanel', for: six.for, kind: 'address', runs: { address: 'https://panel.example.com/mcp' }, needs: 'code', secrets: [], pair: true, authors: true, ownHost: true, requires: 'SixPanel 1.6.0 or newer on your server.', source: { how: 'catalog' } };
  const parts = Object.fromEntries(add.reviewParts(card).map(([k, ...v]) => [k, v]));
  assert.deepEqual(parts['What is called'], ['https://panel.example.com/mcp', add.OWN_CALL_WORDS]);
  assert.deepEqual(parts['What it needs'], [add.CODE_WORDS]);
  assert.match(add.CODE_WORDS, /The key never reaches a chat/);
  const el = add.reviewBody('r1', card, { project: '/w/shop', projectName: 'shop', close: () => {}, added: () => {} });
  const words = texts(el).join(' ');
  assert.ok(words.includes(add.AUTHORS_WORDS) && words.includes(card.requires));
  // (the stand-in DOM keeps `checked` as an attribute, there only when true)
  const radios = (x) => x.querySelectorAll('input').filter((i) => i.attrs.type === 'radio').map((i) => [i.value, 'checked' in i.attrs]);
  assert.deepEqual(radios(el), [['all', false], ['project', true]], 'a panel is for the picked project by default');
  const other = add.reviewBody('r2', { ...card, ownHost: false, pair: false, authors: false }, { project: '/w/shop', projectName: 'shop', close: () => {}, added: () => {} });
  assert.deepEqual(radios(other), [['all', true], ['project', false]], 'any other connector keeps Every project first');
  assert.equal(el.querySelectorAll('input').filter((i) => i.attrs.type === 'password').length, 0, 'no key field: the key comes from the panel');
  // The card of another address keeps the words of a service on someone else's computers.
  assert.equal(Object.fromEntries(add.reviewParts({ ...card, ownHost: false, pair: false }).map(([k, ...v]) => [k, v]))['What is called'][1], add.CALL_WORDS);
});

const linked = (ends, expires = Date.now() + 5 * DAY) => ({ name: 'sixpanel', title: 'SixPanel', kind: 'address', held: 'hoprig', state: 'works', secret: 'key', scope: 'project', source: { how: 'catalog' }, runs: { address: 'https://panel.example.com/mcp' },
  can: { test: true, signin: false, switch: true, remove: true, move: false, link: true }, link: { expires, ends, reach: 'shop; look only' }, added: { at: 1, by: 'you' } });

test('a key that ends within seven days: under Needs you as Needs a new code, Link again first; a long one waits', () => {
  assert.equal(page.stateWord(linked('soon')), 'Needs a new code');
  assert.equal(page.stateWord(linked(null)), 'Works');
  assert.equal(page.needsCount([linked('soon'), linked(null)]), 1);
  assert.deepEqual(page.groupsOf([linked('ended')], '/w/shop').map((g) => g.key), ['needs']);
  assert.equal(sheet.sheetActions(linked('soon'), { project: '/w/shop' })[0].label, 'Link again');
  const calm = sheet.sheetActions(linked(null), { project: '/w/shop' }).map((a) => a.label);
  assert.ok(calm.includes('Link again') && !calm.includes('Replace its key'), calm.join(', '));
  assert.equal(calm[0], 'Test');
  assert.match(sheet.linkWords(linked('soon')), /^The key your panel gave ends on .+: make a new code on the panel's Connect Hoprig card, then press Link again\.$/);
  assert.match(sheet.linkWords(linked('ended', Date.now() - DAY)), /^The key your panel gave ended on /);
  assert.match(sheet.linkWords(linked(null, Date.now() + 80 * DAY)), /Hoprig says so a week before\.$/);
  const rows = Object.fromEntries(sheet.sheetRows(linked('soon'), {}).map(([k, ...v]) => [k, v]));
  assert.equal(rows.Key[0], sheet.linkWords(linked('soon')));
  assert.equal(rows['Can reach'][0], 'What your panel gave its key: shop; look only.');
});

test('Link again sends the line once to its route and clears the field', async () => {
  sent.length = 0;
  let done = 0;
  const el = sheet.linkForm(linked('soon'), { done: () => done++ });
  const field = el.querySelectorAll('input')[0];
  field.value = ' panel.example.com NEWCODE1 ';
  await el.querySelectorAll('button').find((b) => texts(b).join('') === 'Link').listeners.click();
  assert.deepEqual(sent.map((s) => [s.u.replace(/^.*?\/api/, '/api'), s.body]), [['/api/connectors/sixpanel/pair', { line: 'panel.example.com NEWCODE1' }]]);
  assert.equal(field.value, '');
  assert.equal(done, 1);
});

test('the SixPanel entry\'s button is Link with a code, the words SixPanel\'s Connect Hoprig card uses; another entry keeps Review', () => {
  const label = (x) => texts(add.pickRow(x, () => {}).querySelectorAll('button')[0]).join('');
  assert.equal(label(six), 'Link with a code');
  assert.equal(label({ ...six, needs: 'key', name: 'Own' }), 'Review');
  assert.equal(label({ id: 'github', name: 'GitHub', needs: 'key' }), 'Review');
});
