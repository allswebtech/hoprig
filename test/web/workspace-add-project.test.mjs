// Workspace's head (the redesign of 16 Dec 2026, S1, his yes of that day): New project stays the main button, and one
// Add a project button offers the two ways a project comes in. Both pages and their addresses stay.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import '../chat/fakedom.mjs';

globalThis.location ||= { hash: '#/workspace', pathname: '/', protocol: 'http:', hostname: 'localhost', origin: 'http://localhost', href: '' };
globalThis.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.matchMedia ||= () => ({ matches: false, addEventListener() {} });
const { ADD_CHOICES } = await import('../../web/projects.js');
const { PAGE_ADDRESSES } = await import('../../web/app.js').catch(() => ({ PAGE_ADDRESSES: null }));
const src = fs.readFileSync(new URL('../../web/projects.js', import.meta.url), 'utf8');

test('Add a project has two choices, each to a page that is still there', () => {
  assert.deepEqual(ADD_CHOICES.map((c) => [c.label, c.value]), [['From your git server', '#/get-project'], ['Already on this computer', '#/adopt']]);
  for (const c of ADD_CHOICES) assert.ok(c.sub && c.sub.endsWith('.'), c.label);
  assert.match(src, /registerPage\(\{ id: 'get-project', title: 'Get an existing project'/);
  assert.match(fs.readFileSync(new URL('../../web/adopt.js', import.meta.url), 'utf8'), /registerPage\(\{ id: 'adopt', title: 'Projects found on this computer'/);
  if (PAGE_ADDRESSES) assert.ok(PAGE_ADDRESSES.includes('#/get-project'));
});

test('the head: New project as the main button and one Add a project, not two buttons of its own', () => {
  const view = src.slice(src.indexOf('function viewList('), src.indexOf('let alive = true;', src.indexOf('function viewList(')));
  assert.match(view, /primary: \{ label: 'New project', icon: 'plus', href: link\('#\/new-project'\) \}/);
  assert.match(view, /chooseSheet\(\{ title: 'Add a project', items: ADD_CHOICES \}\)/);
  assert.doesNotMatch(view, /pj-get|pj-adopt/);
});
