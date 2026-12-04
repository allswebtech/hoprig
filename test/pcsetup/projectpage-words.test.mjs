// The project page and the Workspace page in words a new person understands (web/projects.js): an install says what
// it does while it runs and why it did not work (PROJECTS-35); a job cut by a restart of the dashboard says so and
// what to press (PROJECTS-38); no Sync while nothing is on a git server (PROJECTS-8); Text for coding sessions says
// what it is for, its raw text folded (PROJECTS-52).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

globalThis.document ??= { createElement: () => ({ style: {}, dataset: {}, setAttribute() {}, addEventListener() {}, append() {}, replaceChildren() {} }), createElementNS: () => ({ setAttribute() {}, append() {} }), createTextNode: () => ({}), getElementById: () => null, addEventListener: () => {}, visibilityState: 'visible', body: { classList: { add() {}, remove() {}, toggle() {} } } };
globalThis.Node ??= class {};
globalThis.window ??= { addEventListener() {}, removeEventListener() {}, dispatchEvent() {} };

const m = await import('../../web/projects.js');
const src = fs.readFileSync(new URL('../../web/projects.js', import.meta.url), 'utf8');

test('PROJECTS-35: while it installs, one line of what it does; at the end the reason in one sentence, the output folded under it', () => {
  assert.equal(m.installDoing('npm install'), 'Running npm install: it downloads the packages this project needs into its folder. This can take a while.');
  const out = ['→ npm install in slow', 'npm error code ECONNREFUSED', 'npm error FetchError: request to https://registry.npmjs.org/left-pad failed, reason: connect ECONNREFUSED 127.0.0.1:9'];
  assert.equal(m.installWhy(out, 'npm install'), 'The packages could not be downloaded: this computer cannot reach registry.npmjs.org. Check the internet connection, then press Install what it needs again.');
  assert.equal(m.installWhy(['npm error code ERESOLVE'], 'npm install'), 'npm install did not work. What it printed is under Details.');
  assert.ok(src.includes("errorBox((why && why(r.lines)) || r.error || 'That did not work. What it printed is under Details.', null, (r.lines || []).join('\\n'))"), 'the reason, with the output folded under it');
  assert.ok(src.includes("{ doingLine: installDoing(r.installs[0]), why: (lines) => installWhy(lines, r.installs[0]) }"));
  assert.doesNotMatch(src, /the details are under Advanced/);
});

test('PROJECTS-38: a job cut by a restart of the dashboard says so, and what to press', () => {
  assert.equal(m.restartedWords('Install what it needs (npm install)'), 'The dashboard restarted while this was running, so it stopped. Press Install what it needs again.');
  assert.match(m.RESTARTED, /^The dashboard restarted while this was running, so it stopped before the end: go Back and start it again\.$/);
  assert.doesNotMatch(src, /it stopped without a result/);
  assert.ok(src.includes('if (r.restarted) fill(resultBox, errorBox(restartedWords(label)));'));
});

test('PROJECTS-8: no Sync while no repository of the project is on a git server; one sentence instead', () => {
  const repo = (o) => ({ ok: true, upstream: false, ...o });
  assert.equal(m.online({ repos: [repo({})] }), false);
  assert.equal(m.online({ repos: [repo({}), repo({ upstream: true })] }), true, 'a parent with one repository online syncs that one');
  assert.equal(m.online({ repos: [repo({ ok: false, upstream: true })] }), false);
  assert.match(m.NO_SYNC, /^Not linked to a copy on a git server yet, so there is nothing to sync\./);
  assert.ok(src.includes("online(p) ? btn('secondary', { icon: 'refresh', label: 'Sync',"));
});

test('PROJECTS-52: Text for coding sessions says what it is for in one sentence, its text folded under Show the text', () => {
  assert.match(m.RULES_WHAT, /^Your Claude Code sessions get a short description of this workspace, so they know where its folders are/);
  const sheet = src.slice(src.indexOf('async function rulesSheet()'), src.indexOf('/** Advanced: where new projects go'));
  assert.ok(sheet.indexOf("h('p.sheet-text', RULES_WHAT)") > 0);
  assert.ok(sheet.indexOf("h('summary', 'Show the text')") < sheet.indexOf('r.text)'), 'the raw text is inside the fold');
  assert.doesNotMatch(sheet, /subtitle: `\$\{r\.file\}/, 'the file path is no longer the first thing said');
});

test('PROJECTS-43: New project from a folder picked elsewhere leads to Projects found on this computer, which brings its files in', () => {
  const view = src.slice(src.indexOf('function viewNewProject('), src.indexOf('function stepName(', src.indexOf('function viewNewProject(')));
  assert.match(m.FROM_FOLDER, /^Named after the folder you picked\. A new project starts empty in your projects folder, and that folder stays where it is\. To bring its files in, use /);
  assert.match(view, /h\('a', \{ href: link\('#\/adopt'\) \}, 'Projects found on this computer'\)/, 'the way is a link');
  assert.doesNotMatch(view, /move its files into the project/);
});

test('PROJECTSREST-2: before the press the project page says that Sync uploads, how much and to which branch', () => {
  const repo = (o) => ({ ok: true, upstream: true, ahead: 0, behind: 0, branch: 'main', label: 'dropme', ...o });
  assert.equal(m.uploadLine({ repos: [repo({ ahead: 2 })] }), 'Sync also uploads 2 saved changes to main.');
  assert.equal(m.uploadLine({ repos: [repo({ ahead: 1 }), repo({ label: 'api', branch: 'dev', ahead: 3 })] }), 'Sync also uploads 1 saved change to main of dropme and 3 saved changes to dev of api.');
  assert.equal(m.uploadLine({ repos: [repo({})] }), '', 'nothing to upload: nothing said');
  assert.equal(m.uploadLine({ repos: [repo({ ahead: 1, behind: 1 })] }), '', 'changed on both sides: Sync uploads nothing there');
  assert.equal(m.uploadLine({ repos: [repo({ ahead: 1, upstream: false })] }), '', 'no git server: nothing to upload to');
  assert.doesNotMatch(src, /never decides anything for you/, 'the lead no longer says what is not so');
  assert.ok(src.includes("uploadLine(p) ? h('p.hint.pj-upload', uploadLine(p)) : null"), 'said beside the Sync button');
});

test('LBL-11, LBL-12: with nothing on a git server, Advanced says so in place of Take it off and the memory Sync', () => {
  assert.equal(m.ONLY_HERE, 'Put it on a git server first: it is only on this computer.');
  const adv = src.slice(src.indexOf('function paintAdvanced()'), src.indexOf('projectOutBox,', src.indexOf('function paintAdvanced()')));
  assert.ok(adv.includes("online(p) ? btn('small secondary', { icon: 'trash', label: 'Take it off this computer',"), 'the drop only with a git server');
  assert.ok(adv.includes("online(p) && p.workspace && Object.keys(p.memories).length ? btn('small secondary', { icon: 'refresh', label: 'Sync and save the AI memory',"), 'the memory Sync only with a git server');
  assert.ok(adv.includes("online(p) ? null : h('p.hint.pj-onlyhere', ONLY_HERE)"), 'the line in their place');
});

test('LBL-15: the Done step has one main button; beside Start with AI the plain session says what differs', () => {
  const next = src.slice(src.indexOf("h('div.pj-next', newSessionButton(where"), src.indexOf("'Open the project')))]"));
  assert.ok(next.includes("label: after ? 'Start a session without the brief' : 'Start a session'"), next);
  assert.ok(next.includes("cls: after ? 'secondary' : 'primary'"), 'Start with AI stays the one main button');
});

test('LBL-13: the name and e-mail fields say what Hoprig does with them: kept for the next new projects, git unchanged', () => {
  assert.ok(src.includes("this computer has none yet. Hoprig keeps them for your next new projects; git itself is not changed.'"));
  assert.doesNotMatch(src, /They are used for this project's first save\./);
});

test('LBL-14: no floating New project while the fresh computer fork is drawn: the fork has its own Start a new project', () => {
  const paint = src.slice(src.indexOf('function viewList('), src.indexOf(': map && !map.exists ? freshFork('));
  assert.match(paint, /const fresh = !list\.length && !away\.length && Boolean\(map\) && !map\.exists;\n\s*showPrimary\(!fresh\);/);
  const show = src.slice(src.indexOf('function showPrimary('), src.indexOf('function viewList('));
  assert.match(show, /querySelectorAll\('\.btn\.fab, \.pagehead-primary'\)\) b\.classList\.toggle\('hidden', !on\)/);
});
