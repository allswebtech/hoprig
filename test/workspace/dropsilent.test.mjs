// What `hoprig drop` removes without a word (dropsilent.mjs): ONLY a folder of build output that git ignores as a
// whole and what is in it, a provable credential link (dropcreds.test.mjs), and a plain file .DS_Store or Thumbs.db. A
// private folder anywhere else is on the typed list, whatever .gitignore says of it, and so is every other path that is
// not on the git server (an ignored apps/ too: it left the list). The proofs: the cases of the last look (a private
// folder under a tracked apps/ or vendor/ that .gitignore ignores), the system files in each shape, apps/, a grep for a
// second place that decides, and a property test on random trees: every path a drop removes is on the server, on the
// list the owner confirmed, inside such a folder, a provable credential link, or a system file (dropsilent-world.mjs:
// the first half of its seeds here, the second half in dropsilent-trees.test.mjs).
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { assert, dropOn, dropWorld, owner, reset } from './dropfix.mjs';
import { propertyTests } from './dropsilent-world.mjs';

const w = await dropWorld('silent');
test.after(() => w.cleanup());
const [A] = w.computers;
const api = () => path.join(A.shop, 'code', 'shop-api');
const API = 'projects/shop/code/shop-api';

test('a private folder under a tracked apps/ or vendor/ that .gitignore ignores is on the typed list, like one at the top; never removed without the name', async () => {
  await reset(A);
  w.commit(api(), '.gitignore', 'node_modules/\ndist/\n.env\n*.pem\nno-ai/\n');
  w.commit(api(), 'apps/web/index.js', 'x\n');
  w.commit(api(), 'vendor/kit/index.js', 'x\n');
  w.sh(api(), 'push', '-q');
  for (const rel of ['apps/web/no-ai/notes.md', 'no-ai/notes.md', 'vendor/kit/no-ai/notes.md']) {
    await reset(A);
    const file = path.join(api(), ...rel.split('/'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, 'the only copy of my notes\n');
    const folder = path.posix.dirname(rel);
    const chk = await dropOn(A, ['shop', '--check']);
    assert.equal(chk.code, 1, `${rel}: ${chk.text}`);
    assert.match(chk.text, new RegExp(`${API}/${folder}/ {2}private folder, not in git, 1 file`), `${rel}: ${chk.text}`);
    assert.doesNotMatch(chk.text, /notes\.md/, 'no name from inside it');
    const none = await dropOn(A, ['shop']);
    assert.equal(none.code, 1, none.text);
    assert.ok(fs.existsSync(file), `${rel}: kept without a terminal`);
    const wrong = await dropOn(A, ['shop'], { answers: (q) => (/Type the project/.test(q) ? 'shoop' : null) });
    assert.equal(wrong.code, 1, wrong.text);
    assert.ok(fs.existsSync(file), `${rel}: kept when the name is wrong`);
    const ok = await dropOn(A, ['shop'], { answers: owner('shop', '2') });
    assert.equal(ok.code, 0, ok.text);
    assert.ok(ok.asked.some((q) => /Type the project/.test(q)), `${rel}: the name was asked for`);
  }
});

test('one place decides what goes without a word: the build-folder list and git check-ignore of drop are only in dropsilent.mjs, and every skip asks it', () => {
  const src = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'src');
  const text = (f) => fs.readFileSync(f, 'utf8');
  const rel = (f) => path.relative(src, f).split(path.sep).join('/');
  // The drop modules and every module they import, statically or with import(): what a drop's decisions can come
  // from. Features further away keep skip lists of their own for other jobs (the chat's file picker, the skill finder
  // get runs after a clone); none of them is asked what a drop removes.
  const mods = fs.readdirSync(path.join(src, 'workspace')).filter((n) => /^drop[a-z]*\.mjs$/.test(n)).map((n) => path.join(src, 'workspace', n));
  const closure = new Set(mods);
  for (const f of mods) for (const m of text(f).matchAll(/(?:from\s+|import\(\s*)'(\.{1,2}\/[^']+\.mjs)'/g)) closure.add(path.resolve(path.dirname(f), m[1]));
  assert.ok(closure.has(path.join(src, 'workspace', 'dropsilent.mjs')) && closure.size > 15, `the drop modules and their imports: ${closure.size}`);
  const others = [...closure].filter((f) => rel(f) !== 'workspace/dropsilent.mjs');
  // The list itself: two of its names that none of these has reason to spell.
  for (const f of others) assert.doesNotMatch(text(f), /'__pycache__'|'\.svelte-kit'|\bREBUILT\b/, `${rel(f)} holds a second list of build folders`);
  const drops = others.filter((f) => /^workspace\/drop[a-z]*\.mjs$/.test(rel(f)));
  assert.deepEqual(drops.map(rel).sort(), ['workspace/drop.mjs', 'workspace/dropacts.mjs', 'workspace/dropcheck.mjs', 'workspace/dropcli.mjs', 'workspace/dropfind.mjs', 'workspace/dropweb.mjs']);
  for (const f of drops) {
    assert.doesNotMatch(text(f), /check-ignore|DS_Store|Thumbs\.db/, `${rel(f)} judges ignored paths itself`);
    assert.doesNotMatch(text(f), /export (async )?function withoutAWord/, `${rel(f)} has its own withoutAWord`);
  }
  // Who asks: the ignored list of every repository (through ignoredItems' `silent`) and the private folders.
  const asks = drops.filter((f) => /withoutAWord\(/.test(text(f))).map(rel).sort();
  assert.deepEqual(asks, ['workspace/drop.mjs', 'workspace/dropcheck.mjs']);
  assert.match(text(path.join(src, 'workspace', 'dropcheck.mjs')), /ignoredItems\(wt, \[[^\]]*\], repos, \{ silent,/);
  assert.match(text(path.join(src, 'workspace', 'dropfind.mjs')), /const s = await silent\(abs/);
  // The credential check is get's own (credlinks.mjs planCredLinks), asked only by the one function.
  assert.deepEqual(drops.filter((f) => /planCredLinks/.test(text(f))).map(rel), [], 'no drop module asks about credential links itself');
  assert.match(text(path.join(src, 'workspace', 'dropsilent.mjs')), /import \{ planCredLinks \} from '\.\/credlinks\.mjs'/);
});

test('.DS_Store and Thumbs.db go without a word only as a plain file of that exact name; a folder or a link of that name is listed', async () => {
  await reset(A);
  w.commit(api(), '.gitignore', 'node_modules/\ndist/\n.env\n*.pem\n.DS_Store\nThumbs.db\n');
  w.sh(api(), 'push', '-q');
  for (const name of ['.DS_Store', 'Thumbs.db']) {
    // A plain file: at the top, and alone in a folder (git then lists the folder as ignored).
    await reset(A);
    fs.writeFileSync(path.join(api(), name), 'made by the system\n');
    fs.mkdirSync(path.join(api(), 'assets'));
    fs.writeFileSync(path.join(api(), 'assets', name), 'made by the system\n');
    const plain = await dropOn(A, ['shop', '--check']);
    assert.equal(plain.code, 0, `${name}, a plain file: ${plain.text}`);
    assert.doesNotMatch(plain.text, new RegExp(`${name.replace('.', '\\.')}|assets`), `${name}: not listed`);
    for (const shape of ['folder', 'link']) {
      await reset(A);
      const p = path.join(api(), name);
      if (shape === 'folder') {
        fs.mkdirSync(p);
        fs.writeFileSync(path.join(p, 'inside.txt'), 'x\n');
      } else fs.symlinkSync('README.md', p);
      const chk = await dropOn(A, ['shop', '--check']);
      assert.equal(chk.code, 1, `${name}, a ${shape}: ${chk.text}`);
      assert.match(chk.text, new RegExp(`${API}/${name.replace('.', '\\.')}${shape === 'folder' ? '/ {2}folder, 2 B, 1 file' : ' {2}link'}`), `${name}, a ${shape}: ${chk.text}`);
      const d = await dropOn(A, ['shop']);
      assert.equal(d.code, 1, d.text);
      assert.ok(fs.lstatSync(p), `${name}, a ${shape}: kept without a terminal`);
    }
  }
  // The plain files go with the project when it is dropped, without a question.
  await reset(A);
  fs.writeFileSync(path.join(api(), '.DS_Store'), 'x\n');
  const d = await dropOn(A, ['shop']);
  assert.equal(d.code, 0, d.text);
});

test('apps/ is no longer build output: an ignored apps/ with a file is on the typed list', async () => {
  await reset(A);
  w.sh(api(), 'rm', '-r', '-q', '--', 'apps');
  w.commit(api(), '.gitignore', 'node_modules/\ndist/\n.env\n*.pem\napps/\n');
  w.sh(api(), 'push', '-q');
  await reset(A);
  fs.mkdirSync(path.join(api(), 'apps', 'web'), { recursive: true });
  fs.writeFileSync(path.join(api(), 'apps', 'web', 'main.js'), 'my app\n');
  const chk = await dropOn(A, ['shop', '--check']);
  assert.equal(chk.code, 1, chk.text);
  assert.match(chk.text, new RegExp(`${API}/apps/ {2}folder, 7 B, 1 file`), chk.text);
  assert.doesNotMatch(chk.text, /makes again: .*apps/, 'not said as build output');
  const d = await dropOn(A, ['shop']);
  assert.equal(d.code, 1, d.text);
  assert.ok(fs.existsSync(path.join(api(), 'apps', 'web', 'main.js')), 'kept without a terminal');
  const ok = await dropOn(A, ['shop'], { answers: owner('shop', '2') });
  assert.equal(ok.code, 0, ok.text);
  assert.ok(ok.asked.some((q) => /Type the project/.test(q)), 'the name was asked for');
});

// ---- the property: the first half of the seeds ----
for (const p of propertyTests(w, 1)) test(p.name, p.fn);
