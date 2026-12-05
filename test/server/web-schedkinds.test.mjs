// K4: Work → Schedules by who does the work (web/automation.js schedulesPart, scheduleRow, scheduleForm; web/whatdoes.js), with the small stand-in DOM of web-work.test.mjs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

class FakeNode {}
class FakeText extends FakeNode {
  constructor(t) {
    super();
    this.text = t;
  }
}
class FakeElement extends FakeNode {
  constructor(tag) {
    super();
    Object.assign(this, { tag, className: '', dataset: {}, style: {}, attrs: {}, children: [], listeners: {} });
    this.classList = { toggle: () => {}, contains: () => false, add: () => {}, remove: () => {} };
  }
  setAttribute(k, v) {
    this.attrs[k] = v;
  }
  getAttribute(k) {
    return this.attrs[k] ?? null;
  }
  addEventListener(type, fn) {
    (this.listeners[type] ||= []).push(fn);
  }
  fire(type) {
    for (const fn of this.listeners[type] || []) fn({ target: this });
  }
  // A sheet's dialog: it opens, and a close is reported as a browser does.
  showModal() {
    this.open = true;
  }
  close() {
    this.open = false;
    this.fire('close');
  }
  querySelector() {
    return null;
  }
  querySelectorAll() {
    return [];
  }
  contains(n) {
    return n === this || this.children.some((c) => c instanceof FakeElement && c.contains(n));
  }
  focus() {}
  remove() {}
  append(...n) {
    for (const x of n) this.children.push(x instanceof FakeNode ? x : new FakeText(String(x)));
  }
  replaceChildren(...n) {
    this.children = [];
    this.append(...n);
  }
}
globalThis.Node = FakeNode;
globalThis.requestAnimationFrame ??= (fn) => setTimeout(fn, 0);
globalThis.document ??= {
  createElement: (t) => new FakeElement(t),
  createElementNS: (ns, t) => new FakeElement(t),
  createTextNode: (t) => new FakeText(t),
  getElementById: () => null,
  addEventListener: () => {},
  visibilityState: 'visible',
};
const texts = (n) => (n instanceof FakeText ? [n.text] : (n.children || []).flatMap(texts));
const links = (n) => (n instanceof FakeText ? [] : [...(n.attrs && n.attrs.href ? [n.attrs.href] : []), ...(n.children || []).flatMap(links)]);
const findAll = (n, ok) => (n instanceof FakeElement ? [...(ok(n) ? [n] : []), ...n.children.flatMap((c) => findAll(c, ok))] : []);
const settle = () => new Promise((r) => setTimeout(r, 0));
const box = (parts) => {
  const b = document.createElement('div');
  b.append(...[parts].flat(9).filter(Boolean));
  return b;
};
const said = (n) => texts(n).join(' ').replace(/\s+/g, ' ');
const heads = (n) => findAll(n, (x) => x.tag === 'h2' && /group-head/.test(x.className)).map((x) => texts(x));

const { schedulesPart, workWords, lastWords } = await import('../../web/automation.js');
const { KINDS } = await import('../../web/kinds.js');

const hourAgo = Date.now() - 3600_000;
const sched = (x = {}) => ({ id: 'morning1', label: 'Morning check', enabled: true, nextAt: Date.now() + 3600_000, lastAt: hourAgo, computer: null, when: { kind: 'daily', time: '08:30' }, action: { type: 'alone', project: 'shop', prompt: 'Check', provider: 'sub', model: 'sonnet', effort: 'low', minutes: 30 }, ...x });
const start = sched({ id: 'evening3', label: 'Evening session', lastAt: null, action: { type: 'start', in: 'chat', dir: '/x/app', profile: 'sub' } });
const st = (list) => ({ settings: { paused: false, schedules: { enabled: true, atOnce: 1, lateHours: 2 } }, schedules: list, timeZone: 'UTC' });
const runs = { morning1: { last: { id: '20261204-100000-aaaaaaaa', state: 'done', at: hourAgo, tokens: 84_000, costUsd: null }, week: { runs: 5, tokens: 410_000, unrecorded: 0, costUsd: null } } };
const row = (t) => {
  const r = document.createElement('div');
  r.className = 'row';
  r.append(t);
  return r;
};

test('K4: two heads by kind, the same rows before and after, counted', () => {
  const water = row('Water the plants');
  const build = row('Check the build');
  const b = box(schedulesPart(st([sched(), start]), { reload: () => {}, addSchedule: () => {}, rows: [water], aiRows: [build], runs }));
  assert.deepEqual(heads(b), [[KINDS.job.name, '3'], [KINDS.rule.name, '1']]);
  const words = texts(b).join(' ');
  assert.doesNotMatch(words, /Schedules and repeating tasks/);
  for (const t of ['Morning check', 'Evening session', 'Water the plants', 'Check the build']) assert.ok(words.includes(t), t);
  assert.ok(words.includes(KINDS.job.sentence) && words.includes(KINDS.rule.sentence), 'each head says its sentence');
  // order inside a head as today: the schedules first, then the tasks an AI does at a time
  assert.ok(words.indexOf('Evening session') < words.indexOf('Check the build'));
  assert.ok(words.indexOf('Check the build') < words.indexOf(KINDS.rule.name));
  // only repeating tasks of the list: no AI head
  assert.deepEqual(heads(box(schedulesPart(st([]), { reload: () => {}, addSchedule: () => {}, rows: [row('Water')] }))), [[KINDS.rule.name, '1']]);
});

test('K4: a run by itself says its model, effort, limit, its last run and 7 days of use, and has Open the run', () => {
  const b = box(schedulesPart(st([sched()]), { reload: () => {}, addSchedule: () => {}, runs }));
  const words = said(b);
  assert.match(words, /Next run [^·]+ · on this computer · sonnet, low effort · at most 30 min/);
  assert.match(words, /Last: Done 1 h ago, 84,000 tokens · 7 days: 5 runs, 410,000 tokens/);
  assert.doesNotMatch(words, /\$/, 'no cost where none was paid');
  assert.ok(findAll(b, (n) => n.tag === 'button' && texts(n).join('') === 'Open the run').length === 1);
  assert.doesNotMatch(words, /last ran/, 'the Last line says it once');
});

test('K4: the words for each action type; a cost only where recorded; no model named', () => {
  assert.equal(workWords({ type: 'alone', project: 'shop', minutes: 45 }), "the provider's default model · at most 45 min");
  assert.equal(workWords({ type: 'alone', model: 'haiku', minutes: 10 }), 'haiku · at most 10 min');
  assert.equal(workWords({ type: 'start', dir: '/x' }), 'goes on in its session: no time limit');
  assert.equal(workWords({ type: 'send', session: 'x' }), 'goes on in its session: no time limit');
  const paid = { last: { id: 'x', state: 'stopped', at: hourAgo, tokens: 30_000, costUsd: 0.19 }, week: { runs: 2, tokens: 80_000, unrecorded: 0, costUsd: 0.31 } };
  assert.equal(lastWords(paid), 'Last: Stopped 1 h ago, 30,000 tokens, $0.19 · 7 days: 2 runs, 80,000 tokens ($0.31)');
  const unknown = { last: { id: 'x', state: 'failed', at: hourAgo, tokens: null, costUsd: null }, week: { runs: 1, tokens: 0, unrecorded: 1, costUsd: null } };
  assert.equal(lastWords(unknown), 'Last: Failed 1 h ago, its use not reported · 7 days: 1 run, use not reported');
  assert.equal(lastWords(null), null);
  const words = (s) => said(box(schedulesPart(st([s]), { reload: () => {}, addSchedule: () => {} })));
  assert.match(words(sched({ lastAt: null })), /Has not run yet/);
  assert.match(words(start), /Next run [^·]+ · goes on in its session: no time limit/);
  assert.doesNotMatch(words(start), /Has not run yet|Last:/, 'a session it starts has no run of its own');
});

test('K4: the form has Model and Effort beside the provider; a saved schedule keeps both, Default leaves them out', async () => {
  const { scheduleForm } = await import('../../web/automation.js');
  document.body ??= new FakeElement('body');
  const posted = [];
  globalThis.fetch = async (u, o = {}) => {
    if (o.method === 'POST') posted.push([u, JSON.parse(o.body)]);
    const r = u === '/api/work' ? { projects: ['shop'] } : u === '/api/settings' ? { sessionChoices: { efforts: ['low', 'medium', 'high', 'xhigh', 'max'] } }
      : u.startsWith('/api/models') ? { models: [{ id: 'sonnet', label: 'Sonnet' }, { id: 'haiku', label: 'Haiku' }], source: 'subscription' } : u === '/api/folders/recent' ? { folders: [] } : u === '/api/pcsetup/projects' ? { workspaces: [], repos: [] } : {};
    return { ok: true, status: 200, json: async () => r };
  };
  const saved = scheduleForm(sched());
  for (let i = 0; i < 6; i++) await settle();
  const sheet = findAll(document.body, (n) => n.tag === 'dialog').pop();
  const sel = (key) => findAll(sheet, (n) => n.tag === 'select' && (n.dataset.key === key || n.attrs['data-key'] === key))[0];
  assert.ok(sel('model'), 'a Model picker');
  assert.ok(sel('effort'), 'an Effort picker');
  const options = (n) => findAll(n, (x) => x.tag === 'option').map((x) => [x.value, texts(x).join('')]);
  assert.deepEqual(options(sel('effort'))[0], ['', 'Default']);
  assert.ok(options(sel('effort')).some(([v]) => v === 'low'));
  assert.match(said(sheet), /Left at Default, the run uses the provider's own default model and effort\. For a job that repeats, a smaller model costs less every run\./);
  const sentence = findAll(sheet, (n) => /au-sentence/.test(n.className) && n.tag === 'p')[0];
  assert.match(sentence.textContent, /with sonnet at low effort, and tell you/, `the sentence says the model and the effort it will use: ${sentence.textContent}`);
  const form = findAll(sheet, (n) => n.tag === 'form')[0];
  form.listeners.submit.forEach((fn) => fn({ preventDefault: () => {}, target: form }));
  for (let i = 0; i < 4; i++) await settle();
  const [u, body] = posted.find(([x]) => x === '/api/automation/schedules');
  assert.equal(u, '/api/automation/schedules');
  assert.equal(body.schedule.action.model, 'sonnet');
  assert.equal(body.schedule.action.effort, 'low');
  assert.equal(await saved, true);
  // A second form: Effort set back to Default is left out of what is saved (the server then takes the provider's own).
  posted.length = 0;
  const second = scheduleForm(sched());
  for (let i = 0; i < 6; i++) await settle();
  const sheet2 = findAll(document.body, (n) => n.tag === 'dialog').pop();
  const effort = findAll(sheet2, (n) => n.tag === 'select' && n.attrs['data-key'] === 'effort')[0];
  effort.value = '';
  effort.fire('change');
  const form2 = findAll(sheet2, (n) => n.tag === 'form')[0];
  form2.listeners.submit.forEach((fn) => fn({ preventDefault: () => {}, target: form2 }));
  for (let i = 0; i < 4; i++) await settle();
  const again = posted.find(([x]) => x === '/api/automation/schedules');
  assert.ok(again, 'the second form was saved');
  assert.equal('effort' in again[1].schedule.action, false, JSON.stringify(again[1].schedule.action));
  assert.equal(again[1].schedule.action.model, 'sonnet', 'the model stays');
  assert.equal(await second, true);
});

test('K4: a task run time offers Provider, Model and Effort, and a save keeps what the run time had', async () => {
  const { itemSheet } = await import('../../web/workitems.js');
  const posted = [];
  globalThis.fetch = async (u, o = {}) => {
    if (o.method === 'POST') posted.push([u, JSON.parse(o.body)]);
    const r = u === '/api/work/computers' ? { computers: [{ id: 'a1a1a1a1a1a1a1a1', label: 'This one', here: true }] } : u === '/api/settings' ? { sessionChoices: { efforts: ['low', 'medium', 'high'] } }
      : u.startsWith('/api/models') ? { models: [{ id: 'sonnet', label: 'Sonnet' }, { id: 'haiku', label: 'Haiku' }], source: 'subscription' } : {};
    return { ok: true, status: 200, json: async () => r };
  };
  const at = { time: '07:30', computer: 'a1a1a1a1a1a1a1a1', provider: 'sub', model: 'haiku', effort: 'low', minutes: 20, tell: 'always' };
  const it = { id: 'check-the-build', at: 5, title: 'Check the build', date: null, project: 'shop', priority: 'normal', by: 'me', note: '', status: 'open', editable: true, work: { at } };
  const done = itemSheet(it, { projects: ['shop'], today: '2026-12-04' });
  for (let i = 0; i < 6; i++) await settle();
  const sheet = findAll(document.body, (n) => n.tag === 'dialog').pop();
  const sel = (key) => findAll(sheet, (n) => n.tag === 'select' && n.attrs['data-key'] === key)[0];
  for (const k of ['provider', 'model', 'effort']) assert.ok(sel(k), k);
  assert.match(said(sheet), /Left at Default, the run uses the provider's own default model and effort\./);
  const time = findAll(sheet, (n) => n.tag === 'input' && n.attrs.type === 'time')[0];
  time.value = '08:15';
  time.listeners.input.forEach((fn) => fn({ target: time }));
  const form = findAll(sheet, (n) => n.tag === 'form')[0];
  form.listeners.submit.forEach((fn) => fn({ preventDefault: () => {}, target: form }));
  for (let i = 0; i < 4; i++) await settle();
  const sent = posted.find(([u]) => u === '/api/work/items/check-the-build');
  assert.ok(sent, 'saved');
  assert.deepEqual(sent[1].runAt, { ...at, time: '08:15' });
  assert.equal(await done, true);
});

test('K4: Add schedule asks What should do the work? with three cards, one per kind, each leading to the form of today', async () => {
  const { whatDoesSheet, addByKind, CARDS } = await import('../../web/whatdoes.js');
  let team = false;
  globalThis.fetch = async (u) => ({ ok: true, status: 200, json: async () => (u === '/api/work/missions' ? { settings: { on: team } } : {}) });
  const pick = async (label) => {
    const p = whatDoesSheet();
    for (let i = 0; i < 4; i++) await settle();
    const sheet = findAll(document.body, (n) => n.tag === 'dialog').pop();
    const choices = findAll(sheet, (n) => n.tag === 'button' && /choice/.test(n.className));
    const words = choices.map((b) => said(b));
    const b = choices.find((x) => said(x).startsWith(label));
    b.fire('click');
    return { value: await p, words, title: said(findAll(sheet, (n) => n.tag === 'h2')[0]) };
  };
  const r = await pick(KINDS.rule.name);
  assert.equal(r.title, 'What should do the work?');
  assert.deepEqual(r.words.map((w) => w.split(' ').slice(0, 2).join(' ')), ['Automation A', 'AI automation', 'AI agent']);
  assert.equal(r.value, 'rule');
  assert.match(r.words[0], /A fixed rule, no AI: a task that comes back every day, on some days or monthly\. Costs nothing; it only puts the task in your list\./);
  assert.match(r.words[1], /Tokens every run; it ends at its time limit and works in its own copy of the project\./);
  assert.match(r.words[2], /Give Tia a goal: she plans it, you accept the plan, her team does the tasks and checks them\./);
  assert.match(r.words[2], /Off now: the next step turns her on\./, 'her team is off');
  team = true;
  const on = await pick(KINDS.agent.name);
  assert.equal(on.value, 'agent');
  assert.doesNotMatch(on.words[2], /Off now/);
  assert.equal((await pick(KINDS.job.name)).value, 'job');
  assert.deepEqual(Object.keys(CARDS), ['rule', 'job', 'agent']);
  // each answer opens the form of today; Cancel opens none
  const opened = [];
  const open = { rule: () => opened.push('task with Repeats'), job: () => opened.push('New schedule'), agent: () => opened.push('Give Tia a goal') };
  for (const k of ['rule', 'job', 'agent', null]) await addByKind(open, async () => k);
  assert.deepEqual(opened, ['task with Repeats', 'New schedule', 'Give Tia a goal']);
});

test('K4: the Automation card opens Add a task with Repeats already on (every day)', async () => {
  const { itemSheet } = await import('../../web/workitems.js');
  const posted = [];
  globalThis.fetch = async (u, o = {}) => {
    if (o.method === 'POST') posted.push([u, JSON.parse(o.body)]);
    return { ok: true, status: 200, json: async () => ({}) };
  };
  const done = itemSheet(null, { projects: [], today: '2026-12-04', repeat: true });
  for (let i = 0; i < 4; i++) await settle();
  const sheet = findAll(document.body, (n) => n.tag === 'dialog').pop();
  const title = findAll(sheet, (n) => n.tag === 'input' && n.attrs.placeholder === 'What is to be done, in a few words')[0];
  title.value = 'Water the plants';
  title.listeners.input.forEach((fn) => fn({ target: title }));
  const form = findAll(sheet, (n) => n.tag === 'form')[0];
  form.listeners.submit.forEach((fn) => fn({ preventDefault: () => {}, target: form }));
  for (let i = 0; i < 4; i++) await settle();
  const sent = posted.find(([u]) => u === '/api/work/items');
  assert.ok(sent, 'added');
  assert.deepEqual(sent[1].repeat, { kind: 'daily' });
  assert.equal(await done, true);
});

test('K4: each switch of While you are away says when it last acted, from the activity log, or that it has not acted yet', async () => {
  const { rulesPart, lastActed } = await import('../../web/automation.js');
  const t = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();
  const log = [
    { time: t(12), automation: 'restore', session: 'api', did: 'reopened on Plan A (with its conversation)', outcome: 'ok' },
    { time: t(30), automation: 'idle', session: '', did: 'stopped Gateway: unused for 40 minutes', outcome: 'ok' },
    { time: t(90), automation: 'idle', session: 'sh1', did: 'closed the shell after 12 quiet hours', outcome: 'ok' },
    { time: t(120), automation: 'restore', session: 'web', did: 'could not reopen', outcome: 'failed: the folder is gone' },
  ];
  assert.equal(lastActed(log, 'restore'), 'Last: 12 min ago, reopened on Plan A (with its conversation).');
  assert.equal(lastActed(log, 'shells'), 'Last: 1 h ago, closed the shell after 12 quiet hours.');
  assert.equal(lastActed(log, 'gateway'), 'Last: 30 min ago, stopped Gateway: unused for 40 minutes.');
  assert.equal(lastActed(log, 'retry'), 'Has not acted yet');
  assert.equal(lastActed([log[3]], 'restore'), 'Last: 2 h ago, could not reopen. It did not work: the folder is gone.');
  const st = { settings: { paused: false, retry: { enabled: true }, idle: { shells: true, shellHours: 12, gateway: true, gatewayMinutes: 30 } }, restoreOn: true, mends: true, log };
  const words = said(box(rulesPart(st, () => {})));
  for (const w of ['Last: 12 min ago, reopened on Plan A', 'Last: 1 h ago, closed the shell', 'Last: 30 min ago, stopped Gateway']) assert.ok(words.includes(w), w);
  assert.equal(words.split('Has not acted yet').length - 1, 2, 'Try again and Mend: not acted yet');
  // a log that was not read says nothing, never "has not acted"
  assert.doesNotMatch(said(box(rulesPart({ ...st, log: null }, () => {}))), /Has not acted yet|Last:/);
});

test('K4: While you are away ends with the sentence that says where the schedules are, and where everything that runs by itself is', async () => {
  const { awayFoot } = await import('../../web/automation.js');
  const foot = awayFoot();
  assert.equal(said(foot), 'Schedules put an AI to work, so they are not on this page: Work → Schedules . Everything that runs by itself: Work → Today .');
  assert.deepEqual(links(foot), ['#/work/schedules', '#/work']);
});

test('K4: Activity marks a schedule run as AI automation and a mission run as AI agent; Do it and a rule get no badge', async () => {
  const { historyLine } = await import('../../web/workhistory.js');
  const badge = (l) => findAll(historyLine(l), (n) => /\bkind\b/.test(n.className) && /badge/.test(n.className)).map((n) => texts(n).join(''));
  const run = (by) => ({ id: `run:${by}`, at: '2026-12-04T10:00:00.000Z', day: '2026-12-04', kind: 'run', project: 'shop', who: by === 'schedule' ? 'schedule' : 'tia', by, text: 'Check', detail: 'x', run: 'r1' });
  assert.deepEqual(badge(run('schedule')), [KINDS.job.name]);
  assert.deepEqual(badge(run('mission')), [KINDS.agent.name]);
  assert.deepEqual(badge(run('owner')), []);
  const auto = (automation, who) => ({ id: 'a', at: '2026-12-04T10:00:00.000Z', day: '2026-12-04', kind: 'automation', project: null, who, automation, text: 'Started a session', detail: 'Automation · schedules' });
  assert.deepEqual(badge(auto('schedules', 'schedule')), [KINDS.job.name], 'a schedule put an AI to work');
  assert.deepEqual(badge(auto('restore', null)), [], 'a rule: its mark already says Automation');
  assert.doesNotMatch(said(historyLine(auto('schedules', 'schedule'))).replace(KINDS.job.name, '').replace('Automation · schedules', ''), /\bAutomation\b/, 'no mark Automation beside AI automation');
  const { mergeHistory } = await import('../../src/work/history.mjs');
  const [line] = mergeHistory({ automation: [{ time: '2026-12-04T10:00:00.000Z', automation: 'schedules', session: '', did: 'started a session in the App', outcome: 'ok' }] });
  assert.equal(line.automation, 'schedules');
  assert.doesNotMatch(line.detail, /Automation/, line.detail);
});

test('K4: the history line of a run says who did it by its run file (by), so a mission and Tia Do it differ', async () => {
  const { mergeHistory } = await import('../../src/work/history.mjs');
  const at = (h) => new Date(Date.parse('2026-12-04T12:00:00Z') - h * 3600_000).toISOString();
  const l = mergeHistory({ runs: [
    { id: 'r1', item: 'a', title: 'A', by: 'mission', startedAt: at(5), endedAt: at(4), project: 'shop', tool: 'claude', provider: 'max', state: 'done', commits: [] },
    { id: 'r2', item: 'b', title: 'B', by: 'schedule', startedAt: at(3), endedAt: at(2), project: 'shop', tool: 'claude', provider: 'max', state: 'done', commits: [] },
  ] });
  assert.deepEqual(l.map((x) => [x.run, x.by]), [['r2', 'schedule'], ['r1', 'mission']]);
});

test('K4: the other pages that act by a rule carry the Automation badge by their name', () => {
  const src = (f) => fs.readFileSync(new URL(`../../web/${f}`, import.meta.url), 'utf8');
  assert.match(src('workspace.js'), /title: \['By itself', kindBadge\('rule'\)\]/);
  assert.match(src('updates.js'), /title: \['How updates happen', kindBadge\('rule'\)\]/);
  assert.match(src('handsoffsettings.js'), /title: \['What Hands-off answers', kindBadge\('rule'\)\]/);
  assert.match(src('accounts.js'), /title: 'Carry on with the next provider', sub: \['[^']*Auto mode\. ', kindBadge\('rule'\)\]/);
});

test('K4: the three cards of What should do the work? are read whole: their sentences are never cut at two lines', async () => {
  const { whatDoesSheet } = await import('../../web/whatdoes.js');
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ settings: { on: false } }) });
  const p = whatDoesSheet();
  for (let i = 0; i < 4; i++) await settle();
  const sheet = findAll(document.body, (n) => n.tag === 'dialog').pop();
  const cards = findAll(sheet, (n) => n.tag === 'button' && /choice/.test(n.className));
  assert.equal(cards.length, 3);
  assert.ok(cards.every((b) => /\bwd-card\b/.test(b.className)), cards.map((b) => b.className).join('|'));
  const css = fs.readFileSync(new URL('../../web/page-work.css', import.meta.url), 'utf8');
  assert.match(css, /\.wd-card \.choice-sub \{[^}]*-webkit-line-clamp: unset/);
  cards[0].fire('click');
  assert.equal(await p, 'rule');
});
