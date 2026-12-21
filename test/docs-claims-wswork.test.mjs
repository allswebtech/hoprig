// What docs/WORKSPACE.md, docs/WORK.md and the website's AI team story say about the workspace and Work, held to the
// code that does it. Each claim reads the page and the code as text, so nothing of the product runs here: when the
// code changes, the sentence has to change with it, and a sentence changed alone fails too.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const flat = (s) => s.replace(/\s+/g, ' ');
const WS = () => flat(read('docs/WORKSPACE.md'));
const WORK = () => flat(read('docs/WORK.md'));

test('LBL-30: a first map is version 2, only a version-1 map needs the upgrade, and Add a group offers it', () => {
  assert.match(read('src/workspace/mapscan.mjs'), /emptyMap = \(\) => \(\{ version: 2,/);
  assert.match(read('src/workspace/groupcmd.mjs'), /'map-old'/);
  assert.match(read('web/wsplaces.js'), /code === 'map-old'.*oldMapBox/);
  const ws = WS();
  assert.doesNotMatch(ws, /a new workspace has none until you add one/);
  assert.doesNotMatch(ws, /the map to version 2, needed for groups/);
  assert.match(ws, /--upgrade \[--yes\] # a map of version 1 to version 2, which groups need \(asks once\)/);
  assert.match(ws, /A first map is written as version 2, so a new workspace can have groups at once/);
  assert.match(ws, /On a map of version 1, \*\*Add a group\*\* says "Your workspace map is in the old form, which has no groups\./);
  assert.match(read('web/wsplaces.js'), /Your workspace map is in the old form, which has no groups\. Upgrade it first/);
  assert.match(ws, /\*\*Version 1 and 2\.\*\* A first map is written as version 2\. A map of version 1/);
});

test('LBL-32: restore makes a .env only where git ignores it, and with nobody at a terminal asks nothing', () => {
  const pj = read('src/pcsetup/projects.mjs');
  assert.match(pj, /git does not ignore \.env there, so a commit would save it/);
  const fin = read('src/pcsetup/finish.mjs');
  assert.match(fin, /if \(!ui\.interactive && !ui\.yes && !ui\.dryRun\) ui\.line\('info', `\$\{it\.where\}: its dependencies are not installed yet/);
  const ws = WS();
  assert.doesNotMatch(ws, /`\.env\.example` copied, the dependency installs offered/);
  assert.match(ws, /`\.env\.example` copied to `\.env` where git ignores `\.env` there \(elsewhere it says why not\), and each dependency install asked at a terminal; with nobody at one it asks nothing and says the dependencies are not installed yet, with the command that installs them/);
});

test('LBL-33: the tasks file is in the brain or a project, shared only when that folder is a git repository', () => {
  assert.doesNotMatch(read('src/work/place.mjs'), /\.git\b|rev-parse/, 'the place needs no git repository');
  assert.match(read('web/work.js'), /Your tasks are one file, in your AI brain or in a project\. When that folder is a git repository, every computer that has it sees the same list\./);
  const w = WORK();
  assert.doesNotMatch(w, /One file in a git repository of your workspace/);
  assert.match(w, /One file, in the AI brain or in a project of your workspace, chosen in \*\*Work settings\*\*/);
  assert.match(w, /When that folder is a git repository, every computer that has it sees the same list after a sync; otherwise the list stays on this computer\./);
});

test('LBL-34: Give Tia a goal is on Work → Team only, in WORK.md and in the AI team story', () => {
  assert.match(read('web/work.js'), /tab === 'team' \? \{ label: 'Give Tia a goal'/);
  const w = WORK();
  assert.doesNotMatch(w, /Give Tia a goal\*\* on Work → Plans or Work → Team/);
  assert.match(w, /\*\*Giving a goal\*\*: \*\*Give Tia a goal\*\* on Work → Team \(the goal and its project;/);
  const story = flat(read('site/content/use-cases/ai-team.md'));
  assert.doesNotMatch(story, /Work → Team or Work → Plans/);
  assert.match(story, /Press \*\*Give Tia a goal\*\* on Work → Team and write the goal in your own words\./);
});

test('LBL-28: the Arrange section says each change of the page: no git, a dry run without a name, a taken name, a changed original, the rare clone', () => {
  const plan = read('src/adopt/plan.mjs');
  const apply = read('src/adopt/apply.mjs');
  const page = read('web/adopt.js');
  const sheet = read('web/adoptretire.js');
  assert.match(plan, /It is not a git repository: all of its files go to code\/\$\{plan\.name\} as they are, and it stays without git until you make it one\./);
  assert.match(apply, /if \(!who && !dryRun\) throw fail\('ENOIDENTITY'/);
  assert.match(apply, /if \(!who\) line\('identity', true, NEEDS_WHO, true\)/);
  assert.match(page, /label: `Arrange \$\{plan\.name\}`, disabled: plan\.exists/);
  assert.match(page, /label: `Use \$\{plan\.free\}`/);
  assert.match(plan, /`\$\{name\.slice\(0, 96\)\}-\$\{i\}`/);
  assert.match(sheet, /'Keep the old folder'/);
  assert.match(sheet, /label: 'Arrange it again'/);
  assert.match(sheet, /h\('summary', 'A rare case: a clone made with --shared'\)/);
  assert.match(page, /Every copy was checked against its original: \$\{plural\(checks\.length, 'check'\)\} passed\./);
  const ws = WS();
  assert.match(ws, /\*\*A folder without git\.\*\* A folder found only by a project's sign \(a `package\.json` and no repository\) is planned whole: all of its files go to `code\/<name>` as they are/);
  assert.match(ws, /\*\*A look without a name\.\*\* `--dry-run` \(on the page: \*\*See what it would do\*\*\) needs no name and e-mail:/);
  assert.match(ws, /\*\*A name that is taken\.\*\* When `projects\/<name>` is there already, the plan says so under the name field, offers the first free name \(`shop-2`, then `shop-3`, \.\.\.\) as \*\*Use shop-2\*\*, and \*\*Arrange\*\* stays off until the name is free/);
  assert.match(ws, /Arrange's result says the proof in one line \("Every copy was checked against its original: N checks passed\.", N counted in that run\), with each step folded under it/);
  assert.match(ws, /\*\*Keep the old folder\*\* or \*\*Arrange it again\*\*/);
  assert.match(ws, /folded under "A rare case: a clone made with --shared"/);
});

test('LBL-29: the brain gets its history with Put it in git and goes to any git server by its address, from Setup or Settings → Workspace', () => {
  const gs = read('web/gitsetup.js');
  assert.match(gs, /return \{ kind: 'history', label: 'Put it in git' \}/);
  assert.match(gs, /return \{ kind: 'server', label: 'Give its address' \}/);
  const wsjs = read('web/workspace.js');
  assert.match(wsjs, /function settingsRender\(\) \{[\s\S]*?brainServerPanel\(draw\)/);
  assert.match(wsjs, /label: 'Put it in git'/);
  const ws = WS();
  assert.match(ws, /\*\*Without GitHub\.\*\* \*\*Put it in git\*\* \(on Setup's git rows and on Settings → Workspace\) gives the AI brain its history on this computer, with no git server needed\. \*\*Give its address\*\* then keeps it on any git server/);
  assert.match(ws, /Only this sign-in help and creating a repository are GitHub's: the brain's history and its address on another git server need neither\./);
});

test('LBL-31: the drop list says its heading as drop says it, and four things go without a word, a .env equal to its committed example the fourth', () => {
  assert.match(read('src/workspace/dropcli.mjs'), /bold\('Files on no git server that cannot be made again'\)/);
  assert.match(read('src/workspace/dropcli.mjs'), /', not in git'/);
  assert.match(read('src/workspace/dropsilent.mjs'), /a \.env at the top of a repository that is byte for byte the \.env\.example committed beside it/);
  const ws = WS();
  assert.doesNotMatch(ws, /- files git ignores that cannot be made again, listed one by one/);
  assert.match(ws, /- files on no git server that cannot be made again \(drop's heading: "Files on no git server that cannot be made again"\), listed one by one with their size/);
  assert.match(ws, /a secret-shaped file git does not ignore is listed too, marked "not in git"/);
  assert.match(ws, /- a `\.env` at the top of a repository that is byte for byte the `\.env\.example` committed beside it, with no other `\.env` file there: what `get` copies again after a clone\./);
});

test('LBL-35: the Plan with AI sheet folds tool, provider, model, effort and Lead model under one Options line', () => {
  const pp = read('web/workpropose.js');
  assert.match(pp, /fold\('work-plan-options', `Options · \$\{optionsLine\(c, v, null\)\}`/);
  assert.match(pp, /if \(!\(v\.provider \|\| c\.provider\)\) d\.open = true;/);
  assert.match(pp, /planOptions\(c, v, h\('div\.wk-trio',[\s\S]*?select\('Provider'[\s\S]*?select\('Effort'[\s\S]*?leadSwitch\(/);
  const w = WORK();
  assert.doesNotMatch(w, /the project it is about \(and others it is also about\), and the provider, model and effort/);
  assert.match(w, /under one \*\*Options\*\* line that names what it runs on: the coding tool \(when you have more than one\), the provider, model and effort \(the defaults as Do it has them\), and \*\*Lead model\*\* with \*\*Use other providers\*\*/);
  assert.match(w, /Closed, the defaults are used; it is open by itself while no provider is chosen\./);
});

test('LBL-36: Today has a line for the open tasks without a date, as a way to Tasks', () => {
  const wj = read('web/work.js');
  assert.match(wj, /return n \? `\$\{plural\(n, 'task'\)\} without a date` : null;/);
  assert.match(wj, /fill\(content, pulse, needsSlot, meet, briefSlot, plansToLook\(\), review, week, undated, done\)/);
  const w = WORK();
  assert.match(w, /\*\*This week\*\* \(today and the six days after, day by day\), a line such as "2 tasks without a date" for the open tasks with no date \(it leads to them under No date in Tasks\)/);
});

test('WORKREST-7: a missed slot runs when it is at most 2 hours late by default, a setting the page has no field for', () => {
  const st = read('src/automation/settings.mjs');
  assert.match(st, /schedules: \{ enabled: true, lateHours: 2,/);
  assert.match(st, /lateHours: int\('how late a missed schedule may still run \(hours\)', 0, 48\)/);
  assert.match(read('src/automation/schedules.mjs'), /late <= Math\.max\(ON_TIME_MS, lateHours \* 3600_000\)/);
  assert.doesNotMatch(read('web/automation.js'), /lateHours'|'lateHours|key: 'lateHours'/, 'the page has no field for it');
  const w = WORK();
  assert.doesNotMatch(w, /at most "how late" hours late/);
  assert.match(w, /A slot missed while the computer was off runs once when it is at most 2 hours late \(only the newest missed slot counts\), else it is recorded as missed\. The 2 hours are `schedules\.lateHours` in the settings \(0 to 48, through `POST \/api\/automation\/settings`\); Work → Schedules has no field for it and says the hours in its foot\./);
});
