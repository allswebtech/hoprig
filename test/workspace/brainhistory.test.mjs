// The workspace's set-up and the AI brain on a temporary home whose git has no name and e-mail at first: the set-up
// plan says each folder in Settings' own sentence (PROJECTS-4); the name-and-e-mail route names the field each fault
// is about (PROJECTS-30). The AI brain without GitHub (PROJECTS-31): the brain set-up made gets its first save when the
// name and e-mail are saved, Put it in git gives it one by itself, and the address of any git server takes it (a wrong
// one leaves no address behind).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { tempHome } from './helpers.mjs';

const t = tempHome('ws-brainhistory');
test.after(() => t.cleanup());
fs.writeFileSync(process.env.GIT_CONFIG_GLOBAL, '[init]\n\tdefaultBranch = main\n[commit]\n\tgpgsign = false\n'); // no name, no e-mail
const { workspaceSetup } = await import('../../src/workspace/setup.mjs');
const { workspaceFeature } = await import('../../src/workspace/feature.mjs');
const { gitState } = await import('../../src/workspace/gitstep.mjs');
const { TREE } = await import('../../src/workspace/layout.mjs');

const brain = path.join(t.ws, 'ai_brain');
const git = (dir, ...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8' }).trim();
const onlyGit = (o) => gitState({ ...o, has: (c) => c === 'git' }); // GitHub's command is never asked here
const f = workspaceFeature({ config: () => ({}), readJson: async (req) => req.body || {} }, { dir: t.ws, gitState: onlyGit });
const call = async (method, p, body) => {
  const u = new URL(p, 'http://x');
  for (const [m, re, fn] of f.routes) {
    const match = re.exec(u.pathname);
    if (match && m === method) return fn(Object.assign(Readable.from([]), { body, headers: {} }), match, u.searchParams);
  }
  throw new Error(`no route ${method} ${p}`);
};
const refusal = (p, body) => call('POST', p, body).then(() => assert.fail(`${p} took ${JSON.stringify(body)}`), (e) => e);
const jobEnd = async () => {
  for (let i = 0; i < 600; i++) {
    const j = await call('GET', '/api/workspace/job?from=0');
    if (!j.running) return j;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('the job did not end');
};
const me = { name: 'Sam Test', email: 'sam@example.invalid' };

test('PROJECTS-4: the set-up plan says each folder in the sentence Settings → Workspace shows, never its bare name', async () => {
  const dry = await workspaceSetup({ dryRun: true, cfg: { workspaceDir: t.ws } });
  for (const fo of TREE.filter((x) => !['ai_brain', 'credentials'].includes(x.id))) {
    const d = dry.did.find((x) => x.path === path.join('~', 'Workspace', ...fo.rel.split('/')));
    assert.ok(d, fo.rel);
    assert.equal(d.what, fo.purpose, fo.rel);
  }
});

test('PROJECTS-30: the name-and-e-mail route says what is wrong, about the field it is about', async () => {
  const cases = [
    [{ name: '', email: '' }, 'name', /^type your name$/],
    [{ name: '  ', email: 'sam@example.invalid' }, 'name', /^type your name$/],
    [{ name: 'Sam', email: '' }, 'email', /^type an e-mail address such as you@example\.com$/],
    [{ name: 'Sam', email: 'not-an-email' }, 'email', /such as you@example\.com$/],
    [{ name: 'A "quoted" <x>', email: 'sam@example.invalid' }, 'name', /without quotes or < >$/],
  ];
  for (const [body, field, re] of cases) {
    const e = await refusal('/api/workspace/git/identity', body);
    assert.equal(e.status, 400, JSON.stringify(body));
    assert.equal(e.details && e.details.field, field, JSON.stringify(body));
    assert.match(e.message, re, JSON.stringify(body));
  }
});

test('PROJECTS-31: a brain set up before git knew a name gets its first save as soon as the name and e-mail are saved', async () => {
  const made = await call('POST', '/api/workspace/setup', { dryRun: false });
  assert.equal(made.git.needsIdentity, true, 'set-up could not save it yet');
  assert.equal(fs.existsSync(path.join(brain, '.git')), false);
  assert.deepEqual(await call('POST', '/api/workspace/git/identity', me), { ...me, brain: { done: true } });
  assert.equal(git(brain, 'log', '--format=%s · %an'), 'Start the AI brain · Sam Test');
  assert.equal(git(brain, 'status', '--porcelain'), '', 'every file of the brain is in that save');
  // Saved again (a Change): the brain has its history already, nothing more is said.
  assert.deepEqual(await call('POST', '/api/workspace/git/identity', me), me);
});

test('PROJECTS-31: Put it in git gives a brain its history here, no git server needed; a second press changes nothing', async () => {
  fs.rmSync(path.join(brain, '.git'), { recursive: true });
  assert.deepEqual(await call('POST', '/api/workspace/git/brain', { history: true }), { done: true });
  assert.equal(git(brain, 'log', '--format=%s'), 'Start the AI brain');
  assert.deepEqual(await call('POST', '/api/workspace/git/brain', { history: true }), { done: true, already: true });
  assert.equal((await refusal('/api/workspace/git/brain', { history: 'yes' })).status, 400);
});

test('PROJECTS-31: the address of any git server takes the brain with its map; a wrong one is refused or leaves no address', async () => {
  const bare = path.join(t.root, 'server', 'ai_brain.git');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare]);
  // A folder is a git address by its path on Linux and macOS; a Windows folder (C:\…) is given as its file:// address.
  const server = process.platform === 'win32' ? pathToFileURL(bare).href : bare;
  for (const url of ['', 'not an address', 'ext::sh -c touch%20x', '-oProxyCommand=x', 'ssh://-oProxyCommand=x/y', 'https://sam:secret@git.example.test/sam/ai_brain.git']) {
    const e = await refusal('/api/workspace/git/brain', { url });
    assert.equal(e.status, 400, url);
    assert.equal(e.details && e.details.field, 'url', url);
  }
  assert.equal(git(brain, 'remote'), '', 'a refused address is not kept');
  // An address where no git server answers: the job says so and keeps nothing of it.
  assert.deepEqual(await call('POST', '/api/workspace/git/brain', { url: process.platform === 'win32' ? pathToFileURL(path.join(t.root, 'nowhere.git')).href : path.join(t.root, 'nowhere.git') }), { started: true, kind: 'brain' });
  let j = await jobEnd();
  assert.equal(j.result.ok, false, j.lines.join('\n'));
  assert.match(j.lines.join('\n'), /did not take it, so nothing was kept of the address/);
  assert.equal(git(brain, 'remote'), '');
  // The right one: the brain and its map go there, its branch followed.
  assert.deepEqual(await call('POST', '/api/workspace/git/brain', { url: server }), { started: true, kind: 'brain' });
  j = await jobEnd();
  assert.equal(j.result.ok, true, j.lines.join('\n'));
  assert.equal(git(brain, 'remote', 'get-url', 'origin'), server);
  const there = git(bare, 'log', '--format=%s', 'main').split('\n');
  assert.ok(there.includes('Start the AI brain') && there.includes('Add the workspace map'), there.join(' | '));
  const st = await onlyGit({ dir: t.ws });
  assert.ok(st.brain.upstream, 'its branch follows the server');
  assert.equal(st.brain.ahead, 0, 'nothing waits to be uploaded');
  assert.equal((await refusal('/api/workspace/git/brain', { url: server })).status, 409, 'once there, never a second address');
});
