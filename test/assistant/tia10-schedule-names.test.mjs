// TIA-10: the card of a schedule names the project and the provider as the pages do ("in the project app on Plan A"),
// not by the whole folder path and the provider's file name. A folder that is no project keeps its path; a list that
// cannot be read keeps the names as they are (the card still comes).
import assert from 'node:assert/strict';
import test from 'node:test';
import { manage_automation } from '../../src/assistant/domains.mjs';

const ops = {
  projects: async () => ({ workspaces: [{ id: 'app', name: 'app', dir: '/w/projects/app', repos: [] }], repos: [{ id: 'shop', rel: 'shop', dir: '/w/projects/shop' }] }),
  accounts: async () => ({ profiles: [{ name: 'plana', label: 'Plan A', kind: 'subscription' }] }),
  automation: async () => ({ schedules: [{ id: 'abcd1234', enabled: true, when: { kind: 'daily', time: '08:00' }, action: { type: 'start', dir: '/w/projects/shop', profile: 'plana' } }] }),
};
const act = (name) => manage_automation.actions[name];
const lines = async (name, a, o = ops) => act(name).cardLines(a, await act(name).before(o, a)).join('\n');

test('TIA-10: a new schedule names the project and the provider by the names the pages use', async () => {
  const a = { action: 'add_schedule', time: '09:30', folder: '/w/projects/app', account: 'plana', text: 'Morning check: say hello' };
  assert.equal(await lines('add_schedule', a), 'New schedule on this: every day at 09:30, start a session in the project app on Plan A with: "Morning check: say hello"');
  // A code folder of its own is a project too, by its name.
  assert.match(await lines('add_schedule', { ...a, folder: '/w/projects/shop' }), /start a session in the project shop on Plan A/);
  // A folder that is no project: its path, as before.
  assert.match(await lines('add_schedule', { ...a, folder: '/w/other' }), /start a session in \/w\/other on Plan A/);
  // Nothing can be read: the names as they are, and the card still comes.
  const down = { projects: async () => { throw new Error('down'); }, accounts: async () => { throw new Error('down'); } };
  assert.match(await lines('add_schedule', a, down), /start a session in \/w\/projects\/app on plana/);
});

test('TIA-10: a change and a delete of a schedule say it the same way', async () => {
  const change = await lines('change_schedule', { action: 'change_schedule', schedule: 'abcd1234', time: '09:30', folder: '/w/projects/app', account: 'plana' });
  assert.match(change, /^Now: every day at 08:00, start a session in the project shop on Plan A$/m);
  assert.match(change, /^New: every day at 09:30, start a session in the project app on Plan A$/m);
  assert.match(await lines('delete_schedule', { action: 'delete_schedule', schedule: 'abcd1234' }), /start a session in the project shop on Plan A$/);
});
