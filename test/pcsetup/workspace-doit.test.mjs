// PROJECTS-45: a Do it session works in Hoprig's own copy of its project (a branch of its own, in Hoprig's state
// folder), so its folder says nothing about where it belongs. Its run names the project (GET /api/work `runs`): the
// Workspace page and the project page list it under that project, never under Other folders.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

// Just enough of a browser for the page's modules to load (nothing is drawn here).
globalThis.document ??= { createElement: () => ({ style: {}, dataset: {}, setAttribute() {}, addEventListener() {}, append() {}, replaceChildren() {} }), createElementNS: () => ({ setAttribute() {}, append() {} }), createTextNode: () => ({}), getElementById: () => null, addEventListener: () => {}, visibilityState: 'visible', body: { classList: { add() {}, remove() {}, toggle() {} } } };
globalThis.Node ??= class {};
globalThis.window ??= { addEventListener() {}, removeEventListener() {}, dispatchEvent() {} };

const { doItOf, otherSessions, sessionsOf } = await import('../../web/projects.js');
const src = fs.readFileSync(new URL('../../web/projects.js', import.meta.url), 'utf8');

test('PROJECTS-45: a Do it session is listed under its project, not under Other folders', () => {
  const acme = { id: 'acme', name: 'acme', place: '', dir: '/h/p/acme' };
  const blog = { id: 'blog', name: 'blog', place: '', dir: '/h/p/blog' };
  const inGroup = { id: 'client/acme', name: 'acme', place: 'client', dir: '/h/client/acme' };
  const work = { runs: { 'renew-the-domain': { session: 'c1', project: 'acme', folder: '.' }, other: { session: null, project: 'blog' } } };
  const doIt = { kind: 'chat', chatId: 'c1', cwd: '/h/.local/state/hoprig/work-trees/work-renew-the-domain-x1' };
  const inBlog = { kind: 'terminal', cwd: '/h/p/blog/code' };
  const away = { kind: 'chat', chatId: 'c9', cwd: '/h/Downloads' };
  const all = [doIt, inBlog, away];
  const runs = doItOf(work);
  assert.deepEqual(sessionsOf(acme, all, runs), [doIt], 'under acme');
  assert.deepEqual(sessionsOf(blog, all, runs), [inBlog]);
  assert.deepEqual(sessionsOf(inGroup, all, runs), [], 'Do it names a project of the projects folder only');
  assert.deepEqual(otherSessions([acme, blog], all, runs), [away], 'only the folder outside every project is an other folder');
  assert.deepEqual(otherSessions([acme, blog], [doIt], doItOf(null)), [doIt], 'an older computer gives no project: as before');
  // Both pages read the runs and use the same rule.
  assert.equal((src.match(/data\.work = await api\('\/api\/work'\)\.catch\(\(\) => null\)/g) || []).length, 1, 'the project page reads the runs');
  assert.match(src, /api\('\/api\/work'\)\.catch\(\(\) => null\), \/\/ Do it runs[^\n]*\n\s*instepList\(\),\s*\n\s*\]\);\s*\n\s*data = Object\.assign\(projects, \{ computers, who, work, instep \}\);/, 'the list reads them too, beside its other parts');
  assert.match(src, /const others = otherSessions\(list, sessions, doIt\)/);
  assert.match(src, /const list = sessionsOf\(p, \(store\.data && store\.data\.sessions\) \|\| \[\], doItOf\(data && data\.work\)\)/);
});
