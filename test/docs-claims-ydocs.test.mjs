// What docs/WORKSPACE.md, docs/SKILLS.md and docs/INSTALL.md say about the Not in step rows, a stopped Arrange, Tia's
// proposals and a new dashboard password, held to the code that does it. Each claim reads the page and the code as
// text, so nothing of the product runs here: when the code changes, the sentence has to change with it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const flat = (s) => s.replace(/\s+/g, ' ');

test('PROJECTSREST-1/-16: the Not in step rows name their buttons, Upload asks first, and the advice is one merge', () => {
  const instep = read('src/workspace/instep.mjs');
  assert.match(instep, /BUTTON = \{ behind: 'Get it', dirty: 'Sort it out in the App', diverged: 'Sort it out in the App', unpushed: 'Upload' \}/);
  const web = read('web/instep.js');
  assert.match(web, /if \(row\.action === 'upload'\) \{\s*const yes = await confirmSheet\(/);
  assert.match(web, /When a site or a server follows \$\{row\.branch\}, this upload is a release\./);
  assert.match(web, /Show me what differs, then ask me before you merge or rebase\./);
  assert.match(read('src/pcsetup/workspace.mjs'), /command: showCommand\(\['git', '-C', dir, 'pull', '--no-rebase'\]\)/);
  // The drop: the terminal says `what` with the command; the sheet says `says`, the command folded under it (M4).
  assert.match(read('src/workspace/dropcheck.mjs'), /refuse\(`\$\{b\.name\} and its branch on the git server have both moved \(\$\{commits\(n\)\} only here\): bring them together with a merge \(a conflict in it is yours to settle by hand\), then drop again`, `\$\{g\('switch', b\.name\)\} && \$\{g\('pull', '--no-rebase', 'origin', to\)\}`, `\$\{b\.name\} of \$\{repoName\} changed here and on the git server at the same time \(\$\{commits\(n\)\} only here\)\. This needs a decision: your coding tool can bring the two together, then drop again\.`\);/);
  assert.match(read('src/workspace/dropcli.mjs'), /ui\.line\('fail', `\$\{x\.repo\}: \$\{x\.what\}\$\{x\.command \? `\\n      \$\{x\.command\}` : ''\}`\);/);
  const sheet = read('web/wsplaces.js');
  assert.match(sheet, /h\('li', h\('span', x\.says\), x\.command \? h\('details\.pj-cmd', h\('summary', 'Show the git command'\), h\('code\.mono', x\.command\)\) : null\)/);
  assert.match(sheet, /export const REFUSED_APP = 'Sort it out in the App';/);
  const ws = flat(read('docs/WORKSPACE.md'));
  assert.match(ws, /Each row of Not in step has one button: \*\*Get it\*\* where only the git server has new commits, \*\*Sort it out in the App\*\* where both sides moved or the new commits touch files changed here \(a session that shows what differs and asks before a merge or a rebase\), and \*\*Upload\*\* for commits only on this computer, which asks first \(when a site or a server follows that branch, the upload is a release\)\./);
  assert.doesNotMatch(ws, /the command Hoprig names \(in Sync's result and on the drop sheet\)/);
  assert.match(ws, /Where a project's repository and its git server have both moved, Sync's result names one merge: `git pull --no-rebase`\. The drop sheet says the branch changed here and on the git server at the same time and that your coding tool can bring the two together, then drop again; its \*\*Sort it out in the App\*\* opens that session, and \*\*Show the git command\*\* holds the same merge \(`git switch` to the branch, then `git pull --no-rebase` from its branch there\)\. `hoprig drop` in a terminal says to bring them together with a merge, then drop again, with that command\./);
});

test('PROJECTSREST-8/-6: a stopped Arrange is named on the plan with its button first, and a lost dashboard is waited for', () => {
  const adopt = read('web/adopt.js');
  const label = adopt.match(/export const CLEAN_LABEL = '([^']+)';/)[1];
  assert.match(adopt, /plan\.stopped \? btn\('primary', \{ icon: 'refresh', label: CLEAN_LABEL, onclick: \(\) => run\(plan, who\(\), false, true\) \}\)/);
  assert.match(adopt, /\.\.\.\(clean \? \{ cleanStopped: true \} : \{\}\)/);
  assert.match(adopt, /is the half-made copy of an Arrange of \$\{plan\.name\} that stopped partway/);
  assert.match(adopt, /Your old folders are untouched\. When it answers again, this page comes back to the plan by itself\./);
  assert.match(adopt, /again\.arranged \? load\(plan\.name\) : showPlan\(again\)/);
  assert.match(read('src/adopt/feature.mjs'), /cleanStopped: b\.cleanStopped === true/);
  const ws = flat(read('docs/WORKSPACE.md'));
  assert.ok(ws.includes(`On the Workspace page the plan then says the folder is the half-made copy of an Arrange that stopped, with one button, **${label}**, which removes only that folder and arranges again. In a terminal the next \`apply\` says the same, and \`hoprig adopt apply <name> --clean-stopped\` does it.`), 'the button of the page, then the command');
  assert.match(ws, /When the dashboard stops answering during Arrange, the page says your old folders are untouched, waits, and comes back by itself when it answers again: to the plan, or to the list when the run ended meanwhile\./);
});

test('SKILLS-15: Proposals is no tab: the line N proposed changes to Tia above the parts of Skills opens them', () => {
  const hub = read('web/skillhub.js');
  assert.match(hub, /const PARTS = \[\['installed', 'Installed'\], \['suggested', 'Suggested'\], \['find', 'Find'\], \['learned', 'Learned'\]\];/);
  assert.match(hub, /`\$\{n\} proposed change\$\{n === 1 \? '' : 's'\} to Tia`/);
  assert.match(hub, /"proposals" is a part without a tab: the line above the parts opens it/);
  const sk = flat(read('docs/SKILLS.md'));
  assert.doesNotMatch(sk, /Skills → Proposals/);
  assert.match(sk, /On the Skills page, the line \*\*N proposed changes to Tia\*\* above the parts \(Installed, Suggested, Find, Learned\) opens them: each one with what would change and the numbers/);
  assert.match(sk, /so it shows under the line \*\*N proposed changes to Tia\*\* of the Skills page with its numbers and is accepted or undone there\./);
});

test('CHK-M1: a new dashboard password removes dashboard-password.txt and says so, unless it was written into that file', () => {
  const cli = read('src/server/cli.mjs');
  assert.match(cli, /const first = path\.join\(configDir\(\), 'dashboard-password\.txt'\);\s*if \(!file \|\| path\.resolve\(file\) !== first\) \{\s*try \{\s*fs\.unlinkSync\(first\);\s*console\.log\(`Removed \$\{first\}: its password no longer works\.`\);/);
  assert.match(read('src/setup/setup.mjs'), /defaultPasswordFile = \(\) => path\.join\(configDir\(\), 'dashboard-password\.txt'\)/);
  const inst = flat(read('docs/INSTALL.md'));
  assert.match(inst, /`hoprig passwd` sets a new one and then removes this file, whose password no longer works, and says so; `hoprig passwd --generate <file>` naming this same file writes the new password into it instead\)/);
});
