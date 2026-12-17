import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { makeWorktree } from '../../src/chat/worktree.mjs';
import { copiedWords, safePaths } from '../../src/chat/worktreeinclude.mjs';

const run = (cwd, ...a) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { encoding: 'utf8' }).trim();
const links = process.platform !== 'win32';

// A project: .env, .env.local, secrets/ and node_modules/ ignored by git; a tracked file; an untracked, not ignored notes.txt.
function project(root) {
  const repo = path.join(root, 'repo');
  fs.mkdirSync(path.join(repo, 'secrets'), { recursive: true });
  run(repo, 'init', '-q');
  fs.writeFileSync(path.join(repo, '.gitignore'), '.env\n.env.local\nsecrets/\nnode_modules/\nbig.log\n');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'tracked');
  run(repo, 'add', '.');
  run(repo, 'commit', '-q', '-m', 'first');
  fs.writeFileSync(path.join(repo, '.env'), 'KEY=1\n');
  fs.writeFileSync(path.join(repo, 'secrets', 'key.json'), '{}');
  fs.writeFileSync(path.join(repo, 'notes.txt'), 'mine');
  fs.mkdirSync(path.join(repo, 'node_modules', 'p'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'node_modules', 'p', 'index.js'), '');
  fs.writeFileSync(path.join(repo, 'big.log'), 'not named');
  return repo;
}

test('Worktree include: without a .worktreeinclude nothing is copied, as before', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-wti-'));
  try {
    const repo = project(root);
    const w = await makeWorktree(repo);
    assert.ok(!w.why, w.why);
    assert.deepEqual(w.copied, []);
    assert.equal(w.note, undefined, 'the first line says nothing new');
    for (const f of ['.env', 'secrets', 'notes.txt', 'node_modules', 'big.log']) assert.equal(fs.existsSync(path.join(w.dir, f)), false, f);
    assert.equal(fs.readFileSync(path.join(w.dir, 'a.txt'), 'utf8'), 'tracked');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Worktree include: the files it names that git ignores are copied; a file git does not ignore is not; the first line names them', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-wti-'));
  try {
    const repo = project(root);
    fs.writeFileSync(path.join(repo, '.worktreeinclude'), '# local files\n.env\nsecrets/key.json\nnotes.txt\na.txt\n');
    const w = await makeWorktree(repo);
    assert.ok(!w.why, w.why);
    assert.deepEqual([...w.copied].sort(), ['.env', 'secrets/key.json']);
    assert.equal(fs.readFileSync(path.join(w.dir, '.env'), 'utf8'), 'KEY=1\n');
    assert.equal(fs.readFileSync(path.join(w.dir, 'secrets', 'key.json'), 'utf8'), '{}');
    assert.equal(fs.existsSync(path.join(w.dir, 'notes.txt')), false, 'not ignored by git: not copied');
    assert.equal(fs.existsSync(path.join(w.dir, 'big.log')), false, 'ignored but not named: not copied');
    assert.equal(fs.existsSync(path.join(w.dir, 'node_modules')), false);
    assert.match(w.note, /^Copied (\.env and secrets\/key\.json|secrets\/key\.json and \.env) from the project, as its \.worktreeinclude says\.$/);
    assert.equal(run(w.dir, 'status', '--porcelain'), '', 'the copies are ignored in the worktree too');
    // Opened in a subfolder: the include file is read at the repository's top.
    fs.mkdirSync(path.join(repo, 'src'));
    fs.writeFileSync(path.join(repo, 'src', 'b.txt'), 'x');
    run(repo, 'add', '.');
    run(repo, 'commit', '-q', '-m', 'second');
    const sub = await makeWorktree(path.join(repo, 'src'));
    assert.ok(sub.dir.endsWith(path.join(sub.name, 'src')));
    assert.equal(fs.readFileSync(path.join(path.dirname(sub.dir), '.env'), 'utf8'), 'KEY=1\n');
    assert.ok(!sub.copied.some((p) => p.startsWith('.claude/')), 'nothing from another worktree');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Worktree include: a file the worktree has already is kept as it is', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-wti-'));
  try {
    const repo = project(root);
    // The project tracks config.json in its first commit, then ignores and changes it locally: the copy keeps the committed one.
    fs.writeFileSync(path.join(repo, 'config.json'), 'committed');
    run(repo, 'add', 'config.json');
    run(repo, 'commit', '-q', '-m', 'config');
    run(repo, 'rm', '-q', '--cached', 'config.json');
    fs.appendFileSync(path.join(repo, '.gitignore'), 'config.json\n');
    fs.writeFileSync(path.join(repo, 'config.json'), 'local');
    fs.writeFileSync(path.join(repo, '.worktreeinclude'), 'config.json\n.env\n');
    const w = await makeWorktree(repo);
    assert.ok(!w.why, w.why);
    assert.equal(fs.readFileSync(path.join(w.dir, 'config.json'), 'utf8'), 'committed', 'not overwritten');
    assert.deepEqual(w.copied, ['.env']);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Worktree include: a link is never followed out of the project, a link inside stays relative', { skip: !links && 'links' }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-wti-'));
  try {
    const repo = project(root);
    const outside = path.join(root, 'outside');
    fs.mkdirSync(path.join(outside, 'dir'), { recursive: true });
    fs.writeFileSync(path.join(outside, 'secret.env'), 'OUTSIDE=1\n');
    fs.writeFileSync(path.join(outside, 'dir', 'x.json'), '{"out":1}');
    // .env.local is a link to a file outside the project (as one kept with the credentials elsewhere).
    fs.symlinkSync(path.relative(repo, path.join(outside, 'secret.env')), path.join(repo, '.env.local'));
    // secrets/linked is a folder link out of the project: git lists no file through it.
    fs.symlinkSync(path.join(outside, 'dir'), path.join(repo, 'secrets', 'linked'));
    // .env.dev links inside the project.
    fs.appendFileSync(path.join(repo, '.gitignore'), '.env.dev\n');
    fs.symlinkSync('.env', path.join(repo, '.env.dev'));
    fs.writeFileSync(path.join(repo, '.worktreeinclude'), '.env*\nsecrets/**\n');
    const w = await makeWorktree(repo);
    assert.ok(!w.why, w.why);
    const local = path.join(w.dir, '.env.local');
    assert.ok(fs.lstatSync(local).isSymbolicLink(), 'made again as a link: the outside file is not copied in');
    assert.equal(fs.readlinkSync(local), path.join(fs.realpathSync(outside), 'secret.env'), 'to the same place, so it is not read');
    const dev = path.join(w.dir, '.env.dev');
    assert.ok(fs.lstatSync(dev).isSymbolicLink());
    assert.equal(fs.readlinkSync(dev), '.env', 'inside the project: to the worktree\'s own copy');
    assert.equal(fs.readFileSync(dev, 'utf8'), 'KEY=1\n');
    assert.ok(fs.lstatSync(path.join(w.dir, 'secrets', 'linked')).isSymbolicLink(), 'a folder link out is a link again, nothing copied through it');
    assert.equal(fs.readFileSync(path.join(w.dir, 'secrets', 'key.json'), 'utf8'), '{}');
    for (const f of fs.readdirSync(outside, { recursive: true })) assert.ok(['secret.env', 'dir', path.join('dir', 'x.json')].includes(f), `nothing written outside: ${f}`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Worktree include: a path outside the project or of another worktree is refused, and the words stay short', () => {
  assert.deepEqual(safePaths(['../x', '/etc/passwd', 'a/../../b', '.claude/worktrees/chat-1/.env', '.claude/worktrees/chat-1/', 'sub/', '', '.env', 'a/b.json'].join('\0')), ['.env', 'a/b.json']);
  assert.equal(copiedWords([]), '');
  assert.equal(copiedWords(['.env']), 'Copied .env from the project, as its .worktreeinclude says.');
  assert.equal(copiedWords(['.env', 'b', 'c']), 'Copied .env, b and c from the project, as its .worktreeinclude says.');
  assert.equal(copiedWords(['.env', 'b', 'c', 'd', 'e']), 'Copied .env, b, c and 2 more files from the project, as its .worktreeinclude says.');
});
