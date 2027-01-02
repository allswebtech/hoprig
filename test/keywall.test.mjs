// The key folders' guard (src/keywall.mjs): a session's own Read, Grep, Glob and plain shell reads of Hoprig's key
// folders (the profiles, <config>/connectors, <state>/connectors/run, <config>/host, <config>/store, <config>/team,
// <config>/calendar, <config>/backup, <state>/backup-in, <state>/move-kept, <config>/ssh-keys, <state>/move-in, move-out
// and move-backup, Desk's <config>/desk and <state>/desk) are held in every mode, Hands-off on or off, bypass included, as
// his card; in "Allow everything" they are refused at once instead (test/keywall-allowall.test.mjs). Hoprig's own
// commands and other places are not.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { SHELL_STANDINS } from './seal.mjs';

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-keywall-')));
const home = path.join(tmp, 'home');
const cfg = path.join(home, '.config', 'hoprig');
const state = path.join(home, '.local', 'state', 'hoprig');
Object.assign(process.env, { HOME: home, USERPROFILE: home, HOPRIG_CONFIG_DIR: cfg, HOPRIG_STATE_DIR: state, CLAUDE_CONFIG_DIR: path.join(tmp, 'claude'), DATA_DIR: path.join(home, '.trouteai') });
delete process.env.CODEX_HOME;
delete process.env.HOPRIG_PROFILES_DIR;
for (const d of [path.join(cfg, 'profiles'), path.join(cfg, 'connectors'), path.join(state, 'connectors', 'run'), path.join(state, 'runs'), path.join(home, 'shop')]) fs.mkdirSync(d, { recursive: true });
fs.writeFileSync(path.join(cfg, 'profiles', 'api.env'), ['ANTHROPIC_API_KEY=sk-ant', 'api03', 'x'].join('-') + '\n');
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const K = await import('../src/keywall.mjs');
const { hookAnswer, answerEvent } = await import('../src/hook.mjs');
const L = await import('../src/launch.mjs');
const { hookFile } = await import('../src/paths.mjs');
const { createRun } = await import('../src/runs.mjs');

const shop = path.join(home, 'shop');
const held = (tool, input, cwd = shop) => K.keyHeld({ tool, input, cwd, home });
const bash = (command, cwd = shop) => held('Bash', { command }, cwd);
const POSIX = { skip: process.platform === 'win32' && 'POSIX paths and the shell gate (Windows gets no key entry: SECURITY.md)' };

test('the key folders: profiles, connectors, the connectors\' run files, host, store, team and calendar, then the rest', () => {
  assert.deepEqual(K.keyFolders().map((f) => path.relative(home, f.dir).split(path.sep).join('/')), ['.config/hoprig/profiles', '.config/hoprig/connectors', '.local/state/hoprig/connectors/run', '.config/hoprig/host', '.config/hoprig/store', '.config/hoprig/team', '.config/hoprig/calendar', '.config/hoprig/backup', '.local/state/hoprig/backup-in', '.local/state/hoprig/move-kept', '.config/hoprig/ssh-keys', '.local/state/hoprig/move-in', '.local/state/hoprig/move-out', '.local/state/hoprig/move-backup',
    '.local/state/hoprig/part-servers', '.local/state/hoprig/setup-servers', '.local/state/hoprig/addons/fixed-link', '.trouteai/db_backups',
    '.config/hoprig/desk', '.local/state/hoprig/desk',
    // single files
    '.config/hoprig/dashboard-password.txt', '.config/hoprig/machines.json', '.config/hoprig/joined.json', '.config/hoprig/work-access.json', '.config/hoprig/notify-push.json',
    '.local/state/hoprig/assistant-token', '.local/state/hoprig/transfer-keys.json', '.local/state/hoprig/ship/computer.key', '.local/state/hoprig/hubprov-hubs.json',
    '.local/state/hoprig/devices.json', '.local/state/hoprig/codetools/codex-server.secret', '.local/state/hoprig/codetools/opencode-server.secret',
    '../claude/.credentials.json', '.codex/auth.json', '.cloudflared/cert.pem', '.trouteai/cli-token', '.trouteai/server.env', '.trouteai/storage.sqlite',
    '.trouteai/storage.sqlite-wal', '.trouteai/storage.sqlite-shm']);
});

test('single files that hold a key are held: the dashboard password, the computers\' tokens, Tia\'s token, the transfer keys, the sign-ins, the gateway\'s keys', POSIX, () => {
  const files = [path.join(cfg, 'dashboard-password.txt'), path.join(cfg, 'machines.json'), path.join(state, 'transfer-keys.json'), path.join(tmp, 'claude', '.credentials.json'), path.join(home, '.trouteai', 'storage.sqlite')];
  for (const f of files) {
    assert.equal(held('Read', { file_path: f })?.dir, f, `Read ${f}`);
    assert.equal(held('Grep', { pattern: 'x', path: f })?.dir, f, `Grep ${f}`);
  }
  for (const c of ['cat ~/.config/hoprig/dashboard-password.txt', 'cat ~/.config/hoprig/machines.json', 'cat ~/.config/hoprig/joined.json', 'cat ~/.config/hoprig/work-access.json',
    'cat ~/.local/state/hoprig/assistant-token', 'base64 ~/.local/state/hoprig/transfer-keys.json', 'cat ~/.local/state/hoprig/ship/computer.key', 'cat ~/.local/state/hoprig/hubprov-hubs.json',
    'cat ~/.local/state/hoprig/devices.json', 'cat ~/.local/state/hoprig/codetools/codex-server.secret', 'cat ~/.local/state/hoprig/part-servers/a.json', 'cat ~/.local/state/hoprig/setup-servers/a.json',
    'cat ~/.local/state/hoprig/addons/fixed-link/tunnel.json', 'cat ~/.codex/auth.json', 'cat ~/.cloudflared/cert.pem', 'cat ~/.trouteai/cli-token', 'cat ~/.trouteai/server.env',
    'sqlite3 ~/.trouteai/storage.sqlite .dump', 'ls ~/.trouteai/db_backups', 'grep -r KEY ~/.trouteai', 'cat ~/.local/state/hoprig/*.json', `cat ${path.join(tmp, 'claude', '.credentials.json')}`]) {
    assert.ok(bash(c), c);
  }
  // Not held: what holds no key, or a key every session has already or gets from a hoprig command.
  for (const c of ['cat ~/.config/hoprig/config.json', 'cat ~/.local/state/hoprig/router-key.json', 'cat ~/.local/state/hoprig/dashboard.json', 'cat ~/.local/state/hoprig/work-command-token',
    'cat ~/.local/state/hoprig/web-sessions.json', 'cat ~/.local/state/hoprig/transfer-pins.json', 'cat ~/.local/state/hoprig/codetools/opencode-server.log', 'tail ~/.trouteai/logs/app.log',
    'ls ~/.trouteai', 'cat ~/.codex/config.toml', `cat ${path.join(tmp, 'claude', 'settings.json')}`, 'hoprig gateway status']) {
    assert.equal(bash(c), null, c);
  }
  assert.match(K.keyHold({ hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: path.join(state, 'transfer-keys.json') }, cwd: shop }, { home }).output.hookSpecificOutput.permissionDecisionReason, /this computer's transfer keys/);
});

test('the backup\'s key, the bucket\'s key and what a restore stages or replaces are held like the other keys', POSIX, () => {
  const k = path.join(cfg, 'backup', 'key.json');
  assert.equal(held('Read', { file_path: k })?.dir, path.join(cfg, 'backup'), 'the master key');
  for (const c of ['cat ~/.config/hoprig/backup/key.json', 'cat ~/.config/hoprig/backup/s3.env', 'base64 ~/.config/hoprig/backup/s3.env',
    'cat ~/.local/state/hoprig/backup-in/stage/providers/api.env', 'cat ~/.local/state/hoprig/move-kept/kept-20261220/providers/api.env', 'grep -r KEY ~/.local/state/hoprig/move-kept']) {
    assert.ok(bash(c), c);
  }
  assert.match(K.keyHold({ hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: k }, cwd: shop }, { home }).output.hookSpecificOutput.permissionDecisionReason, /the backup's key and the bucket's key/);
});

test('the SSH keys of linked computers and a move\'s files coming in, going out or kept on the old computer are held; Hoprig\'s own commands are not', POSIX, () => {
  const ssh = path.join(cfg, 'ssh-keys', 'box2');
  assert.equal(held('Read', { file_path: ssh })?.dir, path.join(cfg, 'ssh-keys'), 'a linked computer\'s key');
  for (const c of ['cat ~/.config/hoprig/ssh-keys/box2', 'ssh -i ~/.config/hoprig/ssh-keys/box2 me@box2.example', 'cp ~/.config/hoprig/ssh-keys/box2 /tmp/k',
    'cat ~/.local/state/hoprig/move-in/stage/providers/api.env', 'cat ~/.local/state/hoprig/move-out/bundle-ab12cd34', 'cat ~/.local/state/hoprig/move-backup/bundle-ab12cd34.tmp',
    'tar czf /tmp/m.tgz ~/.local/state/hoprig/move-backup']) {
    assert.ok(bash(c), c);
  }
  for (const c of ['hoprig machines list', 'hop machines add box2 --key-file ~/.config/hoprig/ssh-keys/box2', 'hoprig move status']) assert.equal(bash(c), null, c);
  assert.match(K.keyHold({ hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: ssh }, cwd: shop }, { home }).output.hookSpecificOutput.permissionDecisionReason, /the SSH keys of your linked computers/);
});

test('Desk\'s two folders are held: its WhatsApp links, API tokens, local key and sign-ins, and its customers\' chats and media', POSIX, () => {
  const keys = path.join(cfg, 'desk');
  const data = path.join(state, 'desk');
  for (const f of [path.join(keys, 'links', 'n_abcd1', 'auth.sqlite'), path.join(keys, 'api', 'n_abcd1.env'), path.join(keys, 'local.key'), path.join(keys, 'signin.sqlite')]) {
    assert.equal(held('Read', { file_path: f })?.dir, keys, `Read ${f}`);
  }
  for (const f of [path.join(data, 'desk.sqlite'), path.join(data, 'desk.sqlite-wal'), path.join(data, 'media', 'm_abcd1.jpg'), path.join(data, 'backup', 'desk.sqlite')]) {
    assert.equal(held('Read', { file_path: f })?.dir, data, `Read ${f}`);
  }
  for (const d of [keys, data]) {
    assert.equal(held('Grep', { pattern: 'price', path: d })?.dir, d, `Grep ${d}`);
    assert.equal(held('Glob', { pattern: '**/*.sqlite', path: d })?.dir, d, `Glob ${d}`);
  }
  for (const c of ['cat ~/.config/hoprig/desk/local.key', 'cat ~/.config/hoprig/desk/api/n_abcd1.env', 'sqlite3 ~/.config/hoprig/desk/links/n_abcd1/auth.sqlite .dump',
    'sqlite3 ~/.local/state/hoprig/desk/desk.sqlite "select body from message"', 'cp ~/.local/state/hoprig/desk/desk.sqlite /tmp/x', 'ls ~/.local/state/hoprig/desk/media',
    'tar czf /tmp/d.tgz ~/.local/state/hoprig/desk', 'grep -r price ~/.local/state/hoprig/desk', 'cd ~/.config/hoprig/desk && cat local.key']) {
    assert.ok(bash(c), c);
  }
  assert.match(K.keyHold({ hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: path.join(keys, 'local.key') }, cwd: shop }, { home }).output.hookSpecificOutput.permissionDecisionReason, /Inbox's WhatsApp links, API tokens and sign-ins/);
  assert.match(K.keyHold({ hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: path.join(data, 'desk.sqlite') }, cwd: shop }, { home }).output.hookSpecificOutput.permissionDecisionReason, /Inbox's customer chats and media/);
  // Desk's code and libraries are no key folder: a session may read the code it works on.
  for (const c of ['cat src/desk/store.mjs', 'ls ~/.local/state/hoprig/tools/desk', 'hoprig desk']) assert.equal(bash(c), null, c);
  // The shell gate starts the hook for a line that spells either folder.
  assert.ok(L.keyGateTexts().includes('hoprig/desk'));
});

test('Read, Grep and Glob of a key folder are held, for each kind of folder', () => {
  for (const f of K.keyFolders()) {
    const file = path.join(f.dir, 'a.env');
    assert.equal(held('Read', { file_path: file })?.dir, f.dir, `Read ${file}`);
    assert.equal(held('Grep', { pattern: 'KEY', path: f.dir })?.dir, f.dir, `Grep ${f.dir}`);
    assert.equal(held('Glob', { pattern: '*.env', path: f.dir })?.dir, f.dir, `Glob in ${f.dir}`);
    assert.equal(held('Glob', { pattern: path.join(f.dir, '*') })?.dir, f.dir, `Glob ${f.dir}/*`);
  }
  // A search of the config folder searches inside its key folders; a pattern from it can reach into one.
  assert.ok(held('Grep', { pattern: 'KEY', path: cfg }));
  assert.ok(held('Glob', { pattern: '*/*.env', path: cfg }));
  assert.ok(held('Glob', { pattern: '**/*.env', path: cfg }));
  // Relative to where the call runs.
  assert.ok(held('Read', { file_path: 'profiles/api.env' }, cfg));
  assert.ok(held('Grep', { pattern: 'KEY' }, path.join(cfg, 'profiles')), 'no path: the folder it runs in');
});

test('a Read, Grep or Glob path written with ~ is the home folder, never a folder named ~ where the call runs', () => {
  const rel = path.relative(home, path.join(cfg, 'profiles'));
  for (const sep of ['/', path.sep]) {
    const p = `~${sep}${rel.split(path.sep).join(sep)}`;
    assert.equal(held('Read', { file_path: `${p}${sep}api.env` })?.dir, path.join(cfg, 'profiles'), `Read ${p}`);
    assert.equal(held('Grep', { pattern: 'KEY', path: p })?.dir, path.join(cfg, 'profiles'), `Grep ${p}`);
    assert.equal(held('Glob', { pattern: '*.env', path: p })?.dir, path.join(cfg, 'profiles'), `Glob in ${p}`);
    assert.equal(held('Glob', { pattern: `${p}${sep}*` })?.dir, path.join(cfg, 'profiles'), `Glob ${p}/*`);
  }
  assert.equal(held('Read', { file_path: '~other/x' }), null, 'another user\'s ~ is not this home');
  assert.equal(held('Read', { file_path: path.join('~', 'x.txt') }), null, 'an ordinary file in the home');
});

test('plain shell reads of a key folder are held: cat, head, tail, less, grep, cp, base64 and the like, any spelling', POSIX, () => {
  const p = '~/.config/hoprig/profiles/api.env';
  for (const c of [`cat ${p}`, `head -n 3 ${p}`, `tail ${p}`, `less ${p}`, `grep KEY ${p}`, `cp ${p} /tmp/x`, `base64 ${p}`, `xxd ${p}`, `od -c ${p}`, `strings ${p}`, `sed -n 1p ${p}`, `awk 1 ${p}`,
    'cat $HOME/.config/hoprig/profiles/api.env', 'cat "${HOME}/.config/hoprig/profiles/api.env"', `cat ${path.join(cfg, 'profiles', 'api.env')}`,
    'cat ~/.config/hoprig/profiles/*.env', 'cat ~/.config/hoprig/*/api.env', 'cat ~/.config/hoprig/connectors/github.env | base64',
    'cat ~/.local/state/hoprig/connectors/run/abc.json', 'ls ~/.config/hoprig/host', 'cat ~/.config/hoprig/store/play.json',
    `sh -c "cat ${p}"`, `bash -lc 'head ${p}'`, `eval "cat ${p}"`, `echo ok && cat ${p}`, `cat < ${p}`, `dd if=${p}`,
    'grep -r KEY ~/.config/hoprig', 'rg KEY ~/.config/hoprig', 'tar czf /tmp/k.tgz ~/.config/hoprig', 'cp -r ~/.config/hoprig /tmp/h', 'rsync -a ~/.local/state/hoprig/connectors /tmp/c']) {
    assert.ok(bash(c), c);
  }
  // Relative to the folder the shell is in, also one the line moves to first (cd, pushd).
  assert.ok(bash('cat profiles/api.env', cfg));
  assert.ok(bash('cd ~/.config/hoprig && cat profiles/api.env'), 'cd first');
  assert.ok(bash('pushd ~/.config/hoprig/profiles; cat api.env'), 'pushd first');
  assert.ok(bash('cd ~/.config && cat hoprig/profiles/api.env'), 'from the folder above');
  assert.ok(bash('cd ~/.config/hoprig && grep -rn KEY .'), 'the config folder whole after cd');
  assert.ok(bash('cd /nowhere; cat profiles/api.env', cfg), 'a cd that fails leaves the shell where it was');
  // A shell's own text is read again: sh -c, eval, a line piped into a shell.
  assert.ok(bash('echo "cat ~/.config/hoprig/profiles/api.env" | sh'), 'piped into sh');
  assert.ok(bash('grep -rn KEY .', cfg), 'the config folder whole');
});

test('not held: other places, the config folder\'s own files, Hoprig\'s own commands, and what the line does not spell out', POSIX, () => {
  for (const c of ['cat ~/.config/hoprig/config.json', 'ls ~/.config/hoprig', 'cat package.json', 'grep -r TODO src', 'rg KEY', 'ls -la ~/.config', 'cat ~/.ssh/config', 'git status', 'npm test',
    'hoprig profiles list', 'hop status', 'hoprig connectors add github --key-file ~/.config/hoprig/connectors/github.env', `node ${hookFile().replace(/hoprig-hook\.mjs$/, 'hoprig.mjs')} profiles list`,
    'cat "$KEYFILE"', 'grep -r KEY ~', 'cd ~/.config && ls', 'cd src && cat a.js',
    // Words that only name a key place, in a message or a text no shell runs.
    'git commit -m "Keys stay in ~/.config/hoprig/profiles"', 'gh pr create --title x --body "The key in ~/.config/hoprig/profiles/api.env stays"', 'echo "see ~/.config/hoprig/profiles/api.env"']) {
    assert.equal(bash(c), null, c);
  }
  assert.equal(held('Read', { file_path: path.join(cfg, 'config.json') }), null);
  assert.equal(held('Read', { file_path: path.join(shop, 'profiles', 'api.env') }), null, 'a profiles folder of a project');
  assert.equal(held('Grep', { pattern: 'KEY', path: shop }), null);
  assert.equal(held('Grep', { pattern: 'KEY', path: home }), null, 'the whole home: not held (SECURITY.md)');
  assert.equal(held('Glob', { pattern: '**/*.env', path: home }), null);
  assert.equal(held('Write', { file_path: path.join(shop, 'x') }), null);
  // A line of Hoprig's own joined to a read is held.
  assert.ok(bash('hoprig status; cat ~/.config/hoprig/profiles/api.env'));
});

test('a -r that means reverse or raw (sort, ls, read, tail, jq) does not make a line read a folder whole', POSIX, () => {
  const s = '~/.local/state/hoprig';
  for (const c of [`S=${s}; tail -5 $S/router.log | sort -rn`, `ls -ltr ${s}`, `ls -r ${s} | head -3`, `tail -r ${s}/router.log; ls ${s}`,
    `jq -r .a ${s}/dashboard.json; ls ${s}`, `ls ${s} | while read -r f; do echo "$f"; done`, `ls -ltr ${s} 2>&1 | sort -rn >/dev/null`, `S=${s}; ls -tr \${S} | sort -r`]) {
    assert.equal(bash(c), null, c);
  }
});

test('every -r that reads a folder whole still holds, beside or behind a plain one', POSIX, () => {
  const s = '~/.config/hoprig';
  for (const c of [`grep -r KEY ${s}`, `grep -rn KEY ${s}`, `grep -inr KEY ${s}`, `grep --recursive KEY ${s}`, `grep -R KEY ${s}`, `rg -n KEY ${s}`, `find ${s} -type f`, `cp -r ${s} /tmp/x`, `cp -R ${s} /tmp/x`, `diff -r ${s} /tmp/x`,
    `ls -R ${s}`, `ls -lR ${s}`, `ls -ltrR ${s}`, `ls --recursive ${s}`, `sort -rn a.txt; grep -rn KEY ${s}`, `sort -r a.txt | xargs grep -r KEY ${s}`, `ls -r ${s} && cp -r ${s} /tmp/x`,
    `sudo grep -r KEY ${s}`, `env sort -r x; grep -r KEY ${s}`, `timeout 5 grep -r KEY ${s}`, `xargs sort -r ${s}`, `sh -c "grep -r KEY ${s}"`, `sh -c "sort -rn x; grep -r KEY ${s}"`, `echo "grep -r KEY ${s}" | sh`,
    // Lines that only look as if the -r were sort's or ls's.
    `grep KEY 2>&1 sort -r ${s}`, `grep KEY >&2 sort -r ${s}`, `grep KEY >| sort -r ${s}`, `grep KEY &> sort -r ${s}`, `grep KEY <(echo) sort -r ${s}`, `grep KEY { sort -r ${s}`, `grep KEY > sort -r ${s}`, `grep KEY <<< sort -r ${s}`, `grep KEY \\; sort -r ${s}`, `grep KEY $'\\'' <(echo) sort -r ${s} $'\\''`,
    `x$Y sort -r ${s}`, `sort -r$X a; grep -r KEY ${s}`, `sort "-r$X" a; grep -r KEY ${s}`, `sort $"-r" a; grep -r KEY ${s}`, `sort -r"$(x)" a; grep -r KEY ${s}`, `sort -r{,x} a; grep -r KEY ${s}`, `sort -r\r a; grep -r KEY ${s}`, `$CMD sort -r ${s}`, `./sort -r ${s}`]) {
    assert.ok(bash(c), c);
  }
});

test('a session\'s Write or Edit of a key place is not held, and SECURITY.md says so', () => {
  const f = path.join(cfg, 'profiles', 'api.env');
  assert.equal(held('Write', { file_path: f, content: 'x' }), null);
  assert.equal(held('Edit', { file_path: f, old_string: 'a', new_string: 'b' }), null);
  const doc = fs.readFileSync(new URL('../SECURITY.md', import.meta.url), 'utf8');
  const notProtected = doc.slice(doc.indexOf('## What Hoprig does not protect against'));
  assert.match(notProtected, /- A session's Write or Edit of a key file: the hold of the key folders is for reads only/);
});

// keyHeld alone: the gate before it starts the hook only where the line spells a key folder's path, so a line that
// reaches one only through the link is not held (through the real gate below, and SECURITY.md says so).
test('keyHeld reads a link to a key folder as the folder it points to', POSIX, () => {
  fs.symlinkSync(path.join(cfg, 'profiles'), path.join(shop, 'p'));
  assert.ok(held('Read', { file_path: path.join(shop, 'p', 'api.env') }));
  assert.ok(bash('cat p/api.env'));
});

test('the hook: "ask" with a line that says why, "deny" with Hoprig\'s commands in Allow everything; never allowed by Hoprig\'s own answer', () => {
  const ev = { hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: path.join(cfg, 'profiles', 'api.env') }, cwd: shop };
  const h = K.keyHold(ev, { home });
  assert.equal(h.output.hookSpecificOutput.permissionDecision, 'ask');
  assert.equal(h.refused, false);
  // refuse is asked only for a held read; a false, a throw or anything but true keeps his card.
  for (const refuse of [() => false, () => 'yes', () => { throw new Error('x'); }, true]) assert.equal(K.keyHold(ev, { home, refuse }).output.hookSpecificOutput.permissionDecision, 'ask', String(refuse));
  let asked = 0;
  assert.equal(K.keyHold({ ...ev, tool_input: { file_path: path.join(shop, 'a') } }, { home, refuse: () => (asked += 1) > 0 }), null);
  assert.equal(asked, 0, 'not asked for a call that reads no key place');
  const d = K.keyHold(ev, { home, refuse: () => true });
  assert.equal(d.refused, true);
  assert.equal(d.output.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(d.output.hookSpecificOutput.permissionDecisionReason, /^Hoprig keeps its key files from sessions: this reads the providers' sign-ins and keys in .*profiles\. Use hoprig commands instead \(they read the keys themselves\); do not read the files another way\.$/);
  assert.match(h.output.hookSpecificOutput.permissionDecisionReason, /^Hoprig holds this in every mode: it reads the providers' sign-ins and keys in .*profiles, which only Hoprig itself reads\. Yes runs it once; No does not run it\.$/);
  assert.equal(K.keyHold({ ...ev, tool_input: { file_path: path.join(shop, 'a') } }, { home }), null);
  // The PermissionRequest that follows: neither Bypass's rule nor "Allow everything" allows it.
  const places = () => ({ home, workspace: path.join(home, 'Workspace'), projects: [], hoprig: [], own: shop, cwd: shop, relative: true });
  const facts = { rules: () => [], places, allOn: () => true, hers: () => false };
  const pr = { ...ev, hook_event_name: 'PermissionRequest', permission_mode: 'bypassPermissions' };
  assert.equal(hookAnswer(pr, facts), null, 'Allow everything');
  assert.equal(hookAnswer({ ...pr, tool_name: 'Bash', tool_input: { command: 'cat ~/.config/hoprig/profiles/api.env' } }, { ...facts, allOn: () => false }), null, 'Bypass');
  assert.deepEqual(hookAnswer({ ...pr, tool_input: { file_path: path.join(shop, 'a') } }, facts)?.hookSpecificOutput?.decision, { behavior: 'allow' }, 'another file: as before');
});

test('the run record names a key hold as held, so the card of a terminal says why (Hoprig\'s own files)', () => {
  const { file } = createRun({ profile: 'p', cwd: shop });
  const out = [];
  const write = process.stdout.write;
  process.stdout.write = (s) => out.push(String(s)) > 0;
  const key = path.join(cfg, 'profiles', 'api.env');
  try {
    answerEvent(file, { hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: key }, cwd: shop, session_id: 's1', permission_mode: 'bypassPermissions' });
  } finally {
    process.stdout.write = write;
  }
  assert.equal(JSON.parse(out.join('').trim()).hookSpecificOutput.permissionDecision, 'ask');
  const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.ok(rec.held, 'held is not null');
  assert.equal(rec.held.why, 'settings');
  assert.equal(rec.held.tool, 'Read');
  assert.ok(rec.held.part.endsWith('api.env'), rec.held.part);
});

/**
 * Run a gate line with sh as Claude Code does, the event on its input: from a script file in the test's own folder,
 * so no text built from the environment is handed to a shell as its command.
 */
let scripts = 0;
const shGate = (line, input, env = process.env) => {
  const file = path.join(tmp, `gate-${(scripts += 1)}.sh`);
  fs.writeFileSync(file, `${line}\n`);
  return spawnSync('sh', [file], { input, env, encoding: 'utf8' });
};

/** The key entry of a session's handed settings (launch.mjs), or null. */
const keyEntry = (hooks) => (hooks && Array.isArray(hooks.PreToolUse) ? hooks.PreToolUse.find((e) => e.matcher === L.KEY_MATCHER) : null) || null;

test('every session carries the key entry, Hands-off offered or not, a terminal and a chat, Tia\'s too', POSIX, () => {
  assert.equal(L.KEY_MATCHER, 'Read|Grep|Glob|Bash');
  for (const o of [{}, { offered: true }, { hers: true }, { floor: true }, { offered: true, floor: true }]) {
    const e = keyEntry(L.hookSettings({ version: '2.1.330', ...o }).hooks);
    assert.ok(e, JSON.stringify(o));
    assert.deepEqual([e.hooks[0].timeout, e.hooks[0].onFailure], [L.HOLD_TIMEOUT, 'block']);
    assert.ok(keyEntry(L.chatHooks('2.1.330', o.offered === true, o.hers === true, o.floor === true)), `chat ${JSON.stringify(o)}`);
  }
  assert.equal(keyEntry(L.hookSettings({ version: '2.1.328' }).hooks).hooks[0].onFailure, undefined, 'a version that may not know the key: the plain entry');
  // A chat on a Claude Code whose version is not known (its path does not name it) carries the entry too.
  for (const o of [{}, { offered: true }, { hers: true }, { floor: true }]) assert.ok(keyEntry(L.chatHooks(null, o.offered === true, o.hers === true, o.floor === true)), `unknown version ${JSON.stringify(o)}`);
  assert.equal(L.chatHooks(null).PermissionRequest, undefined, 'no PermissionRequest there: the chat answers as before');
});

test('the key entry\'s shell gate starts the hook only for an event that names Hoprig\'s folders', { ...POSIX, skip: POSIX.skip || SHELL_STANDINS.skip }, () => {
  const cmd = keyEntry(L.hookSettings({ version: '2.1.330' }).hooks).hooks[0].command;
  const mark = path.join(tmp, 'started');
  // The hook program is replaced by a stand-in that only notes it was started.
  const gate = cmd.replace(L.hookCommandText(), `cat > ${JSON.stringify(mark)}`);
  assert.notEqual(gate, cmd, 'the gate holds the hook command');
  const run = (ev) => {
    fs.rmSync(mark, { force: true });
    const r = shGate(gate, JSON.stringify(ev));
    assert.equal(r.status, 0, r.stderr);
    return fs.existsSync(mark);
  };
  assert.equal(run({ tool_name: 'Read', tool_input: { file_path: path.join(shop, 'a.js') }, cwd: shop }), false, 'an ordinary read starts nothing');
  assert.equal(run({ tool_name: 'Bash', tool_input: { command: 'npm test' }, cwd: shop }), false);
  assert.equal(run({ tool_name: 'Read', tool_input: { file_path: path.join(cfg, 'profiles', 'api.env') }, cwd: shop }), true);
  assert.equal(run({ tool_name: 'Bash', tool_input: { command: 'cat ~/.local/state/hoprig/connectors/run/a.json' }, cwd: shop }), true);
  assert.equal(run({ tool_name: 'Grep', tool_input: { pattern: 'x' }, cwd: cfg }), true, 'a call that runs in the config folder');
  // A Do it chat runs in a work tree in the state folder: its ordinary calls start nothing.
  const tree = path.join(state, 'work-trees', 'w-1');
  assert.equal(run({ tool_name: 'Read', tool_input: { file_path: path.join(tree, 'src', 'a.js') }, cwd: tree }), false, 'a read in a work tree');
  assert.equal(run({ tool_name: 'Bash', tool_input: { command: 'npm test' }, cwd: tree }), false, 'a shell call in a work tree');
  assert.equal(run({ tool_name: 'Grep', tool_input: { pattern: 'x', path: path.join(state, 'runs') }, cwd: tree }), false, 'another place in the state folder');
  // Each key folder by its own name, also without the config folder before it.
  assert.equal(run({ tool_name: 'Bash', tool_input: { command: 'cd ~/.config && cat hoprig/profiles/api.env' }, cwd: tree }), true);
  assert.equal(run({ tool_name: 'Bash', tool_input: { command: 'cat hoprig/connectors/run/a.json' }, cwd: path.join(home, '.local', 'state') }), true);
});

// The event as Claude Code hands it to the key entry: through the real shell gate to the real hook program, with no run
// file (a run by itself starts with none) and with one. → the hook's decision, or null when nothing was printed.
const throughGate = (ev, runFile = '') => {
  const cmd = keyEntry(L.hookSettings({ version: '2.1.330' }).hooks).hooks[0].command;
  const r = shGate(cmd, JSON.stringify({ hook_event_name: 'PreToolUse', session_id: 's', cwd: shop, ...ev }), { ...process.env, HOPRIG_RUN_FILE: runFile });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput.permissionDecision : null;
};
const GATE = { ...POSIX, skip: POSIX.skip || SHELL_STANDINS.skip };

test('through the real gate and hook: what SECURITY.md says is held is asked, with or without a run file', GATE, () => {
  const p = '~/.config/hoprig/profiles/api.env';
  for (const c of [`cat ${p}`, `head -n 3 ${p}`, `grep KEY ${p}`, `cp ${p} /tmp/x`, `base64 ${p}`, `sh -c "cat ${p}"`, 'cat ~/.config/hoprig/connectors/github.env',
    'cat ~/.local/state/hoprig/connectors/run/a.json', 'cat ~/.config/hoprig/host/a.json', 'cat ~/.config/hoprig/store/play.json', 'cd ~/.config/hoprig && cat profiles/api.env',
    'cat ~/.config/hoprig/profiles/*.env', 'grep -r KEY ~/.config/hoprig', 'cat ~/.config/hoprig/backup/key.json', 'cat ~/.config/hoprig/backup/s3.env',
    'cat ~/.local/state/hoprig/backup-in/stage/providers/api.env', 'cat ~/.local/state/hoprig/move-kept/kept-20261220/providers/api.env',
    'cat ~/.config/hoprig/ssh-keys/box2', 'cat ~/.local/state/hoprig/move-in/stage/providers/api.env', 'cat ~/.local/state/hoprig/move-out/bundle-ab12cd34',
    'cat ~/.local/state/hoprig/move-backup/bundle-ab12cd34.tmp', 'cat ~/.config/hoprig/dashboard-password.txt', 'cat ~/.local/state/hoprig/transfer-keys.json',
    'cat ~/.local/state/hoprig/ship/computer.key', 'cat ~/.trouteai/cli-token', 'cat ~/.codex/auth.json', 'cat ~/.cloudflared/cert.pem']) {
    assert.equal(throughGate({ tool_name: 'Bash', tool_input: { command: c } }), 'ask', c);
  }
  assert.equal(throughGate({ tool_name: 'Read', tool_input: { file_path: path.join(cfg, 'profiles', 'api.env') } }), 'ask', 'Read');
  assert.equal(throughGate({ tool_name: 'Read', tool_input: { file_path: path.join(tmp, 'claude', '.credentials.json') } }), 'ask', 'Read of the coding tool\'s sign-in');
  assert.equal(throughGate({ tool_name: 'Read', tool_input: { file_path: path.join(state, 'transfer-keys.json') } }), 'ask', 'Read of a single key file');
  assert.equal(throughGate({ tool_name: 'Grep', tool_input: { pattern: 'KEY', path: path.join(cfg, 'connectors') } }), 'ask', 'Grep');
  assert.equal(throughGate({ tool_name: 'Glob', tool_input: { pattern: '*.env', path: path.join(cfg, 'profiles') } }), 'ask', 'Glob');
  const { file } = createRun({ profile: 'sub', cwd: shop });
  assert.equal(throughGate({ tool_name: 'Read', tool_input: { file_path: path.join(cfg, 'profiles', 'api.env') } }, file), 'ask', 'a session with its run file');
  // Not held: other places, and a run with no run file answers nothing else.
  assert.equal(throughGate({ tool_name: 'Read', tool_input: { file_path: path.join(cfg, 'config.json') } }), null);
  assert.equal(throughGate({ tool_name: 'Bash', tool_input: { command: 'git commit -m "Keys stay in ~/.config/hoprig/profiles"' } }), null, 'words only');
  assert.equal(throughGate({ tool_name: 'Bash', tool_input: { command: 'cat ~/.config/hoprig/config.json' }, hook_event_name: 'PostToolUse' }), null, 'another event');
});

test('through the real gate: what SECURITY.md says the hold cannot stop is not held (a glob, a link or a spelling that does not name the folder)', GATE, () => {
  const link = path.join(shop, 'p');
  if (!fs.existsSync(link)) fs.symlinkSync(path.join(cfg, 'profiles'), link);
  for (const c of ['cat ~/.config/*/profiles/api.env', 'cat ~/.config//hoprig//profiles/api.env', 'cat ~/.config/./hoprig/./profiles/api.env', 'cat ~/shop/p/api.env', 'cat p/api.env']) {
    assert.equal(throughGate({ tool_name: 'Bash', tool_input: { command: c } }), null, c);
  }
  // keyHeld itself would hold each: the gate before it is what decides (SECURITY.md says so).
  assert.ok(bash('cat p/api.env'));
});

test('on a disk that ignores case (macOS) the gate starts the hook for a folder spelled in other letters as well', { ...POSIX, skip: POSIX.skip || SHELL_STANDINS.skip }, () => {
  const mark = path.join(tmp, 'started-blind');
  const started = (blind, command) => {
    const gate = L.keyEntry('2.1.330', false, blind)[0].hooks[0].command.replace(L.hookCommandText(), `cat > ${JSON.stringify(mark)}`);
    fs.rmSync(mark, { force: true });
    const r = shGate(gate, JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd: shop }));
    assert.equal(r.status, 0, r.stderr);
    return fs.existsSync(mark);
  };
  const other = 'cat ~/.Config/HOPRIG/Profiles/api.env';
  assert.equal(started(true, other), true, 'macOS: the same folder');
  assert.equal(started(true, 'cat ~/.config/hoprig/profiles/api.env'), true);
  assert.equal(started(true, 'npm test'), false, 'an ordinary call starts nothing');
  assert.equal(started(false, other), false, 'Linux: another folder, as the guard reads it there');
});

test('SECURITY.md says what is held and what the hold cannot stop', () => {
  const t = fs.readFileSync(new URL('../SECURITY.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');
  assert.match(t, /In every mode, Hands-off on or off and Bypass permissions included, Hoprig holds as your card a session's Read, Grep and Glob of them and a shell line that names a place in them/);
  assert.match(t, /In "Allow everything", where nothing asks you, such a read is refused at once instead, with a reason that tells the session to use Hoprig's own commands/);
  assert.match(t, /A program a session runs as your user that opens the key files itself \(a script, `python`, `node`\)/);
  assert.match(t, /On Windows there is no such hold yet\./);
  // What the shell gate before the hold does not see (keywall.test.mjs, through the real gate).
  assert.match(t, /a line that does not spell a key folder's own path: a glob or a link that stands for it \(`~\/\.config\/\*\/profiles`\), a spelling with `\/\/` or `\/\.\/` in it, or a path relative to a folder near them that the line does not `cd` to/);
  assert.match(t, /Claude Code sessions, chats and runs by themselves/);
  // Each kind of key folder the guard knows is named.
  for (const w of ['`profiles`', 'connectors\' keys', 'chat\'s connectors run with', '`host`', '`store`', '`backup`', '`backup-in`', '`move-kept`', '`ssh-keys`', '`move-in`', '`move-out`', '`move-backup`', '`dashboard-password.txt`', '`machines.json`', '`transfer-keys.json`', '`assistant-token`', '`cli-token`', '`.credentials.json`']) assert.ok(t.includes(w), w);
});
