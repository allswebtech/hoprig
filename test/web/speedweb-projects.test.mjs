// W4 of the speed lane: the Projects page asked the earlier conversations of each project folder once per folder and
// coding tool (14 of its 26 calls), and read its other parts one after another before it drew anything. The cards
// drawn together now ask in one call (GET /api/folders/sessions/all); a computer without that route is asked as
// before; and the parts of the page are asked side by side. Stand-in answers only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import '../chat/fakedom.mjs';

globalThis.location ||= { hash: '', search: '', pathname: '/', protocol: 'http:', hostname: 'localhost' };
globalThis.window.dispatchEvent ||= () => true;
const asked = [];
let answer = () => ({ status: 404, body: { error: 'not found' } });
globalThis.fetch = async (u) => {
  asked.push(u);
  const { status, body } = answer(u);
  return { status, ok: status === 200, headers: { get: () => null }, json: async () => body };
};
const { pastIn } = await import('../../web/projects.js');

test('W4: the folders of the cards drawn together are asked in one call, each card gets its own list', async () => {
  asked.length = 0;
  answer = (u) => (u.startsWith('/api/folders/sessions/all?')
    ? { status: 200, body: { folders: [
      { path: '/w/a', sessions: [{ id: 'a2', at: 2, title: 'two', tool: 'claude' }, { id: 'a1', at: 1, title: 'one', tool: 'codex' }] },
      { path: '/w/b', sessions: [] },
      { path: '/w/c', error: 'folder not found or not allowed' },
    ] } }
    : { status: 500, body: { error: 'not asked for' } });
  const lists = await Promise.all(['/w/a', '/w/b', '/w/c'].map((d) => pastIn(d)));
  assert.deepEqual(asked, ['/api/folders/sessions/all?path=%2Fw%2Fa&path=%2Fw%2Fb&path=%2Fw%2Fc'], 'one call for three cards');
  assert.deepEqual(lists.map((l) => l.map((c) => c.id)), [['a2', 'a1'], [], []], 'a folder that cannot be read has none, as before');
  assert.equal(lists[0][1].tool, 'codex');
  await pastIn('/w/a');
  assert.equal(asked.length, 1, 'read once while the page is open');
});

test('W4: a computer without the one route is asked per folder and coding tool, as before', async () => {
  asked.length = 0;
  answer = (u) => {
    if (u.startsWith('/api/folders/sessions/all?')) return { status: 404, body: { error: 'not found' } };
    if (u === '/api/chats/tools') return { status: 200, body: { tools: [{ id: 'claude' }] } };
    if (u.startsWith('/api/folders/sessions?')) return { status: 200, body: { sessions: [{ id: 'd1', at: 5, title: 'old' }] } };
    return { status: 500, body: {} };
  };
  const [d] = await Promise.all([pastIn('/w/d'), pastIn('/w/e')]);
  assert.deepEqual(d.map((c) => [c.id, c.tool]), [['d1', 'claude']]);
  assert.equal(asked.filter((u) => u.startsWith('/api/folders/sessions/all?')).length, 1);
  assert.equal(asked.filter((u) => u.startsWith('/api/folders/sessions?')).length, 2, 'then one per folder');
});

test('W4: the page asks its parts side by side, not one after another', () => {
  const src = fs.readFileSync(new URL('../../web/projects.js', import.meta.url), 'utf8');
  const load = src.slice(src.indexOf('  async function load() {'), src.indexOf('  load();', src.indexOf('  async function load() {')));
  const all = load.indexOf('await Promise.all([');
  const end = load.indexOf(']);', all);
  assert.ok(all > 0, 'one wait for all of them');
  assert.equal(load.slice(0, all).indexOf('await '), -1, 'nothing is waited for before it');
  for (const call of ["api('/api/pcsetup/projects')", "api('/api/workspace/computers')", "api('/api/workspace/whohas')", "api('/api/work')", 'instepList()']) {
    const at = load.indexOf(call);
    assert.ok(at > all && at < end, `${call} is inside it`);
  }
  assert.equal(load.slice(end).indexOf('await '), -1, 'nothing is waited for after it');
});
