// The model menu with its Effort step (web/chat/modelmenu.js, the steps and switches of web/chat/menu.js), without a
// browser: what it lists (past six models More models, the Effort row with the level now, the switches only where the
// chat can), the step beside the first menu (its side, the right and left arrows, Escape back to the row first), the
// switches that turn at once and turn back when the change failed, /effort opening at the step. The page itself is
// looked at in a real browser.
import assert from 'node:assert/strict';
import test from 'node:test';
import { FakeElement, byClass, texts } from './fakedom.mjs';
import { modelName as N } from '../../web/chat/words.js'; // the names are the page's own (words.js), whatever it calls an id

const docKeys = [];
document.addEventListener = (type, fn, capture) => docKeys.push({ type, fn, capture: !!capture });
document.removeEventListener = (type, fn) => {
  const i = docKeys.findIndex((x) => x.type === type && x.fn === fn);
  if (i >= 0) docKeys.splice(i, 1);
};
document.querySelector = () => null;
globalThis.window = { addEventListener() {}, removeEventListener() {} };
globalThis.innerWidth = 1440;
globalThis.innerHeight = 900;
Object.defineProperty(globalThis, 'navigator', { configurable: true, get: () => ({ platform: 'Linux x86_64', userAgent: '' }) });

function press(key, mods = {}) {
  let stopped = false;
  const e = { key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mods, defaultPrevented: false, isComposing: false,
    preventDefault() { this.defaultPrevented = true; }, stopPropagation() { stopped = true; } };
  for (const l of docKeys.filter((x) => x.type === 'keydown' && x.capture)) l.fn(e);
  if (!stopped) for (const l of docKeys.filter((x) => x.type === 'keydown' && !x.capture)) l.fn(e);
  return e;
}
const click = (b) => b.listeners.click({ currentTarget: b, target: b, preventDefault() {}, stopPropagation() {} });
const word = (n) => texts(n).join('').replace(/\s+/g, ' ').trim();
const labelOf = (b) => word(b.querySelector('.chat-menu-label'));

const M = await import('../../web/chat/menu.js');
const { EFFORT_NOTE, MAIN_MODELS, effortNow, modelMenu } = await import('../../web/chat/modelmenu.js');

const claude = { engine: { id: 'claude', capabilities: { ultracode: true } }, model: 'sonnet', effort: 'high', ultracode: false, lead: false,
  choices: { models: ['fable', 'opus', 'opus[1m]', 'sonnet', 'sonnet[1m]', 'haiku', 'opusplan'], efforts: ['low', 'medium', 'high', 'xhigh', 'max'], notListed: [] } };
const noop = () => true;

test('the menu lists Auto and six models, the rest behind More models, then one row Effort with the level now', () => {
  assert.equal(MAIN_MODELS, 6);
  const m = modelMenu(claude, { ultra: noop, lead: noop });
  const [models, more, effort] = m.sections;
  assert.deepEqual(models.items.map((x) => x.label), ['Auto', 'Fable', 'Opus', N('opus[1m]'), 'Sonnet', N('sonnet[1m]'), 'Haiku']);
  assert.deepEqual(models.items.filter((x) => x.current).map((x) => x.label), ['Sonnet'], 'one check, on the model chosen');
  assert.match(models.items[0].sub, /Claude Code's own model/, 'Auto keeps its one explaining line');
  assert.equal(more.items[0].label, 'More models');
  assert.deepEqual(more.items[0].step.sections[0].items.map((x) => x.label), [N('opusplan')]);
  assert.equal(more.items[0].end, '', 'the model chosen is in view: More models says nothing');
  assert.equal(modelMenu({ ...claude, model: 'opusplan' }, { ultra: noop }).sections[1].items[0].end, N('opusplan'), 'the one chosen behind it is named on the row');
  assert.equal(effort.items[0].label, 'Effort');
  assert.equal(effort.items[0].end, 'High');
  assert.equal(effortNow({ ...claude, effort: null }), 'Auto');
  assert.equal(modelMenu({ ...claude, choices: { ...claude.choices, models: ['opus', 'sonnet'] } }, { ultra: noop }).sections[1], null, 'six or fewer: no More models');
  assert.ok(!JSON.stringify(m.sections).includes('Default') && !JSON.stringify(m.sections).includes('Recommended'), 'no badge the state cannot back');
});

test('the Effort step: its note, Auto and the levels with one check, under them Ultracode and Lead model as switches, only where the chat can', () => {
  const step = modelMenu({ ...claude, lead: true }, { ultra: noop, lead: noop }).sections[2].items[0].step;
  assert.equal(step.note, EFFORT_NOTE);
  assert.match(EFFORT_NOTE, /more thorough/);
  assert.match(EFFORT_NOTE, /takes longer/);
  assert.match(EFFORT_NOTE, /limits/);
  assert.deepEqual(step.sections[0].items.map((x) => [x.label, x.current]), [['Auto', false], ['Low', false], ['Medium', false], ['High', true], ['Extra high', false], ['Max', false]]);
  assert.deepEqual(step.sections[1].items.map((x) => [x.label, x.toggle, x.on]), [['Ultracode', true, false], ['Lead model', true, true]]);
  assert.match(step.sections[1].items[0].sub, /plan or money/, 'Ultracode says it uses more');
  // Another coding tool: no Lead model; Ultracode only where its capabilities say so, and while it is on it decides.
  const other = { ...claude, engine: { id: 'opencode', label: 'OpenCode', capabilities: {} }, effort: 'low' };
  assert.deepEqual(modelMenu(other, { ultra: noop, lead: null }).sections[2].items[0].step.sections[1].items, []);
  const over = modelMenu({ ...other, ultracode: true, engine: { ...other.engine, capabilities: { ultracode: true } } }, { ultra: noop, lead: null });
  assert.equal(over.sections[2].items[0].end, 'Highest');
  assert.match(over.sections[2].items[0].step.note, /^Ultracode is on: the highest effort/);
  assert.deepEqual(over.sections[2].items[0].step.sections[1].items.map((x) => x.label), ['Ultracode']);
});

function control() {
  const from = new FakeElement('button');
  document.body.append(from);
  return from;
}
const menus = () => byClass(document.body, 'chat-menu');

test('on a desktop: menuitemradio with a check at the one chosen, numbers on the models only, Effort opens a second menu beside the first', async () => {
  const from = control();
  const acts = [];
  const spec = modelMenu(claude, { ultra: (on) => acts.push(['ultra', on]), lead: (on) => (acts.push(['lead', on]), false) });
  const picked = M.openMenu({ from, ...spec });
  const menu = menus().at(-1);
  assert.ok(menu.className.includes('chat-menu-checkend'), 'the check at the right of its row');
  const rows = byClass(menu, 'chat-menu-item');
  assert.deepEqual(rows.map(labelOf), ['Auto', 'Fable', 'Opus', N('opus[1m]'), 'Sonnet', N('sonnet[1m]'), 'Haiku', 'More models', 'Effort']);
  assert.deepEqual(rows.slice(0, 7).map((b) => b.getAttribute('role')), Array(7).fill('menuitemradio'));
  assert.deepEqual(rows.slice(0, 7).map((b) => b.getAttribute('aria-checked')), ['false', 'false', 'false', 'false', 'true', 'false', 'false']);
  assert.deepEqual(rows.map((b) => b.getAttribute('aria-keyshortcuts')), ['1', '2', '3', '4', '5', '6', '7', null, null], 'no number on a row that opens a step');
  assert.equal(rows[8].getAttribute('role'), 'menuitem');
  assert.equal(rows[8].getAttribute('aria-haspopup'), 'menu');
  assert.equal(word(rows[8].querySelector('.chat-menu-end')), 'High', 'the level now, muted at its right');
  assert.equal(byClass(rows[4], 'chat-menu-mark')[0].children.length, 1, 'the check on the one chosen');
  assert.equal(byClass(rows[3], 'chat-menu-mark')[0].children.length, 0, 'none on the others');
  assert.equal(labelOf(document.activeElement), 'Sonnet', 'the keyboard starts on the one chosen');
  press('End');
  assert.equal(labelOf(document.activeElement), 'Effort');
  press('ArrowRight');
  assert.equal(menus().length, 2, 'the step: a second menu');
  const side = menus().at(-1);
  assert.ok(side.className.includes('chat-menu-side'));
  assert.equal(rows[8].getAttribute('aria-expanded'), 'true');
  assert.equal(word(side.querySelector('.chat-menu-note')), EFFORT_NOTE);
  assert.equal(labelOf(document.activeElement), 'High', 'the keyboard on the level chosen');
  const steps = byClass(side, 'chat-menu-item');
  assert.deepEqual(steps.map(labelOf), ['Auto', 'Low', 'Medium', 'High', 'Extra high', 'Max', 'Ultracode', 'Lead model']);
  assert.deepEqual(steps.slice(6).map((b) => [b.getAttribute('role'), b.getAttribute('aria-checked')]), [['switch', 'false'], ['switch', 'false']]);
  assert.deepEqual(steps.map((b) => b.getAttribute('aria-keyshortcuts')), ['1', '2', '3', '4', '5', '6', null, null], 'in the step its levels carry the numbers');
  // A switch turns at once and the menu stays; one whose change failed turns back.
  click(steps[6]);
  assert.equal(steps[6].getAttribute('aria-checked'), 'true');
  click(steps[7]);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(acts, [['ultra', true], ['lead', true]]);
  assert.equal(steps[7].getAttribute('aria-checked'), 'false', 'Lead model failed: back off');
  assert.ok(M.menuOpen(), 'a switch leaves the menu open');
  // Escape: the step closes first, the keyboard back on Effort; the left arrow does the same.
  press('Escape');
  assert.equal(menus().length, 1);
  assert.ok(M.menuOpen());
  assert.equal(labelOf(document.activeElement), 'Effort');
  assert.equal(rows[8].getAttribute('aria-expanded'), 'false');
  click(rows[8]); // Enter or a press
  assert.equal(menus().length, 2);
  press('ArrowLeft');
  assert.equal(menus().length, 1);
  press('ArrowRight');
  press('2');
  assert.equal(await picked, 'effort:low', 'a number picks a level in the step');
  assert.equal(menus().length, 0, 'both menus gone');
});

test('More models is a step too; /effort opens the menu at the Effort step, and its key with the menu open goes there', async () => {
  const from = control();
  const spec = modelMenu(claude, { ultra: noop });
  const p = M.openMenu({ from, ...spec });
  click(byClass(menus().at(-1), 'chat-menu-item').find((b) => labelOf(b) === 'More models'));
  assert.deepEqual(byClass(menus().at(-1), 'chat-menu-item').map(labelOf), [N('opusplan')]);
  press('1');
  assert.equal(await p, 'model:opusplan');
  // /effort: at the step at once.
  const q = M.openMenu({ from, ...spec, opens: 'effort' });
  assert.equal(menus().length, 2);
  assert.equal(labelOf(document.activeElement), 'High');
  press('Escape');
  press('Escape');
  assert.equal(await q, null, 'Escape twice: the step, then the menu');
  // The model key opened it; the effort key goes to the step; the same key again closes it.
  const r = M.openMenu({ from, ...spec, key: true });
  assert.equal(await M.openMenu({ from, ...spec, key: true, opens: 'effort' }), null);
  assert.equal(menus().length, 2, 'at the step');
  assert.equal(await M.openMenu({ from, ...spec, key: true }), null);
  assert.equal(menus().length, 1, 'the model key: back to the models');
  await M.openMenu({ from, ...spec, key: true });
  assert.ok(!M.menuOpen(), 'the same key a second time closes it');
  assert.equal(await r, null);
});

test('the step opens to the side that has room, over the first menu where neither side has, and inside the window', () => {
  const view = { width: 1280, height: 800 };
  const size = { width: 300, height: 320 };
  const row = { top: 700, bottom: 732 };
  assert.equal(M.placeStep(row, { left: 300, right: 580 }, size, view).left, 584, 'at the right');
  assert.equal(M.placeStep(row, { left: 860, right: 1140 }, size, view).left, 556, 'at the left where the right has no room');
  assert.equal(M.placeStep(row, { left: 40, right: 320 }, size, { width: 500, height: 800 }).left, 40, 'over it in a narrow window');
  const p = M.placeStep(row, { left: 300, right: 580 }, size, view);
  assert.equal(p.top + p.maxHeight, 738, 'its bottom level with the row');
  const short = M.placeStep({ top: 60, bottom: 92 }, { left: 300, right: 580 }, size, { width: 1280, height: 300 });
  assert.ok(short.top >= 8 && short.top + short.maxHeight <= 292, 'a short window: inside it, cut to it');
});

test('CHATDESK2-4: Ultracode and Lead model say the same words in the model menu and in This session on a phone', async () => {
  const M = await import('../../web/chat/modelmenu.js');
  assert.equal(M.LEAD_SAID, 'Hands parts to faster and stronger models');
  assert.match(M.ultraSaid(true), /^Plans the work out to agents; uses more of your plan or money$/);
  assert.match(M.ultraSaid(false), /^The model thinks as hard as it can; uses more of your plan or money$/);
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('../../web/chat/composer.js', import.meta.url), 'utf8');
  assert.match(src, /sub: ultraSaid\(claude\)/, 'the phone sheet takes the menu\'s words');
  assert.match(src, /sub: LEAD_SAID/);
  assert.doesNotMatch(src, /Hands parts to other models/, 'one sentence for one switch');
});
