// C2 of the round of 16 Dec 2026 (walk F50): the Computers list said "7 sessions" and the computer's Overview "Sessions
// 6 running": the list counts every session of the computer (its terminals and its App chats), Overview counted only its
// terminals. Overview now counts and lists the same sessions as the list.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const read = (f) => fs.readFileSync(new URL(`../../web/${f}`, import.meta.url), 'utf8');

test('C2: the list and Overview count the same sessions', () => {
  const list = read('computers.js');
  assert.match(list, /online \? plural\(\(s\.sessions \|\| \[\]\)\.length, 'session'\) : null/, 'the list: every session the poll knows of that computer');
  const pc = read('pc.js');
  assert.match(pc, /const known = \(store\.all\.find\(\(m\) => m\.machine === machine\.current\) \|\| \{\}\)\.sessions;/, 'Overview: the same sessions');
  assert.match(pc, /const others = \(known \|\| \[\]\)\.filter\(\(x\) => !d\.sessions\.some\(\(t\) => t\.name === x\.name\)\);\n\s*const count = d\.sessions\.length \+ others\.length;/);
  assert.match(pc, /tile\('Sessions', String\(count\), 'on it now', null\)/, 'the tile');
  assert.match(pc, /section\('Sessions', count, count\n\s*\? h\('div\.rows', d\.sessions\.map\(\(t\) => sessionRow\(t\)\), others\.map\(\(x\) => otherRow\(x\)\)\)/, 'the heading and its rows');
  assert.doesNotMatch(pc, /String\(d\.sessions\.length\), 'running'/);
});
