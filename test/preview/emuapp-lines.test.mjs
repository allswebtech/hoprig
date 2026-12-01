// What the sheet shows of the app's run on the emulator (src/preview/emuapp.mjs): the building line is the tool's own
// build progress, never a line of the device's log, and it never repeats the heading; a failed run's lines show the
// home folder as ~ and keep everything else. Lines as the second real run saw them, cleaned of user and host names.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { buildLine, failLines, makeEmuApp } from '../../src/preview/emuapp.mjs';

const SKIP = process.platform === 'win32' && 'not on Windows in this version';

test('F2: the building line is the tool\'s own progress; device log lines never', () => {
  const screen = [
    'Launching lib/main.dart on sdk gphone64 x86 64 in debug mode...',
    "Running Gradle task 'assembleDebug'...                            61.2s",
    '✓ Built build/app/outputs/flutter-apk/app-debug.apk',
    'Installing build/app/outputs/flutter-apk/app-debug.apk...          2.6s',
  ];
  assert.equal(buildLine(screen), 'Installing build/app/outputs/flutter-apk/app-debug.apk...          2.6s');
  const logs = [
    'D/FlutterJNI( 4712): flutter (null) was loaded normally!',
    'I/flutter ( 4712): [IMPORTANT:flutter/shell/platform/android/android_context_gl_impeller.cc(104)] Using the Impeller rendering backend (OpenGLES).',
    'D/FlutterRenderer( 4712): Width is zero. 0,0',
    'W/e.r31counter( 4712): Accessing hidden method Landroid/view/accessibility/AccessibilityNodeInfo;',
    'E/AndroidRuntime(12345): something',
    '\x1b[38;5;244mI/OpenGLRenderer( 4712): Davey! duration=812ms\x1b[0m',
  ];
  assert.equal(buildLine([...screen, ...logs]), 'Installing build/app/outputs/flutter-apk/app-debug.apk...          2.6s');
  assert.equal(buildLine(logs), '', 'nothing of the tool yet: no line');
});

test('F2: the building state starts with no second line (the heading says Building already), then the tool\'s line', { skip: SKIP }, async (t) => {
  const box = sandbox('preview-emuapp-lines');
  const dir = path.join(box.root, 'app');
  fs.mkdirSync(dir, { recursive: true });
  const em = { state: 'ready' };
  const emulator = { status: () => ({ state: em.state, serial: 'emulator-5554' }), start: async () => emulator.status(), stop: async () => {} };
  const screen = [];
  const made = [];
  const backend = {
    create: async (o) => { made.push(o); return { name: o.name, id: 'term1' }; },
    capture: async () => screen.join('\n'),
    list: async () => made.map((m) => ({ session: m.name })),
    kill: async () => {},
    sendText: async () => {},
  };
  const a = makeEmuApp({ java: async () => null, backend, emulator, every: 10 });
  t.after(() => a.close());
  await a.open(dir);
  const until = Date.now() + 5000;
  while (a.view(dir).state !== 'building' && Date.now() < until) await new Promise((r) => setTimeout(r, 10));
  assert.equal(a.view(dir).state, 'building');
  assert.equal(a.view(dir).line, '');
  screen.push("Running Gradle task 'assembleDebug'...", 'D/FlutterJNI( 4712): flutter (null) was loaded normally!');
  while (a.view(dir).line === '' && Date.now() < until) await new Promise((r) => setTimeout(r, 10));
  assert.equal(a.view(dir).line, "Running Gradle task 'assembleDebug'...");
});

test('F4: a failed run\'s lines show the home folder as ~; nothing else of a line is cut', () => {
  const home = '/home/someone';
  const raw = [
    "lib/main.dart:67:23: Error: A value of type 'String' can't be assigned to a variable of type 'int'.",
    'FAILURE: Build failed with an exception.',
    '* What went wrong:',
    "Execution failed for task ':app:compileFlutterBuildDebug'.",
    "> Process 'command '/home/someone/Workspace/development/flutter/flutter/bin/flutter'' finished with non-zero exit value 1",
    'Gradle home /home/someone and /home/someoneelse/x stay apart: /home/someone/.gradle/caches',
  ];
  const out = failLines(raw, 12, home);
  assert.equal(out[4], "> Process 'command '~/Workspace/development/flutter/flutter/bin/flutter'' finished with non-zero exit value 1");
  assert.equal(out[5], 'Gradle home ~ and /home/someoneelse/x stay apart: ~/.gradle/caches');
  assert.deepEqual(out.slice(0, 4), raw.slice(0, 4), 'the other lines as they were');
  assert.ok(!out.join('\n').includes('/home/someone/'));
  // F4 in the real look: the dashboard ran with a HOME of its own, the tools lived in the user's own home folder (the
  // one the system names): both are written as ~.
  assert.deepEqual(failLines(["> Process 'command '/home/someone/W/flutter'' x", 'cache /srv/dash-home/.gradle'], 12, ['/srv/dash-home', '/home/someone']), ["> Process 'command '~/W/flutter'' x", 'cache ~/.gradle']);
  // The home of the computer is the default.
  assert.ok(failLines([`x ${process.env.HOME || '/'}/y`]).every((l) => !process.env.HOME || process.env.HOME === '/' || !l.includes(`${process.env.HOME}/`)));
});
