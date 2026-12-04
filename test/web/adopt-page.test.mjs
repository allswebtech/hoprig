// Projects found on this computer, the page's own parts (web/adopt.js, web/adoptretire.js): Arrange's proof in one line
// with each step folded and no terminal command beside the button (PROJECTS-19); a taken name said under the field
// with a free one (PROJECTS-18); each step an entry of the browser's history, so back goes one step back (PROJECTS-32);
// the rare --shared clone folded on the Remove sheet (PROJECTS-22).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { byClass, texts } from '../chat/fakedom.mjs';

globalThis.localStorage ??= { getItem: () => null, setItem() {} };
globalThis.location ??= { hostname: '127.0.0.1', pathname: '/', hash: '', origin: 'http://127.0.0.1' };
globalThis.fetch = () => new Promise(() => {});
const page = await import('../../web/adopt.js');
const { retireView } = await import('../../web/adoptretire.js');
const source = fs.readFileSync(new URL('../../web/adopt.js', import.meta.url), 'utf8');

test('PROJECTS-19: Arrange says its proof in one line; the steps are folded; no terminal command beside the button', () => {
  const ok = (what) => ({ what, ok: true, words: what });
  const lines = [ok('template'), ok('copy'), ok('copy'), ...['HEAD', 'refs', 'status', 'diff', 'stash', 'remote', 'worktrees', 'files', 'fsck'].map(ok), ok('commit'), ok('memory'), ok('sessions'), ok('secrets'), ok('visibility'), ok('done')];
  assert.equal(page.proofSummary(lines), 'Every copy was checked against its original: 9 checks passed.');
  assert.equal(page.proofSummary([...lines, { what: 'fsck', ok: false, words: 'x' }]), '1 check of 10 failed: see below.');
  assert.equal(page.proofSummary([ok('plan'), ok('copy'), ok('proof')], true), 'It would copy 1 thing, then check each copy against its original.');
  assert.match(source, /h\('details\.adv', h\('summary', r\.dryRun \? 'Each step' : 'Each step and its proof'\), proof\)/);
  assert.doesNotMatch(source, /commandLine|hoprig adopt retire/, 'the button is the way, not a command beside it');
});

test('PROJECTS-18: a taken name is said under the field with a free one, and Arrange is off until the name is free', () => {
  assert.equal(page.takenName({ to: '~/Workspace/projects/shop', free: 'shop-2' }), '~/Workspace/projects/shop is there already, and Arrange never writes into a folder that exists. Choose another name: shop-2 is free.');
  assert.match(source, /btn\('primary', \{ icon: 'check', label: `Arrange \$\{plan\.name\}`, disabled: plan\.exists \}\)/);
  assert.match(source, /plan\.exists && plan\.free && !plan\.stopped \? btn\('primary', \{ label: `Use \$\{plan\.free\}`/, 'a free name, except for a half-made copy (PROJECTSREST-8)');
  assert.match(source, /nameField\.setAttribute\('aria-invalid', 'true'\)/);
});

test('PROJECTS-32: each step is an entry of the browser history: a plan is pushed, the list replaces, a pushed entry stays one', () => {
  const hist = { state: { other: 1 }, pushed: 0, pushState(s) {
    this.state = s;
    this.pushed++;
  }, replaceState(s) {
    this.state = s;
  } };
  page.markStep({ step: 'list' }, false, hist);
  assert.deepEqual(hist.state, { other: 1, adopt: { step: 'list', pushed: false } });
  page.markStep({ step: 'plan', name: 'blog' }, true, hist);
  assert.equal(hist.pushed, 1);
  assert.deepEqual(hist.state.adopt, { step: 'plan', name: 'blog', pushed: true });
  page.markStep({ step: 'plan', name: 'blog-site' }, false, hist);
  assert.equal(hist.pushed, 1, 'a plan made again under another name replaces its entry');
  assert.deepEqual(hist.state.adopt, { step: 'plan', name: 'blog-site', pushed: true }, 'back from it is still the browser\'s back');
  assert.match(source, /markStep\(\{ step: 'result', name: plan\.name, dryRun: !!r\.dryRun \}, !!r\.dryRun\)/, 'a dry run is pushed, Arrange takes the plan\'s place');
  assert.match(source, /window\.addEventListener\('popstate', onPop\)/);
  assert.match(source, /window\.removeEventListener\('popstate', onPop\)/, 'the page stops listening when it is left');
});

test('PROJECTS-22: the sheet folds the rare --shared clone under its own line', () => {
  const shared = 'Only if you made a clone of one of these with git clone --shared or --reference somewhere else (rare): x';
  const el = retireView({ go: [{ path: '~/code/blog', keeps: 0 }], leftOut: [], leftHead: 'L', stay: [], shared, lines: ['These originals would be removed (their copies are in the project):', '  ~/code/blog', shared, 'Before anything goes, Hoprig compares.'] });
  const hints = byClass(el, 'hint').filter((x) => x.tag === 'p' && !x.closest('details'));
  assert.ok(!hints.some((x) => texts(x).join('').includes('--shared')), 'not in sight among the lines');
  const fold = byClass(el, 'adv')[0];
  assert.equal(fold.tag, 'details');
  assert.deepEqual(texts(fold), ['A rare case: a clone made with --shared', shared]);
});

test('PROJECTSREST-8: the plan says the folder is the half-made copy of a run that stopped, with one button that removes it and arranges again', () => {
  assert.equal(page.stoppedName({ to: '~/Workspace/projects/shop', name: 'shop', stopped: { when: '2026-12-04 01:33 UTC' } }),
    '~/Workspace/projects/shop is the half-made copy of an Arrange of shop that stopped partway (started 2026-12-04 01:33 UTC). Your old folders were not touched.');
  assert.equal(page.CLEAN_LABEL, 'Remove the half-made copy and arrange again');
  assert.match(source, /plan\.stopped \? stoppedName\(plan\) : takenName\(plan\)/);
  assert.match(source, /e\.code === 'ESTOPPED'/, 'Arrange refused for a half-made copy offers the same button');
  assert.match(source, /cleanStopped: true/);
});

test('PROJECTSREST-5: a linked worktree says where it is and that it comes with its project', () => {
  const r = { ok: true, branch: 'main', remote: null, worktrees: 1, worktreeDirs: ['~/code/proj-a-topic'], bytes: 2000 };
  assert.match(page.repoLine(r, 'proj-a').text, / · 1 linked worktree: ~\/code\/proj-a-topic, it comes with proj-a · /);
  const two = page.repoLine({ ...r, worktrees: 2, worktreeDirs: ['~/code/a-x', '~/code/a-y'] }, 'proj-a').text;
  assert.match(two, /2 linked worktrees: ~\/code\/a-x, ~\/code\/a-y, they come with proj-a/);
  assert.match(source, /repoLine\(r, p\.name\)/);
});

test('PROJECTSREST-10: after Copy them all the same, a quiet Leave them out again makes the plan again without copyInstalled', () => {
  assert.equal(page.LEAVE_LABEL, 'Leave them out again');
  assert.match(source, /plan\.copyInstalled \? h\('div\.adopt-copyall', h\('p\.hint', 'Installed packages and build output are copied with the rest\.'\), leaveOut\)/);
  assert.match(source, /const leaveOut = btn\('ghost', \{ label: LEAVE_LABEL, onclick: \(\) => suggest\(\{ name: plan\.name, dir: plan\.from \}, \{ name: plan\.name \}\) \}\)/);
});

test('PROJECTSREST-6: Arrange that loses the dashboard says what that means and comes back by itself when it answers', () => {
  assert.equal(page.lostWords('proj-a'), 'The dashboard stopped answering while it was copying proj-a. Your old folders are untouched. When it answers again, this page comes back to the plan by itself.');
  assert.match(source, /e\.status === 0 && !dryRun/);
  assert.match(source, /api\(`\/api\/adopt\/plan\?name=\$\{encodeURIComponent\(plan\.name\)\}`\)/);
  assert.match(source, /again\.arranged \? load\(plan\.name\) : showPlan\(again\)/, 'a run that ended meanwhile goes to the list');
  assert.match(source, /if \(again\.arranging\) return void setTimeout\(ask, 3000\)/, 'a run that still copies is waited for');
});

test('LBL-58: Arrange\'s name and e-mail are filled from the git identity Setup keeps', () => {
  assert.match(source, /lastWho\.name \|\| \(state\.who && state\.who\.name\) \|\| ''/);
  assert.match(source, /lastWho\.email \|\| \(state\.who && state\.who\.email\) \|\| ''/);
});
