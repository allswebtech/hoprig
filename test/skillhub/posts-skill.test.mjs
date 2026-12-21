// The posts skill (HG14): Hoprig light, tools first, the model only to write. It ships with Hoprig for projects,
// offered to a project that keeps its drafts in a posts/ folder (its signal file:posts) and found by search before
// that. Held to what the three posting servers really list (test/connectors/fixtures/tools-list): every tool it names
// for a provider is one that provider serves. Scheduling is the vendor's (Hoprig runs none), comments go through one
// provider per handle, and every post or schedule waits for one question card that Hands-off never answers by itself.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const skill = read('skills/posts/SKILL.md');
const flat = skill.replace(/\s+/g, ' ');
const fullFixture = (id) => JSON.parse(read(`test/connectors/fixtures/tools-list/${id}.json`)).result.tools;
const fixture = (id) => fullFixture(id).map((t) => t.name);
const { loadCatalog, catalogEntry } = await import('../../src/skillhub/catalog.mjs');
const { detectProject, signalEvidence, validSignal } = await import('../../src/skillhub/detect.mjs');
const { parseFrontMatter } = await import('../../src/skillhub/frontmatter.mjs');
const { cardOf } = await import('../../src/askcard.mjs');
const { decide } = await import('../../src/handsoff.mjs');

test('the catalog entry: bundled, for projects, offered where a posts/ folder holds drafts', () => {
  const e = catalogEntry('posts');
  assert.deepEqual([e.skill, e.bundled, e.scope, e.signals, e.builtIn], ['posts', 'skills/posts', 'project', ['file:posts'], undefined]);
  assert.ok(loadCatalog().entries.includes(e));
  assert.ok(validSignal('file:posts'));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hoprig-posts-'));
  try {
    const plain = path.join(tmp, 'plain');
    fs.mkdirSync(plain);
    fs.writeFileSync(path.join(plain, 'posts.md'), '# not a folder of drafts\n');
    assert.equal(signalEvidence(detectProject(plain), 'file:posts'), null, 'a project that does not post');
    const shop = path.join(tmp, 'shop');
    fs.mkdirSync(path.join(shop, 'posts', 'old'), { recursive: true });
    fs.writeFileSync(path.join(shop, 'posts', 'old', 'x.md'), 'deeper: not read');
    assert.equal(signalEvidence(detectProject(shop), 'file:posts'), null, 'only a draft directly in posts/');
    fs.writeFileSync(path.join(shop, 'posts', '2026-12-20-launch.md'), '# Launch\n');
    assert.equal(signalEvidence(detectProject(shop), 'file:posts'), 'posts/2026-12-20-launch.md found');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('the skill is short and says its name and when to use it', () => {
  const fm = parseFrontMatter(skill);
  assert.equal(fm.data.name, 'posts');
  assert.match(fm.data.description, /post/i);
  assert.ok(fm.data.description.length <= 1024, 'a description Claude Code takes whole');
  assert.ok(skill.split('\n').length <= 80, `short: ${skill.split('\n').length} lines`);
});

test('every tool, argument and value it names for a provider is one that provider lists', () => {
  const providers = { 'AllsWeb Social': 'allsweb', Zernio: 'zernio', Buffer: 'buffer' };
  // What a provider's tools/list holds: its tool names, their arguments (one level down too) and their values.
  const words = (id) => {
    const out = { tools: new Set(), rest: new Set() };
    const walk = (schema) => {
      for (const [k, v] of Object.entries((schema && schema.properties) || {})) {
        out.rest.add(k);
        for (const x of v.enum || (v.items && v.items.enum) || []) out.rest.add(x);
        if (v.items && v.items.properties) walk(v.items);
        if (v.properties) walk(v);
      }
    };
    for (const t of fullFixture(id)) {
      out.tools.add(t.name);
      walk(t.inputSchema);
    }
    return out;
  };
  for (const [label, id] of Object.entries(providers)) {
    const at = skill.indexOf(`- **${label}**`);
    assert.ok(at > 0, `a part for ${label}`);
    const end = skill.slice(at + 4).search(/\n\s*- \*\*|\n\d\./);
    const part = skill.slice(at, end < 0 ? undefined : at + 4 + end);
    const named = [...part.matchAll(/`([A-Za-z][A-Za-z0-9_]+)`/g)].map((m) => m[1]);
    const w = words(id);
    assert.ok(named.filter((n) => w.tools.has(n)).length >= 3, `${label} names its tools`);
    for (const n of named) assert.ok(w.tools.has(n) || w.rest.has(n), `${label}: ${n} is a tool, an argument or a value its server lists`);
  }
  // Comments: only Zernio's server lists comment tools today; the skill sends comments there and nowhere twice.
  assert.ok(fixture('zernio').includes('create_comment_reply') && !fixture('buffer').some((n) => /comment/.test(n)) && !fixture('allsweb').some((n) => /comment/.test(n)));
  assert.match(flat, /one provider per handle/i);
});

test('the method: tools first, the person\'s own model writes, the vendor schedules, one card before anything goes out', () => {
  for (const w of [/a file, a feed or a release note/, /posts\/<date>-<slug>\.md/, /Hoprig runs no scheduler/, /AskUserQuestion/, /never call a tool that posts or schedules before/i, /dry_run/, /confirm_token/, /customScheduled/, /scheduledFor/])
    assert.match(flat, w, String(w));
  assert.doesNotMatch(skill, /\(Recommended\)/, 'no option is marked: Hands-off would answer a marked one');
});

test('the card the skill asks for is one Hands-off leaves to the person', () => {
  // The question as the skill's template words it: one question per account, the time with its zone, the whole text.
  const input = { questions: [
    { header: 'Publish', question: 'Publish on LinkedIn (brand-a) on Mon 22 Dec 2026, 10:00 IST?\n\nOur new release is out: faster sync and a dark theme.', multiSelect: false,
      options: [{ label: 'Publish', description: 'Exactly this text, at this time' }, { label: 'Do not publish', description: 'Nothing goes out on this account' }] },
    { header: 'Publish', question: 'Publish on X (brand-a) now?\n\nNew release: faster sync, dark theme.', multiSelect: false,
      options: [{ label: 'Publish', description: 'Exactly this text, now' }, { label: 'Do not publish', description: 'Nothing goes out on this account' }] },
  ] };
  assert.match(skill, /Publish on <network> \(<connector>\) <when>\?/);
  const card = cardOf({ tool: 'AskUserQuestion', input });
  assert.equal(card.kind, 'question');
  assert.equal(card.questions.length, 2, 'one card, one question per account');
  const d = decide(card, { note: 'go ahead with everything' });
  assert.ok(d.wait && d.wait.startsWith('owner:'), `Hands-off waits for the person: ${JSON.stringify(d)}`);
});
