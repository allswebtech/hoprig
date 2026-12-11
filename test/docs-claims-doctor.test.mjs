// docs/DOCTOR.md (Doctor and updates), held to the code it describes: the doctor's flags and when it only looks, the
// three groups of fixes, what TRouteAI counts as used, the update's order, its quiet moments and its 24-hour wait.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const flat = (s) => s.replace(/\s+/g, ' ');
const doc = flat(read('docs/DOCTOR.md'));

test('DOCTOR: the doctor flags are the program\'s, and it only looks without a terminal, with --check or --json', async () => {
  const { DOCTOR_USAGE, parseDoctorArgs } = await import('../src/setup/doctor.mjs');
  for (const flag of ['--check', '--fix', '--yes', '--all', '--json', '--offline']) {
    assert.ok(DOCTOR_USAGE.includes(flag), flag);
    assert.ok(doc.includes(`hoprig doctor ${flag}`) || doc.includes(`--fix ${flag}`), `the page names ${flag}`);
  }
  assert.deepEqual(parseDoctorArgs(['--fix', '--yes']).yes, true, '--yes alone: yes to every fix that needs one');
  assert.deepEqual(parseDoctorArgs(['--fix', '--yes', 'pty', 'service-start']).yes, ['pty', 'service-start']);
  assert.equal(parseDoctorArgs(['--check', '--fix']), null, '--check only looks');
  assert.match(read('src/setup/doctor.mjs'), /const readOnly = o\.json \|\| o\.check \|\| \(!tty && !o\.fix\);/);
  assert.ok(doc.includes('Without a terminal, or with `--check` or `--json`, it only looks and changes nothing.'));
  assert.ok(doc.includes('In a terminal, `hoprig doctor` fixes the first group, asks once about the second, shows the third, and then looks again.'));
  assert.match(read('src/setup/doctor.mjs'), /const again = await look\(/, 'it looks again');
  assert.match(read('src/setup/doctor.mjs'), /const a = await ask\(`\$\{question\} \[Y\/n\] `\);/);
  assert.match(read('src/setup/doctor.mjs'), /if \(a === '' \|\| \/\^y\(es\)\?\$\/i\.test\(a\)\) return true;/, 'Enter is yes');
  const { exitCodeFor } = await import('../src/setup/checks.mjs');
  assert.equal(exitCodeFor([{ status: 'warn' }]), 0);
  assert.equal(exitCodeFor([{ status: 'fail' }]), 1);
  assert.ok(doc.includes('Its exit code is 1 while a check fails (`✗`), else 0.'));
});

test('DOCTOR: the three groups, and a restarting fix waits for a quiet moment and never runs inside the dashboard', async () => {
  const { fixPlan } = await import('../src/setup/fixes.mjs');
  assert.deepEqual(Object.keys(fixPlan([])), ['self', 'ask', 'owner']);
  const fixes = read('src/setup/fixes.mjs');
  assert.match(fixes, /A fix that restarts the dashboard never runs inside the dashboard's own process tree \(its terminal, an App chat\)/);
  assert.match(fixes, /Waiting for a quiet moment: \$\{q\.why\}\. Ctrl\+C stops\./);
  assert.ok(doc.includes('A fix that restarts the dashboard waits for a quiet moment (in a terminal, Ctrl+C stops the wait), and it never runs from inside the dashboard, such as its terminal or an App chat.'));
  assert.ok(doc.includes('What Claude Code\'s own `claude doctor` finds is shown, not fixed: open Claude Code and type `/doctor`.'));
  assert.match(read('src/setup/claudedoctor.mjs'), /Hoprig only reads\s+\/\/ and shows: Claude Code's own \/doctor fixes its installation/);
});

test('DOCTOR: TRouteAI is a part of the first line only when this computer uses it', async () => {
  const { productLine } = await import('../src/setup/doctor.mjs');
  const { SHIPPED_GATEWAY, RECENT_MS } = await import('../src/setup/uses.mjs');
  assert.equal(SHIPPED_GATEWAY, 'trouteai');
  assert.deepEqual(productLine([], { claude: true }).map((p) => p.id), ['hoprig', 'claude']);
  assert.deepEqual(productLine([], { trouteai: 'here', claude: true }).map((p) => p.id), ['hoprig', 'trouteai', 'claude']);
  assert.equal(RECENT_MS, 30 * 24 * 3600_000);
  const uses = read('src/setup/uses.mjs');
  for (const part of ['own.some(byProvider)', 'facts.shared(g.id, cfg)', 'recent(facts.startedAt(g.id))', "'remote'"]) assert.ok(uses.includes(part), part);
  assert.ok(doc.includes('TRouteAI is there only when this computer uses it: a provider here goes through it, other computers use it through this one, it ran here in the last 30 days, or a provider here uses the one on another computer (then that computer is named).'));
});

test('DOCTOR: a line about the computer itself marks no product of the first line; a line of Hoprig does', async () => {
  const { productLine } = await import('../src/setup/doctor.mjs');
  const { withRepairs } = await import('../src/setup/fixes.mjs');
  const app = { id: 'app', group: 'This computer', label: 'hoprig', status: 'ok', detail: '0.4.28', version: '0.4.28' };
  // The real look of 11 Dec 2026: Hoprig up to date, an operating system update waiting, a restart pending.
  const os = { id: 'os', group: 'This computer', label: 'Operating system', status: 'warn', detail: 'Ubuntu 26.04.1 LTS · 9 updates waiting · a restart is pending', fix: 'sudo apt update && sudo apt upgrade' };
  const computer = ['disk-0', 'memory', 'swap', 'pressure', 'clock'].map((id) => ({ id, group: 'This computer', label: id, status: 'warn', detail: 'x' }));
  const hoprig = (list) => productLine(withRepairs(list), { claude: false })[0];
  assert.deepEqual(hoprig([app, os, ...computer]), { id: 'hoprig', name: 'Hoprig', version: '0.4.28', status: 'ok' }, 'Hoprig 0.4.28 ✓');
  const router = { id: 'router', group: 'Claude Code and providers', label: 'Router', status: 'warn', detail: '0.4.27, pid 1 (this Hoprig is 0.4.28; an older router is replaced at the next session when idle)' };
  assert.equal(hoprig([app, os, router]).status, 'warn', 'an older router is Hoprig\'s own: its mark');
  assert.ok(doc.includes('A line about the computer itself (its operating system, disk, memory, swap or clock) marks none of them.'));
});

test('DOCTOR: the update goes in the plan\'s order, waits for quiet moments, and a new Hoprig or TRouteAI waits 24 hours', async () => {
  const { ORDER } = await import('../src/automation/updater.mjs');
  assert.deepEqual([...ORDER], ['trouteai', 'hoprig', 'cloudflared', 'claude', 'opencode', 'codex']);
  assert.ok(doc.includes('The order is TRouteAI (when used), Hoprig, the link helper (when used), Claude Code (only when Hoprig is its updater), OpenCode and Codex.'));
  // A step that fails or waits no longer holds the others (11 Dec 2026); only a stop asked for ends the plan.
  assert.match(flat(read('src/automation/updater.mjs').replace(/\n\s*\/\/ /g, ' ')), /No step depends on another one's outcome, so a step that fails, waits or may not go is said and the plan goes on with the next/);
  assert.ok(doc.includes('No step depends on another one, so a step that fails or has to wait does not hold the others: the rest goes on. An update that was put back is not tried again by itself: Automatic leaves out exactly that version, a newer one goes by itself, and Update now (or Update on Health) tries it again.'));
  assert.ok(flat(read('docs/INSTALL.md')).includes('a step that fails or waits does not hold the others, and a version that was put back is not tried again by itself (Update now tries it)'));
  for (const f of ['docs/DOCTOR.md', 'docs/INSTALL.md']) assert.doesNotMatch(flat(read(f)), /a step that fails stops the rest/, f);
  assert.match(read('src/setup/selfupdate.mjs'), /--now {6}do not wait for quiet moments; asks once first when that cuts working turns \(only in a terminal\)/);
  const { NEW_WAIT_MS, WAITS_FOR_NEW } = await import('../src/automation/updates.mjs');
  assert.equal(NEW_WAIT_MS, 24 * 3600_000);
  assert.deepEqual([...WAITS_FOR_NEW], ['hoprig', 'trouteai', 'claude']);
  assert.ok(doc.includes('Hoprig, TRouteAI and Claude Code (when Hoprig is its updater) wait until a version newer than the installed one has been known on this computer for 24 hours; then the newest version known at that moment is installed, also when a still newer one came out in those 24 hours. An update you start does not wait for that.'));
  assert.ok(flat(read('docs/INSTALL.md')).includes('Hoprig, TRouteAI and Claude Code (when Hoprig installs it) wait until a version newer than the installed one has been known on this computer for 24 hours, and then the newest version known at that moment is installed.'));
  assert.match(read('src/setup/cli.mjs'), /update \[item\] \[--now\] \[--check\] \[--last\]/);
});

test('DOCTOR: /hoprig doctor and /hoprig update are entries of the hoprig skill; the install docs point here', () => {
  const skill = read('templates/skills/hoprig/SKILL.md');
  assert.match(skill, /## `\/hoprig doctor` and `\/hoprig update`/);
  assert.ok(doc.includes('With the `hoprig` skill installed (`hoprig skills add hoprig --user`), type `/hoprig doctor` or `/hoprig update`.'));
  assert.ok(flat(read('docs/INSTALL.md')).includes('in a terminal it also fixes what is safe and asks once for the rest, and with `--check` it only looks ([Doctor and updates](DOCTOR.md))'));
  assert.doesNotMatch(flat(read('docs/INSTALL.md')), /for everything, and changes nothing/, 'the old sentence is gone');
});

test('Tia\'s skill coding-tools-and-updates names TRouteAI as an item and the order of "all" as the plan has it', async () => {
  const { ORDER } = await import('../src/automation/updater.mjs');
  const { SHIPPED } = await import('../src/addons/gateways.mjs');
  const skill = flat(read('skills/coding-tools-and-updates/SKILL.md'));
  assert.equal(ORDER[0], SHIPPED.find((g) => g.own).id);
  assert.ok(skill.includes(`"${ORDER[0]}" where the computer uses TRouteAI`));
  const names = { trouteai: 'TRouteAI', hoprig: 'Hoprig', cloudflared: 'the link helper', claude: 'Claude Code only when Hoprig is its updater', opencode: 'OpenCode', codex: 'Codex' };
  assert.ok(skill.includes(`"all" goes in this order: ${ORDER.map((id) => names[id]).join(', ')})`), skill);
  const log = flat(read('site/content/changelog.md'));
  assert.ok(log.includes('- **Tia knows TRouteAI as an update item,** and that updating everything goes in the order TRouteAI, Hoprig, the link helper, Claude Code (only when Hoprig is its updater), OpenCode, Codex.'));
});

test('DOCTOR: Health opens with one card, at most three rows, Fix and Update, and three folds', () => {
  // Read as text: the page module needs a browser (test/web/health-top.test.mjs runs it in a stand-in DOM).
  const web = read('web/health.js');
  for (const words of [
    'export const TOP_ROWS = 3;',
    "return self ? `${self} to fix` : 'Everything works';",
    "ask ? `${ask} need${ask === 1 ? 's' : ''} your yes` : null, owner ? `${owner} only you can do` : null",
    'fix: !!(self.length + ask.length),',
    "label: 'Fix'", "label: 'Update'",
    "fixBtn.classList.toggle('hidden', !t.fix);", "updBtn.classList.toggle('hidden', !line);",
    "fold('health-all', `All checks (${list.length})`", "fold('health-gateways', 'Gateways'", "fold('health-load', 'Load, memory and disks'",
    "if (!p || !Array.isArray(p.self) || !Array.isArray(p.ask) || !Array.isArray(p.owner)) return null;",
  ]) assert.ok(web.includes(words), words);
  assert.ok(doc.includes('**Computers → this computer → Health** opens with one card.'));
  assert.ok(doc.includes('Below the card are three folds: **All checks**, the same checks as `hoprig doctor --check --all` at that moment, each problem with its own Fix or the line to type; **Gateways**, only on a computer that uses a gateway of its own; and **Load, memory and disks**.'));
  assert.ok(!web.includes('gw.open = true'), 'the Gateways fold is never opened by the page');
});

// TRouteAI 1.1.12 and 1.1.13 report no request in flight on their ready route: there only sessions here are counted.
test('DOCTOR: TRouteAI waits for the sessions here that use it, and for its requests only where its ready route counts them', async () => {
  const { gatewayQuiet } = await import('../src/addons/gatewayupdate.mjs');
  const { gatewayItem } = await import('../src/automation/updateitems.mjs');
  const a = { id: 'trouteai', title: 'TRouteAI', gateway: { port: () => 1 }, answering: async () => ({ up: true }) };
  const ask = (body) => gatewayQuiet('trouteai', { find: () => a, ready: async () => ({ status: 200, body }), sessions: async () => [] });
  assert.deepEqual(await ask({ ready: true, reason: 'ok' }), { quiet: true, why: 'no session that uses it is working' }, 'no count: only the sessions here');
  assert.deepEqual(await ask({ ready: true, inFlight: 1, idleMs: 0 }), { quiet: false, why: 'TRouteAI is answering 1 request' });
  assert.ok(doc.includes('TRouteAI is switched in when no session here that uses it is working (from TRouteAI 1.2.0 also when no request runs through it).'));
  assert.ok(gatewayItem({ def: { id: 'trouteai', title: 'TRouteAI' } }).whenRunning.includes('when no session here that uses it is working (from its version 1.2.0 also when no request runs through it)'));
  // After a day of waiting only the sessions here and the requests of other computers through this dashboard count
  // (anyone who reaches it can keep its own count up), and the docs say what the stop then does to a request of
  // elsewhere: TRouteAI's own drain of 7 s (its SHUTDOWN_TIMEOUT_MS).
  const { QUIET_WAIT_MAX_MS } = await import('../src/automation/updater.mjs');
  const { QUIET_IDLE_MS } = await import('../src/addons/gatewayupdate.mjs');
  assert.equal(QUIET_WAIT_MAX_MS, 24 * 3600_000);
  assert.equal(QUIET_IDLE_MS, 20_000);
  assert.ok(gatewayItem({ def: { id: 'trouteai', title: 'TRouteAI' } }).whenRunning.includes('An automatic update that has waited a day for that goes when no session here is working through it and no other computer uses it through this dashboard.'));
  assert.ok(doc.includes('So an automatic update of TRouteAI that has waited a day for its quiet moment goes when no session here is working through it and no other computer has used it through this dashboard for 20 seconds, and **Home → Needs you** says how long it waited and why.'));
  assert.ok(doc.includes('one that TRouteAI is still answering when the stop begins gets up to 7 seconds to finish, and a longer answer is cut: an answer to a caller that reaches TRouteAI by its own address (not through Hoprig), or one to another computer through this dashboard that still runs after the 30 seconds the update waits for those.'));
  assert.equal((await import('../src/addons/gatewaystage.mjs')).DRAIN_MS, 30_000);
  const late = (relayed) => gatewayQuiet('trouteai', { find: () => a, ready: async () => assert.fail('the ready route is not asked'), sessions: async () => [], counts: false, relayed: () => relayed });
  assert.deepEqual(await late({ inFlight: 0, idleMs: Infinity }), { quiet: true, why: 'no session that uses it is working' });
  assert.deepEqual(await late({ inFlight: 0, idleMs: QUIET_IDLE_MS - 1000 }), { quiet: false, why: 'TRouteAI answered a request of another computer 19 s ago' });
  // Counted by the forward itself, by the gateway's port: the share, the hub's relay and any other way through the
  // dashboard (test/gateway/share.test.mjs and test/hubprov/relay.test.mjs show both ways).
  assert.match(read('src/gateway/forward.mjs'), /if \(local\) \{\s*const end = flight\(target\.port\);/, 'the forward counts every exchange with a gateway here');
  assert.match(read('src/addons/gatewayupdate.mjs'), /const rel = relayed\(Number\(a\.gateway\.port\(\)\), now\(\)\);/, 'the quiet look reads that count by its port');
  assert.doesNotMatch(read('src/automation/updateitems.mjs'), /when no request runs through it and no session/);
  // The second look comes after the install, before the copy of the database and the stop.
  assert.ok(doc.includes('TRouteAI and Hoprig look once more after their install, since it can take minutes: TRouteAI before the copy of its database and its stop, Hoprig before its restart.'));
  const stage = read('src/addons/gatewaystage.mjs');
  const at = (s) => { const i = stage.indexOf(s); assert.ok(i > 0, s); return i; };
  assert.ok(at('const why = quiet ? await quiet() : null;') < at('const s = await snapshot(db, snapshotFile(id));') && at('const s = await snapshot(db, snapshotFile(id));') < at('const mark = updateBegin(id'));
  // The last look at the sessions here comes after the drain, right before the stop (test/addons/gatewaystage-drain.test.mjs).
  assert.ok(doc.includes('TRouteAI looks at the sessions here a last time right before its stop: when one that uses it is working, nothing is changed and the step waits.'));
  assert.ok(at('inFlight(ctx.port()) > 0 && Date.now() < until') < at('const late = was && quiet ? await quiet({ last: true }) : null;') && at('const late = was && quiet ? await quiet({ last: true }) : null;') < at('const s = await ctx.stop();'));
  for (const f of ['docs/DOCTOR.md', 'src/addons/gatewayupdate.mjs', 'src/automation/updateitems.mjs', 'src/automation/updater.mjs']) assert.doesNotMatch(flat(read(f)), /just before (the|its|their) stop/, f);
  // Health's Fix sheet: the fixes of a thing that is stopped or broken already run at once (when: 'now').
  const { repairOf } = await import('../src/setup/fixes.mjs');
  assert.equal(repairOf({ id: 'service', status: 'fail', detail: 'installed but not running', fix: '' }).when, 'now');
  assert.ok(read('web/health.js').includes('A fix that restarts something running waits until no work uses it; one for something that is stopped or broken already is done at once.'));
});

test('DOCTOR: the dashboard\'s own look makes the by-itself fixes; two failures in a row stop them until a start; a switch turns them off', async () => {
  const { FIRST_LOOK_MS, GIVE_UP_AFTER, LOOK_EVERY_MS } = await import('../src/server/doctorroutes.mjs');
  const { fixesOn, readUpdateSettings } = await import('../src/automation/updates.mjs');
  assert.equal(FIRST_LOOK_MS, 2 * 60_000);
  assert.equal(LOOK_EVERY_MS, 6 * 3600_000);
  assert.equal(GIVE_UP_AFTER, 2);
  assert.equal(fixesOn(readUpdateSettings({})), true, 'on unless turned off');
  const routes = read('src/server/doctorroutes.mjs');
  // No yes: an asks-once fix is never run by itself; no wait: a quiet fix is left for the next look.
  assert.ok(routes.includes('(opts.runFixes || runFixes)(go, { yes: false, results, ops: dashboardOps({ ...sys, tmux }, held), sys, wait: false });'));
  assert.ok(read('web/updates.js').includes("toggle('Fix by itself at quiet moments'"));
  assert.ok(doc.includes('The dashboard also looks by itself, 2 minutes after it starts and then every 6 hours, and then makes the fixes of the first group'));
  assert.ok(doc.includes('It never starts or restarts its own background service by itself, since that ends a dashboard started in a terminal: **Fix** on Health and `hoprig doctor` do that.'));
  assert.ok(routes.includes("const NOT_BY_ITSELF = new Set(['service-start', 'dashboard-restart']);"));
  assert.ok(doc.includes('A fix that fails twice in a row is not tried again until the dashboard starts again, and Needs you shows it with what it said.'));
  assert.ok(doc.includes('The switch **Fix by itself at quiet moments** in **Settings → Version and updates** turns this off.'));
});
