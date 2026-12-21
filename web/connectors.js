// Connectors (#/connectors, #/connectors/suggested, a sheet #/connectors/c/<name>; ?project=<dir> and ?chat=<id> in
// the query): every connector the coding tool can use on the open computer, for every project or one project, with
// its state and its cost; Add connector with a review; Suggested by project. A connector is "something outside the
// project your coding tool can use". The sheet of one connector is web/connectorsheet.js.
import { api, btn, closeSheet, fill, h, link, machine, toast } from './lib.js';
import { addConnector, pickBody, reviewCards } from './connectoradd.js';
import { registryResults, suggestedPart } from './connectorsuggest.js';
import { connectorSheet, KIND_WORDS, bareAddress, num, originOf, plural } from './connectorsheet.js';
import { navChanged, registerPage } from './registry.js';
import { emptyState, errorBox, fold, groupHead, skeletonRows as skeleton, tabBar } from './shell.js';
import { icon } from './icons.js';
import { store } from './store.js';

export const INTRO = 'A connector lets your coding tool use something outside the project: your code host, a database, a browser, an error tracker. Each one adds its tools to what the coding tool can call, so keep the ones you use.';
// The parts that wait for the server's add (K2) and its suggestions (K8): not shown before they work.
const READY = { add: true, suggested: true }; // the engine (add) and what is known (suggest) are merged
/** The other computers of this dashboard that answer (Copy to another computer): [{ machine, label }]. */
const otherComputers = () => store.all.filter((m) => m.machine !== (machine.current ?? null) && (m.machine === null || m.status === 'online')).map((m) => ({ machine: m.machine, label: m.machineLabel || m.machine }));

/** A row's state at its end, in the page's words. */
const STATE = { works: 'Works', signin: 'Needs a sign-in', key: 'Needs its key', failed: 'Failed', untested: 'Not tested yet', off: 'Off here', waiting: 'Waiting for your yes', fresh: 'New' };
// A row linked with a panel's code whose key ends within seven days, or ended: under Needs you, whatever its state.
const renewing = (c) => !!(c.link && c.link.ends);
export const RENEW_WORD = 'Needs a new code';
export const stateWord = (c) => (renewing(c) ? RENEW_WORD : STATE[c.state] || STATE.untested);
const NEEDS = ['signin', 'key', 'failed', 'waiting'];
const needsYou = (c) => c.held !== 'own' && (NEEDS.includes(c.state) || renewing(c));
// A connector added outside Hoprig and seen for the first time: nothing to press, so it is New, not Needs you.
const isNew = (c) => c.held !== 'own' && c.state === 'fresh';
const isOff = (c) => c.offHere || c.state === 'off';
/** How many rows wait for him (the rows under Needs you). */
export const needsCount = (list) => list.filter(needsYou).length;

/** The groups of Added in their order, only those that hold something: [{ key, title, folded, rows }]. */
export function groupsOf(list, project) {
  const own = list.filter((c) => c.held === 'own');
  const rest = list.filter((c) => c.held !== 'own');
  const plain = rest.filter((c) => !needsYou(c) && !isNew(c) && !isOff(c));
  return [
    { key: 'needs', title: 'Needs you', folded: false, rows: rest.filter(needsYou) },
    { key: 'new', title: 'New', folded: false, rows: rest.filter(isNew) },
    { key: 'project', title: project ? 'For this project' : 'For one project', folded: false, rows: plain.filter((c) => c.scope === 'project') },
    { key: 'every', title: 'For every project', folded: false, rows: plain.filter((c) => c.scope !== 'project') },
    { key: 'off', title: 'Off here', folded: true, rows: rest.filter((c) => !needsYou(c) && !isNew(c) && isOff(c)) },
    { key: 'own', title: 'Hoprig\'s own', folded: true, rows: own },
  ].filter((g) => g.rows.length);
}

/** A row's lines under its name: what it is with its tools and their cost; then its origin when not Hoprig's. */
export function rowLines(c) {
  const b = c.brings || {};
  const what = c.kind === 'address' ? c.host || bareAddress(c.runs && c.runs.address) : KIND_WORDS.program;
  const parts = [what, Number.isFinite(b.tools) ? plural(b.tools, 'tool') : null, Number.isFinite(b.tokens) ? `${b.how === 'measured' ? '' : 'about '}${num(b.tokens)} tokens` : null].filter(Boolean);
  return [parts.join(' · '), originOf(c)].filter(Boolean);
}

/**
 * The line above the list: what the connectors on here cost; null with none. Claude Code names a connector's tools in
 * the first request and loads them when a task needs them (K1, measured): the second sentence unless the server says
 * otherwise (cost.onDemand false). cost: { count?, tools, tokens, how, at, measured?: { tokens, at } } (cost.mjs).
 */
export function costLine(list, cost, projectName) {
  const on = list.filter((c) => c.held !== 'own' && !isOff(c) && c.state !== 'waiting');
  const n = cost && Number.isFinite(cost.count) ? cost.count : on.length;
  if (!n || !cost || !Number.isFinite(cost.tokens)) return null;
  const head = `In ${projectName || 'every project'}: ${plural(n, 'connector')}, ${plural(cost.tools || 0, 'tool')}, about ${num(cost.tokens)} tokens`;
  const tail = cost.onDemand === false ? ' in every request.' : ' when their tools are used; Claude Code loads them when a task needs them.';
  const m = cost.measured && Number.isFinite(cost.measured.tokens) ? cost.measured.tokens : null;
  return `${head}${tail}${m === null ? '' : ` Measured in your last chat here: ${num(m)}.`}`;
}

/** Where the address points: { part, sheet, project, chat }. */
export function placeOf(sub, query) {
  const s = String(sub || '');
  const m = /^c\/(.+)$/.exec(s);
  let sheet = null;
  if (m) {
    try {
      const n = decodeURIComponent(m[1]);
      if (n.length <= 80 && !/[/\u0000-\u001f]/.test(n)) sheet = n;
    } catch {
      /* not a name */
    }
  }
  return { part: s === 'suggested' ? 'suggested' : 'added', sheet, project: (query && query.get('project')) || null, chat: (query && query.get('chat')) || null };
}
/** The address of a place (the other way round). */
export function addressOf({ part = 'added', sheet = null, project = null, chat = null }) {
  const q = new URLSearchParams();
  if (project) q.set('project', project);
  if (chat) q.set('chat', chat);
  const qs = q.toString();
  return `#/connectors${sheet ? `/c/${encodeURIComponent(sheet)}` : part === 'suggested' ? '/suggested' : ''}${qs ? `?${qs}` : ''}`;
}

/** One row: the whole row is a button that opens the sheet. */
const row = (c, open) => h('button.row.cn-row', { type: 'button', onclick: () => open(c) },
  h('span.row-icon', icon('plug')),
  h('span.row-main',
    h('span.row-title', c.title || c.name),
    rowLines(c).map((l) => h('span.row-sub', l)),
    c.for ? h('span.row-sub.cn-for', c.for) : null),
  h(`span.badge.cn-state.is-${c.state}`, stateWord(c)));

/** The part Added: the cost line, the groups, or the empty sentence. ctx: { project, projectName, open, suggested }. */
export function addedPart(data, ctx) {
  const list = data.connectors || [];
  // A new install: the page's intro says what a connector is; here the one way on (the head has Add connector too).
  if (!list.length) {
    return ctx.suggested
      ? emptyState('plug', 'No connector yet. Suggested shows what fits your projects.', h('a.btn.primary', { href: link(addressOf({ part: 'suggested', project: ctx.project || null })) }, 'See suggested'))
      : emptyState('plug', 'No connector yet.');
  }
  const cost = costLine(list, data.cost, ctx.projectName);
  return h('div.cn-added',
    cost ? h('p.cn-cost', cost) : null,
    groupsOf(list, ctx.project).map((g) => {
      const rows = h('div.rows', g.rows.map((c) => row(c, ctx.open)));
      return g.folded ? fold(`connectors.${g.key}`, `${g.title} (${g.rows.length})`, rows) : h('section.cn-group', groupHead(g.title, g.rows.length), rows);
    }));
}

// ---------- the menu entry's number: the rows under Needs you ----------
let count = 0;
function setCount(n) {
  if (Number.isFinite(n) && n !== count) {
    count = n;
    navChanged();
  }
}
async function pollCount() {
  try {
    setCount(needsCount((await api('/api/connectors')).connectors || []));
  } catch {
    /* logged out, offline or an older computer: keep the last */
  }
}
if (typeof window !== 'undefined' && typeof location !== 'undefined' && location.pathname && !location.pathname.startsWith('/login') && typeof setInterval === 'function' && typeof document !== 'undefined' && document.readyState) {
  pollCount();
  setInterval(pollCount, 60_000);
}

function viewConnectors({ frame, sub, query }) {
  store.viewing = null;
  const place = placeOf(sub, query);
  let alive = true;
  let data = null;
  let projects = [];
  let notice = null; // { text, undo } after a Remove
  const projectName = () => (place.project ? (projects.find((p) => p.path === place.project) || {}).name || place.project.split(/[\\/]/).pop() : '');
  const picker = h('select.field.sk-picker', { id: 'cn-for' }, h('option', { value: '' }, 'Every project'), place.project ? h('option', { value: place.project, selected: true }, place.project) : null);
  const noticeBox = h('div');
  const partBox = h('div.cn-part', skeleton(3));
  let part = READY.suggested ? place.part : 'added';
  let suggest = null; // GET /api/connectors/suggest
  let words = '';
  const PARTS = [['added', 'Added'], ['suggested', 'Suggested']];
  const tabs = tabBar('Parts of Connectors', [], part, (id) => show(id));
  const paintTabs = () => {
    // A count only when there is one: what waits for him under Added.
    const n = { added: data ? needsCount(data.connectors || []) : 0, suggested: 0 };
    tabs.update(PARTS.map(([id, label]) => ({ id, label, href: link(addressOf({ part: id, project: place.project })), count: n[id] || undefined })), part);
  };
  function show(id) {
    part = id;
    paintTabs();
    paintPart();
  }
  const search = h('input.field', { type: 'search', placeholder: 'Search by name: GitHub, Sentry, Postgres…', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', 'aria-label': 'Search connectors' });
  let typing = null;
  search.addEventListener('input', () => {
    clearTimeout(typing);
    typing = setTimeout(() => {
      words = search.value.trim();
      loadSuggest();
    }, 250);
  });
  const regBox = h('div.cn-found', { 'aria-live': 'polite' });
  const reviewPick = async (x, b) => {
    if (b) b.disabled = true;
    try {
      const body = x.from ? x : await pickBody(x);
      if (!body) return;
      const names = await reviewCards(body, ctx());
      if (names.length) {
        await load();
        openByName(names[0]);
      }
    } catch (e) {
      toast(e, { kind: 'error' });
    } finally {
      if (b && b.isConnected) b.disabled = false;
    }
  };
  const registry = async (b) => {
    const q = search.value.trim();
    b.disabled = true;
    fill(regBox, skeleton(2));
    try {
      registryResults(regBox, await api('/api/connectors/registry', { q }), (x, bb) => reviewPick({ ...x, registry: true }, bb));
    } catch (e) {
      fill(regBox, errorBox(e));
    } finally {
      if (b.isConnected) b.disabled = false;
    }
  };
  function paintPart() {
    if (part === 'suggested') {
      if (!suggest) return fill(partBox, search, skeleton(2));
      if (suggest.error) return fill(partBox, search, errorBox(suggest.error));
      return fill(partBox, search, suggestedPart(suggest, { projectName: projectName(), q: words, review: reviewPick, registry }), regBox);
    }
    if (data) fill(partBox, addedPart(data, ctx()));
  }
  async function loadSuggest() {
    try {
      suggest = await api(`/api/connectors/suggest?${new URLSearchParams({ ...(place.project ? { project: place.project } : {}), ...(words ? { q: words } : {}) })}`);
    } catch (e) {
      suggest = { error: e.message };
    }
    if (alive && part === 'suggested') paintPart();
  }
  frame({
    title: 'Connectors',
    page: 'connectors',
    intro: INTRO,
    primary: READY.add ? { label: 'Add connector', icon: 'plus', onclick: () => addConnector({ ...ctx(), openByName }) } : null,
    body: [READY.suggested ? tabs : null, h('div.sk-for', h('label.sk-for-label', { for: 'cn-for' }, 'Connectors for:'), picker), noticeBox, partBox],
  });

  const ctx = () => ({ project: place.project, projectName: projectName(), chat: place.chat, suggested: READY.suggested, computers: otherComputers(), stateWord, open, openByName, reload: load, removed });
  const openByName = (name) => {
    const c = data && data.connectors.find((x) => x.name === name);
    if (c) open(c);
  };
  async function open(c) {
    history.replaceState(null, '', link(addressOf({ ...place, part, sheet: c.name })));
    await connectorSheet(c, ctx());
    if (alive) history.replaceState(null, '', link(addressOf({ ...place, part, sheet: null, chat: null })));
  }
  function removed(name, undo) {
    notice = { text: `${name} was removed.`, undo };
    closeSheet();
    load();
  }
  function paintNotice() {
    if (!notice) return fill(noticeBox);
    const undo = notice.undo ? btn('small secondary', { icon: 'refresh', label: 'Undo', onclick: async (e) => {
      e.currentTarget.disabled = true;
      try {
        await api('/api/connectors/undo', { undo: notice.undo });
        notice = { text: 'Undone.' };
      } catch (er) {
        notice = { text: er.message };
      }
      load();
    } }) : null;
    fill(noticeBox, h('div.banner.ok-box.cn-notice', { role: 'status' }, icon('check', { size: 18 }), h('span', notice.text), undo));
  }

  let opened = false;
  async function load() {
    try {
      data = await api(`/api/connectors${place.project ? `?project=${encodeURIComponent(place.project)}` : ''}`);
    } catch (e) {
      if (alive) fill(partBox, errorBox(e), btn('secondary', { icon: 'refresh', label: 'Try again', onclick: load }));
      return;
    }
    if (!alive) return;
    setCount(needsCount(data.connectors || []));
    paintNotice();
    if (READY.suggested) paintTabs();
    paintPart();
    if (READY.suggested && !suggest) loadSuggest();
    if ((data.connectors || []).some((c) => c.fresh)) api('/api/connectors/seen', place.project ? { project: place.project } : {}).catch(() => {});
    if (place.sheet && !opened) {
      opened = true;
      const c = data.connectors.find((x) => x.name === place.sheet);
      if (c) open(c);
    }
  }
  async function loadProjects() {
    const pj = await api('/api/pcsetup/projects').catch(() => null);
    if (!alive) return;
    projects = pj ? [...pj.workspaces.map((w) => ({ path: w.dir, name: w.name })), ...pj.repos.map((r) => ({ path: r.dir, name: r.rel }))].sort((a, b) => a.name.localeCompare(b.name)) : [];
    const known = projects.some((p) => p.path === place.project);
    fill(picker,
      h('option', { value: '' }, 'Every project'),
      projects.length ? h('optgroup', { label: 'Projects' }, projects.map((p) => h('option', { value: p.path, selected: p.path === place.project }, p.name))) : null,
      place.project && !known ? h('option', { value: place.project, selected: true }, place.project) : null);
    picker.value = place.project || '';
    paintPart(); // the project's name is known now
  }
  picker.addEventListener('change', () => location.replace(link(addressOf({ part, project: picker.value || null }))));
  load();
  loadProjects();
  return () => {
    alive = false;
  };
}

registerPage({ id: 'connectors', title: 'Connectors', icon: 'plug', group: 'more', order: 22, perComputer: true, render: viewConnectors, badge: () => count });
