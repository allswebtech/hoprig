// The door between Tia's tools and the dashboard's routes (src/assistant/door.mjs): only the routes her tools use,
// never the owner's own, no value from the model can move a request to another route, and nothing but the door
// calls ctx.dispatch.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { AuditLog } from '../../src/assistant/audit.mjs';
import { CardStore } from '../../src/assistant/cards.mjs';
import { createAssistantCore } from '../../src/assistant/core.mjs';
import { ALLOW, NEVER, checkRoute, gatedDispatch } from '../../src/assistant/door.mjs';
import { runConfirmed } from '../../src/assistant/confirmed.mjs';
import { JobStore } from '../../src/assistant/jobs.mjs';
import { createOps } from '../../src/assistant/ops.mjs';
import { Skills } from '../../src/assistant/skills.mjs';
import { tokenMayReach } from '../../src/machines/index.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const refused = (fn, why) => assert.throws(fn, (e) => e.status === 403 && e.code === 'tia-route', why);

/** A ctx whose dispatch records what reached it and answers like a friendly dashboard. */
function stubCtx(answer = () => ({})) {
  const seen = [];
  const ctx = {
    seen,
    config: () => ({ server: { roots: ['/home/owner/projects'] }, sessionDefaults: { permissionMode: 'default' }, assistant: { enabled: true, level: 'work' }, operator: { acts: true } }),
    poke() {},
    notify: async () => ({ sent: false }),
    async dispatch(method, url, body) {
      const u = new URL(url, 'http://x');
      seen.push({ method, path: u.pathname, url, body });
      return { status: 200, json: answer(method, u.pathname, body) };
    },
  };
  return ctx;
}

// The owner's own routes (L3 and "owner only"), with the method the page uses.
const OWNERS_ONLY = [
  ['POST', '/api/settings/password'], ['POST', '/api/login'], ['POST', '/api/login/link'], ['POST', '/api/login/links'], ['GET', '/api/login/links/abcdef123456'],
  ['POST', '/api/logout'], ['GET', '/api/me'],
  ['GET', '/api/tokens'], ['POST', '/api/tokens/abcdef123456/revoke'], ['POST', '/api/tokens/self/revoke'],
  ['POST', '/api/pair/code'], ['POST', '/api/pair/claim'], ['GET', '/api/joins'], ['POST', '/api/joins/x/leave'], ['POST', '/api/links/code'],
  ['POST', '/api/machines/url'], ['POST', '/api/machines/box2/remove'], ['POST', '/api/machines/install'], ['POST', '/api/machines/box2/test'],
  ['POST', '/api/profiles/add'], ['POST', '/api/profiles/sub/delete'], ['POST', '/api/profiles/sub/available'], ['GET', '/api/accounts'], ['POST', '/api/accounts/api'],
  // Claude Code's own sign-in: who is signed in, signing in (also as another account) and out are the owner's
  ['GET', '/api/accounts/claude-login/account'], ['POST', '/api/accounts/claude-login/start'], ['POST', '/api/accounts/claude-login/logout'], ['POST', '/api/accounts/claude-login/code'],
  ['POST', '/api/workspace/git/terminal'], ['POST', '/api/workspace/git/identity'], ['POST', '/api/workspace/git/signin'], ['POST', '/api/workspace/git/brain'], ['POST', '/api/addons/trouteai/setup'], ['POST', '/api/notify/test'], ['POST', '/api/onboarding/run'], ['POST', '/api/pcsetup/recipe'],
  ['GET', '/api/assistant'], ['POST', '/api/assistant/settings'], ['POST', '/api/assistant/client-token'], ['POST', '/api/assistant/cards/c_000000000000/confirm'],
  ['POST', '/api/assistant/chat'], ['POST', '/api/assistant/call'], ['GET', '/ws/term'],
];

test('the never-list: every owner-only route is refused at the door, here and on another computer, before any dispatch', () => {
  for (const [method, p] of OWNERS_ONLY) {
    refused(() => checkRoute(method, p, {}, stubCtx()));
    refused(() => checkRoute(method, `/m/box2${p}`, {}, stubCtx()));
    assert.ok(!ALLOW.some((e) => e.method === method && e.re.test(p)), `${method} ${p} must not be in ALLOW`);
  }
  for (const re of NEVER) assert.ok(!ALLOW.some((e) => re.test(e.path.replace(/\[\^\/\]\+/g, 'x').replace(/\((.+?)\|.*\)/, '$1'))), `${re} overlaps ALLOW`);
  const ctx = stubCtx();
  for (const [method, p] of OWNERS_ONLY) assert.throws(() => gatedDispatch(ctx, method, p, {}), /owner's own step|not a route Tia's tools use/);
  assert.equal(ctx.seen.length, 0, 'nothing reached dispatch');
});

test('dot segments, encoded dots, a foreign origin and odd computers cannot reach another route', () => {
  for (const url of [
    '/api/state/../settings/password', '/api/sessions/x/../../settings/password', '/api/sessions/x/%2e%2e/%2e%2e/settings/password',
    '/api/brain/../tokens', '//evil.example/api/state', 'http://evil.example/api/state', '/m/../api/settings/password', '/m/Box2/api/state',
    '/m/box2/../../api/logout', '/m/box2/api/../settings/password', '/api/state%2f..%2f..%2fsettings%2fpassword',
  ]) refused(() => checkRoute(url.includes('state') && !url.includes('password') ? 'GET' : 'POST', url, {}, stubCtx()));
  refused(() => checkRoute('DELETE', '/api/state', {}, stubCtx()));
  assert.equal(checkRoute('GET', '/m/box2/api/state', undefined, stubCtx()).computer, 'box2');
});

test('settings bodies carry only her keys; the permission mode of new sessions only unchanged', () => {
  const ctx = stubCtx();
  for (const body of [
    { server: { trustProxy: true } }, { server: { allowedOrigins: ['https://evil.example'] } }, { server: { notify: { url: 'https://x' } } },
    { server: { passwordHash: 'x' } }, { server: { host: '0.0.0.0' } }, { network: {} }, { sessionDefaults: { permissionMode: 'bypassPermissions' } }, null,
  ]) refused(() => checkRoute('POST', '/api/settings', body, ctx));
  assert.ok(checkRoute('POST', '/api/settings', { sessionDefaults: { model: 'sonnet', permissionMode: 'default' } }, ctx));
  assert.ok(checkRoute('POST', '/api/settings', { server: { uploadMaxMB: 50 }, autoSwitch: { enabled: true } }, ctx));
  refused(() => checkRoute('POST', '/api/automation/settings', { updates: { claude: 'auto' } }, ctx));
  refused(() => checkRoute('POST', '/api/automation/settings', { schedules: { list: [] } }, ctx));
  assert.ok(checkRoute('POST', '/api/automation/settings', { paused: true }, ctx));
  assert.ok(checkRoute('POST', '/api/automation/settings', { workspace: { push: true, everyHours: 6 } }, ctx));
  refused(() => checkRoute('POST', '/api/automation/settings', { workspace: { remote: 'x' } }, ctx));
});

// Each operation with an id from the model, the route it must reach, and its arguments with the id slot.
const SLOTS = [
  ['capture', 'GET', /^\/api\/sessions\/[^/]+\/history$/, (v) => ({ computer: 'this', session: v })],
  ['sendText', 'POST', /^\/api\/sessions\/[^/]+\/send$/, (v) => ({ computer: 'this', session: v, text: 'hi' })],
  ['pressKey', 'POST', /^\/api\/sessions\/[^/]+\/key$/, (v) => ({ computer: 'this', session: v, key: 'Enter' })],
  ['renameSession', 'POST', /^\/api\/sessions\/[^/]+\/rename$/, (v) => ({ computer: 'this', session: v, name: 'x' })],
  ['killSession', 'POST', /^\/api\/sessions\/[^/]+\/kill$/, (v) => ({ computer: 'this', session: v })],
  ['switchAccount', 'POST', /^\/api\/sessions\/[^/]+\/switch$/, (v) => ({ computer: 'this', session: v, profile: 'sub' })],
  ['queue', 'POST', /^\/api\/automation\/queue\/[^/]+$/, (v) => ({ computer: 'this', session: v, body: { op: 'clear' } })],
  ['renameComputer', 'POST', /^\/api\/machines\/[^/]+\/rename$/, (v) => ({ computer: v, label: 'x' })],
  ['addon', 'POST', /^\/api\/addons\/[^/]+\/start$/, (v) => ({ computer: 'this', id: v, action: 'start' })],
  ['browse', 'GET', /^\/api\/folders\/browse$/, (v) => ({ computer: 'this', path: v })],
  ['conversations', 'GET', /^\/api\/folders\/sessions$/, (v) => ({ computer: 'this', folder: v })],
  ['projectPreview', 'GET', /^\/api\/pcsetup\/project\/preview$/, (v) => ({ computer: 'this', name: v })],
  ['brainItem', 'GET', /^\/api\/brain\/item$/, (v) => ({ computer: 'this', id: v })],
  ['skillsFind', 'GET', /^\/api\/skillhub\/find$/, (v) => ({ computer: 'this', query: v })],
  ['skillsInstalled', 'GET', /^\/api\/skillhub$/, (v) => ({ computer: 'this', project: `/home/owner/projects/${v}` })],
  ['skillApprove', 'POST', /^\/api\/skillhub\/approve$/, (v) => ({ computer: 'this', id: v })],
  ['skillRemove', 'POST', /^\/api\/skillhub\/remove$/, (v) => ({ computer: 'this', name: v })],
  ['schedules', 'POST', /^\/api\/automation\/schedules$/, (v) => ({ computer: 'this', body: { op: 'delete', id: v } })],
  ['workspaceForget', 'POST', /^\/api\/workspace\/forget$/, (v) => ({ computer: 'this', name: v })],
  ['workspaceRestore', 'POST', /^\/api\/workspace\/restore$/, (v) => ({ computer: 'this', url: v, dryRun: true })],
  ['workspacePlaces', 'POST', /^\/api\/workspace\/settings$/, (v) => ({ computer: 'this', projects: `/home/owner/${v}` })],
  ['projectSync', 'POST', /^\/api\/pcsetup\/project\/sync$/, (v) => ({ computer: 'this', name: v })],
  ['setupFix', 'POST', /^\/api\/pcsetup\/fix$/, (v) => ({ computer: 'this', id: v })],
  ['startSession', 'POST', /^\/api\/sessions$/, (v) => ({ computer: 'this', folder: `/home/owner/projects/${v}`, profile: 'sub', mode: 'new' })],
];
const HOSTILE = ['a/../../settings', 'a%2f..%2f..%2fsettings', 'a?x=1', 'a#b', 'a\nb', '', 'x'.repeat(5000), '../../api/settings/password', '..', '%2e%2e'];

test('no value from the model changes the route: each reaches its own route or is refused at the door', async () => {
  for (const [op, method, route, args] of SLOTS) {
    for (const v of HOSTILE) {
      if (op === 'renameComputer' && v === '') continue; // no computer means this computer, by design (its own route)
      const ctx = stubCtx(() => ({ started: false }));
      const ops = createOps({ ctx, runShell: async () => ({}), jobWaitMs: 0 });
      let err = null;
      try {
        await ops[op](args(v));
      } catch (e) {
        err = e;
      }
      for (const s of ctx.seen) {
        assert.equal(s.method, method, `${op}(${JSON.stringify(v).slice(0, 30)})`);
        assert.match(s.path, route, `${op}(${JSON.stringify(v).slice(0, 30)}) reached ${s.path}`);
      }
      if (err) assert.ok(err.status === 403 && err.code === 'tia-route', `${op}(${JSON.stringify(v).slice(0, 30)}) threw ${err.message}`);
      else assert.ok(ctx.seen.length >= 1, `${op} dispatched nothing`);
    }
  }
});

test('through the tools: hostile values reach only the tool\'s own routes, or the tool refuses them', async () => {
  const ctx = stubCtx(() => ({}));
  const core = createAssistantCore({
    ops: createOps({ ctx, runShell: async () => ({}), jobWaitMs: 0 }), cards: new CardStore(), audit: new AuditLog({ file: null }), jobs: new JobStore({ dir: null }),
    skills: new Skills({ dirs: [{ dir: '/nonexistent', source: 'owner' }] }),
  });
  // What any call may read for its checks (the level, the session, the providers), besides the tool's own routes.
  const COMMON = [/^\/api\/state$/, /^\/api\/settings$/, /^\/api\/machines\/sessions$/];
  const own = (tool) => ALLOW.filter((e) => e.tool.split(/,\s*/).some((t) => t.split(' ')[0] === tool)).map((e) => e.re);
  const calls = [
    (v) => ['read_session', { session: v }], (v) => ['send_to_session', { session: v, text: 'x' }], (v) => ['stop_session', { session: v }],
    (v) => ['read_brain', { item: v }], (v) => ['manage_project', { action: 'sync', project: v }], (v) => ['manage_skills', { action: 'install', review: v }],
    (v) => ['manage_skills', { action: 'remove', skill: v }], (v) => ['manage_automation', { action: 'delete_schedule', schedule: v }],
    (v) => ['manage_computer', { action: 'setup_fix', check: v }], (v) => ['manage_computer', { action: 'rename', label: 'x', computer: v }],
    (v) => ['list_projects', { folder: v }], (v) => ['manage_skills', { action: 'review', spec: v }], (v) => ['manage_project', { action: 'new', name: v }],
    (v) => ['manage_skills', { action: 'find', query: v }], (v) => ['manage_project', { action: 'get', spec: v }], (v) => ['start_session', { folder: v }],
  ];
  for (const make of calls) {
    for (const v of HOSTILE) {
      const [tool, args] = make(v);
      const from = ctx.seen.length;
      const r = await core.call(tool, args, { conversation: 'door' });
      const label = `${tool} ${JSON.stringify(v).slice(0, 30)}`;
      for (const s of ctx.seen.slice(from)) assert.ok([...COMMON, ...own(tool)].some((re) => re.test(s.path)), `${label} reached ${s.method} ${s.path}`);
      if (r.isError) assert.match(r.text, /^Error: /, label);
    }
  }
});

test('every route her tools use is in the table, and nothing else', async () => {
  const ctx = stubCtx((m, p) => (/^\/api\/(pcsetup|workspace)\/job$/.test(p) ? { running: false, result: { ok: true } } : p === '/api/machines/ssh' ? { machine: { name: 'x' } } : { started: true }));
  const ops = createOps({ ctx, runShell: async () => ({}), jobWaitMs: 0 });
  const c = 'this';
  const runs = [
    ops.listSessions({}), ops.listSessions({ computer: 'box2' }), ops.capture({ computer: c, session: 's' }), ops.startSession({ computer: c, folder: '/p', profile: 'sub', mode: 'new' }),
    ops.sendText({ computer: c, session: 's', text: 't' }), ops.pressKey({ computer: c, session: 's', key: 'Enter' }), ops.renameSession({ computer: c, session: 's', name: 'n' }),
    ops.killSession({ computer: c, session: 's' }), ops.switchAccount({ computer: c, session: 's', profile: 'sub' }), ops.recentFolders({ computer: c }),
    ops.browse({ computer: c, path: '/p' }), ops.conversations({ computer: c, folder: '/p' }), ops.projects({ computer: c }), ops.projectPreview({ computer: c, name: 'n' }),
    ops.projectNew({ computer: c, name: 'n' }), ops.projectGet({ computer: c, spec: 'a/b' }), ops.projectAdd({ computer: c, name: 'n', repo: 'r' }),
    ops.projectSync({ computer: c, name: 'n' }), ops.projectInstall({ computer: c, dir: 'n' }), ops.workspace({ computer: c }), ops.workspaceSetup({ computer: c, dryRun: true }),
    ops.attention({ computer: c }), ops.rooms(), ops.brainIndex({ computer: c }), ops.brainItem({ computer: c, id: 'i' }), ops.accounts({ computer: c }), ops.setAutoSwitch({ computer: c, patch: { enabled: true } }),
    ops.computers(), ops.computerStatus({ computer: c }), ops.setupStatus({ computer: c }), ops.setupKits({ computer: c }), runConfirmed({ id: 'c_fix', tool: 'manage_computer', input: { action: 'setup_fix', check: 'i' } }, () => ops.setupFix({ computer: c, id: 'i', confirm: 'box2' })),
    runConfirmed({ id: 'c_inst', tool: 'manage_computer', input: { action: 'addon', addon: 'a', addon_action: 'install' } }, () => ops.addon({ computer: c, id: 'a', action: 'install', confirm: 'box2' })),
    ops.setUp({ computer: c, kits: ['k'] }), ops.updateClaude({ computer: c }), ops.killProcess({ computer: c, pid: 9 }), ops.power({ computer: c, action: 'reboot' }),
    ops.renameComputer({ computer: c, label: 'l' }), ops.renameComputer({ computer: 'box2', label: 'l' }), ops.addons({ computer: c }),
    runConfirmed({ id: 'c_stop', tool: 'manage_computer', input: { action: 'addon', addon: 'a', addon_action: 'stop' } }, () => ops.addon({ computer: c, id: 'a', action: 'stop' })), ops.publicLink({ computer: c }), ops.setPublicLink({ computer: c, on: false }), ops.automation({ computer: c }), ops.automationSettings({ computer: c, patch: { paused: true } }),
    ops.schedules({ computer: c, body: { op: 'delete', id: 'x' } }), ops.queue({ computer: c, session: 's', body: { op: 'clear' } }), ops.skillsInstalled({ computer: c }),
    ops.skillsSuggested({ computer: c }), ops.skillsFind({ computer: c, query: 'q' }), ops.skillReview({ computer: c, spec: 's' }), ops.skillUpdateReview({ computer: c, name: 'n' }),
    ops.skillApprove({ computer: c, id: 'i' }), ops.skillRemove({ computer: c, name: 'n' }), ops.skillsCheck({ computer: c }), ops.skillCancel({ computer: c, id: 'a'.repeat(24) }), ops.skillUndo({ computer: c, name: 'n' }),
    ops.fieldTwice({ computer: c }), ops.fieldTwiceAct({ computer: c, line: 'get:git-auth', act: 'dismiss' }), ops.fieldTwiceAct({ computer: c, line: 'get:git-auth', act: 'draft' }), ops.skillsLearned({ computer: c }), ops.skillLearnedAct({ computer: c, id: 'a'.repeat(24), act: 'install' }), ops.skillLearnedAct({ computer: c, id: 'a'.repeat(24), act: 'discard' }), ops.skillLearnedAct({ computer: c, id: 'a'.repeat(24), act: 'undo' }), ops.projectsFolder({ computer: c, dir: '/p' }),
    ops.workingRules({ computer: c, add: true }), ops.skillsWeekly({ computer: c, weekly: true }), ops.settings({ computer: c }),
    ops.changeSettings({ computer: c, patch: { server: { uploadMaxMB: 5 } } }), ops.runCommand({ computer: c, command: 'true' }),
    ops.workspaceMap({ computer: c }), ops.workspaceMapWrite({ computer: c, dryRun: true }), ops.workspaceGit({ computer: c }),
    ops.workspaceRestore({ computer: c, url: 'https://git.example.com/o/b.git', dryRun: true }), ops.workspaceRestore({ computer: c, url: 'https://git.example.com/o/b.git' }),
    ops.workspaceSync({ computer: c, dryRun: true }), ops.workspaceSync({ computer: c, with: 'box2' }), ops.workspacePlaces({ computer: c, projects: '/p' }),
    ops.workspaceForget({ computer: c, name: 'blog' }),
    ops.workspaceWhoHas({ computer: c }), ops.workspaceFind({ computer: c, place: 'kits' }), ops.dropCheck({ computer: c, name: 'shop' }), ops.groupDryRun({ computer: c, dir: 'kits' }),
    ops.startChat({ computer: c, folder: '/p', profile: 'sub', text: 't' }), ops.sendToChat({ computer: c, id: '44444444-4444-4444-8444-444444444444', text: 't' }),
    ops.answerChat({ computer: c, id: '44444444-4444-4444-8444-444444444444', request: 'r', allow: true, always: false }), ops.stopChat({ computer: c, id: '44444444-4444-4444-8444-444444444444' }),
    ops.startChat({ computer: c, folder: '/p', profile: 'sub', tool: 'opencode' }), ops.startSession({ computer: c, folder: '/p', profile: 'sub', mode: 'new', tool: 'opencode' }),
    ops.codingTools({ computer: c }), ops.setCodingTool({ computer: c, id: 'opencode', on: true }), ops.updates({ computer: c }),
    ops.checkUpdates({ computer: c }), ops.runUpdate({ computer: c, id: 'claude' }), runConfirmed({ id: 'c_rs', tool: 'manage_computer', input: { action: 'restart_dashboard', computer: c } }, () => ops.restartDashboard({ computer: c })),
    ops.moveChat({ computer: c, id: '44444444-4444-4444-8444-444444444444', profile: 'sub2' }),
    ops.renameChat({ computer: c, id: '44444444-4444-4444-8444-444444444444', title: 'n' }), ops.closeChat({ computer: c, id: '44444444-4444-4444-8444-444444444444' }), ops.forkChat({ computer: c, id: '44444444-4444-4444-8444-444444444444' }),
    ops.chatToTerminal({ computer: c, id: '44444444-4444-4444-8444-444444444444' }), ops.chatFromSession({ computer: c, session: 's' }), ops.continueSession({ computer: c, session: 's' }),
    ops.work({ computer: c }), ops.workAdd({ computer: c, item: { title: 'Write the notes' } }), ops.workEdit({ computer: c, id: 'write-the-notes', at: 0, changes: { date: null } }),
    ops.workStatus({ computer: c, id: 'write-the-notes', at: 0, status: 'done' }), ops.workRemove({ computer: c, id: 'write-the-notes', at: 0 }),
    ops.workPlan({ computer: c, id: 'write-the-notes', at: 0, project: 'shop', folder: 'code/web' }),
    ops.workStart({ computer: c, id: 'write-the-notes', at: 0, choices: { brief: 'Write the notes.', project: 'shop', folder: '.', tool: 'claude', provider: 'sub' } }),
    ops.workAccept({ computer: c, id: 'write-the-notes', at: 0 }), ops.workPublish({ computer: c, run: '20261220-060000-0a0b0c0d' }), ops.workSendBack({ computer: c, id: 'write-the-notes', at: 0, text: 'Shorter.' }),
    ops.workRuns({ computer: c }), ops.workRuns({ computer: c, item: 'write-the-notes' }), ops.workProgress({ computer: c, since: '12h' }),
    ops.workMissions({ computer: c }), ops.workMission({ computer: c, id: 'm-20261118-abcdef' }), ops.workMissionStop({ computer: c, id: 'm-20261118-abcdef' }), ops.workFixIds({ computer: c }), ops.workTidyPlan({ computer: c }), ops.workTidy({ computer: c, hash: 'a'.repeat(32) }),
    ops.workMissionAdd({ computer: c, id: 'm-20261118-abcdef', task: 't' }), ops.workMissionTests({ computer: c, id: 'm-20261118-abcdef', task: 't' }),
    ops.workPlans({ computer: c }), ops.workPlanOne({ computer: c, id: 'launch-the-shop' }), ops.workTaskPlan({ computer: c, id: 'write-the-notes', at: 0, plan: 'launch-the-shop', milestone: 'ship', after: [] }),
    ops.route({ computer: c, method: 'POST', path: '/api/work/plans', body: { title: 'Launch', goal: 'Ship it' } }), ops.route({ computer: c, method: 'POST', path: '/api/work/plans/launch-the-shop', body: { seen: 'a'.repeat(16), title: 'Launch two' } }),
    ops.workGoal({ computer: c, goal: 'Make the shop load fast on a phone', project: 'shop', dryRun: true }), ops.workGoal({ computer: c, goal: 'Make the shop load fast on a phone', project: 'shop' }),
    // A provider's model and map and the gateway's combos (provideracts.mjs): each write on the card of that very act.
    ops.route({ computer: c, method: 'GET', path: '/api/providers/alpha/health' }),
    ...[[{ act: 'provider-set', item: 'alpha', value: { model: 'm' } }, 'POST', '/api/providers/alpha/set', { model: 'm', check: true }],
      [{ act: 'gateway-combo', item: 'gw', value: { name: 'n' } }, 'POST', '/api/gatewayhost/gw/combos/make', { confirm: 'box2', name: 'n' }],
      [{ act: 'gateway-combo', item: 'gw', value: { name: 'n', remove: true } }, 'GET', '/api/gatewayhost/gw/combos'],
      [{ act: 'gateway-combo', item: 'gw', value: { name: 'n', remove: true } }, 'POST', '/api/gatewayhost/gw/combos/x1/remove', { confirm: 'box2' }],
    ].map(([input, method, path, body]) => runConfirmed({ id: 'c_cfg', tool: 'hoprig_act', input }, () => ops.route({ computer: c, method, path, body }))),
  ];
  const results = await Promise.allSettled(runs);
  const errors = results.filter((x) => x.status === 'rejected').map((x) => x.reason.message);
  assert.deepEqual(errors, [], 'no route of hers is missing from the table');
  const used = new Set(ctx.seen.map((s) => `${s.method} ${s.path.replace(/^\/m\/[^/]+/, '')}`));
  const unused = ALLOW.filter((e) => ![...used].some((u) => u.startsWith(`${e.method} `) && e.re.test(u.slice(e.method.length + 1))));
  assert.deepEqual(unused.map((e) => `${e.method} ${e.path}`), [], 'every table entry is a route a tool uses');
});

test('only the door calls ctx.dispatch', () => {
  const callers = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if ((e.name.endsWith('.mjs') || e.name.endsWith('.js')) && /\.dispatch\(|\{[^}]*\bdispatch\b[^}]*\}\s*=/.test(fs.readFileSync(p, 'utf8'))) callers.push(path.relative(ROOT, p));
    }
  };
  walk(path.join(ROOT, 'src'));
  walk(path.join(ROOT, 'web'));
  assert.deepEqual(callers, [path.join('src', 'assistant', 'door.mjs')]);
});

test('the other computer decides too: its gate refuses a hub token on the owner-only routes it guards', () => {
  // A relayed request arrives with the hub's machine token and meets that computer's TOKEN_FORBIDDEN gate.
  for (const p of ['/api/settings/password', '/api/login', '/api/logout', '/api/tokens', '/api/pair/code', '/api/machines/x/remove', '/api/joins', '/api/links/code', '/api/accounts', '/api/assistant/settings', '/api/assistant/client-token', '/api/assistant/cards/c_1/confirm', '/api/machine/label']) {
    assert.equal(tokenMayReach(p), false, p);
  }
  // What a hub may call there (the same owner): the door here is what keeps these from Tia.
  for (const p of ['/api/profiles/add', '/api/notify/test', '/api/pcsetup/recipe', '/api/settings', '/api/assistant/run']) assert.equal(tokenMayReach(p), true, p);
});

test('typing into a session: only her text; never the owner\'s own typing (owner: true types into whatever runs there)', async () => {
  assert.equal(checkRoute('POST', '/api/sessions/s1/send', { text: 'run the tests' }, stubCtx()).tool, 'send_to_session');
  for (const p of ['/api/sessions/s1/send', '/m/box2/api/sessions/s1/send']) {
    for (const b of [{ text: 'x', owner: true }, { text: 'x', enter: false }]) refused(() => checkRoute('POST', p, b, stubCtx()));
  }
  // The dashboard refuses to type because the coding tool is not in front: her own plain sentence and a next step.
  const ctx = stubCtx();
  ctx.dispatch = async (method, url) => {
    const u = new URL(url, 'http://x');
    const sessions = [{ name: 's1', kind: 'claude', status: 'waiting', profile: { name: 'sub' }, cwd: '/home/owner/projects/x', created: 1_700_000_000_000 }];
    if (u.pathname === '/api/state') return { status: 200, json: { sessions } };
    if (u.pathname === '/api/machines/sessions') return { status: 200, json: { machines: [{ status: 'online', sessions }] } };
    if (u.pathname.endsWith('/send')) return { status: 409, json: { error: 'whatever the other computer says', code: 'not_in_front' } };
    return { status: 200, json: {} };
  };
  const core = createAssistantCore({
    ops: createOps({ ctx, runShell: async () => ({}), jobWaitMs: 0 }), cards: new CardStore(), audit: new AuditLog({ file: null }), jobs: new JobStore({ dir: null }),
    skills: new Skills({ dirs: [{ dir: '/nonexistent', source: 'owner' }] }),
  });
  core.jobs.markStarted('this', 's1', 1_700_000_000_000); // hers: a message into one of his is a card
  await core.call('list_sessions', {}, { conversation: 'door' }); // ids only from her own tool results
  const r = await core.call('send_to_session', { session: 's1', text: 'yes' }, { conversation: 'door' });
  assert.equal(r.isError, true, r.text);
  assert.match(r.text, /Nothing was typed into s1: its coding tool is not the program in front/);
  assert.match(r.text, /start_session/);
  assert.equal(r.text.includes('whatever the other computer says'), false, 'the sentence is hers, not the other computer\'s');
});

test('her keys: only the key, never the owner\'s own; refused or half-sent typing is said in her own words', async () => {
  assert.equal(checkRoute('POST', '/api/sessions/s1/key', { key: 'Enter' }, stubCtx()).tool, 'send_to_session (key)');
  for (const p of ['/api/sessions/s1/key', '/m/box2/api/sessions/s1/key']) {
    for (const b of [{ key: 'Enter', owner: true }, { key: '1', expect: 'Yes' }]) refused(() => checkRoute('POST', p, b, stubCtx()));
  }
  const ctx = stubCtx();
  let answer = null;
  ctx.dispatch = async (method, url) => {
    const u = new URL(url, 'http://x');
    const sessions = [{ name: 's1', kind: 'claude', status: 'waiting', profile: { name: 'sub' }, cwd: '/home/owner/projects/x', created: 1_700_000_000_000 }];
    if (u.pathname === '/api/state') return { status: 200, json: { sessions } };
    if (u.pathname === '/api/machines/sessions') return { status: 200, json: { machines: [{ status: 'online', sessions }] } };
    if (u.pathname.endsWith('/send') || u.pathname.endsWith('/key')) return answer;
    return { status: 200, json: {} };
  };
  const core = createAssistantCore({
    ops: createOps({ ctx, runShell: async () => ({}), jobWaitMs: 0 }), cards: new CardStore(), audit: new AuditLog({ file: null }), jobs: new JobStore({ dir: null }),
    skills: new Skills({ dirs: [{ dir: '/nonexistent', source: 'owner' }] }),
  });
  core.jobs.markStarted('this', 's1', 1_700_000_000_000);
  await core.call('list_sessions', {}, { conversation: 'keys' });
  answer = { status: 409, json: { error: 'whatever the other computer says', code: 'not_in_front' } };
  let r = await core.call('send_to_session', { session: 's1', key: 'Enter' }, { conversation: 'keys' });
  assert.equal(r.isError, true, r.text);
  assert.match(r.text, /Nothing was pressed in s1: its coding tool is not the program in front/);
  assert.equal(r.text.includes('whatever the other computer says'), false);
  answer = { status: 409, json: { error: 'whatever the other computer says', code: 'typed_not_sent' } };
  r = await core.call('send_to_session', { session: 's1', text: 'yes' }, { conversation: 'keys' });
  assert.equal(r.isError, true, r.text);
  assert.match(r.text, /The message was typed into s1 but not sent/);
  assert.match(r.text, /do not send the message again before you have looked/);
  assert.equal(r.text.includes('whatever the other computer says'), false);
});

test('setup and fix: Tia sends the kits or the check, never a password and never the terminal fallback', () => {
  assert.equal(checkRoute('POST', '/api/pcsetup/setup', { kits: ['basics'] }, stubCtx()).tool, 'manage_computer set_up');
  // The public link: only through its own route, with on/kind and nothing else; never its old add-on routes or its set-up.
  assert.match(checkRoute('POST', '/api/public-link', { on: false }, stubCtx()).tool, /^manage_computer public_link/);
  // On opens the computer to the internet: his own press, never through her door; nor adding a computer by SSH.
  assert.throws(() => checkRoute('POST', '/api/public-link', { on: true }, stubCtx()), /turning the public link on is the owner's own press/);
  assert.throws(() => checkRoute('POST', '/api/public-link', { on: true, kind: 'custom' }, stubCtx()), /"kind" is the owner's to send/);
  assert.throws(() => checkRoute('POST', '/api/public-link', { on: false, password: 'x' }, stubCtx()), /"password" is the owner's to send/);
  // Adding a computer is the owner's own step (pair): the acts file names it, so the door says so.
  assert.throws(() => checkRoute('POST', '/api/machines/ssh', { target: 'a@b' }, stubCtx()), /not a route Tia's tools use|owner's own step/);
  for (const p of ['/api/addons/public-link/start', '/api/addons/public-link/do/fixed-on', '/api/public-link/custom/sign-in', '/api/public-link/temporary/add-service']) {
    assert.throws(() => checkRoute('POST', p, {}, stubCtx()), `${p} is refused`);
  }
  assert.throws(() => checkRoute('POST', '/api/addons/trouteai/start', {}, stubCtx()), /owner's own/, 'a start is his card');
  assert.equal(runConfirmed({ id: 'c_fix', tool: 'manage_computer', input: { action: 'setup_fix', check: 'extras.tmux', computer: 'box2' } }, () => checkRoute('POST', '/m/box2/api/pcsetup/fix', { id: 'extras.tmux' }, stubCtx())).computer, 'box2');
  for (const [p, b] of [['/api/pcsetup/setup', { kits: ['basics'], password: 'x' }], ['/api/pcsetup/setup', { kits: ['basics'], terminal: true }], ['/api/pcsetup/fix', { id: 'x', password: 'x' }], ['/api/pcsetup/fix', 'x']]) {
    refused(() => checkRoute('POST', p, b, stubCtx()));
  }
});

test('an encoded spelling is read as the route reads it: the public link\'s old routes stay closed however they are spelled', () => {
  // A route decodes its ids (the add-on's, a session's): the door decodes each segment once, the same way, and judges
  // that. A segment that would still hold an encoded character after it (a doubly encoded one) is refused outright.
  for (const p of [
    '/api/addons/public-link/start', '/api/addons/public%2Dlink/start', '/api/addons/%70ublic-link/start', '/m/laptop/api/addons/public%2dlink/start',
    '/api/addons/public%252Dlink/start', '/api/addons/public%2dlink/do/fixed-on', '/api/addons/public-link%2fstart', '/api/addons/%E0%A4%A/start',
    '/api/updates/%73ettings', '/api/codetools/opencode/%73ignin', '/api/%61ssistant/settings', '/api/sessions/a%5cb/send', '/api/sessions/a%00b/send',
  ]) refused(() => checkRoute('POST', p, {}, stubCtx()));
  // What her tools send still passes, and an encoded character that is an ordinary one is read as that character.
  const startCard = { id: 'c_s', tool: 'manage_computer', input: { action: 'addon', addon: 'trouteai', addon_action: 'start' } };
  assert.equal(runConfirmed(startCard, () => checkRoute('POST', '/api/addons/trouteai/start', {}, stubCtx())).tool, 'manage_computer addon');
  assert.equal(runConfirmed(startCard, () => checkRoute('POST', '/api/addons/%74routeai/start', {}, stubCtx())).route, '/api/addons/trouteai/start');
  assert.equal(checkRoute('POST', '/api/sessions/my%20work/send', {}, stubCtx()).route, '/api/sessions/my work/send');
});

test('a chat she starts with "Lead model" on (Settings → Tia) passes her door with its ticks; a bad value does not', async () => {
  const ctx = stubCtx(() => ({ id: '44444444-4444-4444-8444-444444444444', sent: true }));
  const ops = createOps({ ctx, runShell: async () => ({}), jobWaitMs: 0 });
  // What src/assistant/chats.mjs sends when her switch is on, with and without ticks.
  await ops.startChat({ computer: 'this', folder: '/home/owner/projects/api', profile: 'sub', text: 'fix it', lead: true, others: ['alpha'] });
  await ops.startChat({ computer: 'this', folder: '/home/owner/projects/api', profile: 'sub', text: 'fix it', lead: true, others: [] });
  const sent = ctx.seen.filter((s) => s.path === '/api/chats').map((s) => s.body);
  assert.equal(sent.length, 2, 'both reached the route');
  assert.deepEqual([sent[0].lead, sent[0].others, sent[0].byTia, sent[0].defaults], [true, ['alpha'], true, true]);
  for (const bad of [{ lead: 'yes' }, { others: 'alpha' }, { others: ['../x'] }, { others: Array.from({ length: 11 }, (_, i) => `p${i}`) }]) {
    refused(() => checkRoute('POST', '/api/chats', { dir: '/home/owner/projects/api', profile: 'sub', defaults: true, byTia: true, ...bad }, ctx));
  }
});

test('a session default she changes carries Lead and its ticks along unchanged; she never changes them', () => {
  const cur = { model: 'sonnet', lead: true, others: ['alpha'] };
  const ctx = { ...stubCtx(), config: () => ({ sessionDefaults: cur }) };
  // What change_setting sends for effort: the whole set it read, with the one key changed.
  assert.ok(checkRoute('POST', '/api/settings', { sessionDefaults: { ...cur, effort: 'high' } }, ctx));
  refused(() => checkRoute('POST', '/api/settings', { sessionDefaults: { ...cur, lead: false } }, ctx));
  refused(() => checkRoute('POST', '/api/settings', { sessionDefaults: { ...cur, others: ['alpha', 'paid'] } }, ctx));
  refused(() => checkRoute('POST', '/api/settings', { sessionDefaults: { model: 'sonnet', lead: true } }, stubCtx()), 'not on where the owner has it off');
});

test('another computer\'s session defaults are checked against that computer\'s settings, not this one\'s', async () => {
  // This computer never set Lead; box2 has it on with a tick. change_setting read box2's set and changes the effort.
  const there = { model: 'sonnet', lead: true, others: ['alpha'], permissionMode: 'default' };
  const ctx = stubCtx((method, p) => (method === 'GET' && p === '/m/box2/api/settings' ? { sessionDefaults: there } : {}));
  ctx.config = () => ({ sessionDefaults: { model: 'sonnet' } });
  await gatedDispatch(ctx, 'POST', '/m/box2/api/settings', { sessionDefaults: { ...there, effort: 'high' } });
  const posted = ctx.seen.filter((s) => s.method === 'POST');
  assert.deepEqual(posted.map((s) => [s.path, s.body.sessionDefaults.effort]), [['/m/box2/api/settings', 'high']], 'her change reaches box2');
  // Changing box2's Lead or ticks, or copying this computer's onto it, is refused there as here.
  for (const changed of [{ ...there, lead: false }, { ...there, others: ['alpha', 'paid'] }, { model: 'sonnet', lead: null, others: null }, { ...there, permissionMode: 'acceptEdits' }]) {
    await assert.rejects(gatedDispatch(ctx, 'POST', '/m/box2/api/settings', { sessionDefaults: changed }), (e) => e.status === 403 && e.code === 'tia-route', JSON.stringify(changed));
  }
  assert.equal(ctx.seen.filter((s) => s.method === 'POST').length, 1, 'nothing refused reached box2');
  // A computer whose settings cannot be read: refused, never checked against this one's.
  const blind = stubCtx(() => ({}));
  blind.dispatch = async (method, url) => ({ status: method === 'GET' ? 502 : 200, json: {} });
  await assert.rejects(gatedDispatch(blind, 'POST', '/m/box2/api/settings', { sessionDefaults: { model: 'sonnet', lead: true, effort: 'high' } }), (e) => e.status === 403);
  refused(() => checkRoute('POST', '/m/box2/api/settings', { sessionDefaults: { model: 'sonnet', lead: true } }, ctx));
  // A body that carries none of the owner's keys needs no read of the other computer.
  assert.ok(checkRoute('POST', '/m/box2/api/settings', { sessionDefaults: { model: 'sonnet', effort: 'high' } }, ctx));
  // This computer's own settings are still this computer's config.
  refused(() => checkRoute('POST', '/api/settings', { sessionDefaults: { ...there, effort: 'high' } }, ctx));
  assert.ok(checkRoute('POST', '/api/settings', { sessionDefaults: { model: 'sonnet', effort: 'high' } }, ctx));
});

test('a Fix, and an add-on\'s install or update, pass the door only as the act of a card he confirmed for exactly that', () => {
  const card = (input) => ({ id: 'c_x', tool: 'manage_computer', input });
  const fix = card({ action: 'setup_fix', check: 'extras.tmux' });
  // Her own act, outside a confirmed card: refused, whatever the body.
  for (const [p, b] of [['/api/pcsetup/fix', { id: 'extras.tmux' }], ['/api/addons/trouteai/install', {}], ['/api/addons/trouteai/update', { confirm: 'box2' }], ['/m/box2/api/pcsetup/fix', { id: 'extras.tmux' }]]) {
    assert.throws(() => checkRoute('POST', p, b, stubCtx()), /the owner's own: it runs only when he confirms her card/, p);
  }
  assert.equal(runConfirmed(fix, () => checkRoute('POST', '/api/pcsetup/fix', { id: 'extras.tmux', confirm: 'box2' }, stubCtx())).tool, 'manage_computer setup_fix');
  // A card for another check, another computer, another add-on or another act is not his yes for this one.
  assert.throws(() => runConfirmed(fix, () => checkRoute('POST', '/api/pcsetup/fix', { id: 'git.git' }, stubCtx())), /owner's own/);
  assert.throws(() => runConfirmed(fix, () => checkRoute('POST', '/m/box2/api/pcsetup/fix', { id: 'extras.tmux' }, stubCtx())), /owner's own/);
  const inst = card({ action: 'addon', addon: 'trouteai', addon_action: 'install' });
  assert.equal(runConfirmed(inst, () => checkRoute('POST', '/api/addons/trouteai/install', { confirm: 'box2' }, stubCtx())).tool, 'manage_computer addon');
  for (const p of ['/api/addons/trouteai/update', '/api/addons/relay/install', '/m/box2/api/addons/trouteai/install']) {
    assert.throws(() => runConfirmed(inst, () => checkRoute('POST', p, {}, stubCtx())), /owner's own/, p);
  }
  assert.throws(() => runConfirmed(card({ action: 'addon', addon: 'trouteai', addon_action: 'install' }), () => checkRoute('POST', '/api/pcsetup/fix', { id: 'extras.tmux' }, stubCtx())), /owner's own/, 'an install card is not a Fix');
  assert.throws(() => runConfirmed(inst, () => checkRoute('POST', '/api/addons/trouteai/install', { confirm: 'box2', password: 'x' }, stubCtx())), /"password" is the owner's to send/);
  // The restart of Hoprig itself ends her own turn: only as the act of a card he confirmed (her tool or her act), for this computer.
  for (const p of ['/api/updates/restart', '/m/box2/api/updates/restart']) assert.throws(() => checkRoute('POST', p, {}, stubCtx()), /the owner's own: it runs only when he confirms her card/, p);
  const here = { action: 'restart_dashboard' };
  assert.equal(runConfirmed(card(here), () => checkRoute('POST', '/api/updates/restart', {}, stubCtx())).tool, 'manage_computer restart_dashboard, hoprig_act restart-hoprig');
  assert.equal(runConfirmed({ id: 'c_a', tool: 'hoprig_act', input: { act: 'restart-hoprig' } }, () => checkRoute('POST', '/api/updates/restart', {}, stubCtx())).computer, null);
  assert.equal(runConfirmed({ id: 'c_a', tool: 'hoprig_act', input: { act: 'restart-hoprig', computer: 'box2' } }, () => checkRoute('POST', '/m/box2/api/updates/restart', {}, stubCtx())).computer, 'box2');
  assert.throws(() => runConfirmed(card({ action: 'update' }), () => checkRoute('POST', '/api/updates/restart', {}, stubCtx())), /owner's own/, 'a card for another action');
  assert.throws(() => runConfirmed({ id: 'c_a', tool: 'hoprig_act', input: { act: 'clean-own-temp' } }, () => checkRoute('POST', '/api/updates/restart', {}, stubCtx())), /owner's own/, 'a card for another act');
  assert.throws(() => runConfirmed(card(here), () => checkRoute('POST', '/m/box2/api/updates/restart', {}, stubCtx())), /owner's own/, 'a card for this computer is not one for another');
  // Start and stop of an add-on (a gateway is one) change what runs for every session: only as the act of his card.
  for (const a of ['start', 'stop']) {
    assert.throws(() => checkRoute('POST', `/api/addons/trouteai/${a}`, {}, stubCtx()), /the owner's own: it runs only when he confirms her card/, a);
    const c = card({ action: 'addon', addon: 'trouteai', addon_action: a });
    assert.equal(runConfirmed(c, () => checkRoute('POST', `/api/addons/trouteai/${a}`, {}, stubCtx())).tool, 'manage_computer addon');
    assert.throws(() => runConfirmed(c, () => checkRoute('POST', `/api/addons/relay/${a}`, {}, stubCtx())), /owner's own/, 'another add-on');
  }
});

test('a gateway\'s combo names are read with no card, so the card of a removal can be made; a write never is', () => {
  assert.equal(checkRoute('GET', '/api/gatewayhost/gw/combos', undefined, stubCtx()).tool, 'hoprig_act gateway-combo');
  refused(() => checkRoute('GET', '/m/box2/api/gatewayhost/gw/combos', undefined, stubCtx()));
  refused(() => checkRoute('POST', '/api/gatewayhost/gw/combos/x1/remove', { confirm: 'box2' }, stubCtx()));
  refused(() => checkRoute('POST', '/api/gatewayhost/gw/combos/make', { confirm: 'box2', name: 'n' }, stubCtx()));
});
