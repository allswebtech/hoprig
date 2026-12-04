// What docs/WORK.md says about the Work page (schedules, Today), held to the code that does it. Each claim reads the
// page and the code as text, so nothing of the product runs here: when the code changes, the sentence has to change
// with it, and a sentence changed alone fails too.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const flat = (s) => s.replace(/\s+/g, ' ');
const WORK = () => flat(read('docs/WORK.md'));

test('WORKREST-4 docs: a schedule\'s run whose step needed an OK is Stopped, not Done', () => {
  assert.match(read('src/work/alone.mjs'), /if \(ownRun && end\.state === 'done' && end\.refused\.length\) Object\.assign\(end, \{ state: 'stopped', refusedStop: true \}\)/);
  assert.match(read('web/workdo.js'), /stopped: 'Stopped'/);
  assert.match(WORK(), /A schedule's own run whose step was refused ends as \*\*Stopped\*\*, not Done/);
  assert.match(read('src/work/alone.mjs'), /const ownRun = !!\(j\.schedule && !j\.raw && j\.by === 'schedule'\)/);
  assert.match(WORK(), /A task's run with a refused step goes to review as before/);
  assert.match(read('web/workdo.js'), /export const STOPPED_ASKED = 'Stopped: a step needed your OK';/);
  assert.match(WORK(), /not Done \(its badge: "Stopped: a step needed your OK"\)/);
});

test('WORKREST-4 docs: its result says where to allow such a step', () => {
  assert.match(read('src/work/alone.mjs'), /To allow such a step, change "What it may do without asking" on the schedule \(Work → Schedules\)/);
  assert.match(WORK(), /its result says where to allow it: "To allow such a step, change "What it may do without asking" on the schedule \(Work → Schedules\)"/);
});

test('WORKREST-4 docs: Today names such a run under Needs you', () => {
  assert.match(read('web/work.js'), /`Stopped: "\$\{u\.scheduleLabel \|\| u\.title\}" needed your OK \(\$\{u\.asks\}\)`/);
  assert.match(WORK(), /Today names it under \*\*Needs you\*\*: "Stopped: "<schedule>" needed your OK \(Bash\)", a way to Schedules/);
});

test('WORKREST-8 docs: a missed slot shows as Missed on its row and on Today', () => {
  assert.match(read('web/automation.js'), /return `Missed \$\{nextRunText\(ms, now, timeZone\)\}: the computer was off for more than \$\{lateHours\} hour/);
  assert.match(read('web/work.js'), /`Missed: "\$\{s\.label \|\| scheduleSentence/);
  assert.match(read('web/work.js'), /now - s\.missedAt < 24 \* 3600_000/);
  const w = WORK();
  assert.match(w, /A missed slot shows as Missed: its row says "Missed today 15:30: the computer was off for more than 2 hours", and for 24 hours Today names it under \*\*Needs you\*\* \("Missed: "<schedule>" did not run today 15:30"\)/);
  assert.match(w, /"last ran" names only a slot that ran/);
});

test('WORKREST-12 docs: Needs you shows at most five rows, then one line to Tasks', () => {
  assert.match(read('web/work.js'), /export const NEEDS_MAX = 5;/);
  assert.match(read('web/work.js'), /'All of them are in Tasks\.'/);
  assert.match(WORK(), /Needs you shows at most five rows, the most pressing first; the rest are one line \("and 19 more: overdue or due this week"\) that opens Tasks, where every task still is/);
});

test('WORKREST-1 docs: on a phone Work shows four tabs and More, which opens Activity, Go live and Team', () => {
  assert.match(read('web/work.js'), /const FAR = \['activity', 'golive', 'team'\];/);
  assert.match(read('web/work.js'), /title: 'More parts of Work'/);
  assert.match(WORK(), /On a phone the tabs are Today, Tasks, Plans, Schedules and \*\*More\*\*, which opens Activity, Go live and Team; More then bears the name of the open one/);
});

test('WORKREST-10 docs: Turn her on on the goal sheet opens her switches at the first step still to be set', () => {
  assert.match(read('web/mission.js'), /label: 'Turn her on', onclick: \(\) => \{\n\s+close\(null\);\n\s+if \(turnOn\) turnOn\(step\);/);
  assert.match(WORK(), /while she is off, its \*\*Turn her on\*\* opens her switches at the first step still to be set/);
});
