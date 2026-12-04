// The words of a Check (src/check/verdict.mjs): pure, no browser.
import assert from 'node:assert/strict';
import test from 'node:test';
import { SHOW_MAX, TESTED_LINE, lastLine, sizesWords, verdict } from '../../src/check/verdict.mjs';

const sizes = ['phone', 'tablet', 'wide'];

test('no problems: the plain sentence, and the two honest lines are always there', () => {
  const v = verdict({ reached: true, problems: [], sizes, pictures: [{}], darkFound: true, browser: true });
  assert.equal(v.headline, 'No problems found at phone, tablet and wide.');
  assert.equal(v.count, 0);
  assert.equal(v.tested, TESTED_LINE);
  assert.match(v.tested, /Only looked at: the pictures/);
  assert.equal(v.fix, '');
});

test('problems: counted in words, worst first, at most ten shown and then "and N more"', () => {
  const problems = [{ kind: 'sideways', text: 'Scrolls sideways on a phone: x.' }, { kind: 'error', text: 'Page error: b.' }, { kind: 'request', text: 'Request failed: c.' }];
  for (let i = 0; i < 9; i++) problems.push({ kind: 'request', text: `Request failed: r${i}.` });
  const v = verdict({ reached: true, problems, sizes, browser: true });
  assert.equal(v.headline, '12 problems found.');
  assert.equal(v.lines.length, SHOW_MAX + 1);
  assert.equal(v.lines[0], 'Page error: b.');
  assert.equal(v.lines.at(-1), 'and 2 more');
  assert.equal(verdict({ reached: true, problems: [problems[1]], sizes, browser: true }).headline, '1 problem found.');
});

test('an open address is the worst problem of all', () => {
  const v = verdict({ reached: true, sizes, browser: true, problems: [{ kind: 'error', text: 'e' }, { kind: 'open', text: 'o' }] });
  assert.equal(v.lines[0], 'o');
});

test('the fix text lists the problems and sends nothing by itself', () => {
  const v = verdict({ reached: true, sizes, browser: true, problems: [{ kind: 'error', text: 'Page error: boom.' }] });
  assert.match(v.fix, /^Check of my preview found:\n- Page error: boom\.\n/);
});

test('not running, and no browser: never "no problems" over what was not looked at', () => {
  assert.equal(verdict({ reached: false, problems: [] }).headline, 'Could not check: the preview is not running.');
  const v = verdict({ reached: true, problems: [], sizes: [], browser: false });
  assert.equal(v.headline, 'Not fully checked.');
  assert.ok(v.notes.includes('Pictures and page errors need Chrome or Chromium on this computer.'));
});

test('dark theme, the address and the time limit are said in one line each', () => {
  const base = { reached: true, problems: [], sizes: ['phone'], browser: true, pictures: [{}] };
  // PREVIEW-1: a plain fact, not a fault
  assert.ok(verdict({ ...base, darkFound: false }).notes.includes('The site has no dark theme, so the pictures are light only.'));
  assert.ok(verdict({ ...base, darkFound: false }).notes.every((n) => !/^No dark theme/.test(n)));
  assert.ok(verdict({ ...base, darkFound: true, privateAddress: 'ok' }).notes.includes('Your address answers and is private.'));
  assert.match(verdict({ ...base, partial: true }).notes.join(' '), /Stopped at the time limit: looked at phone only/);
});

test('small words: the sizes in a sentence and the last-check line', () => {
  assert.equal(sizesWords(['phone']), 'phone');
  assert.equal(sizesWords(['phone', 'tablet']), 'phone and tablet');
  assert.equal(lastLine({ at: 0, reached: true, count: 3 }, 120000), 'Last check: 3 problems · 2 min ago');
  assert.equal(lastLine({ at: 0, reached: true, count: 0, browser: true }, 1000), 'Last check: no problems · just now');
  assert.equal(lastLine(null), '');
});
