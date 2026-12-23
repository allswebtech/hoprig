// The names a move's bundle may hold (src/move/parts.mjs cleanPath, readContainer; src/move/place.mjs allowedEntry).
// The receiver does not trust the sender's bundle: a name with a `..`, an empty or a `.` part, a backslash or a
// leading `/` is refused before anything is written, and the receiver takes only the names a move carries. Before
// this file no test held that: a weaker cleanPath stayed green. Pure: no file is written.
import assert from 'node:assert/strict';
import test from 'node:test';
import { cleanPath, readContainer } from '../../src/move/parts.mjs';
import { allowedEntry } from '../../src/move/place.mjs';

/** A bundle of `entries` ([group, path, text]) as readContainer reads it: a header line, the bytes, then the end. */
function bundle(entries) {
  const out = [];
  for (const [g, p, text] of entries) {
    const b = Buffer.from(text);
    out.push(Buffer.from(`${JSON.stringify({ g, p, n: b.length })}\n`), b);
  }
  out.push(Buffer.from(`${JSON.stringify({ end: true })}\n`));
  return out;
}

test('cleanPath: plain parts only', () => {
  for (const p of ['claude/projects/-home-x/a.jsonl', 'state/chats.json', 'logs/2026-12-23.log']) assert.equal(cleanPath(p), p, p);
  for (const p of ['..', '../x', 'a/../b', 'claude/projects/../../.bashrc', 'a/./b', '.', 'a//b', '', '/etc/passwd', 'a\\b', 'a\0b', 'a/']) {
    assert.equal(cleanPath(p), null, JSON.stringify(p));
  }
});

test('a bundle entry that climbs out is refused before any sink is asked for, even after a good one', async () => {
  const asked = [];
  const onEntry = (h) => {
    asked.push(h.p);
    return { write() {}, end() {} };
  };
  await assert.rejects(
    readContainer(bundle([['records', 'state/chats.json', '[]'], ['records', 'claude/projects/../../.bashrc', 'x']]), onEntry),
    (e) => e.status === 400 && /name that is not allowed/.test(e.message),
  );
  assert.deepEqual(asked, ['state/chats.json'], 'only the good entry reached the writer');
  await assert.rejects(readContainer(bundle([['nogroup', 'a.json', '{}']]), onEntry), (e) => e.status === 400);
  const ok = [];
  await readContainer(bundle([['records', 'claude/projects/-home-x/a.jsonl', '{}\n']]), (h) => (ok.push(h.p), null));
  assert.deepEqual(ok, ['claude/projects/-home-x/a.jsonl']);
});

test('the receiver takes only the names a move carries', () => {
  assert.equal(allowedEntry('records', 'claude/projects/-home-x/a.jsonl'), true);
  assert.equal(allowedEntry('records', 'state/chats.json'), true);
  assert.equal(allowedEntry('providers', 'profiles/work.env'), true);
  assert.equal(allowedEntry('settings', 'config.json'), true);
  for (const [g, p] of [['records', 'state/other.json'], ['records', 'home/.bashrc'], ['providers', 'profiles/Work.env'], ['providers', 'profiles/a/b.env'], ['settings', 'secrets.json'], ['signin', '.ssh/id_ed25519'], ['nogroup', 'config.json']]) {
    assert.equal(allowedEntry(g, p), false, `${g} ${p}`);
  }
});
