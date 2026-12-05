// The switch rule (web/shell.js keepSwitch, used by toggle): a switch flips at once; when its save is refused it goes
// back to what it was and the refusal is said once, in the server's own words. A page that says it itself during the
// save is not doubled; a Cancel goes back quietly. The source walk holds that no listener keeps a turn-back of its own.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test, { mock } from 'node:test';
import { fileURLToPath } from 'node:url';
import { byClass, texts } from '../chat/fakedom.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
globalThis.localStorage = { getItem: () => null, setItem() {} };
globalThis.window.dispatchEvent ||= () => true;
let answer = { status: 200, body: {} };
const sent = [];
globalThis.fetch = async (url, o) => {
  sent.push({ url: String(url), body: o && o.body ? JSON.parse(o.body) : null });
  const { status, body } = answer;
  return { ok: status < 400, status, headers: { get: () => 'application/json' }, json: async () => body, text: async () => JSON.stringify(body) };
};
const { ApiError, api } = await import('../../web/lib.js');
const { NO_CHANGE, toggle } = await import('../../web/shell.js');
const { schedulesPart } = await import('../../web/automation.js');

const errorToasts = () => document.body.querySelectorAll('.toast.error');
const said = () => errorToasts().map((t) => texts(t).join(''));
const clear = () => {
  for (const t of errorToasts()) t.remove();
  answer = { status: 200, body: {} };
  sent.length = 0;
};
/** Flips the switch as a press does (the browser turns it first), then lets its change listener run to its end. */
async function flip(input) {
  input.checked = !input.checked;
  await input.listeners.change({ target: input });
}
const markOf = (row) => byClass(row, 'saved-mark')[0].textContent || '';

test('a switch whose save answers 400 goes back and shows the server\'s reason, and no Saved', async () => {
  clear();
  answer = { status: 400, body: { error: 'The gateway alpha is not running.' } };
  const row = toggle('Share alpha', false, (on) => api('/api/gateways/alpha/share', { on }));
  const input = byClass(row, 'switch')[0];
  await flip(input);
  assert.deepEqual(sent.map((x) => x.body), [{ on: true }], 'it was sent at once');
  assert.equal(input.checked, false, 'back to what it was');
  assert.deepEqual(said(), ['The gateway alpha is not running.']);
  assert.equal(markOf(row), '', 'no Saved for a refusal');
});

test('a page that says the refusal itself during the save is not said twice, and the switch still goes back', async () => {
  clear();
  answer = { status: 400, body: { error: 'Schedules are held on this computer' } };
  const st = { settings: { schedules: { enabled: false, atOnce: 1 }, paused: false }, schedules: [], timeZone: 'UTC' };
  const [settings] = schedulesPart(st, { reload() {}, addSchedule() {} });
  const input = byClass(settings, 'switch')[0];
  await flip(input);
  assert.equal(input.checked, false, 'Run schedules goes back');
  assert.equal(said().length, 1, 'one error toast');
  assert.match(said()[0], /^Schedules are held on this computer\. Nothing was changed/);
});

test('a Cancel goes back with nothing said; a sign-in that ended says nothing on the page', async () => {
  clear();
  const cancel = toggle('Open alpha to the internet', false, async () => { throw NO_CHANGE; });
  await flip(byClass(cancel, 'switch')[0]);
  assert.equal(byClass(cancel, 'switch')[0].checked, false);
  const out = toggle('Share alpha', true, async () => { throw new ApiError('Signed out', 401); }, null);
  byClass(out, 'switch')[0].checked = true; // on, as drawn
  await flip(byClass(out, 'switch')[0]);
  assert.equal(byClass(out, 'switch')[0].checked, true, 'back to on');
  assert.deepEqual(said(), []);
});

test('a fault of the page goes back and says one plain sentence, its own words only in the console', async (t) => {
  clear();
  const logged = mock.method(console, 'error', () => {});
  t.after(() => logged.mock.restore());
  const row = toggle('Share alpha', false, async () => { throw new TypeError('x is not a function'); });
  await flip(byClass(row, 'switch')[0]);
  assert.equal(byClass(row, 'switch')[0].checked, false);
  assert.deepEqual(said(), ['That did not work. Try again, or reload the page.']);
  assert.equal(logged.mock.callCount(), 1);
});

test('a save that keeps it shows Saved; false (a Save button keeps it) stays flipped with no Saved', async () => {
  clear();
  const kept = toggle('Share alpha', false, (on) => api('/api/gateways/alpha/share', { on }));
  await flip(byClass(kept, 'switch')[0]);
  assert.equal(byClass(kept, 'switch')[0].checked, true);
  assert.equal(markOf(kept), 'Saved');
  const later = toggle('Behind an HTTPS proxy', false, () => false);
  await flip(byClass(later, 'switch')[0]);
  assert.equal(byClass(later, 'switch')[0].checked, true, 'stays as he set it until Save');
  assert.equal(markOf(later), '');
  assert.deepEqual(said(), []);
});

// The source walk: a listener's own turn-back is `<switch>.checked = !<value>`; every switch goes back through
// keepSwitch instead. The few left say why, and each is still in the code.
const LEFT = {
  'web/shell.js': ['input.checked = !on', 'the one shared turn-back: keepSwitch'],
  'web/leadswitch.js': ['input.checked = !input.checked', 'Enter turns the switch as Space does: a press, not a turn-back'],
  'web/chat/rail.js': ['sw.checked = !sw.checked', 'the Hands-off switch shows the state the chat reports; its act asks first'],
  'web/sessiondefaults.js': ['e.target.checked = !on', 'Allow bypass asks first: it stays as it was until the OK and the answer'],
};
const files = (dir) => fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((d) => (d.isDirectory()
  ? (d.name === 'vendor' ? [] : files(`${dir}/${d.name}`)) : d.name.endsWith('.js') ? [`${dir}/${d.name}`] : []));

test('no listener of web/ keeps a turn-back of its own: a switch goes back through keepSwitch', () => {
  const found = [];
  for (const f of files('web')) {
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
    for (const m of src.matchAll(/[\w.()[\]']+\.checked\s*=\s*!\s*[\w.]+/g)) if (!(LEFT[f] && m[0] === LEFT[f][0])) found.push(`${f}: ${m[0]}`);
  }
  assert.deepEqual(found, []);
  for (const [f, [line]] of Object.entries(LEFT)) assert.ok(fs.readFileSync(path.join(ROOT, f), 'utf8').includes(line), `${f} still has ${line}`);
});

test('the walk finds a turn-back where there is one', () => {
  const src = 'catch (e) { row.querySelector(\'input\').checked = !v; toast(e); }';
  assert.deepEqual([...src.matchAll(/[\w.()[\]']+\.checked\s*=\s*!\s*[\w.]+/g)].map((m) => m[0]), ['row.querySelector(\'input\').checked = !v']);
});
