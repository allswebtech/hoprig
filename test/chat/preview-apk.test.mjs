// A Flutter app on the Preview sheet (web/chat/preview.js), without a browser: the running Web look has Reload (the hot
// restart) and Open at phone size, and says which plugins have no web version; My own phone's Get makes the APK, shows
// its progress, then its size and time with the QR code and the link on a wide screen, the one install sentence, and
// Remove; a build that failed offers Ask the chat to fix it, which only puts words into the box.
import assert from 'node:assert/strict';
import test from 'node:test';
import { FakeElement, byClass, texts } from './fakedom.mjs';
import { APK_INSTALL_NOTE, APK_NO_REACH, APK_REMOVE, APK_SIGNED_IN, OPEN_PHONE_SIZE, RELOAD_PRESS, apkFailedMessage, apkWords, duration, noWebWords, stateWords, webBuildWords } from '../../web/chat/previewwords.js';

FakeElement.prototype.showModal = function showModal() { this.open = true; };
FakeElement.prototype.close = function close() { this.open = false; if (this.listeners.close) this.listeners.close(); };
globalThis.location ||= { hash: '', search: '', pathname: '/' };
const { createPreview } = await import('../../web/chat/preview.js');

const NONE = { project: 'app', state: 'none', port: null, appKind: null, command: null, guess: 'flutter run -d web-server', needCommand: false, reason: null, tail: [], kinds: [], checking: 0, check: null };
const RUNNING = { ...NONE, state: 'running', port: 5100, appKind: 'flutter', address: 'http://127.0.0.1:5100/', open: 'http://127.0.0.1:5100/' };
const MOBILE = {
  mobile: true,
  recommended: 'web',
  pick: null,
  noWeb: ['camera'],
  rows: [
    { id: 'web', name: 'Web look', state: 'offered', line: 'Recommended · not measured here yet · the web version, in a phone frame · camera does not work in the web look', press: 'Open', recommended: true },
    { id: 'phone', name: 'My own phone', state: 'offered', line: 'APK for Android · first build about 5 min', press: 'Get', recommended: false },
  ],
  away: [],
  nothing: null,
  ask: null,
};
const READY = { state: 'ready', name: 'app-debug.apk', size: 3145728, sizeText: '3.0 MB', seconds: 190, url: '/api/preview/apk/0123456789ab/app-debug.apk', link: 'https://dash.example.test/api/preview/apk/0123456789ab/app-debug.apk', qr: ['10101', '01010', '10101', '01010', '10101'], until: 0 };

function serve({ state = NONE, apk = { state: 'none' }, devices = MOBILE } = {}) {
  const calls = [];
  const s = { state, apk };
  globalThis.fetch = async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : undefined;
    const u = String(url);
    calls.push([init.method || 'GET', u, body]);
    let data;
    if (u.startsWith('/api/preview/devices')) data = devices;
    else if (u === '/api/preview/device') data = { ...devices, pick: body.device };
    else if (u === '/api/preview/start') data = s.state = RUNNING;
    else if (u === '/api/preview/reload') data = s.state;
    else if (u === '/api/preview/stop') data = s.state = { ...NONE, state: 'stopped' };
    else if (u === '/api/preview/apk') data = s.apk = { state: 'building', seconds: 4, line: "Running Gradle task 'assembleDebug'...", command: 'flutter build apk --debug' };
    else if (u === '/api/preview/apk/stop') data = s.apk = { state: 'none' };
    else if (u.startsWith('/api/preview/apk?')) data = s.apk;
    else if (u.startsWith('/api/preview?')) data = s.state;
    else data = {};
    return { ok: true, status: 200, json: async () => data };
  };
  return { calls, s };
}
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); };
const sheet = () => byClass(document.body, 'pv').at(-1);
const words = () => texts(sheet()).join(' | ');
const press = (label) => byClass(sheet(), 'btn').find((b) => texts(b).join('') === label);
const toasts = () => byClass(document.body, 'toast').filter((t) => t.parentNode).map((t) => texts(t).join(' ').trim());
const look = async () => { await new Promise((r) => setTimeout(r, 380)); await settle(); }; // the sheet's own fast look (POLL_MS)
const clearToasts = () => { for (const t of byClass(document.body, 'toast')) t.remove(); };
const closeAll = () => { for (const d of byClass(document.body, 'sheet')) d.close(); };
const opened = async (put = () => {}) => {
  const pv = createPreview({ id: 'c1', put });
  await settle();
  await pv.open();
  await settle();
};

test('the running Web look: Reload sends the hot restart, Open is at phone size, the plugin with no web side is named', async () => {
  const { calls } = serve({ state: RUNNING, devices: { ...MOBILE, pick: 'web' } });
  await opened();
  const w = words();
  assert.ok(press(OPEN_PHONE_SIZE), 'Open at phone size on a wide screen');
  assert.ok(press('Check'), 'the Check stays');
  assert.match(w, /camera has no web version: what uses it does not work in the web look\. The screens, the navigation and the logic do\. For the rest, get the APK for your phone\./);
  press(RELOAD_PRESS).listeners.click();
  await settle();
  assert.deepEqual(calls.filter(([m]) => m === 'POST').map(([, u, b]) => [u, b]), [['/api/preview/reload', { chat: 'c1' }]]);
  closeAll();
});

test('a Reload the tool ended on: the sheet says the app was started again, never that it did not build', async () => {
  const { s } = serve({ state: RUNNING, devices: { ...MOBILE, pick: 'web' } });
  await opened();
  s.state = { ...RUNNING, state: 'starting', open: null, address: null, again: true, seconds: 2, about: 30, reloaded: 'again' };
  press(RELOAD_PRESS).listeners.click();
  await settle();
  const w = words();
  assert.match(w, /Starting… \| The app was started again\. Building the app: about 30 s on this computer\./);
  assert.doesNotMatch(w, /did not build|Ask the chat to fix it/);
  closeAll();
});

test('a Reload before the app connected: Restarting… until the tool says it restarted, then Restarted, never Reloaded', async () => {
  const { s } = serve({ state: RUNNING, devices: { ...MOBILE, pick: 'web' } });
  clearToasts();
  const pv = createPreview({ id: 'c1', put: () => {} });
  await settle();
  await pv.open();
  await settle();
  s.state = { ...RUNNING, reloaded: 'waiting', restart: { state: 'waiting', at: 5 } };
  press(RELOAD_PRESS).listeners.click();
  await settle();
  assert.deepEqual(toasts(), ['Restarting…']);
  assert.match(words(), /Restarting… Your change goes in as soon as the app has opened\./);
  s.state = { ...RUNNING, restart: { state: 'restarting', at: 5 } };
  await look();
  assert.deepEqual(toasts(), ['Restarting…'], 'no word for a step that is not the end');
  s.state = { ...RUNNING, restart: { state: 'done', at: 5 } };
  await look();
  assert.deepEqual(toasts(), ['Restarting…', 'Restarted'], 'Restarted only at the tool\'s line');
  await look();
  assert.deepEqual(toasts(), ['Restarting…', 'Restarted'], 'said once');
  assert.ok(!toasts().includes('Reloaded'));
  closeAll();
  clearToasts();
});

test('a Reload no app took up in time: the sheet says the change is not in, and offers Stop and start', async () => {
  const { s, calls } = serve({ state: RUNNING, devices: { ...MOBILE, pick: 'web' } });
  clearToasts();
  const pv = createPreview({ id: 'c1', put: () => {} });
  await settle();
  await pv.open();
  await settle();
  s.state = { ...RUNNING, reloaded: 'waiting', restart: { state: 'waiting', at: 7 } };
  press(RELOAD_PRESS).listeners.click();
  await settle();
  s.state = { ...RUNNING, restart: { state: 'failed', at: 7, why: 'no-app' } };
  await look();
  await settle();
  assert.match(toasts().at(-1), /^The change is not in the app: no page of the app opened within 30 s\./);
  assert.match(words(), /The change is not in the app: no page of the app opened within 30 s\. Stop and start builds it again\./);
  assert.doesNotMatch(words(), /Restarted|Reloaded/);
  press('Stop and start').listeners.click();
  await settle();
  await settle();
  assert.deepEqual(calls.filter(([m]) => m === 'POST').map(([, u]) => u), ['/api/preview/reload', '/api/preview/stop', '/api/preview/start']);
  closeAll();
  clearToasts();
});

test('a website has neither Reload nor Open at phone size', async () => {
  serve({ state: { ...RUNNING, appKind: 'next' }, devices: { mobile: false } });
  await opened();
  assert.ok(!press(RELOAD_PRESS));
  assert.ok(press('Open'));
  closeAll();
});

test('Get on My own phone: remembered, the APK is made, its progress shows, then size, time, QR, link and the install words', async () => {
  const { calls: got, s } = serve();
  await opened();
  press('Get').listeners.click();
  await settle();
  assert.deepEqual(got.filter(([m]) => m === 'POST').map(([, u, b]) => [u, b]), [['/api/preview/device', { chat: 'c1', device: 'phone' }], ['/api/preview/apk', { chat: 'c1' }]]);
  let w = words();
  assert.match(w, /Making the APK…/);
  assert.match(w, /4 s so far · Running Gradle task 'assembleDebug'\.\.\./);
  assert.match(w, /Hoprig runs flutter build apk --debug in a terminal tab of this chat\./);
  assert.ok(press('Stop'));
  // The build ends: the next look shows it ready.
  s.apk = READY;
  for (let i = 0; i < 12 && !/APK ready/.test(words()); i++) await new Promise((r) => setTimeout(r, 120));
  w = words();
  assert.match(w, /APK ready \| 3\.0 MB, built in 3 min 10 s\./);
  assert.match(w, /https:\/\/dash\.example\.test\/api\/preview\/apk\/0123456789ab\/app-debug\.apk/);
  assert.ok(w.includes(APK_SIGNED_IN));
  assert.ok(w.includes(APK_INSTALL_NOTE));
  assert.equal(byClass(sheet(), 'pv-qr').length, 1, 'the QR code on a wide screen');
  const dl = byClass(sheet(), 'btn').find((b) => b.tag === 'a' && texts(b).join('') === 'Download the APK');
  assert.equal(dl.attrs.href, READY.url);
  assert.equal(dl.attrs.download, 'app-debug.apk');
  press(APK_REMOVE).listeners.click();
  await settle();
  assert.deepEqual(got.at(-1).slice(0, 2), ['POST', '/api/preview/apk/stop']);
  assert.doesNotMatch(words(), /APK ready/);
  closeAll();
});

test('a ready APK on an address no phone reaches: no QR, the one line that says what to do', async () => {
  serve({ apk: { ...READY, link: null, qr: null } });
  await opened();
  assert.ok(words().includes(APK_NO_REACH));
  assert.equal(byClass(sheet(), 'pv-qr').length, 0);
  closeAll();
});

test('a build that failed: why, its last lines, Ask the chat to fix it (words into the box only), Try again', async () => {
  const put = [];
  const failed = { state: 'failed', why: 'The APK did not build: exit code 1.', tail: ['FAILURE: Build failed with an exception.'], seconds: 30 };
  const { calls: got } = serve({ apk: failed });
  await opened((t) => put.push(t));
  assert.match(words(), /The APK did not build \| The APK did not build: exit code 1\./);
  press('Ask the chat to fix it').listeners.click();
  assert.equal(put.length, 1);
  assert.match(put[0], /FAILURE: Build failed/);
  assert.ok(!got.some(([, u]) => u.includes('/send')), 'nothing is sent');
  assert.ok(press('Try again'));
  closeAll();
});

test('a Flutter web build that failed: its first error in one line, Get APK, Ask the chat to fix it, Start again', async () => {
  const put = [];
  const ended = { ...NONE, state: 'stopped', appKind: 'flutter', exit: 1, reason: 'It stopped: exit code 1.', tail: ['Launching lib/main.dart on Web Server in debug mode...', 'lib/main.dart:3:8: Error: Not found: \'package:camera_x/camera_x.dart\'', 'Failed to compile application.'] };
  const { calls: got } = serve({ state: ended });
  await opened((t) => put.push(t));
  assert.match(words(), /It did not start \| The web version did not build: lib\/main\.dart:3:8: Error: Not found: 'package:camera_x\/camera_x\.dart'\./);
  assert.ok(!got.some(([m, u]) => m === 'POST' && u === '/api/preview/start'), 'not started again by itself');
  press('Ask the chat to fix it').listeners.click();
  assert.match(put[0], /^The preview of this project did not start with: flutter run -d web-server\./);
  assert.match(put[0], /Failed to compile application/);
  press('Get APK').listeners.click();
  await settle();
  assert.deepEqual(got.filter(([m]) => m === 'POST').map(([, u, b]) => [u, b]), [['/api/preview/apk', { chat: 'c1' }]]);
  assert.ok(press('Start again'));
  closeAll();
});

test('the words', () => {
  assert.equal(webBuildWords({ appKind: 'flutter', state: 'stopped', exit: 0, tail: ['Error: x'] }), '', 'ended well: no line');
  assert.equal(webBuildWords({ appKind: 'next', state: 'stopped', exit: 1, tail: ['Error: x'] }), '', 'a website: its own words');
  // "did not build" only with a compiler line (or its summary); a tool that ended on a refused hot restart is not the code
  assert.equal(webBuildWords({ appKind: 'flutter', state: 'stopped', exit: 1, tail: [] }), '');
  assert.equal(webBuildWords({ appKind: 'flutter', state: 'stopped', exit: 1, tail: ['Error: Couldn\'t resolve the package \'foo\'', 'Failed to compile application.'] }), 'The web version did not build: Error: Couldn\'t resolve the package \'foo\'.');
  const refused = { appKind: 'flutter', state: 'stopped', exit: 1, tail: ['Performing hot restart...', 'ents: Error: Hot restart requested before application started.', 'Hot restart failed: Hot restart failed in some clients: Error: Hot restart requested before application started.'] };
  assert.equal(webBuildWords(refused), '');
  assert.equal(stateWords(refused).line, 'The app stopped: Hot restart failed: Hot restart failed in some clients: Error: Hot restart requested before application started.');
  assert.equal(stateWords({ appKind: 'flutter', state: 'stopped', exit: 1, tail: [] }).line, 'The app stopped (exit code 1).');
  assert.equal(stateWords({ appKind: 'flutter', state: 'stopped', exit: 0, tail: [] }).line, '');
  assert.equal(duration(40), '40 s');
  assert.equal(duration(190), '3 min 10 s');
  assert.equal(duration(120), '2 min');
  assert.equal(noWebWords([], true), '');
  assert.equal(noWebWords(['camera', 'push'], false), 'camera and push have no web version: what uses them does not work in the web look. The screens, the navigation and the logic do.');
  assert.equal(apkWords({ state: 'none' }), null);
  assert.equal(apkWords(READY).note, 'It is removed in 12 hours, or when you press Remove the APK.');
  assert.match(apkFailedMessage({ why: 'x', tail: ['a'] }), /flutter build apk --debug[\s\S]*Please find out why and fix it\.$/);
});
