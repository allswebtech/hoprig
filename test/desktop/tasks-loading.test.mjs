// The Task manager in its first moments (web/desktop/tasks.js): until the computer's first answer, Processes and
// Disks say they are loading, never an empty table a person can read as "nothing runs" (DARKTABLET-5).
import assert from 'node:assert/strict';
import test from 'node:test';
import { texts } from '../chat/fakedom.mjs';

globalThis.ResizeObserver = class { observe() {} disconnect() {} };
globalThis.innerWidth = 393;
globalThis.innerHeight = 852;
globalThis.location = { hash: '#/', pathname: '/', protocol: 'http:', hostname: 'localhost', origin: 'http://localhost', href: '' };
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });

let release = () => {};
globalThis.fetch = (u) => new Promise((resolve) => {
  const data = String(u).includes('disks') ? { disks: [{ mount: '/', fs: 'ext4', size: 100, used: 40, avail: 60 }] }
    : { processes: [{ pid: 7, name: 'node', user: 'dev', cpu: 1, rss: 1000, args: 'node app.js' }] };
  release = () => resolve({ ok: true, status: 200, json: async () => data });
});
const { mount } = await import('../../web/desktop/tasks.js');
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const said = (n) => texts(n).join(' ').replace(/\s+/g, ' ');

test('DARKTABLET-5: Processes and Disks say Loading… from the moment they open until the first answer', async () => {
  const root = document.createElement('div');
  document.body.append(root);
  const stop = mount(root, { machine: null });
  await tick();
  assert.match(said(root), /Loading…/, 'Processes before the first list');
  release();
  await tick();
  assert.doesNotMatch(said(root), /Loading…/, 'Processes once the list is there');
  assert.match(said(root), /1 of 1 processes/);
  const disks = root.querySelectorAll('button.seg').find((b) => said(b) === 'Disks');
  disks.listeners.click({ preventDefault() {} });
  await tick();
  assert.match(said(root), /Loading…/, 'Disks before the first answer');
  release();
  await tick();
  assert.doesNotMatch(said(root), /Loading…/, 'Disks once the answer is there');
  stop();
  root.remove();
});

test('W1-5: opened at ?part=disks the Task manager starts on Disks, not the process list', async () => {
  const root = document.createElement('div');
  document.body.append(root);
  const stop = mount(root, { machine: null, query: new URLSearchParams('part=disks') });
  await tick();
  const on = root.querySelectorAll('button.seg').find((b) => b.getAttribute('aria-checked') === 'true');
  assert.equal(said(on), 'Disks');
  release();
  await tick();
  assert.doesNotMatch(said(root), /processes/, 'no process list');
  stop();
  const other = document.createElement('div');
  document.body.append(other);
  const stop2 = mount(other, { machine: null, query: new URLSearchParams('part=nothing') });
  await tick();
  assert.equal(said(other.querySelectorAll('button.seg').find((b) => b.getAttribute('aria-checked') === 'true')), 'Processes', 'an unknown part: Processes');
  release();
  await tick();
  stop2();
});
