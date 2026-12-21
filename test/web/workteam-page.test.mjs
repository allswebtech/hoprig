// The screens of HG15 and HG16 in the page tests' stand-in DOM: Work → Team → People (a person's row says whether his
// Telegram is linked; no bot yet points to Settings → Team chat), Settings → Team chat (the token field hides what is
// typed; a bot that is set shows its name and never the token), and Today's Meetings (nothing until a calendar is
// given; then today and tomorrow with their times, and only the calendar's host in Work settings).
import assert from 'node:assert/strict';
import test from 'node:test';
import { FakeElement, texts } from '../chat/fakedom.mjs';

globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.location ??= { hostname: '127.0.0.1', pathname: '/', hash: '', origin: 'http://127.0.0.1' };
globalThis.window.dispatchEvent ||= () => true;
const answers = {};
globalThis.fetch = async (u) => {
  const a = answers[String(u).replace(/^.*?(\/api\/)/, '/api/').split('?')[0]];
  if (!a) return { status: 404, ok: false, json: async () => ({ error: 'no such route' }) };
  return { status: 200, ok: true, json: async () => a };
};
const { h } = await import('../../web/lib.js');
const T = await import('../../web/workteam.js');
const M = await import('../../web/workmeetings.js');
await import('../../web/teamchat.js');
const { registeredSettingsPages } = await import('../../web/registry.js');
const all = (n, out = []) => {
  if (n instanceof FakeElement) {
    out.push(n);
    for (const c of n.children) all(c, out);
  }
  return out;
};
const words = (n) => texts(n).join(' ').replace(/\s+/g, ' ');

test('People: none yet says what it is for and where the bot is set up; a person says whether his Telegram is linked', async () => {
  answers['/api/work/team'] = { bot: { set: false }, people: [], code: null };
  let box = h('div');
  await T.paintPeople(box).ready;
  assert.ok(words(box).includes(T.PEOPLE_HINT));
  assert.ok(words(box).includes(T.NO_BOT));
  assert.ok(words(box).includes('Add a person'));
  answers['/api/work/team'] = { bot: { set: true, username: 'team_desk_test_bot', running: true, error: null }, people: [{ id: 'ravi', name: 'Ravi', role: 'design', linked: true, chatName: 'Ravi K', linkedAt: '2026-12-20T10:00:00Z' }, { id: 'ana', name: 'Ana', role: '', linked: false }], code: null };
  box = h('div');
  await T.paintPeople(box).ready;
  const w = words(box);
  assert.ok(w.includes('Ravi') && w.includes('Role: design · Telegram linked (Ravi K)'), w);
  assert.ok(w.includes('Ana') && w.includes('Telegram not linked yet'), w);
  assert.ok(!w.includes(T.NO_BOT), 'a bot is set');
});

test('Settings → Team chat: the token is typed into a hidden field; a set bot shows its name only', async () => {
  const page = registeredSettingsPages().find((p) => p.id === 'team-chat');
  assert.equal(page.title, 'Team chat');
  answers['/api/work/team'] = { bot: { set: false }, people: [], code: null };
  let [box] = page.render({ isAlive: () => true });
  await box.ready;
  const field = all(box).find((x) => x.tag === 'input');
  assert.equal(field.attrs.type ?? field.type, 'password');
  assert.ok(words(box).includes('BotFather'));
  answers['/api/work/team'] = { bot: { set: true, username: 'team_desk_test_bot', running: true, error: null }, people: [], code: null };
  [box] = page.render({ isAlive: () => true });
  await box.ready;
  assert.ok(words(box).includes('Bot @team_desk_test_bot'));
  assert.ok(!all(box).some((x) => x.tag === 'input'), 'no token field once it is set');
  assert.equal(await page.summary(), 'Bot @team_desk_test_bot');
});

test('Meetings: nothing until a calendar is given; then today and tomorrow, with times; Work settings shows the host only', async () => {
  answers['/api/work/calendar'] = { set: false };
  let slot = h('div');
  await M.paintMeetings(slot);
  assert.equal(slot.children.length, 0, 'nothing on Today');
  answers['/api/work/calendar'] = { set: true, host: 'calendar.google.com', at: '2026-12-21T03:30:00Z', days: [
    { date: '2026-12-21', events: [{ start: '10:00', end: '10:15', title: 'Stand-up', where: 'Room 2', allDay: false }] },
    { date: '2026-12-22', events: [{ start: null, end: null, title: 'Office closed', where: '', allDay: true }] }] };
  slot = h('div');
  await M.paintMeetings(slot);
  const w = words(slot);
  for (const x of ['Meetings', 'Today', 'Stand-up', '10:00 to 10:15 · Room 2', 'Tomorrow', 'Office closed', 'All day']) assert.ok(w.includes(x), `${x} in: ${w}`);
  const panel = M.calendarPanel();
  await panel.ready;
  assert.ok(words(panel).includes('Read from your calendar at calendar.google.com, only read.'));
});
