// The count on More and in the side menu (web/style.css .nav-badge): 11 px bold white on a colour, so it needs a
// contrast of 4.5 : 1 in both themes (DARKTABLET-1: the orange it had gave 3.19 : 1).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const css = fs.readFileSync(new URL('../../web/style.css', import.meta.url), 'utf8');
const block = (start) => {
  const i = css.indexOf(start);
  assert.ok(i >= 0, start);
  const from = css.indexOf('{', i) + 1;
  return css.slice(from, css.indexOf('}', from));
};
const varsOf = (text) => Object.fromEntries([...text.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
const light = varsOf(block(':root {'));
const dark = { ...light, ...varsOf(block(":root[data-theme='dark'] {")) };
const resolve = (v, vars) => {
  const m = /^var\((--[\w-]+)(?:,\s*(.+))?\)$/.exec(v.trim());
  if (!m) return v.trim();
  return resolve(vars[m[1]] ?? m[2], vars);
};
const lum = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

test('DARKTABLET-1: the count badge reads at 4.5 : 1 or more, light and dark', () => {
  const rule = /\.nav-badge \{([^}]*)\}/.exec(css)[1];
  const bg = /background:\s*([^;]+);/.exec(rule)[1];
  const fg = /(?:^|;)\s*color:\s*([^;]+);/.exec(rule)[1];
  for (const [name, vars] of [['light', light], ['dark', dark]]) {
    const [b, f] = [resolve(bg, vars), resolve(fg, vars)];
    assert.match(b, /^#[0-9a-f]{6}$/i, `${name}: ${b}`);
    assert.ok(contrast(b, f) >= 4.5, `${name}: ${f} on ${b} is ${contrast(b, f).toFixed(2)} : 1`);
  }
});
