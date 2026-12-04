// Work on a computer whose Work folder is in no git repository (an AI brain made without a git name): the list is
// kept on this computer only, and the page says so in one sentence with the way to a repository (PROJECTS-27).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import '../chat/fakedom.mjs';

globalThis.location ||= { hash: '#/work', pathname: '/', protocol: 'http:', hostname: 'localhost', origin: 'http://localhost', href: '' };
globalThis.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.matchMedia ||= () => ({ matches: false, addEventListener() {} });
const { aloneBand } = await import('../../web/work.js');

// The save plan's answer for that folder (src/work/saveplan.mjs planOf).
const noRepo = { label: 'ai_brain/work', files: [], changes: [], unsent: { saves: 0, others: [] }, nothing: true, repo: null, problem: 'the folder ai_brain/work is not in a git repository: your changes are kept in the file, and there is nothing to commit them to' };

test('PROJECTS-27: a brain that is no git repository: the list is said to be kept on this computer only, with the way', () => {
  const b = aloneBand(noRepo, { kind: 'brain', label: 'ai_brain/work' });
  assert.ok(b, 'a band');
  assert.match(b.text, /^Your tasks are kept on this computer only/);
  assert.match(b.text, /AI brain/);
  assert.equal(b.href, '#/computer/setup');
  assert.equal(b.label, 'Open Setup');
});

test('PROJECTS-27: a project folder that is no git repository says the project, and the way back to the brain', () => {
  const b = aloneBand({ ...noRepo, label: 'acme/docs/plans', problem: 'the folder acme/docs/plans is not in a git repository: …' }, { kind: 'project', project: 'acme', label: 'acme/docs/plans' });
  assert.match(b.text, /^Your tasks are kept on this computer only/);
  assert.match(b.text, /acme/);
  assert.equal(b.href, '#/work/tasks?show=work-place');
});

test('PROJECTS-27: no band for a list in a repository, a list not written yet, or a save that waits (busy, interrupted)', () => {
  assert.equal(aloneBand({ ...noRepo, repo: { name: 'ai_brain', branch: 'main', upstream: null }, problem: 'the repository ai_brain is not on a branch' }, { kind: 'brain' }), null);
  assert.equal(aloneBand({ ...noRepo, problem: null }, { kind: 'brain' }), null);
  assert.equal(aloneBand({ ...noRepo, problem: 'the repository of the Work list is busy', code: 'busy' }, { kind: 'brain' }), null);
  assert.equal(aloneBand({ ...noRepo, problem: 'a save was interrupted', code: 'interrupted' }, { kind: 'brain' }), null);
  assert.equal(aloneBand(null, { kind: 'brain' }), null);
});

test('PROJECTS-27: Work settings no longer say the list is in a git repository whatever the folder', () => {
  const src = fs.readFileSync(new URL('../../web/work.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /Your tasks are one file in a git repository of your workspace, so every computer/);
  assert.match(src, /paintTop[\s\S]*aloneBand\(plan, data\.place\)/, 'the band is drawn over Work');
});
