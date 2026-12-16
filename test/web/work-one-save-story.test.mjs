// Work tells one story about where its list is saved (the redesign of 16 Dec 2026, K1). Every tab draws the same band
// (work.js paintTop), and the band is worded in one place (saveBand). The list's state moves by itself: the AI brain
// keeps Hoprig's own files on its git server by itself (src/workspace/brainkeep.mjs commits them after a quiet time),
// so the same computer is seen with changes not kept yet, and minutes later with earlier copies not uploaded yet.
// Both states start with the same sentence and are drawn the same way; only the button differs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import '../chat/fakedom.mjs';

globalThis.location ||= { hash: '#/work', pathname: '/', protocol: 'http:', hostname: 'localhost', origin: 'http://localhost', href: '' };
globalThis.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.matchMedia ||= () => ({ matches: false, addEventListener() {} });
const { saveBand, keptLine } = await import('../../web/work.js');

const repo = { name: 'ai_brain', branch: 'main', upstream: 'origin/main' };
const plan = (x = {}) => ({ files: [{ path: 'work/tasks.json', state: 'changed' }], changes: [], unsent: { saves: 0, others: [] }, repo, ...x });
const SAME = 'Your list is saved on this computer.';

test('the three states of the demo say the same first sentence, in the same form', () => {
  const brain = { kind: 'brain', label: 'ai_brain/work', fileName: 'tasks.json' };
  const states = [
    plan(),
    plan({ files: [], unsent: { saves: 3, others: [] } }),
    plan({ unsent: { saves: 2, others: [] } }),
  ].map((p) => saveBand(p, brain));
  for (const b of states) {
    assert.ok(b.text.startsWith(SAME), b.text);
    assert.equal(b.quiet, undefined, 'one form for every state');
  }
  assert.equal(states[0].label, 'Keep a copy in your AI brain');
  assert.equal(states[1].label, 'Upload');
  assert.match(states[1].text, /3 earlier copies of it are still to upload to your AI brain\.$/);
  assert.equal(saveBand(plan({ files: [], unsent: { saves: 1, others: [] } }), brain).text, `${SAME} An earlier copy of it is still to upload to your AI brain.`);
  assert.doesNotMatch(states.map((b) => b.text).join(' '), /not on the server/, 'no second story');
});

test('the foot names the place in words, never the file path', () => {
  assert.equal(keptLine({ kind: 'brain', label: 'ai_brain/work', fileName: 'tasks.json' }), 'Kept in your AI brain');
  assert.equal(keptLine({ kind: 'project', project: 'shop', label: 'shop/docs/plans', fileName: 'tasks.json' }), 'Kept in shop');
  assert.equal(keptLine(null), null);
  const src = fs.readFileSync(new URL('../../web/work.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /Kept in \$\{data\.place\.label\}\/\$\{data\.place\.fileName\}/, 'the path is not shown');
  assert.doesNotMatch(src, /wk-savebar/, 'one form: the quiet line');
});
