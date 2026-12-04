// PROJECTS-6: on a computer where git has no name and e-mail, the ones given for one new project (the page's two
// fields, --git-name and --git-email, or a terminal's answer) are kept in Hoprig's settings (gitIdentity), so the next
// new project does not ask again. git itself is never changed: the global config is held byte for byte.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { tempHome } from '../workspace/helpers.mjs';

const t = tempHome('gitidkept');
process.env.HOPRIG_WORKSPACE_DIR = t.ws;
test.after(() => t.cleanup());
const GLOBAL = process.env.GIT_CONFIG_GLOBAL;
const BYTES = '[init]\n\tdefaultBranch = main\n[commit]\n\tgpgsign = false\n';
fs.writeFileSync(GLOBAL, BYTES);

const { projectNew, identityKnown } = await import('../../src/pcsetup/project.mjs');
const { loadConfig } = await import('../../src/config.mjs');
const { quietUi } = await import('./dryrun-fixture.mjs');
const projects = path.join(t.ws, 'projects');
const author = (dir) => execFileSync('git', ['-C', dir, 'log', '-1', '--format=%an <%ae>'], { encoding: 'utf8' }).trim();

test('PROJECTS-6: the name and e-mail given for one project are kept, and the next project is not asked again', async () => {
  assert.equal(await identityKnown(loadConfig()), false);
  const ui = await quietUi();
  assert.equal(await projectNew(['one', '--no-github', '--git-name', 'Alex Lee', '--git-email', 'alex@example.com'], { ui }), 0, ui.text());
  assert.deepEqual(loadConfig().gitIdentity, { name: 'Alex Lee', email: 'alex@example.com' });
  assert.match(ui.text(), /Hoprig keeps this name and e-mail for the first commit of your next new project/);
  assert.equal(await identityKnown(loadConfig()), true, 'the page does not ask again');
  const ui2 = await quietUi();
  assert.equal(await projectNew(['two', '--no-github'], { ui: ui2 }), 0, ui2.text());
  assert.equal(author(path.join(projects, 'two')), 'Alex Lee <alex@example.com>');
  assert.equal(fs.readFileSync(GLOBAL, 'utf8'), BYTES, 'git itself is not changed');
});
