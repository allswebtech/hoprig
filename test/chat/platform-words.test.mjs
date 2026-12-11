// The chat names Cmd on a Mac and Ctrl elsewhere (web/chat/keys.js isMac, used by the diff pane's send keys too):
// from the browser's own platform word (userAgentData) where there is one, navigator.platform only after it. Text kept
// for a screen reader is hidden with clip-path, not the old clip property.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import './fakedom.mjs';

globalThis.window = globalThis.window || { addEventListener() {}, removeEventListener() {} };
globalThis.location ||= { hash: '', search: '', pathname: '/' };
const WEB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'web');
const as = (nav) => Object.defineProperty(globalThis, 'navigator', { value: nav, configurable: true });
const { isMac } = await import('../../web/chat/keys.js');
const { sendKeys } = await import('../../web/chat/diffpane.js');

test('a Mac is told by the browser platform word first; the old platform field after it', () => {
  as({ userAgentData: { platform: 'macOS' }, platform: '', userAgent: '' });
  assert.equal(isMac(), true);
  assert.equal(sendKeys(), 'Cmd+Enter', 'the diff pane asks the same check');
  as({ userAgentData: { platform: 'Windows' }, platform: 'MacIntel', userAgent: '' });
  assert.equal(isMac(), false, 'the browser word wins');
  as({ platform: 'MacIntel', userAgent: '' });
  assert.equal(isMac(), true, 'a browser without it: the platform field');
  as({ platform: 'Linux x86_64', userAgent: '' });
  assert.equal(sendKeys(), 'Ctrl+Enter');
});

test('no page file reads the platform field for a Mac check of its own in the chat; no style uses clip: rect', () => {
  const chat = fs.readdirSync(path.join(WEB, 'chat')).filter((f) => f.endsWith('.js') && f !== 'keys.js');
  for (const f of chat) assert.doesNotMatch(fs.readFileSync(path.join(WEB, 'chat', f), 'utf8'), /navigator\.platform/, f);
  const css = [...fs.readdirSync(WEB).map((f) => path.join(WEB, f)), ...fs.readdirSync(path.join(WEB, 'chat')).map((f) => path.join(WEB, 'chat', f))].filter((f) => f.endsWith('.css'));
  for (const f of css) assert.doesNotMatch(fs.readFileSync(f, 'utf8'), /\bclip:\s*rect\(/, path.basename(f));
});
