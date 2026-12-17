// The page's two ways to put the AI brain on a git server (Settings → Workspace: the address of any git server, and a
// new private GitHub repository) write the workspace map holding the AI brain's lock, as the command line and the
// upkeep do (J2-5): while the upkeep holds the brain, the job waits and nothing of the map is written; once it lets
// go, the map is written, saved and uploaded. git is real, against local bare repositories; GitHub's command is a
// stand-in; no network.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { tempHome } from './helpers.mjs';

const t = tempHome('ws-brainroutelock');
test.after(() => t.cleanup());
const { workspaceFeature } = await import('../../src/workspace/feature.mjs');
const { gitState } = await import('../../src/workspace/gitstep.mjs');
const { capture } = await import('../../src/setup/system.mjs');
const { tryRepoLock } = await import('../../src/work/lock.mjs');

const brain = path.join(t.ws, 'ai_brain');
const git = (dir, ...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8' }).trim();
const addressOf = (bare) => (process.platform === 'win32' ? pathToFileURL(bare).href : bare);
const bareRepo = (name) => {
  const bare = path.join(t.root, 'server', `${name}.git`);
  fs.mkdirSync(path.dirname(bare), { recursive: true });
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare]);
  return bare;
};
/** A brain in git with one save, no git server yet. */
const freshBrain = () => {
  fs.rmSync(brain, { recursive: true, force: true });
  fs.mkdirSync(brain, { recursive: true });
  fs.writeFileSync(path.join(brain, 'learnings.md'), '# learnings\n');
  execFileSync('git', ['init', '-q', brain]);
  git(brain, 'add', '-A');
  git(brain, 'commit', '-q', '-m', 'start');
};
const routesOf = (opts) => {
  const f = workspaceFeature({ config: () => ({}), readJson: async (req) => req.body || {} }, { dir: t.ws, ...opts });
  return async (method, p, body) => {
    const u = new URL(p, 'http://x');
    for (const [m, re, fn] of f.routes) {
      const match = re.exec(u.pathname);
      if (match && m === method) return fn(Object.assign(Readable.from([]), { body, headers: {} }), match, u.searchParams);
    }
    throw new Error(`no route ${method} ${p}`);
  };
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const jobEnd = async (call) => {
  for (let i = 0; i < 600; i++) {
    const j = await call('GET', '/api/workspace/job?from=0');
    if (!j.running) return j;
    await sleep(50);
  }
  throw new Error('the job did not end');
};

/** Start the job with the brain held as the upkeep holds it: it waits, the map untouched; let go, it finishes. */
async function waitsForTheBrain(call, body) {
  const release = await tryRepoLock(brain, { who: 'upkeep' });
  assert.ok(release, 'the brain is free');
  try {
    assert.deepEqual(await call('POST', '/api/workspace/git/brain', body), { started: true, kind: 'brain' });
    await sleep(4000);
    const j = await call('GET', '/api/workspace/job?from=0');
    assert.equal(j.running, true, `the job waits while the upkeep holds the brain: ${j.lines.join(' | ')}`);
    assert.ok(!fs.existsSync(path.join(brain, 'workspace.json')), 'no map written meanwhile');
    assert.ok(!git(brain, 'log', '--format=%s').includes('Add the workspace map'), 'no map saved meanwhile');
  } finally {
    release();
  }
  const j = await jobEnd(call);
  assert.equal(j.result.ok, true, j.lines.join('\n'));
  return j;
}

test('J2-5: the address of any git server: the map waits for the brain the upkeep holds, then goes there', async () => {
  freshBrain();
  const bare = bareRepo('onserver');
  const call = routesOf({ gitState: (o) => gitState({ ...o, has: (c) => c === 'git' }) });
  const j = await waitsForTheBrain(call, { url: addressOf(bare) });
  assert.match(j.lines.join('\n'), /the AI brain and its map are on your git server/);
  assert.ok(JSON.parse(git(bare, 'show', 'main:workspace.json')).brain, 'the map is on the server');
});

test('J2-5: a new private GitHub repository: the map waits for the brain the upkeep holds, then is saved and pushed', async () => {
  freshBrain();
  const bare = bareRepo('ghnew');
  // GitHub's command: one account; "repo create" makes the remote and pushes, as gh does with --source and --push.
  const run = async (argv, o) => {
    if (argv[0] !== 'gh') return capture(argv, o);
    const a = argv.slice(1).join(' ');
    if (a === 'api user --jq .login') return { ok: true, code: 0, stdout: 'alex\n', stderr: '' };
    if (a === 'api user/orgs --jq .[].login') return { ok: true, code: 0, stdout: '', stderr: '' };
    return { ok: false, code: 1, stdout: '', stderr: `unexpected: gh ${a}` };
  };
  const stream = async (argv) => {
    if (argv[0] !== 'gh' || argv[1] !== 'repo' || argv[2] !== 'create') return { ok: false, code: 1, output: 'unexpected' };
    assert.ok(argv.includes('--private'), 'always private');
    const dir = argv[argv.indexOf('--source') + 1];
    git(dir, 'remote', 'add', 'origin', addressOf(bare));
    git(dir, 'push', '-q', '-u', 'origin', 'HEAD');
    return { ok: true, code: 0, output: '' };
  };
  const st = { gh: { signedIn: true, installed: true }, brain: { exists: true, remote: null } };
  const call = routesOf({ gitState: async () => st, run, stream });
  const j = await waitsForTheBrain(call, { owner: 'alex', name: 'ai_brain' });
  assert.match(j.lines.join('\n'), /the workspace map is in the brain and pushed/);
  assert.ok(JSON.parse(git(bare, 'show', 'main:workspace.json')).brain, 'the map is on the server');
});
