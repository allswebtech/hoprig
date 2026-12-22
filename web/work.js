// Work (#/work, #/work/tasks, #/work/activity): everything the workspace has to do, kept in a file of the workspace
// (src/work). Three parts, each with its own address:
//   Today     (#/work)           "Needs you" (items overdue or due within seven days, items waiting for you, and the
//                                sessions that need an OK or reached a limit, as Home knows them), "To review" (what
//                                a session has done: Accept or Send back), "This week" day by day, "Done lately"
//   Tasks     (#/work/tasks)     every item in groups by status and date, filtered by project and by who does it
//   Plans     (#/work/plans)     plans with their progress, one plan with its milestones and timeline, and "Plan with
//                                AI" with its proposals (workplans.js, workpropose.js)
//   Schedules (#/work/schedules) the schedules and the repeating tasks in one list, the queue below (workschedules.js)
//   Activity  (#/work/activity)  the one history of the workspace, newest first: sessions, runs, commits, saves,
//                                what the automations did and errors, by project, day and who (workhistory.js)
// "Do it" on a task starts a coding session that does it (workdo.js). "Save" commits the Work file (and the run files)
// in its git repository and shows what it will commit first. Where the data lives is "Work settings" at the foot of Tasks (also in this
// file). Rows and sheets are workitems.js.
import { icon } from './icons.js';
import { add as addTo, api, btn, chooseSheet, decodePart, fill, h, machine, needsYou, needsYouFirst, openSheet, prefs, press, statusPill, toast } from './lib.js';
import { openDesk } from './deskaddon.js';
import { registerPage } from './registry.js';
import { accessPanel } from './workaccess.js';
import { emptyState, errorBox, field, fold, groupHead, panel, radioCards, saveBar, skeletonRows, tabBar } from './shell.js';
import { sessionHref } from './sessionitem.js';
import { partOf, showPart } from './showpart.js';
import { store } from './store.js';
import { dayWord, itemRow, itemSheet, weekLabel, whoText } from './workitems.js';
import { keepFocus, runsSheet } from './workdo.js';
import { paintHistory } from './workhistory.js';
import { paintPlans } from './workplans.js';
import { planWithAiSheet, proposalSections } from './workpropose.js';
import { paintSchedules } from './workschedules.js';
import { addByKind } from './whatdoes.js';
import { goalSheet, paintBrief, paintTeam, viewMission } from './mission.js';
import { paintPeople } from './workteam.js';
import { calendarPanel, paintMeetings } from './workmeetings.js';
import { needsNoneWords, paintProgress } from './workpulse.js';
import { paintShip } from './ship.js';
import { nextRunText, scheduleSentence, wasMissed } from './automation.js';
import { accountLabel } from './providerword.js';

const TABS = [['today', 'Today', 'sun'], ['tasks', 'Tasks', 'tasks'], ['plans', 'Plans', 'stack'], ['schedules', 'Schedules', 'refresh'], ['activity', 'Activity', 'clock'], ['golive', 'Go live', 'zap'], ['team', 'Team', 'user']];
const CLOSED = ['done', 'dropped'];
// Seven parts are wider than a phone, and a part cut at the strip's edge was out of sight (WORKREST-1). On a phone
// (page-work.css) the strip holds the first four and More, which opens these three; More bears the name of the open
// one among them. On a wide screen all seven are in the strip and More is not drawn.
const FAR = ['activity', 'golive', 'team'];

/** Work's tab strip: every part as a tab, and More for a phone. */
export function workTabs(tab) {
  const tabs = tabBar('Parts of Work', TABS.map(([id, label, ic]) => ({ id, label, icon: ic, href: id === 'today' ? '#/work' : `#/work/${id}` })), tab);
  tabs.classList.add('wk-tabs');
  [...(tabs.children || [])].forEach((a, i) => TABS[i] && FAR.includes(TABS[i][0]) && a.classList.add('wk-tab-far'));
  const far = TABS.filter(([id]) => FAR.includes(id));
  const open = far.find(([id]) => id === tab);
  addTo(tabs, h('button.tabs-item.wk-more', {
    type: 'button',
    'aria-haspopup': 'dialog',
    'aria-current': open ? 'page' : null,
    onclick: () => chooseSheet({ title: 'More parts of Work', items: far.map(([id, label, ic]) => ({ value: id, label, icon: ic, current: id === tab })) })
      .then((id) => { if (id && id !== tab) location.hash = `#/work/${id}`; }),
  }, h('span', open ? open[1] : 'More'), icon('chevronDown', { size: 16 })));
  return tabs;
}
let cache = null; // the last answer of GET /api/work: a page opened again shows it at once

function viewWork({ frame, sub, query }) {
  // Team (#/work/team) and one mission of Tia's (#/work/mission/<id>): mission.js.
  const tab = sub === 'tasks' || sub === 'activity' || sub === 'schedules' || sub === 'golive' || sub === 'team' ? sub : /^mission\/[^/]+$/.test(sub) ? 'team' : sub === 'plans' || /^(plans|proposal)\/[^/]+$/.test(sub) ? 'plans' : sub ? null : 'today';
  if (!tab) {
    location.replace('#/work');
    return () => {};
  }
  let alive = true;
  let data = cache;
  const top = h('div.wk-top');
  const content = h('div.wk-content');
  const foot = h('div.wk-foot');
  const tabs = workTabs(tab);
  setTimeout(() => tabs.querySelector?.('[aria-current="page"]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }), 0);
  // Tasks' filter, per device.
  const filter = { project: prefs.get('work.project', ''), by: prefs.get('work.by', '') };
  const ctx = () => ({ projects: (data && data.projects) || [], today: data && data.today, project: tab === 'tasks' && filter.project !== '-' ? filter.project || '' : '', runs: (data && data.runs) || {}, doIt: !!(data && data.doIt), planTitles: (data && data.planTitles) || {}, people: (data && data.people) || [] });
  const add = () => itemSheet(null, ctx()).then((ok) => ok && load());
  // The Plans part reads the page's data as it is now (it stays drawn while the page looks again: a proposal being
  // changed is not drawn anew under the owner's hands).
  const live = new Proxy({}, { get: (_, k) => (data ? data[k] : undefined) });
  // The page's main action. None on a proposal's screen (its own Accept is the one thing to press there), and none
  // while the list could not be read: then Try again is the one thing to press, and an Add task would go nowhere.
  let unread = false;
  const primary = () => (unread || /^proposal\//.test(sub) || tab === 'golive' ? null : tab === 'team' ? { label: 'Give Tia a goal', icon: 'sparkle', onclick: () => goalSheet((data && data.projects) || [], { turnOn: (step) => teamPart && teamPart.turnOn && teamPart.turnOn(step) }).then((r) => r && teamPart && teamPart.refresh()) } : tab === 'schedules' ? { label: 'Add schedule', icon: 'plus', onclick: () => addByKind({ rule: () => itemSheet(null, { ...ctx(), repeat: true }).then((ok) => ok && load()), job: () => schedulesPart && schedulesPart.add(), agent: () => goalSheet((data && data.projects) || []).then((r) => r && (location.hash = '#/work/team')) }) } : tab === 'plans' ? { label: 'Plan with AI', icon: 'sparkle', onclick: () => planWithAiSheet(live) } : { label: 'Add task', icon: 'plus', onclick: add });
  const drawFrame = () => frame({
    title: 'Work',
    page: 'work',
    intro: 'Your tasks and plans. Today: what is due, and what waits for your yes.',
    primary: primary(),
    primaryInHead: true, // on a phone in the page head: a floating button would sit on a task's text
    body: [tabs, top, content, foot],
  });
  drawFrame();
  // The list could be read again, or not: the frame is drawn again only when that changes its main action.
  const readable = (ok) => {
    if (unread === !ok || !alive) return;
    unread = !ok;
    drawFrame();
  };

  // Today's "Needs you" (paintToday makes it). Declared before the store's first call below, which may draw into it at
  // once: a page opened again has its last answer (cache) and is drawn before the first look.
  let needsSlot = null;
  let pulseWaits = 0; // what Progress lists as waiting for him: Needs you's empty line points to it
  let missedNow = []; // the schedules missed in the last 24 hours (GET /api/automation): one row each under Needs you
  let pulseAsks = []; // the schedules' runs that stopped at a step that needed an OK (Progress): one row each under Needs you
  // The sessions that need an OK or reached a limit, on every computer: what Home shows first. Redrawn on each poll.
  const sessionsSlot = h('div.wk-sessions');
  let lastSessions = '';
  const paintSessions = () => {
    const list = store.all.flatMap((m) => m.sessions || []).filter(needsYou).sort(needsYouFirst);
    const key = JSON.stringify(list.map((s) => [s.machine, s.name, s.status, s.limit, s.runLimit]));
    if (key === lastSessions) return;
    lastSessions = key;
    fill(sessionsSlot, list.map((s) => h('a.row.wk-session', { href: sessionHref(s) },
      h('span.row-icon', icon(s.limit || s.runLimit ? 'clock' : 'alert')),
      h('span.row-main', h('span.row-title', s.title || s.name), h('span.row-sub', statusPill(s, { time: true }), store.multi ? ` · ${s.machineLabel}` : '')),
      h('span.row-end', icon('chevronRight', { size: 18 })))));
    if (data && tab === 'today') paintNeeds();
  };
  const unsubscribe = store.subscribe(() => alive && paintSessions());

  function paintNeeds() {
    if (!needsSlot) return;
    const items = data.todayView.needsYou;
    const sessions = sessionsSlot.childElementCount;
    const asks = [...deskNeeds(data.desk), ...asksRows(pulseAsks), ...missedNow];
    const head = groupHead('Needs you', items.length + sessions + asks.length);
    if (!items.length && !sessions && !asks.length) {
      // A new install (no task yet): no "Needs you 0" over the one sentence that says what the list is for.
      if (!data.items.length && !pulseWaits) return fill(needsSlot);
      const [title, sub] = needsNoneWords(pulseWaits);
      fill(needsSlot, head, h('div.rows', h('div.row.static.wk-calm', h('span.row-icon', icon('check')),
        h('span.row-main', h('span.row-title', title), h('span.row-sub', sub)))));
      return;
    }
    const { shown, more } = needsCut(items, sessions + asks.length);
    fill(needsSlot, head, h('div.rows', sessionsSlot.childElementCount ? [...sessionsSlot.children].map((n) => n.cloneNode(true)) : null, asks,
      shown.map((it) => itemRow(it, ctx(), load, { why: cap(it.why) })), more));
  }

  const afterProgress = (p) => {
    pulseWaits = p ? p.counts.waiting : 0;
    pulseAsks = p ? p.failed.filter((u) => u.asks) : [];
    if (alive && tab === 'today') paintNeeds();
  };

  function paintToday() {
    const t = data.todayView;
    api('/api/automation').then((st) => {
      missedNow = missedRows(st);
      if (alive && tab === 'today') paintNeeds();
    }, () => {});
    needsSlot = h('section.wk-section');
    const inWeek = t.week.reduce((n, d) => n + d.items.length, 0);
    const chip = (it) => h(`button.wk-day-item.wk-st-${it.status}`, { type: 'button', title: it.title, onclick: () => itemSheet(it, ctx()).then((ok) => ok && load()) },
      it.status === 'done' ? icon('check', { size: 14 }) : h('span.wk-dot'), h('span.wk-day-title', it.title), it.by !== 'me' ? h('span.wk-who', whoText(it.by)) : null);
    const week = h('section.wk-section', groupHead('This week', inWeek), inWeek
      ? h('div.wk-week', t.week.map((d, i) => h(`div.wk-day${d.items.length ? '' : '.wk-day-empty'}${i === 0 ? '.wk-day-now' : ''}`,
        h('div.wk-day-name', ...weekLabel(d.date, i).map((x, k) => h(k ? 'span' : 'strong', x))),
        d.items.length ? h('div.wk-day-items', d.items.map(chip)) : h('span.wk-none', 'Nothing due'))))
      : h('div.rows', h('div.row.static.wk-calm', h('span.row-icon', icon('clock')), h('span.row-main', h('span.row-title', 'Nothing due in the next seven days'), h('span.row-sub', 'Give a task a date and it shows here on its day.')))));
    // The open tasks without a date are on no day of the week: one line says how many, as a way to Tasks.
    const noDate = noDateLine(data.items);
    const undated = noDate ? h('div.rows.wk-nodate', h('a.row', { href: '#/work/tasks' }, h('span.row-icon', icon('tasks')),
      h('span.row-main', h('span.row-title', noDate), h('span.row-sub', noDate.startsWith('1 ') ? 'It is under No date in Tasks.' : 'They are under No date in Tasks.')), h('span.row-end', icon('chevronRight', { size: 18 })))) : null;
    const doneWord = (date) => doneWhen(t.today, date);
    const done = h('section.wk-section', groupHead('Done lately', t.doneLately.length),
      t.doneLately.length
        ? h('div.rows', t.doneLately.map((it) => itemRow(it, ctx(), load, { why: doneWord(it.doneAt) })))
        : h('p.hint.wk-hint', 'What you mark done in the last seven days shows here.'));
    if (!data.items.length) {
      const pulse0 = h('div.wk-pulse-slot');
      paintProgress(pulse0, { quiet: true }).then(afterProgress);
      const meet0 = h('div.wm-slot');
      paintMeetings(meet0, { alive: () => alive });
      fill(content, pulse0, needsSlot, meet0, plansToLook(), h('div.card.wk-start', emptyState('tasks', 'No tasks of your own yet. Add one, and what is due in the next seven days shows here.', btn('primary', { icon: 'plus', label: 'Add your first task', onclick: add }))));
      paintNeeds();
      return;
    }
    // What a session has done: Accept or Send back, right here.
    const review = t.toReview && t.toReview.length ? h('section.wk-section', groupHead('Ready for your review', t.toReview.length), h('div.rows', t.toReview.map((it) => itemRow(it, ctx(), load, { why: 'A session has done it' })))) : null;
    // Progress first: what runs, how far, when it will be done, what waits for you (workpulse.js).
    const pulse = h('div.wk-pulse-slot');
    // His meetings of today and tomorrow, once he gave his calendar's address (workmeetings.js); nothing otherwise.
    const meet = h('div.wm-slot');
    paintMeetings(meet, { alive: () => alive });
    fill(content, pulse, needsSlot, meet, briefSlot, plansToLook(), review, week, undated, done);
    paintProgress(pulse).then(afterProgress);
    paintBrief(briefSlot);
    paintNeeds();
  }

  // "Plan with AI": the proposals that wait for the owner (a plan to look at or one that could not be read, a session
  // still planning, one that ended without a proposal).
  const plansToLook = () => proposalSections(data.proposals || []);

  function paintTasks() {
    const items = data.items;
    const projectsHere = [...new Set([...data.projects, ...items.map((i) => i.project).filter(Boolean)])].sort();
    const whos = [...new Set(['me', 'ai', ...items.map((i) => i.by)])];
    const sel = (label, key, options) => h('label.wk-filter', h('span', label), h('select.field', { dataset: { key: `tasks-${key}` }, onchange: (e) => {
      filter[key] = e.target.value;
      prefs.set(`work.${key}`, filter[key]);
      paintTasks();
    } }, options.map(([v, t]) => h('option', { value: v, selected: v === filter[key] }, t))));
    const bar = h('div.wk-filters',
      sel('Project', 'project', [['', 'All projects'], ['-', 'No project'], ...projectsHere.map((p) => [p, p])]),
      sel('Who', 'by', [['', 'Anyone'], ...whos.map((w) => [w, whoText(w)])]));
    const shown = items.filter((i) => (!filter.project || (filter.project === '-' ? !i.project : i.project === filter.project)) && (!filter.by || i.by === filter.by));
    const groups = taskGroups(shown);
    const parts = groups.filter((g) => !g.closed && g.items.length).map((g) => h('section.wk-section', groupHead(g.title, g.items.length), h('div.rows', g.items.map((it) => itemRow(it, ctx(), load)))));
    // A done task says when it was done, never when it was due (WORKREST-9), as Today's Done lately does.
    const closed = groups.filter((g) => g.closed && g.items.length).map((g) => fold(`work-${g.id}`, `${g.title} (${g.items.length})`, h('div.rows', g.items.map((it) => itemRow(it, ctx(), load, g.id === 'done' ? { why: doneWhen(data.today, it.doneAt) } : {})))));
    const empty = !items.length
      ? h('div.card.wk-start', emptyState('tasks', 'No tasks of your own yet. Add one: a title is enough, a date and a project help.', btn('primary', { icon: 'plus', label: 'Add a task', onclick: add })))
      : !shown.length ? emptyState('search', 'Nothing matches this filter.', btn('secondary', { label: 'Show everything', onclick: () => {
        filter.project = '';
        filter.by = '';
        prefs.set('work.project', '');
        prefs.set('work.by', '');
        paintTasks();
      } })) : !parts.length ? h('p.hint.wk-hint', 'Nothing open: everything here is done or dropped.') : null;
    fill(content, items.length ? bar : null, empty, parts, closed);
  }

  // The bar over both parts: why the Work folder cannot be used, a file a change would alter (with "Tidy the file
  // once"), or the offer to keep a copy of the list in its repository (saveBand).
  async function paintTop() {
    if (!data || data.problem) return fill(top, data && data.problem ? problemBand(data.problem) : null);
    const tidy = data.untidy ? h('div.banner.warn.wk-untidy', icon('alert', { size: 18 }),
      h('div.wk-untidy-text',
        h('strong', 'This file has things a change would alter, so Work changes nothing in it yet.'),
        h('ul', data.untidy.slice(0, 5).map((a) => h('li', cap(a.text)))),
        data.untidy.length > 5 ? h('span', `and ${data.untidy.length - 5} more`) : null),
      btn('small secondary', { label: 'Tidy the file once', onclick: () => tidySheet().then((ok) => ok && load()) })) : null;
    // Two computers that added the same title make two tasks with one id: one plain line, and one change that fixes it.
    const nDoubled = data.doubles ? data.doubles.reduce((n, d) => n + d.count - 1, 0) : 0;
    const doubles = nDoubled ? h('div.banner.info.wk-doubles', icon('alert', { size: 18 }),
      h('span', `${plural(nDoubled, 'task')} ${nDoubled === 1 ? 'shares its id' : 'share their ids'} with another (${data.doubles.map((d) => `"${d.id}"`).join(', ')}), as when two computers add the same title.`),
      btn('small secondary', { label: 'Give the doubles new ids', onclick: async (e) => {
        e.currentTarget.disabled = true;
        try {
          const r = await api('/api/work/fix-ids', {});
          toast(`${plural(r.fixed.length, 'task')} got a new id; Save shows the change`);
        } catch (x) {
          toast(`${x.message}. Nothing was changed.`, { kind: 'error', ms: 6000 });
        }
        load();
      } })) : null;
    // A planning tool's file that does not use the owner's id yet: said once, with the id it uses most filled in.
    // Until he says it, a new task is not written (it would carry a word that tool does not know for "me").
    let owner = null;
    if (data.planner && data.planner.needsId) {
      const input = h('input.field.mono.wk-owner-id', { value: data.planner.suggested || '', 'aria-label': 'Your id in this file', autocapitalize: 'off', spellcheck: 'false' });
      owner = h('div.banner.info.wk-owner', icon('user', { size: 18 }),
        h('span', h('strong', 'This list is a planning tool\'s file.'), ' Your id in this file, so the tasks you add are written in its words:'),
        h('div.wk-owner-form', input, btn('small primary', { label: 'Save', onclick: async (e) => {
          const b = e.currentTarget; // kept: after an await the event no longer has it
          b.disabled = true;
          try {
            await api('/api/work/settings', { ownerId: input.value.trim() });
            toast('Saved: your id in this file');
            load();
          } catch (x) {
            toast(x, { kind: 'error', ms: 6000 });
            b.disabled = false;
          }
        } })));
    }
    // A save that was interrupted: finished when the server read the list (one sentence), or shown with where its
    // list is kept and one action, Drop, once the owner has looked.
    const recovered = data.recovered ? h('div.banner.info.wk-recovered', icon('check', { size: 18 }), h('span', data.recovered)) : null;
    const interrupted = data.interrupted ? h('div.banner.warn.wk-interrupted', icon('alert', { size: 18 }), h('span', data.interrupted.message),
      btn('small secondary', { label: 'Drop the record', onclick: async (e) => {
        e.currentTarget.disabled = true;
        try {
          await api('/api/work/save/drop', {});
          toast('Dropped: Save works again');
        } catch (x) {
          toast(x, { kind: 'error', ms: 6000 });
        }
        load();
      } })) : null;
    const lead = [recovered, interrupted, owner, tidy, doubles];
    let plan;
    try {
      plan = await api('/api/work/save');
    } catch {
      return fill(top, lead);
    }
    if (!alive) return;
    // A Work folder in no git repository: the list stays on this computer, said once with the way to a repository.
    const alone = aloneBand(plan, data.place);
    if (alone) return fill(top, lead, h('div.banner.info.wk-alone', icon('alert', { size: 18 }), h('span', alone.text), h('a.btn.small.secondary', { href: alone.href }, alone.label)));
    if (plan.problem || plan.nothing) return fill(top, lead);
    const words = saveBand(plan, data.place);
    if (!words) return fill(top, lead);
    const save = () => saveSheet().then(load);
    // One quiet line in every state, on every tab (saveBand words it): the list is saved here either way.
    fill(top, lead, h('p.hint.wk-hint', icon('git', { size: 14 }), ` ${words.text} `, btn('small secondary', { label: words.label, onclick: save })));
  }

  // "Work settings" are drawn once, from the answer the page already has (no second request), and only on this
  // computer's own page: they are this computer's. "…?show=work-place" opens the fold at the place.
  let settingsFoot = null;
  function paintFoot() {
    const kept = keptLine(data && data.place);
    const where = kept ? h('p.hint.wk-hint', icon('folder', { size: 14 }), ` ${kept}`) : null;
    if (tab === 'tasks' && !machine.current && data && data.settings && !settingsFoot) {
      settingsFoot = workSettingsPart(data, { onSaved: () => {
        toast('Saved: Work uses this folder');
        settingsFoot = null; // drawn again from the new place's answer
        load();
      } });
      const part = partOf(query);
      if (part) setTimeout(() => alive && showPart(part, { alive: () => alive }), 0);
    }
    fill(foot, where, tab === 'tasks' && !machine.current ? settingsFoot : null);
  }

  let activity = null; // the Activity part's handle (workhistory.js paintHistory): refresh, working
  let plansPart = null; // the Plans part's handle (paintPlans): drawn once, then refreshed
  let schedulesPart = null; // the Schedules part's handle (paintSchedules): drawn once
  let teamPart = null; // the Team part's or a mission's handle (mission.js): drawn once, then refreshed
  const briefSlot = h('div.ms-brief-slot'); // Today: Tia's morning brief (mission.js paintBrief), only when she has missions
  let shipPart = null; // the Go live part's handle (ship.js paintShip): drawn once, it loads its own data
  const historySlot = h('div.wk-history-slot');
  const openRuns = (id) => {
    const it = data && data.items.find((x) => x.id === id);
    if (it) runsSheet(it, load);
    else toast('That task is not in the list any more');
  };
  function paint() {
    activity = null;
    if (tab === 'team') {
      const m = /^mission\/([^/]+)$/.exec(sub);
      if (teamPart) teamPart.refresh();
      else if (m) teamPart = viewMission(content, decodePart(m[1]));
      else {
        // People first (workteam.js: a task given to a person goes to his chat), then Tia's team of AI agents.
        const peopleSlot = h('div.wt-people');
        const tiaSlot = h('div');
        fill(content, peopleSlot, tiaSlot);
        const people = paintPeople(peopleSlot);
        const tia = paintTeam(tiaSlot);
        teamPart = { ...tia, refresh: () => (people.refresh(), tia.refresh()) };
      }
      paintTop();
      paintFoot();
      return;
    }
    if (tab === 'golive') {
      if (!shipPart) shipPart = paintShip(content);
      fill(top); // Work's own banners (where its list is kept) are not about going live
      paintFoot();
      return;
    }
    if (tab === 'schedules') {
      if (!schedulesPart) schedulesPart = paintSchedules(content, { open: (id) => {
        const it = data && data.items.find((x) => x.id === id);
        if (it) itemSheet(it, ctx()).then((ok) => ok && (load(), schedulesPart && schedulesPart.refresh()));
        else toast('That task is not in the list any more');
      } });
      paintTop();
      paintFoot();
      return;
    }
    if (tab === 'plans' && !data.problem) {
      if (plansPart) plansPart.refresh();
      else plansPart = paintPlans(content, { sub, data: live, ctx, reload: () => load({ quiet: true }) });
      paintTop();
      paintFoot();
      return;
    }
    if (data.problem) {
      // The band over the page says why, once, with its one button (problemBand).
      fill(content,
        // The history (what the automations did, Hands-off's answers among them, the sessions, the commits) needs no
        // list of tasks: it is shown all the same.
        tab === 'activity' ? h('section.wk-section', historySlot) : null);
      if (tab === 'activity') activity = paintHistory(historySlot, { prefs, isAlive: () => alive });
    } else if (tab === 'today') paintToday();
    else if (tab === 'activity') {
      // The one history: sessions, the runs of the tasks, commits, saves, what the automations did and errors.
      if (!content.contains(historySlot)) fill(content, historySlot);
      activity = paintHistory(historySlot, { prefs, today: data.today, onTask: openRuns, isAlive: () => alive });
    }
    else paintTasks();
    paintTop();
    paintFoot();
  }

  let drawn = null; // what the page was drawn from: a look that brings the same draws nothing (focus and filters stay)
  let failed = false; // a refresh failed and said so: said once, until one works again
  async function load(opts) {
    const quiet = !!(opts && opts.quiet === true); // (load is also a callback, with whatever its caller passes)
    try {
      const next = await api('/api/work');
      if (!alive) return;
      failed = false;
      readable(true);
      const key = JSON.stringify(next);
      data = cache = next;
      if (quiet && key === drawn) return;
      drawn = key;
      keepFocus(content, paint);
    } catch (e) {
      if (!alive) return;
      if (!data) {
        readable(false);
        fill(content, errorBox('Hoprig could not read your task list. Try again; if it stays, the details below say why.', load, e.message));
      } else if (!failed) {
        failed = true;
        toast(`Could not refresh: ${e.message}`, { kind: 'error' });
      }
    }
  }

  if (data) paint();
  else fill(content, skeletonRows(4));
  load();
  // While a session of this computer works on a task, look again now and then: its end (review, or open again) shows
  // by itself. Activity looks at its own runs.
  const watch = setInterval(() => {
    if (!alive || !data) return;
    if (tab === 'activity') {
      if (activity && activity.working()) activity.refresh();
    } else if (tab === 'plans' && plansPart && plansPart.working()) plansPart.refresh();
    else if (watching(data)) load({ quiet: true });
  }, 5000);
  return () => {
    alive = false;
    plansPart?.stop?.();
    teamPart?.stop?.();
    shipPart?.stop?.();
    clearInterval(watch);
    unsubscribe();
  };
}

const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/**
 * Why the Work folder cannot be used, once, with the one button that helps: the AI brain page when there is no brain
 * (src/work/place.mjs says so), else Work settings, where the place is chosen.
 */
function problemBand(problem) {
  const way = /no AI brain/.test(problem) ? { href: '#/brain', label: 'Set up the AI brain' } : { href: '#/work/tasks?show=work-place', label: 'Open Work settings' };
  return h('div.banner.warn.wk-problem', icon('alert', { size: 18 }), h('span', cap(problem)), h('a.btn.small.secondary', { href: way.href }, way.label));
}

/** Whether the page looks again by itself: while a session of this computer works on one of its tasks, or plans. */
export const watching = (d) => !!(d && ((d.runs && Object.values(d.runs).some((r) => r.state === 'running' && r.here)) || (d.proposals && d.proposals.some((p) => p.state === 'working'))));

/** What is not saved yet, in words: "2 changes and 3 runs" (a run file is a run, not a change of the list). */
/**
 * The band over Work in plain words, or null for none: one story in every state. The list is saved already (in its
 * file on this computer); the band offers a copy in the AI brain's (or the project's) history on its git server.
 * The state moves by itself (the brain keeps Hoprig's files by itself, workspace/brainkeep.mjs): changes not kept
 * yet, then earlier copies still to upload while the upload waits. Both start with the same sentence. Where that
 * repository has no server there is no band: the copy would stay on this computer as well. No git words: no commit,
 * push or upstream.
 */
export function saveBand(plan, place) {
  if (!plan || plan.problem || plan.nothing || !plan.repo || !plan.repo.upstream) return null;
  const where = placeWord(place);
  const text = 'Your list is saved on this computer.';
  if (!plan.files.length) {
    const n = plan.unsent.saves;
    return { text: `${text} ${n === 1 ? 'An earlier copy of it is' : `${n} earlier copies of it are`} still to upload to ${where}.`, label: 'Upload' };
  }
  return { text, label: `Keep a copy in ${where}` };
}

const placeWord = (place) => (!place || place.kind === 'brain' ? 'your AI brain' : place.project || place.label);

/** The foot of every tab: where the list is kept, in words ("Kept in your AI brain"), or null before the answer. */
export const keptLine = (place) => (place ? `Kept in ${placeWord(place)}` : null);

/**
 * The band for a Work folder in no git repository (the save plan's problem with no repository and no code: not a
 * save that waits), or null. The list is kept in its file on this computer only; the way to a repository is the
 * brain's (Setup, Git and GitHub) or, for a project's folder, Work settings. No git words (web-workband-words.test).
 */
export function aloneBand(plan, place) {
  if (!plan || !plan.problem || plan.repo || plan.code) return null;
  if (place && place.kind === 'project') {
    const p = place.project || place.label;
    return { text: `Your tasks are kept on this computer only: ${p} is no repository, so your other computers cannot see them. Work settings can keep them in the AI brain instead.`, href: '#/work/tasks?show=work-place', label: 'Work settings' };
  }
  return { text: 'Your tasks are kept on this computer only: your AI brain is no repository yet, so your other computers cannot see them. Setup makes it one.', href: '#/computer/setup', label: 'Open Setup' };
}

/** Today's line for the open tasks without a date ("2 tasks without a date"), or null when there are none. */
/** Desk's one row under Needs you (src/work/today.mjs deskRow: counts only), which opens Desk; none while Desk is off. */
export function deskNeeds(row) {
  if (!row || typeof row.title !== 'string') return [];
  return [h('button.row.wk-asks', { type: 'button', onclick: openDesk },
    h('span.row-icon', icon('comment')),
    h('span.row-main', h('span.row-title', row.title), h('span.row-sub', row.sub || '')),
    h('span.row-end', icon('chevronRight', { size: 18 })))];
}

/**
 * Today's Needs you rows for the schedules' runs that stopped at a step that needed an OK (src/work/pulse.mjs `asks`):
 * what stopped, and where such a step is allowed, as a way to Schedules (WORKREST-4).
 */
export function asksRows(units = []) {
  return units.map((u) => h('a.row.wk-asks', { href: '#/work/schedules' },
    h('span.row-icon', icon('alert')),
    h('span.row-main', h('span.row-title', `Stopped: "${u.scheduleLabel || u.title}" needed your OK (${u.asks})`),
      h('span.row-sub', 'Nobody was there to allow the step. To let it run, change "What it may do without asking" on the schedule.')),
    h('span.row-end', icon('chevronRight', { size: 18 }))));
}

// Today's Needs you shows at most this many rows (WORKREST-12): the sessions and stopped runs first, then the tasks in
// their order (overdue, waiting for you, then the date); the rest are one line that opens Tasks, which lists them all.
export const NEEDS_MAX = 5;
const needKind = (it) => (typeof it.days === 'number' && it.days < 0 ? 'overdue' : it.status === 'waiting' ? 'waiting for you' : 'due this week');

/** The tasks Needs you shows below `above` other rows, and the line for the rest ({ shown, more: row or null }). */
export function needsCut(items, above = 0) {
  const room = Math.max(0, NEEDS_MAX - above);
  if (items.length <= room) return { shown: items, more: null };
  const rest = items.slice(room);
  const kinds = ['overdue', 'waiting for you', 'due this week'].filter((k) => rest.some((it) => needKind(it) === k));
  const what = kinds.length === 1 ? ` ${kinds[0]}` : `: ${kinds.slice(0, -1).join(', ')} or ${kinds.at(-1)}`;
  return {
    shown: items.slice(0, room),
    more: h('a.row.wk-needs-more', { href: '#/work/tasks' }, h('span.row-icon', icon('tasks')),
      h('span.row-main', h('span.row-title', `and ${rest.length} more${what}`), h('span.row-sub', 'All of them are in Tasks.')),
      h('span.row-end', icon('chevronRight', { size: 18 }))),
  };
}

/** Today's Needs you rows for the schedules whose slot was missed in the last 24 hours, as a way to Schedules (WORKREST-8). */
export function missedRows(st, now = Date.now()) {
  if (!st || !Array.isArray(st.schedules)) return [];
  const hours = (st.settings && st.settings.schedules && st.settings.schedules.lateHours) ?? 2;
  return st.schedules.filter((s) => s.enabled !== false && wasMissed(s) && now - s.missedAt < 24 * 3600_000).map((s) => h('a.row.wk-asks', { href: '#/work/schedules' },
    h('span.row-icon', icon('alert')),
    h('span.row-main', h('span.row-title', `Missed: "${s.label || scheduleSentence(s, accountLabel).replace(/\.$/, '')}" did not run ${nextRunText(s.missedAt, now, st.timeZone)}`),
      h('span.row-sub', `It was due while the computer was off for more than ${hours} hour${hours === 1 ? '' : 's'}; it runs again at its next time.`)),
    h('span.row-end', icon('chevronRight', { size: 18 }))));
}

export function noDateLine(items) {
  const n = (items || []).filter((i) => !CLOSED.includes(i.status) && !i.date).length;
  return n ? `${plural(n, 'task')} without a date` : null;
}

/**
 * Before a new place for the list is saved: the tasks there now stay where they are (nothing is moved), the new place
 * has its own list, and the old one comes back by choosing it again. `w`: the page's answer; `s`: the choice. → words,
 * or null when the place does not change or there is nothing in it.
 */
export function placeChangeWords(w, s) {
  const was = w.settings || {};
  const same = s.place === was.place && (s.place !== 'project' || (s.project === was.project && s.path === was.path));
  const n = (w.items || []).length;
  if (same || !n || !w.place) return null;
  const to = s.place === 'project' ? (s.project ? (s.path ? `${s.project}/${s.path}` : s.project) : 'the project you choose') : 'ai_brain/work';
  const back = was.place === 'project' ? `A project (${was.project})` : 'The AI brain';
  return `Your ${n === 1 ? '1 task stays' : `${n} tasks stay`} in ${w.place.label}. Nothing is moved: ${to} keeps a list of its own. To see ${n === 1 ? 'it' : 'them'} again, choose ${back} here.`;
}

export function unsavedText(plan) {
  const parts = [plan.changes.length ? plural(plan.changes.length, 'change') : null, plan.runs ? plural(plan.runs, 'run') : null, plan.plans ? plural(plan.plans, 'plan file') : null].filter(Boolean);
  return parts.length ? parts.join(' and ') : plural(plan.files.length, 'change');
}
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
/** When a task was done, in words: "Done today", "Done yesterday", "Done on Sat 28 Nov"; "Done" when its day is not known. */
export function doneWhen(today, date) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(date) || typeof today !== 'string') return 'Done';
  const day = date.slice(0, 10);
  const n = daysFrom(today, day);
  return n === 0 ? 'Done today' : n === -1 ? 'Done yesterday' : `Done on ${dayWord(day, n, Number(today.slice(0, 4)))}`;
}
const daysFrom = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

/** The groups of the Tasks part, in order: by status first (waiting, review, doing), then open ones by date. */
export function taskGroups(items) {
  const rank = (a, b) => (a.priority === 'high' ? 0 : 1) - (b.priority === 'high' ? 0 : 1) || String(a.date || '9').localeCompare(String(b.date || '9')) || a.title.localeCompare(b.title);
  const g = [
    { id: 'waiting', title: 'Waiting for you', test: (i) => i.status === 'waiting' },
    { id: 'review', title: 'Ready for your review', test: (i) => i.status === 'review' },
    { id: 'doing', title: 'A session works on it', test: (i) => i.status === 'doing' },
    { id: 'overdue', title: 'Overdue', test: (i) => typeof i.days === 'number' && i.days < 0 },
    { id: 'today', title: 'Today', test: (i) => i.days === 0 },
    { id: 'week', title: 'Next seven days', test: (i) => i.inWeek }, // the server's one rule (model.mjs inWeek)
    { id: 'later', title: 'Later', test: (i) => typeof i.days === 'number' },
    { id: 'nodate', title: 'No date', test: () => true },
  ];
  const open = items.filter((i) => !CLOSED.includes(i.status));
  const out = g.map((x) => ({ ...x, items: [] }));
  for (const it of open) out.find((x) => x.test(it)).items.push(it);
  for (const x of out) x.items.sort(rank);
  out.push({ id: 'done', title: 'Done', closed: true, items: items.filter((i) => i.status === 'done').sort((a, b) => String(b.doneAt || '').localeCompare(String(a.doneAt || ''))) });
  out.push({ id: 'dropped', title: 'Dropped', closed: true, items: items.filter((i) => i.status === 'dropped') });
  return out;
}

const CHANGE_WORDS = { added: 'Added', removed: 'Removed', done: 'Done', dropped: 'Dropped', 'opened again': 'Opened again', changed: 'Changed', 'new id': 'New id' };
const changeList = (list) => h('ul.wk-changes', list.map((c) => h('li', h('span.badge.soft', CHANGE_WORDS[c.what] || cap(c.what)), h('span', c.title))));
const STATUS_TEXT = { open: 'open', doing: 'a session works on it', review: 'ready for review', waiting: 'waiting for you', done: 'done', dropped: 'dropped' };

/** One version of a conflicted task in a few words: its title, status, date and note, or "Removed". */
function versionText(v) {
  if (!v) return 'Removed';
  if (v.items) return v.items.length ? v.items.map(versionText).join(' / ') : 'None of them';
  if (v.text) return v.text;
  return [v.title, v.status ? STATUS_TEXT[v.status] || v.status : null, v.date, v.note ? `"${v.note.slice(0, 80)}"` : null].filter(Boolean).join(' · ');
}

/**
 * The tasks changed differently here and on another computer: one choice each (this computer's or the other's).
 * `decisions` is filled as the owner chooses; `onchange` after each choice.
 */
function conflictChoices(conflicts, decisions, onchange) {
  return h('div.wk-conflicts', conflicts.map((c, i) => {
    const group = radioCards(`wk-conflict-${i}`, [
      { value: 'mine', title: 'Keep this computer\'s', sub: versionText(c.mine) },
      { value: 'theirs', title: 'Keep the other computer\'s', sub: versionText(c.theirs) },
    ], decisions[c.key] || null, (v) => {
      decisions[c.key] = v;
      for (const l of group.querySelectorAll('.radiocard')) l.classList.toggle('on', l.querySelector('input').checked);
      onchange();
    });
    return h('div.wk-conflict', h('p.wk-conflict-title', c.title), group);
  }));
}

/** "Tidy the file once": the exact difference first, written only on a yes. Resolves true when it was written. */
function tidySheet() {
  return openSheet({ title: 'Tidy the file once' }, (close) => {
    const body = h('div.wk-save', skeletonRows(2));
    api('/api/work/tidy').then((t) => {
      if (!t.alters.length) return fill(body, h('p.sheet-text', 'The file comes back as it is: nothing to tidy.'), h('div.sheet-actions', btn('primary', { label: 'Close', onclick: () => close(true) })));
      const err = h('p.form-error', { role: 'alert' });
      const go = btn('primary', { label: 'Write it', onclick: async () => {
        go.disabled = true;
        try {
          await api('/api/work/tidy', { hash: t.hash });
          toast('Tidied: changes work again');
          close(true);
        } catch (e) {
          err.textContent = e.message;
          go.disabled = false;
        }
      } });
      fill(body,
        h('p.sheet-text', 'Work writes the file back in its own style. These would change, and nothing else:'),
        h('ul.wk-alters', t.alters.map((a) => h('li', cap(a.text)))),
        t.cut ? h('p.hint', `Shown: ${t.shownChanged.toLocaleString('en')} of the ${t.changed.toLocaleString('en')} changed lines, long lines cut at 300 characters. hoprig tasks tidy --dry-run shows all of it.`) : null,
        h('pre.wk-diff', { 'aria-label': 'The difference, line by line' }, t.diff.map((d) => h(`span.wk-d${d.op === '+' ? '-add' : d.op === '-' ? '-del' : d.op === '…' ? '-gap' : ''}`,
          d.op === '…' ? `…${d.text ? ` ${d.text}` : ''}` : `${d.op} ${d.text}`))),
        err,
        h('div.sheet-actions', btn('secondary', { label: 'Cancel', onclick: () => close(false) }), go));
    }, (e) => fill(body, errorBox(e)));
    return body;
  }).then((x) => x === true);
}

/** Save: what will be committed first (the repository, the file, each change), then the result in plain words. */
function saveSheet() {
  return openSheet({ title: 'Keep a copy of your list' }, (close) => {
    const body = h('div.wk-save', skeletonRows(2));
    const closeOnly = () => h('div.sheet-actions', btn('primary', { label: 'Close', onclick: () => close() }));
    // One plan drawn: the repository, the file, each change, and Commit. A plan that is out of date when Commit is
    // pressed (the file or the server changed meanwhile) comes back from the server, and is drawn again with the
    // reason on top.
    function paintPlan(plan, notice = null) {
      if (plan.recovered) notice = [notice, h('div.banner.info', icon('check', { size: 18 }), h('span', plan.recovered))];
      if (plan.problem) return fill(body, notice, h('p.banner.warn', plan.problem), closeOnly());
      if (plan.nothing) return fill(body, notice, h('p.sheet-text', 'Nothing to keep: the copy in the history has every change of your list already.'), closeOnly());
      const r = plan.repo;
      const remote = plan.remote || null;
      if (remote && remote.mode === 'blocked') return fill(body, notice, h('div.banner.warn', icon('alert', { size: 18 }), h('span', remote.message)), closeOnly());
      const merge = remote && remote.mode === 'merge' ? remote : null;
      const decisions = {};
      if (merge) for (const c of merge.conflicts) if (c.decided) decisions[c.key] = c.decided;
      const go = btn('primary', { icon: 'upload', label: merge ? 'Bring together and upload' : !plan.files.length ? 'Upload' : r.upstream ? 'Keep a copy and upload' : 'Keep a copy' });
      const left = h('span.wk-left');
      const ready = () => {
        const open = merge ? merge.conflicts.filter((c) => !decisions[c.key]).length : 0;
        go.disabled = open > 0;
        left.textContent = open ? `${open} still to decide` : '';
      };
      const result = h('div');
      go.addEventListener('click', press(go, async () => {
        go.disabled = true;
        go.classList.add('busy');
        try {
          const res = await api('/api/work/save', { hash: plan.hash, ...(remote ? { upstream: remote.upstream } : {}), ...(merge ? { decisions } : {}) });
          if (res.code === 'moved') return paintPlan(res.plan, h('div.banner.warn', icon('alert', { size: 18 }), h('span', res.message)));
          fill(result, h(`div.banner.${res.ok ? 'info' : 'warn'}`, icon(res.ok ? 'check' : 'alert', { size: 18 }), h('span', res.message)));
          if (res.ok) fill(go.parentNode, btn('primary', { label: 'Done', onclick: () => close() }));
        } catch (e) {
          fill(result, h('div.banner.warn', icon('alert', { size: 18 }), h('span', e.message)));
        } finally {
          go.classList.remove('busy');
          if (go.isConnected) ready();
        }
      }));
      const parts = [];
      if (merge) {
        const counts = [plural(merge.mine.length, 'change') + ' of yours', `${plural(merge.theirs.length, 'change')} from another computer`, merge.conflicts.length ? `${merge.conflicts.length} to decide` : null].filter(Boolean).join(', ');
        parts.push(h('p.sheet-text', h('strong', cap(counts)), `. ${r.name} changed on your git server too, so the two lists are brought together task by task, then kept in its history and uploaded. Nothing else there changes.`));
        if (merge.conflicts.length) parts.push(h('h3.wk-save-head', 'Changed on both computers: choose one'), conflictChoices(merge.conflicts, decisions, ready));
        if (merge.mine.length) parts.push(h('h3.wk-save-head', 'Yours'), changeList(merge.mine));
        if (merge.theirs.length) parts.push(h('h3.wk-save-head', 'From another computer'), changeList(merge.theirs));
      } else {
        const list = plan.files.filter((f) => !plan.runs || !f.path.includes('/runs/') && !f.path.startsWith('runs/'));
        const named = [...list.map((f) => f.path), ...(plan.runs ? [plural(plan.runs, 'run')] : [])].join(' and ');
        parts.push(h('p.sheet-text', plan.files.length
          ? `Keeps ${named} in the history of ${r.name}${r.upstream ? ' and uploads it to your git server; if it cannot be uploaded, it stays here as it is' : ''}. Nothing else there changes.`
          : `Uploads ${plan.unsent.saves === 1 ? 'an earlier copy' : `${plan.unsent.saves} earlier copies`} of your list to your git server. Nothing new is kept.`));
        if (remote && remote.mode === 'ff') parts.push(h('p.hint', `Your git server has ${plural(remote.behind, 'newer change')}; ${remote.behind === 1 ? 'it comes' : 'they come'} here first.`));
        parts.push(changeList(plan.changes));
      }
      fill(body, notice, parts, result, h('div.sheet-actions', left, btn('secondary', { label: 'Cancel', onclick: () => close() }), go));
      ready();
    }
    api('/api/work/save?fetch=1').then((plan) => paintPlan(plan), (e) => fill(body, errorBox(e)));
    return body;
  });
}

registerPage({ id: 'work', title: 'Work', icon: 'tasks', group: 'main', order: 5, render: viewWork });

// ---------- Work settings (the foot of Work > Tasks) ----------

/**
 * "Work settings", folded at the foot of Tasks (they were a Settings page, far from the work): where the tasks are
 * kept stays open inside it; the time zone, your id in a planning file and "Another program" (tokens, webhooks,
 * limits) sit in its More. The commit subject has no field: Work's own default is used, an old value keeps working.
 */
export function workSettingsPart(w, { onSaved = () => {} } = {}) {
  const s = { ...w.settings };
  const projectPart = h('div.wk-where');
  const note = h('p.hint.wk-place-note', { role: 'status' });
  const paintNote = () => {
    const words = placeChangeWords(w, s);
    note.textContent = words || '';
    note.hidden = !words;
  };
  const paintProject = () => fill(projectPart, s.place !== 'project' ? null : [
    field('Project', h('select.field', { onchange: (e) => {
      s.project = e.target.value;
      paintNote();
    } },
      h('option', { value: '' }, 'Choose a project'), w.projects.map((p) => h('option', { value: p, selected: p === s.project }, p))), 'One of the projects of your workspace.'),
    field('Folder in the project', h('input.field.mono', { value: s.path, placeholder: 'docs/plans', autocapitalize: 'off', spellcheck: 'false', oninput: (e) => {
      s.path = e.target.value;
      paintNote();
    } }),
      'A folder inside the project. A planning list already there (deadlines.json) is used as it is.'),
  ]);
  paintProject();
  const where = panel({ id: 'work-place', icon: 'folder', title: 'Where your tasks are kept', desc: 'Your tasks are one file, in your AI brain or in a project. When that folder is a git repository, every computer that has it sees the same list.' },
    radioCards('work-place', [
      { value: 'brain', title: 'The AI brain', sub: 'ai_brain/work: on every computer that has your brain' },
      { value: 'project', title: 'A project', sub: 'A folder of one project, for a list that belongs to it' },
    ], s.place, (v) => {
      s.place = v;
      paintProject();
      paintNote();
    }),
    projectPart,
    note,
    saveBar('Save', async () => {
      await api('/api/work/settings', { place: s.place, project: s.project, path: s.path });
      onSaved(); // the page is drawn again from the new place
    }, 'Saved: Work uses this folder'));
  paintNote();
  const more = panel({ title: 'Dates and planning files' },
    field('Time zone', h('input.field', { value: s.timeZone, placeholder: 'This computer\'s own', autocapitalize: 'off', spellcheck: 'false', oninput: (e) => (s.timeZone = e.target.value.trim()) }), 'What "today" means for due dates. Empty: this computer\'s clock. Or a name such as Europe/Berlin.'),
    field('Your id in a planning file', h('input.field.mono', { id: 'owner-id', value: s.ownerId, autocapitalize: 'off', spellcheck: 'false', oninput: (e) => (s.ownerId = e.target.value.trim()) }), 'A planning tool\'s list names who does an item; this is the word it uses for you. Items with it are yours, and only the ones you added can be removed.'),
    saveBar('Save', () => api('/api/work/settings', { timeZone: s.timeZone, ownerId: s.ownerId })));
  return fold('work-settings', 'Work settings', where, fold('work-settings-more', 'More', more, calendarPanel(), accessPanel({ noList: !!w.problem })));
}
