// The walk of 2 Dec 2026 (lane wsmap), each test named by its finding: a first map is written in the current form, so
// a new computer is never told to upgrade it and a group can be added (PROJECTS-23, -51); after Get the map's line
// names no command that cannot work (PROJECTS-10); drop's list says what a file is, and a .env that is still its
// committed .env.example is not on it (PROJECTS-36); a project with no git server is told so (PROJECTS-37); and the
// computer's name is refused in a sentence that quotes what was typed and gives an example (PROJECTS-24).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { gitWorld } from './gitfix.mjs';

const w = gitWorld('ws-r32wsmap');
test.after(() => w.cleanup());
const C = w.computer('r32');
C.use();
process.env.HOPRIG_WORKSPACE_DIR = C.ws;
const M = await import('../../src/workspace/map.mjs');
const { groupAdd } = await import('../../src/workspace/groupcmd.mjs');
const at = { dir: C.ws, projects: C.projects };
const brain = path.join(C.ws, 'ai_brain');
fs.mkdirSync(brain, { recursive: true }); // as the AI brain page makes it: a folder, no git repository yet
fs.mkdirSync(C.projects, { recursive: true });

/** A repository on the server with these files committed, cloned into the projects folder. */
const project = (name, files = {}) => {
  const url = w.bare(name);
  const seed = w.clone(url, path.join(w.root, `seed-${name}`));
  for (const [f, text] of Object.entries(files)) w.commit(seed, f, text);
  w.sh(seed, 'push', '-q');
  return w.clone(url, path.join(C.projects, name));
};

/** `hoprig drop <args>` on this computer, without a terminal. → { code, text } */
const drop = async (args) => {
  const { makeUi } = await import('../../src/setup/ui.mjs');
  const { main } = await import('../../src/workspace/dropcli.mjs');
  let text = '';
  const ui = makeUi({ interactive: false, write: (s) => (text += s) });
  const code = await main(args, { ui, write: (s) => (text += s), ctx: at });
  return { code, text };
};

test('PROJECTS-10: after Get, a brain that is no git repository gets no command to commit the map', async () => {
  project('tools');
  const note = await M.refreshMapAfter('cloned tools', at);
  assert.equal(note, null, 'nothing about the map: git would answer "not a git repository"');
  assert.ok(M.readMap(C.ws).map.projects.some((p) => p.name === 'tools'), 'the map was written all the same');
});

test('PROJECTS-23: the first map is written in the current form (version 2), so no upgrade is ever offered for it', () => {
  const m = M.readMap(C.ws).map;
  assert.equal(m.version, 2);
  assert.deepEqual(m.groups, []);
  assert.equal(M.emptyMap().version, 2);
});

test('PROJECTS-51: a group can be added to the first map; a map really in the old form is refused with a code the page offers the upgrade for', async () => {
  const r = await groupAdd('clients', { ...at, dryRun: true });
  assert.equal(r.added, true);
  const file = M.mapFile(C.ws);
  const kept = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, JSON.stringify({ version: 1, brain: { url: null }, projects: [], others: [] }, null, 2) + '\n');
  await assert.rejects(groupAdd('clients', { ...at, dryRun: true }), (e) => e.status === 409 && e.details && e.details.code === 'map-old' && /hoprig workspace map --upgrade/.test(e.message));
  fs.writeFileSync(file, kept);
});

test('PROJECTS-10: with a brain that is a git repository the terminal still gets the command that saves the map', async () => {
  w.sh(brain, 'init', '-q', '-b', 'main');
  project('notes');
  const note = await M.refreshMapAfter('cloned notes', at);
  assert.match(String(note), /the workspace map was updated \(cloned notes\): commit it with {2}git -C /);
});

test('PROJECTS-36: a .env that is byte for byte its committed .env.example is not on the list; another is, as a file that is not in git', async () => {
  const dir = project('envtools', { '.env.example': 'A=1\n' });
  fs.copyFileSync(path.join(dir, '.env.example'), path.join(dir, '.env')); // what Get does
  await M.refreshMapAfter('cloned envtools', at);
  const same = await drop(['envtools', '--check']);
  assert.doesNotMatch(same.text, /envtools\/\.env /, same.text);
  assert.doesNotMatch(same.text, /cannot be made again/, same.text);
  assert.match(same.text, /nothing of it exists only here: it can be dropped/);
  fs.writeFileSync(path.join(dir, '.env'), 'A=2\n');
  const changed = await drop(['envtools', '--check']);
  assert.match(changed.text, /Files on no git server that cannot be made again: they are deleted with the project:/);
  assert.match(changed.text, /projects\/envtools\/\.env {2}\.env file, not in git, 4 B/);
  assert.doesNotMatch(changed.text, /Files git ignores/, 'git does not ignore it');
  // An example that is not committed brings nothing back: the .env equal to it is listed.
  fs.writeFileSync(path.join(dir, '.env'), 'B=1\n');
  fs.writeFileSync(path.join(dir, '.env.example'), 'B=1\n');
  w.sh(dir, 'rm', '-q', '--cached', '.env.example');
  w.sh(dir, 'commit', '-q', '-m', 'no example');
  w.sh(dir, 'push', '-q');
  const untracked = await drop(['envtools', '--check']);
  assert.match(untracked.text, /projects\/envtools\/\.env {2}\.env file, not in git/);
});

test('PROJECTS-37: a project with no git server is told so, with what to do first', async () => {
  const dir = path.join(C.projects, 'solo');
  fs.mkdirSync(dir, { recursive: true });
  w.sh(dir, 'init', '-q', '-b', 'main');
  w.commit(dir, 'README.md', '# solo\n');
  await M.refreshMapAfter('new project solo', at);
  const r = await drop(['solo', '--check']);
  assert.equal(r.code, 1);
  assert.match(r.text, /solo: it has no git server yet, so it is only on this computer and could not be got back: put it on a git server first, then drop it/);
  assert.doesNotMatch(r.text, /no clone of the map's repository/);
});

test('PROJECTS-24: a name that cannot be used is quoted as typed, with an example', async () => {
  const Cm = await import('../../src/workspace/computer.mjs');
  await assert.rejects(Cm.setLabel('My PC!', { ...at, dryRun: true }), (e) => e.status === 400 && e.message === 'The name "My PC!" cannot be used: use up to 32 lower-case letters, digits, - and _, such as my-pc.');
  await assert.rejects(Cm.setLabel('-lead', { ...at, dryRun: true }), (e) => /such as lead\.$/.test(e.message));
});
