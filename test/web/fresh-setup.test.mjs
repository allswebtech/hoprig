// The path right after a fresh install, as the page shows it (web/pcsetup.js, web/setupjob.js, web/gitsetup.js):
// "Set up this computer" installs only what is missing, so a kit with nothing missing has no tick box and is never
// ticked (it was: a kit whose name and sign-in were not set stayed ticked after its install); the GitHub sign-in is
// not offered before gh is there, and a sign-in that did not finish says why with a way on; the job says which kit
// runs and which kit failed.
import assert from 'node:assert/strict';
import test from 'node:test';
import { texts } from '../chat/fakedom.mjs';

globalThis.localStorage ??= { getItem: () => null, setItem() {} };
globalThis.location ??= { hostname: '127.0.0.1', pathname: '/', hash: '', origin: 'http://127.0.0.1' };
globalThis.fetch = () => new Promise(() => {});
const setup = await import('../../web/pcsetup.js');
const { jobWords } = await import('../../web/setupjob.js');
const { signinEnd } = await import('../../web/gitsetup.js');

const item = (id, name, state, version = null) => ({ id, name, state, version, detail: '' });
// A fresh Debian computer, as /api/pcsetup/kits answered in a container: Basics and Node.js all there, pip and venv
// missing, gh there but the name and the sign-in not set, ripgrep and jq missing, Docker optional and missing.
const KITS = {
  kits: [
    { id: 'basics', title: 'Basics', summary: 'git, curl', defaultOn: true, items: [item('git', 'git', 'ok', '2.39.5'), item('curl', 'curl', 'ok', '7.88.1'), item('unzip', 'unzip', 'ok', '6.00'), item('build', 'C/C++ build tools', 'ok')], installs: [], commands: [], admin: false },
    { id: 'node', title: 'Node.js', summary: 'Node.js', defaultOn: true, items: [item('node', 'Node.js', 'ok', '24.22.3'), item('npm', 'npm', 'ok', '11.19.1')], installs: [], commands: [], admin: false },
    { id: 'python', title: 'Python', summary: 'python3', defaultOn: true, items: [item('python', 'python3', 'ok', '3.11.2'), item('pip', 'pip', 'missing'), item('venv', 'venv', 'missing')], installs: ['pip', 'venv'], commands: ['sudo apt-get update', 'sudo apt-get install -y python3-pip python3-venv'], admin: true },
    { id: 'github', title: 'GitHub', summary: 'gh', defaultOn: true, items: [item('gh', 'GitHub CLI (gh)', 'ok', '2.106.0'), item('identity', 'Commit name and e-mail', 'missing'), item('signin', 'GitHub sign-in', 'missing')], installs: [], commands: [], admin: false },
    { id: 'extras', title: 'Terminal extras', summary: 'tmux', defaultOn: true, items: [item('tmux', 'tmux', 'ok', '3.3'), item('ripgrep', 'ripgrep', 'missing'), item('jq', 'jq', 'missing')], installs: ['ripgrep', 'jq'], commands: ['sudo apt-get install -y ripgrep jq'], admin: true },
    { id: 'docker', title: 'Docker', summary: 'Containers.', defaultOn: false, items: [item('docker', 'Docker', 'missing')], installs: ['Docker'], commands: ['sudo sh get-docker.sh'], admin: true },
  ],
};

test('To install has only kits with something to install, each saying what by name; needed ticked, optional not', () => {
  const g = setup.setupGroups(KITS);
  assert.deepEqual(g.install.map((x) => [x.kit.id, x.ticked, x.installs.join(',')]), [['python', true, 'pip,venv'], ['extras', true, 'ripgrep,jq'], ['docker', false, 'Docker']]);
  assert.equal(g.title, 'To install');
  assert.equal(g.head, null);
});

test('Already on this computer: every kit with nothing missing, GitHub too once gh is there (name and sign-in are asked)', () => {
  const g = setup.setupGroups(KITS);
  assert.deepEqual(g.already.map((x) => x.kit.id), ['basics', 'node', 'github']);
  assert.deepEqual(g.already.find((x) => x.kit.id === 'github').found, ['✓ GitHub CLI (gh) 2.106.0'], 'the name and the sign-in are not shown as found or missing here');
});

test('the drawn dialog: tick boxes only in To install, the button counts the ticked kits and is off with none', () => {
  let closed;
  const parts = setup.setupBody(KITS, (v) => (closed = v));
  const boxes = (n) => (n && n.children ? [...(n.tag === 'input' ? [n] : []), ...n.children.flatMap(boxes)] : []);
  const kitsList = parts.find((p) => p && /sj-kits/.test(p.className));
  const already = parts.find((p) => p && /sj-already/.test(p.className));
  assert.equal(boxes(kitsList).length, 3);
  assert.equal(boxes(already).length, 0, 'nothing already here can be ticked to install again');
  assert.ok(texts(parts.filter(Boolean)[0]).join(' ') !== 'Everything needed is installed.');
  const actions = parts.at(-1);
  const go = actions.children.at(-1);
  assert.equal(go.textContent, 'Install 2 kits');
  // Untick both needed kits: nothing ticked, the button says Install and does nothing.
  for (const b of boxes(kitsList).slice(0, 2)) b.listeners.change({ target: { checked: false } });
  assert.equal(go.textContent, 'Install');
  assert.equal(go.disabled, true);
  go.listeners.click();
  assert.equal(closed, undefined);
  boxes(kitsList)[2].listeners.change({ target: { checked: true } });
  assert.equal(go.textContent, 'Install 1 kit');
  go.listeners.click();
  assert.deepEqual(closed, ['docker']);
});

test('nothing needed missing: Everything needed is installed, only optional kits offered and none ticked', () => {
  const done = { kits: KITS.kits.map((k) => (k.defaultOn ? { ...k, items: k.items.map((i) => ({ ...i, state: ['identity', 'signin'].includes(i.id) ? 'missing' : 'ok' })), installs: [], commands: [] } : k)) };
  const g = setup.setupGroups(done);
  assert.equal(g.head, 'Everything needed is installed.');
  assert.deepEqual(g.install.map((x) => [x.kit.id, x.ticked]), [['docker', false]]);
  assert.equal(g.already.length, 5);
  // From an optional kit's own row: only that kit ticked.
  assert.deepEqual(setup.setupGroups(done, 'docker').install.map((x) => x.ticked), [true]);
});

test('an older computer that sends no installs: its missing items by name, never the name and sign-in', () => {
  const old = { kits: [{ ...KITS.kits[3], installs: undefined, items: [item('gh', 'GitHub CLI (gh)', 'missing'), item('identity', 'Commit name and e-mail', 'missing')], commands: ['sudo apt-get install -y gh'] }] };
  assert.deepEqual(setup.setupGroups(old).install[0].installs, ['GitHub CLI (gh)']);
});

test('the GitHub sign-in row has no button while gh is missing; it has one once gh is there', () => {
  const signin = { id: 'signin', group: 'kit:github', status: 'warn' };
  assert.equal(setup.askable(signin, [{ id: 'github.gh', status: 'fail' }, signin]), false);
  assert.equal(setup.askable(signin, [{ id: 'github.gh', status: 'ok' }, signin]), true);
  assert.equal(setup.askable({ id: 'identity' }, [{ id: 'github.gh', status: 'fail' }]), true, 'the name needs no gh');
});

test('a sign-in that did not finish says why and offers a way on', () => {
  assert.deepEqual(signinEnd({ state: 'expired' }), { text: 'Nobody typed the code on GitHub in its 15 minutes, so it ran out. Try again for a new code.', again: true, install: false });
  const none = signinEnd({ state: 'failed', error: 'GitHub\'s command (gh) is not installed: Set up this computer installs it (GitHub)' });
  assert.equal(none.install, true);
  assert.equal(none.again, false);
  const slow = signinEnd({ state: 'failed', error: 'no code from GitHub within 30 seconds: check this computer\'s connection to github.com, then try again' });
  assert.equal(slow.again, true);
  assert.match(slow.text, /^The sign-in did not finish: no code from GitHub within 30 seconds/);
});

test('the job says which kit and step run with the newest line, and a failure names its kit', () => {
  const steps = [
    { label: 'refresh the package lists', state: 'ok', kit: null },
    { label: 'install pip, venv', state: 'running', kit: 'Python' },
    { label: 'install ripgrep, jq', state: 'waiting', kit: 'Terminal extras' },
  ];
  const w = jobWords({ running: true, steps }, 'Unpacking python3-pip ...');
  assert.equal(w.running, 'Installing Python: install pip, venv (step 2 of 3)');
  assert.equal(w.line, 'Unpacking python3-pip ...');
  const failed = jobWords({ running: false, result: { ok: false, error: 'that failed (exit 100)' }, steps: [steps[0], { ...steps[1], state: 'fail' }, { ...steps[2], state: 'ok' }] });
  assert.equal(failed.failed, 'Python: install pip, venv did not work. What else was chosen went on.');
  assert.equal(jobWords({ running: false, result: { ok: true }, steps }).failed, null);
});
