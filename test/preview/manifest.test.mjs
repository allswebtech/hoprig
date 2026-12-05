// The "preview" block of project.json (src/preview/manifest.mjs): run and port as before, and now what a recipe takes
// (address_env, setup, seed, health, signin). An older block reads to the same block, so his yes for it stays.
import assert from 'node:assert/strict';
import test from 'node:test';
import { canonical } from '../../src/ship/project.mjs';
import { cleanPreview } from '../../src/preview/manifest.mjs';

test('C2: a block of run and port reads to the same canonical block as before, so a yes kept for it stays', () => {
  assert.equal(canonical(cleanPreview({ run: ['npm', 'run', 'dev', '--', '--port', '{port}'] }).block), canonical({ run: ['npm', 'run', 'dev', '--', '--port', '{port}'], port: '{port}' }));
  assert.equal(canonical(cleanPreview({ run: ['make', 'serve'], port: 8080 }).block), canonical({ run: ['make', 'serve'], port: 8080 }));
});

test('C2: the block takes address_env, setup, seed, health and signin, each checked', () => {
  const b = cleanPreview({ run: ['npm', 'run', 'dev'], address_env: ['SITE_URL', 'AUTH_URL={address}/api/auth'], setup: [['npm', 'ci']], seed: [['npm', 'run', 'db:seed']], health: '/health', signin: 'demo@example.com, password demo' }).block;
  assert.deepEqual(b, { run: ['npm', 'run', 'dev'], port: 'auto', address_env: ['SITE_URL', 'AUTH_URL={address}/api/auth'], setup: [['npm', 'ci']], seed: [['npm', 'run', 'db:seed']], health: '/health', signin: 'demo@example.com, password demo' });
  const bad = [
    [{ run: ['x'], address_env: 'SITE_URL' }, /address/],
    [{ run: ['x'], address_env: ['SITE URL'] }, /address/],
    [{ run: ['x'], setup: 'npm ci' }, /before the start/],
    [{ run: ['x'], setup: ['npm ci'] }, /list of words/],
    [{ run: ['x'], seed: [['npm', 'run', 'seed\n']] }, /one line/],
    [{ run: ['x'], health: 'health' }, /health/],
    [{ run: ['x'], signin: 'a\nb' }, /sign-in/],
    [{ run: ['x'], other: 1 }, /not something it takes/],
  ];
  for (const [v, re] of bad) assert.match(cleanPreview(v).error || '', re, JSON.stringify(v));
});
