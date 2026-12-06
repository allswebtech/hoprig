// The Skills page on a computer just set up (web/skillhub.js), drawn on the stand-in DOM (test/chat/fakedom.mjs) with
// the routes answered here, as the fresh-install look of 2 Dec 2026 met it.
// G19: while a tool installs, its row said "Installing rea…" with the pressed Install button still beside it, greyed
// out, which read as stuck. The row has no button while the job runs; the list drawn again afterwards brings Install,
// Update or Try again back.
import assert from 'node:assert/strict';
import test from 'node:test';
import { FakeElement, byClass, texts } from '../chat/fakedom.mjs';

FakeElement.prototype.showModal = function showModal() {
  this.open = true;
};
FakeElement.prototype.removeEventListener ??= function removeEventListener(k) {
  delete this.listeners[k];
};
FakeElement.prototype.close = function close() {
  this.open = false;
  this.listeners.close?.();
};
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.location = { hash: '#/skills', search: '', pathname: '/', origin: 'http://127.0.0.1', hostname: '127.0.0.1', href: '' };
globalThis.history = { replaceState() {} };
globalThis.window = { addEventListener() {}, removeEventListener() {}, dispatchEvent() {}, matchMedia: () => ({ matches: false, addEventListener() {} }) };

const REA = { id: 'rea', bin: 'rea', for: 'reverse-engineer-anything', needed: true, installed: false, version: null, latest: '7.0.0', updateAvailable: false, commandText: 'npm install --global --prefix ~/.local rea-agents@7.0.0' };
const state = { tools: [REA], jobs: [] };
const sent = [];
const ROUTES = {
  '/api/skillhub': () => ({ user: { skills: [], dir: '/h/.claude/skills' }, project: null, settings: { weekly: false, lastCheck: null }, home: '/h', projects: [] }),
  '/api/operator/corrections': () => ({ week: { skill: {} } }),
  '/api/skillhub/suggest': () => ({ suggestions: ['hoprig', 'plan-work', 'adopt-projects'].map((n) => ({ id: n, name: n, scope: 'user', for: `${n} skill`, why: ['useful in every project'], installed: false })), stacks: {}, ideas: [] }),
  '/api/skillhub/worth': () => ({ results: [], lines: [], at: null }),
  '/api/skills/learned': () => ({ drafts: [] }),
  '/api/skills/proposals': () => ({ waiting: [], accepted: [], put: [] }),
  '/api/pcsetup/projects': () => ({ workspaces: [], repos: [] }),
  '/api/skillhub/tools': () => ({ tools: state.tools }),
  '/api/skillhub/tools/job': () => state.jobs.shift() || { id: null, running: false, lines: [] },
  '/api/skillhub/tools/rea/update': () => ({ started: true }),
};
globalThis.fetch = async (u, o = {}) => {
  const p = String(u).split('?')[0];
  sent.push([o.method || 'GET', p]);
  const answer = ROUTES[p];
  if (!answer) return { ok: false, status: 404, json: async () => ({ error: 'not here' }) };
  const body = answer(String(u));
  if (body && body.__status) return { ok: false, status: body.__status, json: async () => ({ error: body.error }) };
  return { ok: true, status: 200, json: async () => body };
};

const { pageById } = await import('../../web/registry.js');
await import('../../web/skillhub.js');
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const buttons = (n) => byClass(n, 'btn');
const named = (n, words) => buttons(n).find((b) => texts(b).join('').trim() === words);
const dialog = () => document.body.children.find((n) => n.tag === 'dialog');

/** The page drawn, its parts loaded: { body, advanced } (Advanced, the fold with the tools, is the last part). */
async function openPage() {
  let body = null;
  pageById('skills').render({ frame: (o) => (body = o.body), sub: '' });
  await tick(20);
  const advanced = body.at(-1);
  return { body, advanced };
}
async function openTools(advanced) {
  advanced.open = true;
  advanced.listeners.toggle();
  await tick(20);
  return byClass(advanced, 'sk-row').find((r) => texts(r).join(' ').includes('reverse-engineer-anything'));
}

test('G19: while rea installs its row says so and has no button; a failure brings Try again back', async () => {
  const { advanced } = await openPage();
  let row = await openTools(advanced);
  const install = named(row, 'Install');
  assert.ok(install, 'Install on a tool that is not there');
  install.listeners.click({ currentTarget: install });
  await tick(10);
  assert.match(texts(dialog()).join(' '), /npm install --global --prefix ~\/\.local rea-agents@7\.0\.0/);
  named(dialog(), 'Run it').listeners.click();
  state.jobs.push({ id: 'rea', bin: 'rea', running: true, lines: ['added 33 packages in 7s'] });
  await tick(20);
  assert.ok(sent.some(([m, p]) => m === 'POST' && p === '/api/skillhub/tools/rea/update'), 'the install started');
  assert.match(texts(row).join(' '), /Installing rea…/);
  assert.deepEqual(buttons(row).map((b) => texts(b).join('')), [], 'no button beside the spinner while it runs');
  await tick(1100);
  assert.match(texts(row).join(' '), /Installing rea… npm downloads it, often a minute or two\./);
  assert.match(texts(row).join(' '), /added 33 packages in 7s/, 'npm\'s last line, while it runs');
  assert.deepEqual(buttons(row).map((b) => texts(b).join('')), [], 'still no button');
  state.jobs.push({ id: 'rea', bin: 'rea', running: false, ok: false, error: 'npm stopped: no network', lines: ['npm error network'] });
  await tick(1100);
  row = byClass(advanced, 'sk-row').find((r) => texts(r).join(' ').includes('reverse-engineer-anything'));
  assert.match(texts(row).join(' '), /npm stopped: no network/);
  assert.ok(named(row, 'Try again'), 'Try again on the row afterwards');
});

// SKILLS-13: the confirm said only "This runs: npm install --global rea-agents@1.2.0" over "Run it". It says first, in
// one plain sentence, what it does and that npm runs the package's own scripts with your rights; the command under it.
test('SKILLS-13: the install confirm says in plain words what it does, the command under it', async () => {
  const { advanced } = await openPage();
  const row = await openTools(advanced);
  named(row, 'Install').listeners.click({ currentTarget: named(row, 'Install') });
  await tick(10);
  const said = texts(dialog()).join(' ');
  assert.match(said, /Installs the program rea from npm for every project on this computer; npm runs the package's own install scripts with your rights\./);
  assert.ok(said.indexOf('Installs the program') < said.indexOf('npm install --global'), 'the sentence first, the command under it');
  assert.doesNotMatch(said, /This runs:/);
  named(dialog(), 'Cancel').listeners.click();
  await tick(10);
});

// SKILLS-2: with no skill installed, rea was listed as "Not installed · needed by reverse-engineer-anything". A tool
// that no installed skill uses is listed apart, for the catalog skill that would use it.
test('SKILLS-2: a tool no installed skill uses is not called needed', async () => {
  REA.needed = false;
  try {
    const { advanced } = await openPage();
    const row = await openTools(advanced);
    const said = texts(advanced).join(' ');
    assert.doesNotMatch(said, /needed by/);
    assert.match(said, /For catalog skills not installed here/);
    assert.match(texts(row).join(' '), /Not installed · for the skill reverse-engineer-anything/);
  } finally {
    REA.needed = true;
  }
});

// CHK-M5: a dashboard restarted while a tool installed answers the job as { id: null }; the row kept its spinner and
// had no button. It says the install was cut off, with Try again.
test('CHK-M5: a lost install job ends the spinner, says so and brings Try again back', async () => {
  const { advanced } = await openPage();
  let row = await openTools(advanced);
  named(row, 'Install').listeners.click({ currentTarget: named(row, 'Install') });
  await tick(10);
  named(dialog(), 'Run it').listeners.click();
  state.jobs.push({ id: 'rea', bin: 'rea', running: true, lines: [] });
  await tick(1100);
  assert.match(texts(row).join(' '), /Installing rea…/);
  state.jobs.push({ id: null, running: false, lines: [], ok: null, error: null });
  await tick(1100);
  row = byClass(advanced, 'sk-row').find((r) => texts(r).join(' ').includes('reverse-engineer-anything'));
  assert.doesNotMatch(texts(row).join(' '), /Installing rea…/);
  assert.match(texts(row).join(' '), /The install of rea was cut off: the dashboard restarted\. Try again\./);
  assert.ok(named(row, 'Try again'), 'Try again on the row');
});

test('G19: a page opened while rea installs follows that job with no button on its row', async () => {
  state.jobs.push({ id: 'rea', bin: 'rea', running: true, lines: ['added 33 packages in 7s'] }, { id: 'rea', bin: 'rea', running: true, lines: ['added 33 packages in 7s'] });
  const { advanced } = await openPage();
  const row = await openTools(advanced);
  assert.deepEqual(buttons(row).map((b) => texts(b).join('')), [], 'the Install of the list drawn is not beside the job');
  await tick(1100);
  assert.match(texts(row).join(' '), /Installing rea… npm downloads it/);
  state.jobs.length = 0;
  await tick(1100);
});

// G18: on a first run the tabs said "Installed 0" and "Learned 0": two badges that tell a new person nothing, while the
// page opens on Suggested and Installed itself says what to do. A tab's count is drawn only when there is one.
test('G18: a first run shows no zero on the tabs, opens on Suggested, and Installed says what to do', async () => {
  const { body } = await openPage();
  const tabs = byClass(body[0], 'tabs-item');
  assert.deepEqual(tabs.map((t) => texts(t).join(' ')), ['Installed', 'Suggested 3', 'Find', 'Learned']);
  assert.equal(tabs.find((t) => t.attrs['aria-current'] === 'page') && texts(tabs.find((t) => t.attrs['aria-current'] === 'page')).join(' '), 'Suggested 3', 'it opens on Suggested');
  tabs[0].listeners.click({ preventDefault() {} });
  await tick(10);
  assert.match(texts(body.at(-2)).join(' '), /No skills yet\. Suggested shows the ones that fit you\./);
  assert.ok(named(body.at(-2), 'See suggested'), 'with the way on');
});

// G21: the review sheet of a catalog skill (webapp-testing: 9 scripts the agent may run, all medium) said "Nothing
// risky found" on top while the list under "What the scan found" held 9 findings. The top line now says what the scan
// found; "Nothing risky found" only when nothing above low was found.
test('G21: the review sheet top line never says Nothing risky found over medium findings', async () => {
  const { scanLine } = await import('../../web/skillhub.js');
  assert.deepEqual(scanLine({ block: 0, high: 0, medium: 9, low: 0 }), { sev: 'medium', text: 'The scan found 9 things to read below' });
  assert.deepEqual(scanLine({ block: 0, high: 0, medium: 1, low: 2 }), { sev: 'medium', text: 'The scan found 1 thing to read below' });
  assert.deepEqual(scanLine({ block: 0, high: 2, medium: 3, low: 0 }), { sev: 'high', text: '2 things to look at' });
  assert.deepEqual(scanLine({ block: 1, high: 0, medium: 0, low: 0 }), { sev: 'high', text: '1 thing to look at' });
  assert.deepEqual(scanLine({ block: 0, high: 0, medium: 0, low: 4 }), { sev: 'low', text: 'Nothing risky found' });
  const src = (await import('node:fs')).readFileSync(new URL('../../web/skillhub.js', import.meta.url), 'utf8');
  assert.match(src, /const line = scanLine\(r\.counts\);/, 'the review sheet draws that line');
});

// G22: after a catalog skill was installed, Find still offered Review on it; the review then said "1 thing to look at"
// and "Cannot install", with "is installed already; to change it use: hoprig skills update webapp-testing" (a terminal
// command on a page). Find marks a catalog skill that is installed where it would go as Installed, as Suggested does.
test('G22: Find shows Installed, not Review, on a catalog skill that is installed already', async () => {
  const before = ROUTES['/api/skillhub'];
  ROUTES['/api/skillhub'] = () => ({ ...before(), user: { skills: [{ name: 'webapp-testing', description: 'Test a web app.', edited: [], managed: true, source: { type: 'git', repo: 'anthropics/skills' } }], dir: '/h/.claude/skills' } });
  ROUTES['/api/skillhub/find'] = () => ({ query: 'webapp', catalog: [
    { id: 'webapp-testing', name: 'webapp-testing', for: 'Test a local web app with Playwright.', license: 'Apache-2.0', source: 'anthropics/skills/skills/webapp-testing', add: 'webapp-testing' },
    { id: 'frontend-design', name: 'frontend-design', for: 'Design pages.', license: 'Apache-2.0', source: 'anthropics/skills/skills/frontend-design', add: 'frontend-design' },
  ], online: [], error: null, hubs: [] });
  try {
    const { body } = await openPage();
    const find = byClass(body[0], 'tabs-item').find((t) => texts(t).join('') === 'Find');
    find.listeners.click({ preventDefault() {} });
    await tick(10);
    const part = body.at(-2);
    const form = part.querySelector('form');
    form.querySelector('input').value = 'webapp';
    await form.listeners.submit({ preventDefault() {}, submitter: null });
    await tick(10);
    const rows = byClass(part, 'sk-row');
    const row = (name) => rows.find((r) => texts(r)[0] === name);
    assert.equal(Boolean(row('webapp-testing') && row('frontend-design')), true, 'both catalog rows');
    assert.equal(Boolean(named(row('webapp-testing'), 'Review')), false, 'no Review on what is installed');
    assert.ok(byClass(row('webapp-testing'), 'sk-done').some((b) => texts(b).join('') === 'Installed'), 'it says Installed');
    assert.ok(named(row('frontend-design'), 'Review'), 'Review on one that is not installed');
  } finally {
    ROUTES['/api/skillhub'] = before;
    delete ROUTES['/api/skillhub/find'];
  }
});

// SKILLS-15, SKILLS-22: two proposals for Tia filled about 1900 px above every part, so a phone saw its own skills (and a
// waiting draft on Learned) only far down. One line above the parts names them and opens them in a part of their own.
test('SKILLS-15: proposals for Tia are one line above the parts that opens them, not cards above every part', async () => {
  const card = (id, name) => ({
    id, kind: 'skill', name, why: ['A case failed.'], state: 'waiting', at: null, stale: false, issue: null, created: '2026-12-02T10:00:00.000Z',
    numbers: { whole: { before: { passed: 34, cases: 40 }, after: { passed: 36, cases: 40 } }, heldout: { before: { passed: 9, cases: 10 }, after: { passed: 10, cases: 10 } }, tokens: { before: 1, after: 1 }, cost: { requests: 2, tokens: 20, whole: 2, single: 2, dollars: 0.1 } },
    gates: [{ name: 'whole', ok: true, why: '' }], verdict: { whole: 'better', heldout: 'better', gain: true, blocked: null },
    before: 'a', after: 'b', diff: { removed: [], added: [], changed: [] },
  });
  const before = ROUTES['/api/skills/proposals'];
  ROUTES['/api/skills/proposals'] = () => ({ waiting: [card('p1', 'morning-status'), card('p2', 'triage')], accepted: [], put: [], unreadable: 0, unreadableFiles: [] });
  try {
    const { body } = await openPage();
    await tick(20);
    const line = body.at(-3);
    assert.equal(texts(line).join(' ').trim(), '2 proposed changes to Tia');
    assert.equal(byClass(line, 'pp-card').length, 0, 'no card above the parts');
    const part = body.at(-2);
    assert.doesNotMatch(texts(part).join(' '), /A better text for/, 'the part shows its own content');
    const open = line.querySelector('a');
    open.listeners.click({ preventDefault() {} });
    await tick(20);
    assert.equal(byClass(part, 'pp-card').length, 2, 'the line opens them in the part');
    assert.match(texts(part).join(' '), /Proposed changes to Tia \(2\)/);
    assert.deepEqual(byClass(body[0], 'tabs-item').map((t) => texts(t)[0]), ['Installed', 'Suggested', 'Find', 'Learned'], 'four tabs: the row fits a phone');
  } finally {
    ROUTES['/api/skills/proposals'] = before;
  }
});

// SKILLS-4: the Undo after Remove lived only in the page's memory; after a reload "No skills yet." and no way back.
test('SKILLS-4: a removed skill that can come back is listed with Put back after a reload', async () => {
  const before = ROUTES['/api/skillhub'];
  ROUTES['/api/skillhub'] = () => ({ ...before(), user: { skills: [], removed: [{ name: 'hoprig', removedAt: '2026-12-04T00:00:00.000Z' }], dir: '/h/.claude/skills' } });
  ROUTES['/api/skillhub/undo'] = () => ({ ok: true });
  try {
    const { body } = await openPage();
    byClass(body[0], 'tabs-item')[0].listeners.click({ preventDefault() {} });
    await tick(10);
    const part = body.at(-2);
    assert.match(texts(part).join(' '), /Removed: hoprig/);
    const put = named(part, 'Put back');
    assert.ok(put, 'Put back');
    await put.listeners.click({ currentTarget: put });
    await tick(10);
    assert.ok(sent.some(([m, p]) => m === 'POST' && p === '/api/skillhub/undo'), 'Put back is the undo');
  } finally {
    ROUTES['/api/skillhub'] = before;
    delete ROUTES['/api/skillhub/undo'];
  }
});

// SKILLS-11: after Undo of an update the row no longer said "update available", though the older version was back.
test('SKILLS-11: Undo of an update brings back "update available" on the row', () => {
  return import('node:fs').then((fs) => {
    const page = fs.readFileSync(new URL('../../web/skillhub.js', import.meta.url), 'utf8');
    const review = page.slice(page.indexOf('async function startReview('), page.indexOf('const skillRow'));
    assert.match(review, /restore: \{ key, answer: updates\.get\(key\) \}/, 'the check answer is kept with the notice');
    const undo = page.slice(page.indexOf('function paintInstalled()'), page.indexOf('// ---------- Suggested'));
    assert.match(undo, /if \(notice\.restore && notice\.restore\.answer\) updates\.set\(notice\.restore\.key, notice\.restore\.answer\)/, 'and put back at Undo');
  });
});

// SKILLS-10: Update over own edits without the box ticked went "Updating…" and back, its refusal at the very bottom of
// the sheet, out of sight, naming a box "overwrite local edits" that does not exist. Update waits for the box, and the
// word why stands beside the buttons in the box's own words.
const UPDATE = { id: 'u1', kind: 'update', name: 'tidy-notes', description: 'Notes.', scope: { kind: 'project', project: '/h/ws/shop' }, counts: { block: 0, high: 0, medium: 0, low: 0 }, findings: [],
  source: { type: 'git', url: 'file:///h/repos/tidy', path: 'skills/tidy-notes', commit: 'abcdef1234567' }, license: 'MIT', catalog: null, localEdits: ['changed SKILL.md'], skillMd: '---\nname: tidy-notes\n---\n', files: [{ path: 'SKILL.md', size: 10, kind: 'text' }], total: 10,
  from: { commit: '1234567abcdef' }, diff: { removed: [], added: [], changed: [] } };
test('SKILLS-10: Update over own edits waits for the box, and says why beside the buttons', async () => {
  const { reviewSheet } = await import('../../web/skillhub.js');
  reviewSheet(UPDATE, { scopeName: 'shop', home: '/h' });
  await tick(10);
  const d = dialog();
  const actions = byClass(d, 'sheet-actions')[0];
  const update = named(actions, 'Update');
  assert.ok('disabled' in update.attrs || update.disabled === true, 'greyed until the box is ticked');
  assert.match(texts(actions).join(' '), /Tick "Replace my edits here" to update it\./, 'the why beside the buttons');
  const box = d.querySelector('input');
  box.listeners.change({ target: { checked: true } });
  assert.equal(update.disabled, false, 'ticked: Update works');
  assert.doesNotMatch(texts(actions).join(' '), /Tick "Replace my edits here"/);
  named(d, 'Cancel').listeners.click();
  await tick(10);
});

// SKILLS-12: the sheet's subtitle said "For the project /home/…/shop" while the picker said "shop", and an Installed row
// "From file:///home/…/repos/goodskill". The project's name, and a local source with the home as ~.
test('SKILLS-12: the project by its name in the sheet, a local source with the home as ~', async () => {
  const { reviewSheet, origin } = await import('../../web/skillhub.js');
  reviewSheet(UPDATE, { scopeName: 'shop', home: '/h' });
  await tick(10);
  const said = texts(dialog()).join(' ');
  assert.match(said, /For the project shop/);
  assert.doesNotMatch(said, /\/h\/ws\/shop|file:\/\/\/h/);
  assert.match(said, /Source: ~\/repos\/tidy\/skills\/tidy-notes @ abcdef1/);
  named(dialog(), 'Cancel').listeners.click();
  await tick(10);
  assert.equal(origin({ managed: true, source: { type: 'git', url: 'file:///h/repos/goodskill' } }, '/h'), 'From ~/repos/goodskill');
  assert.equal(origin({ managed: true, source: { type: 'git', repo: 'anthropics/skills', url: 'https://github.com/anthropics/skills.git' } }, '/h'), 'From anthropics/skills');
});

// SKILLS-24: "Another folder…" → /etc: a red line and Try again, which asks for the same folder and can only fail again.
// The sheet refuses a folder outside the dashboard's folders before it closes, naming them; the page offers the way back.
test('SKILLS-24: the folder sheet refuses a folder outside, naming the ones allowed; the page offers Back to my skills', async () => {
  const { folderCheck } = await import('../../web/skillhub.js');
  const check = folderCheck(['/h/Workspace', '/srv/code'], '/h');
  assert.equal(check('/etc'), 'Not one of the folders this dashboard may use: ~/Workspace, /srv/code');
  assert.equal(check('/h/Workspace/shop'), '');
  assert.equal(check('/srv/code'), '');
  assert.equal(check('/h/Workspacex'), 'Not one of the folders this dashboard may use: ~/Workspace, /srv/code');
  assert.equal(check('etc'), 'A full path');
  const before = ROUTES['/api/skillhub'];
  ROUTES['/api/skillhub'] = (u) => (u.includes('project=') ? { __status: 403, error: 'that folder is outside the folders this dashboard may use: ~/Workspace' } : before());
  const replaced = [];
  location.replace = (u) => replaced.push(u);
  try {
    let body = null;
    pageById('skills').render({ frame: (o) => (body = o.body), sub: `installed/${encodeURIComponent('/etc')}` });
    await tick(20);
    const part = body.at(-2);
    assert.match(texts(part).join(' '), /That folder is outside the folders this dashboard may use: ~\/Workspace/);
    assert.equal(named(part, 'Try again'), undefined, 'no Try again that can only fail again');
    const back = named(part, 'Back to my skills');
    assert.ok(back, 'the way back');
    back.listeners.click({ currentTarget: back });
    assert.match(replaced.at(-1), /#\/skills\/installed$/);
  } finally {
    ROUTES['/api/skillhub'] = before;
  }
});

/** The page on one part, its routes answered: → the part's element. */
async function onPart(sub) {
  let body = null;
  pageById('skills').render({ frame: (o) => (body = o.body), sub });
  await tick(30);
  return body.at(-2);
}
async function findWords(part, q) {
  const form = part.querySelector('form');
  form.querySelector('input').value = q;
  await form.listeners.submit({ preventDefault() {}, submitter: null });
  await tick(10);
}

// SKILLS-6: with skills.sh down Find said "online search unavailable: the search answered 503" and right after "Nothing
// found there.", which read as if the search ran. SKILLS-7: a skills.sh row that is not a GitHub owner/repo had no
// Review button and no word why.
test('SKILLS-6, SKILLS-7: a failed skills.sh search says only that; a row not on GitHub says why it has no Review', async () => {
  ROUTES['/api/skillhub/find'] = () => ({ query: 'nextjs', catalog: [], online: [], error: 'online search unavailable: the search answered 503', hubs: [] });
  try {
    const part = await onPart('find');
    await findWords(part, 'nextjs');
    const said = texts(part).join(' ');
    assert.match(said, /skills\.sh did not answer; try again later\./);
    assert.doesNotMatch(said, /Nothing found there|online search unavailable/);
    ROUTES['/api/skillhub/find'] = () => ({ query: 'nextjs', catalog: [], error: null, hubs: [], online: [
      { name: 'one', source: 'file-only', installs: 5, add: null, license: '' },
      { name: 'two', source: 'example-org/skills', installs: 7, add: 'example-org/skills@two', license: 'MIT' }] });
    await findWords(part, 'nextjs');
    const rows = byClass(part, 'sk-row');
    const row = (n) => rows.find((r) => texts(r)[0] === n);
    assert.match(texts(row('one')).join(' '), /Not on GitHub: cannot be added from here/);
    assert.equal(named(row('one'), 'Review'), undefined);
    assert.ok(named(row('two'), 'Review'), 'a GitHub one keeps Review');
    assert.doesNotMatch(texts(row('two')).join(' '), /Not on GitHub/);
  } finally {
    delete ROUTES['/api/skillhub/find'];
  }
});

// SKILLS-8: "Picked for shop from what is in it: docker, node, web-ui, server, web." showed inner keys. Plain words.
test('SKILLS-8: what was seen in a project is said in plain words, each once', async () => {
  const before = ROUTES['/api/skillhub/suggest'];
  ROUTES['/api/skillhub/suggest'] = () => ({ ...before(), stacks: { docker: 'Dockerfile found', node: 'package.json found', code: 'x', 'web-ui': 'next', server: 'next', web: 'next' } });
  try {
    const part = await onPart(`suggested/${encodeURIComponent('/h/ws/shop')}`);
    assert.match(texts(part).join(' '), /Picked for shop from what is in it: Docker, Node\.js, a web app, a server\./);
  } finally {
    ROUTES['/api/skillhub/suggest'] = before;
  }
});

// SKILLS-25: 42 skills made the Installed tab 9,281 px tall with no way to find one but scrolling. Over 10 skills a
// filter field stands above the list; it says how many it shows, and when none fits.
test('SKILLS-25: a long Installed list has a filter field that narrows it and says what it shows', async () => {
  const before = ROUTES['/api/skillhub'];
  const many = Array.from({ length: 12 }, (_, i) => ({ name: `hand-skill-${String(i + 1).padStart(2, '0')}`, description: `A skill made by hand number ${i + 1}.`, edited: [], managed: false }));
  ROUTES['/api/skillhub'] = () => ({ ...before(), user: { skills: many, removed: [], dir: '/h/.claude/skills' } });
  try {
    const part = await onPart('installed');
    const field = part.querySelector('input');
    assert.ok(field && field.attrs.type === 'search', 'a filter field');
    const shown = () => byClass(part, 'sk-row').filter((r) => r.style.display !== 'none').map((r) => texts(r)[0]);
    assert.equal(shown().length, 12);
    field.value = 'number 7';
    field.listeners.input();
    assert.deepEqual(shown(), ['hand-skill-07']);
    assert.match(texts(byClass(part, 'sk-filtersaid')[0]).join(''), /1 of 12 shown/);
    field.value = 'zzz';
    field.listeners.input();
    assert.deepEqual(shown(), []);
    assert.match(texts(byClass(part, 'sk-filtersaid')[0]).join(''), /No skill fits "zzz"\./);
    ROUTES['/api/skillhub'] = () => ({ ...before(), user: { skills: many.slice(0, 10), removed: [], dir: '/h/.claude/skills' } });
    const few = await onPart('installed');
    assert.equal(few.querySelector('input'), null, 'ten or fewer: no field');
  } finally {
    ROUTES['/api/skillhub'] = before;
  }
});

// A local source whose address has a broken percent sign (parseSpec takes any file:// address without spaces): its
// origin line says the address as stored, so the Installed list still draws.
test('a local source with a broken percent sign is said as stored, not thrown', async () => {
  const { origin } = await import('../../web/skillhub.js');
  assert.equal(origin({ managed: true, source: { type: 'git', url: 'file:///h/repos/bad%E0%A4%A' } }, '/h'), 'From ~/repos/bad%E0%A4%A');
  assert.equal(origin({ managed: true, source: { type: 'git', url: 'file:///h/repos/good%20skill' } }, '/h'), 'From ~/repos/good skill');
});

// A search still on its way when Find was drawn again (Installed and back, or the list of projects that came in): its
// answer went to the Find part drawn before, no longer on the page, and the one shown kept its loading rows until the
// next search.
test('a search answered after Find was drawn again shows its answer on the Find part shown', async () => {
  let answer;
  const late = new Promise((r) => (answer = r));
  const none = { query: '', catalog: [], online: [], error: null, hubs: [] };
  ROUTES['/api/skillhub/find'] = () => late;
  try {
    const { body } = await openPage();
    const tab = (name) => byClass(body[0], 'tabs-item').find((t) => texts(t).join('') === name);
    tab('Find').listeners.click({ preventDefault() {} });
    await tick(10);
    const part = body.at(-2);
    const form = part.querySelector('form');
    form.querySelector('input').value = 'design';
    const searching = form.listeners.submit({ preventDefault() {}, submitter: null });
    await tick(10);
    assert.ok(part.querySelector('[aria-busy="true"]'), 'the search shows its loading rows');
    tab('Installed').listeners.click({ preventDefault() {} });
    await tick(10);
    tab('Find').listeners.click({ preventDefault() {} });
    await tick(10);
    answer({ ...none, query: 'design', catalog: [{ id: 'frontend-design', name: 'frontend-design', for: 'Design pages.', license: 'Apache-2.0', source: 'anthropics/skills/skills/frontend-design', add: 'frontend-design' }] });
    await searching;
    await tick(10);
    assert.equal(Boolean(part.querySelector('[aria-busy="true"]')), false, 'no loading rows are left');
    assert.ok(byClass(part, 'sk-row').some((r) => texts(r)[0] === 'frontend-design'), 'the answer is on the Find part shown');
  } finally {
    answer(none);
    delete ROUTES['/api/skillhub/find'];
  }
});
