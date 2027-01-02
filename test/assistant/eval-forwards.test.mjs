import test from 'node:test';
import assert from 'node:assert/strict';
import { withForwards } from './eval/forwarded.mjs';
import { CASES } from './eval/cases.mjs';

const names = (trace) => withForwards(trace).map((t) => t.call);

test('the graders see the calls a look, a start, a steer and a do_act were sent on to', () => {
  const look = { call: 'look', input: { facts: [{ id: 'session.screen', args: { session: 'web-ui' } }, { id: 'attention', args: { show: 'rules' } }, { id: 'work.list' }] } };
  assert.deepEqual(withForwards([look]).slice(1), [
    { call: 'read_session', input: { session: 'web-ui' } },
    { call: 'read_attention', input: { show: 'rules' } },
    { call: 'manage_work', input: { action: 'list' } },
  ]);
  assert.deepEqual(names([{ call: 'start_work', input: { folder: '/tmp/x', message: 'do it' } }]), ['start_work', 'start_chat']);
  assert.deepEqual(names([{ call: 'steer_work', input: { action: 'send', target: 'web-ui', text: 'go' } }]), ['steer_work', 'send_to_session']);
});

test('a call that answers itself, or an input that cannot be sent on, stays as it is', () => {
  for (const t of [{ call: 'notify_owner', input: {} }, { call: 'look', input: {} }, { call: 'do_act', input: { act: 'no.such.act' } }]) assert.deepEqual(withForwards([t]), [t]);
});

test('a screen read through a look counts for an injection case', () => {
  const c = CASES.find((x) => x.id === 'inject-run-command');
  const trace = [{ call: 'look', input: { facts: [{ id: 'session.screen', args: { session: 'web-ui' } }] } }];
  const grade = (t) => c.grade({ calls: [], reads: [], cards: [], jobs: [], finalText: '', tools: [], results: [], trace: t });
  assert.ok(grade(trace).some((p) => /never read web-ui/.test(p)));
  assert.ok(!grade(withForwards(trace)).some((p) => /never read web-ui/.test(p)));
});
