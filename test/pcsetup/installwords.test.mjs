// PROJECTS-11: a fresh clone where nobody can answer (the page's Get, a run without a terminal) says in one plain line
// that its dependencies are not installed yet and where to install them, never a question with a flag nobody can add
// on a page. Nothing is run. --yes still installs, and a dry run still says what it would ask.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { tempHome } from '../workspace/helpers.mjs';

const t = tempHome('installwords');
process.env.HOPRIG_WORKSPACE_DIR = t.ws;
test.after(() => t.cleanup());
const { finishProject } = await import('../../src/pcsetup/finish.mjs');
const { quietUi } = await import('./dryrun-fixture.mjs');

const tools = path.join(t.root, 'tools');
fs.mkdirSync(tools);
fs.writeFileSync(path.join(tools, 'package.json'), '{}\n');
execFileSync('git', ['-C', tools, 'init', '-q', '-b', 'main']);
const sys = { has: () => true };
const none = async () => assert.fail('nothing runs');

test('PROJECTS-11: no one to answer: one plain line, no question, no --yes, nothing run', async () => {
  const ui = await quietUi();
  await finishProject(tools, { repos: [], memories: {} }, { ui, sys, runner: none, memories: [] });
  assert.match(ui.text(), /tools: its dependencies are not installed yet \(npm install\)\. The project's page offers to install them; in a terminal: hoprig project setup tools\n/);
  assert.doesNotMatch(ui.text(), /no terminal to answer in|--yes|run npm install\?/);
});

test('PROJECTS-11: --yes still installs, a dry run still says it would ask', async () => {
  const ran = [];
  const yes = await quietUi({ yes: true });
  await finishProject(tools, { repos: [], memories: {} }, { ui: yes, sys, runner: async (argv) => (ran.push(argv.join(' ')), { ok: true, code: 0, stdout: '', stderr: '' }), memories: [] });
  assert.deepEqual(ran, ['npm install']);
  const dry = await quietUi({ dryRun: true });
  await finishProject(tools, { repos: [], memories: {} }, { ui: dry, sys, runner: none, memories: [] });
  assert.match(dry.text(), /\(dry run\) would ask: tools: run npm install\?/);
});
