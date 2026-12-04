// WORKREST-4: a schedule's run that stopped at a step that needed an OK is a row under Today's Needs you, with the
// schedule's name, the step, and the way to the setting that allows it (web/work.js asksRows).
import assert from 'node:assert/strict';
import test from 'node:test';
import { texts } from '../chat/fakedom.mjs';

globalThis.location ||= { hash: '#/work', pathname: '/', search: '', protocol: 'http:', hostname: 'localhost', origin: 'http://localhost', href: '', replace() {} };
globalThis.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.matchMedia ||= () => ({ matches: false, addEventListener() {} });

const { asksRows } = await import('../../web/work.js');

test('WORKREST-4: one Needs you row per stopped run, named by its schedule, opening Schedules', () => {
  const rows = asksRows([{ title: 'run by itself in shop', scheduleLabel: 'Nightly look', asks: 'Bash' }, { title: 'run by itself in app', scheduleLabel: null, asks: 'Bash, Edit' }]);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].getAttribute('href'), '#/work/schedules');
  const said = texts(rows[0]).join(' ');
  assert.match(said, /Stopped: "Nightly look" needed your OK \(Bash\)/);
  assert.match(said, /change "What it may do without asking" on the schedule/);
  assert.match(texts(rows[1]).join(' '), /"run by itself in app" needed your OK \(Bash, Edit\)/);
  assert.deepEqual(asksRows([]), []);
});
