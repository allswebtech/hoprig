// The property test of dropsilent.test.mjs on random trees, shared by the two files that run it (dropsilent.test.mjs
// and dropsilent-trees.test.mjs): every path a drop removes is on the git server, on the list the owner confirmed,
// inside a build folder git ignores as a whole, a provable credential link, or a system file. The seeds (20 from 1:
// DROP_PROP_TREES, DROP_PROP_SEED) are split in two halves, one per file, and each half in tests of five trees, so no
// test and no file nears its limit on a busy computer. The two checks the one test held over the whole set (enough
// trees dropped, both new cases held) are held by each file over its own half; a chunk of five checks only that
// nothing was removed wrongly, as five trees could by chance hold no provable link or no system file.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { assert, reset } from './dropfix.mjs';
import { quietUi } from './gitfix.mjs';

const API = 'projects/shop/code/shop-api';
const CHUNK = 5;

/** The seeds of half `part` (1 or 2) of the whole set. → [seed] */
export function seedsOf(part) {
  const trees = Number(process.env.DROP_PROP_TREES || 20);
  const first = Number(process.env.DROP_PROP_SEED || 1);
  const all = Array.from({ length: trees }, (_, i) => first + i);
  const half = Math.ceil(trees / 2);
  return part === 1 ? all.slice(0, half) : all.slice(half);
}

/** The property's tests for half `part` of the seeds in the world `w` (dropWorld) of the calling file, which registers
 * each itself, so the runner counts them as that file's. → [{ name, fn }] */
export function propertyTests(w, part) {
  const [A] = w.computers;
  const api = () => path.join(A.shop, 'code', 'shop-api');

  // The test's own copy of the rule, as the lead wrote it: a folder of this list that git ignores as a whole; a plain
  // file of one of these names; a link project.json names that points to the very file it names in credentials/.
  const LIST = ['node_modules', 'vendor', '.next', '.nuxt', '.svelte-kit', '.turbo', '.dart_tool', '.gradle', 'Pods', 'build', 'dist', 'target', '__pycache__', '.pytest_cache', '.venv', 'coverage'];
  const SYSTEM = ['.DS_Store', 'Thumbs.db'];
  // The credential links project.json names in the property's world (relative to shop-api), and their targets.
  const CREDS = { '.env.local': 'shop/api.env', 'web/.env.local': 'shop/web.env' };
  const credsDir = () => path.join(A.ws, 'credentials');
  const DIRS = ['src', 'apps', 'vendor', 'build', 'dist', 'node_modules', 'no-ai', 'ignore', 'test-data', 'lib', 'web', '.venv'];
  const FILES = ['a.js', 'b.log', 'notes.md', '.DS_Store', 'Thumbs.db', 'x.o', 'data.sql', '.env'];
  const RULES = ['no-ai/', 'ignore/', 'build/', '/build/', 'dist/', '/dist/', '*.log', 'apps/', 'vendor/', 'node_modules/', 'test-data/', '.DS_Store', '*.o', 'lib/', 'web/', '.venv/', '.env'];

  function rng(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const pick = (r, list) => list[Math.floor(r() * list.length)];
  const blob = (text) => crypto.createHash('sha1').update(`blob ${Buffer.byteLength(text)}\0${text}`).digest('hex');

  /** A random tree in shop-api: ignore rules at several depths, tracked and untracked files. → [{ rel, text }] */
  function makeTree(r, seed) {
    const dir = api();
    const files = [];
    const n = 6 + Math.floor(r() * 10);
    for (let i = 0; i < n; i++) {
      const depth = Math.floor(r() * 4);
      const parts = Array.from({ length: depth }, () => pick(r, DIRS));
      files.push({ rel: [...parts, pick(r, FILES)].join('/'), tracked: r() < 0.4 });
    }
    // Half the trees hold the case of the last look on purpose: a private folder under a folder named like build output
    // that the repository tracks a file of, with .gitignore ignoring the private name.
    const planted = r() < 0.5;
    let plantRule = '';
    if (planted) {
      const top = pick(r, ['apps', 'vendor', 'build', 'dist']);
      const sub = r() < 0.5 ? `${top}/web` : top;
      const priv = pick(r, ['no-ai', 'ignore']);
      files.push({ rel: `${sub}/index.js`, tracked: true }, { rel: `${sub}/${priv}/notes.md`, tracked: false });
      plantRule = `${priv}/\n`;
    }
    const uniq = [...new Map(files.map((f) => [f.rel, f])).values()];
    const rules = (k) => Array.from({ length: k }, () => pick(r, RULES)).join('\n') + '\n';
    const ignores = [{ rel: '.gitignore', text: `.env.local\n${plantRule}${rules(2 + Math.floor(r() * 4))}` }];
    const homes = [...new Set(uniq.map((f) => path.posix.dirname(f.rel)).filter((d) => d !== '.' && !d.split('/').some((x) => x === 'no-ai' || x === 'ignore')))];
    for (let i = 0; i < 2 && homes.length; i++) if (r() < 0.6) ignores.push({ rel: `${pick(r, homes)}/.gitignore`, text: rules(1 + Math.floor(r() * 2)) });
    const out = [];
    for (const g of new Map(ignores.map((g) => [g.rel, g])).values()) {
      fs.mkdirSync(path.dirname(path.join(dir, g.rel)), { recursive: true });
      fs.writeFileSync(path.join(dir, g.rel), g.text);
      w.sh(dir, 'add', '-f', '--', g.rel);
    }
    for (const f of uniq) {
      const text = `seed ${seed}: ${f.rel}\n`;
      const abs = path.join(dir, ...f.rel.split('/'));
      if (fs.existsSync(abs) && fs.lstatSync(abs).isDirectory()) continue; // a file named like a folder of the tree
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, text);
      if (f.tracked && !f.rel.split('/').some((x) => x === 'no-ai' || x === 'ignore')) w.sh(dir, 'add', '-f', '--', f.rel);
      out.push({ rel: f.rel, text });
    }
    w.sh(dir, 'commit', '-q', '--allow-empty', '-m', `tree ${seed}`);
    w.sh(dir, 'push', '-q');
    // At each place project.json names a credential link: nothing, the right link, a link elsewhere in credentials/, a
    // real file, or a folder; and sometimes a link project.json does not name.
    const linkTo = (abs, target) => fs.symlinkSync(path.relative(path.dirname(abs), path.join(credsDir(), ...target.split('/'))), abs);
    for (const [place, target] of Object.entries(CREDS)) {
      const abs = path.join(dir, ...place.split('/'));
      fs.rmSync(abs, { recursive: true, force: true }); // what get made: a link is removed as a link
      const shape = pick(r, ['none', 'link', 'link', 'elsewhere', 'file', 'folder']);
      if (shape === 'none') continue;
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      if (shape === 'link' || shape === 'elsewhere') {
        linkTo(abs, shape === 'link' ? target : 'shop/other.env');
        out.push({ rel: place, text: fs.readlinkSync(abs), link: true });
      } else if (shape === 'file') {
        fs.writeFileSync(abs, `seed ${seed}: my own ${place}\n`);
        out.push({ rel: place, text: `seed ${seed}: my own ${place}\n` });
      } else {
        fs.mkdirSync(abs);
        fs.writeFileSync(path.join(abs, 'mine.txt'), `seed ${seed}: in a folder\n`);
        out.push({ rel: `${place}/mine.txt`, text: `seed ${seed}: in a folder\n` });
      }
    }
    if (r() < 0.4) {
      const abs = path.join(dir, pick(r, ['deploy.key', 'web/deploy.key']));
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      if (!fs.existsSync(abs)) {
        linkTo(abs, 'shop/api.env');
        out.push({ rel: path.relative(dir, abs).split(path.sep).join('/'), text: fs.readlinkSync(abs), link: true });
      }
    }
    return out;
  }

  /** A provable credential link, by the test's own reading of the rule (asked before the drop). */
  function provable(f) {
    if (!f.link || !Object.hasOwn(CREDS, f.rel)) return false;
    const abs = path.join(api(), ...f.rel.split('/'));
    try {
      return fs.lstatSync(abs).isSymbolicLink() && fs.realpathSync(abs) === fs.realpathSync(path.join(credsDir(), ...CREDS[f.rel].split('/')));
    } catch {
      return false;
    }
  }
  /** A plain file of a system's own name. */
  const systemFile = (f) => !f.link && SYSTEM.includes(path.posix.basename(f.rel)) && fs.lstatSync(path.join(api(), ...f.rel.split('/'))).isFile();

  /** Inside a folder of the list that git ignores as a whole (asked of git before the drop). */
  function inIgnoredBuild(rel) {
    const parts = rel.split('/');
    for (let i = 0; i < parts.length - 1; i++) {
      if (!LIST.includes(parts[i])) continue;
      try {
        w.sh(api(), 'check-ignore', '-q', '--', `${parts.slice(0, i + 1).join('/')}/`);
        return true;
      } catch {
        /* not ignored as a whole */
      }
    }
    return false;
  }

  /** Every "path\0blob" on any branch of the server's shop-api. */
  function onServerNow() {
    const bare = path.join(w.server, 'team', 'shop-api.git');
    const out = new Set();
    for (const ref of w.sh(bare, 'for-each-ref', '--format=%(refname)', 'refs/heads').split('\n').filter(Boolean)) {
      for (const l of w.sh(bare, 'ls-tree', '-r', ref).split('\n').filter(Boolean)) {
        const [meta, p] = l.split('\t');
        out.add(`${p}\0${meta.split(' ')[2]}`);
      }
    }
    return out;
  }


  // Once per file, before its first tree: the credentials folder, and project.json naming two links in shop-api.
  let ready = null;
  const setUp = () => (ready ||= (async () => {
    const { dropProject } = await import('../../src/workspace/drop.mjs');
    fs.mkdirSync(path.join(credsDir(), 'shop'), { recursive: true });
    for (const n of ['api.env', 'web.env', 'other.env']) fs.writeFileSync(path.join(credsDir(), 'shop', n), `KEY=${n}\n`);
    const seed0 = path.join(w.root, 'seed-shop');
    w.sh(seed0, 'pull', '-q');
    const pj = JSON.parse(fs.readFileSync(path.join(seed0, 'project.json'), 'utf8'));
    w.commit(seed0, 'project.json', JSON.stringify({ ...pj, credentials: Object.fromEntries(Object.entries(CREDS).map(([k, v]) => [`code/shop-api/${k}`, v])) }, null, 2) + '\n');
    w.sh(seed0, 'push', '-q');
    const there = (rel) => {
      try {
        return Boolean(fs.lstatSync(path.join(api(), ...rel.split('/'))));
      } catch {
        return false;
      }
    };
    return { dropProject, there };
  })());
  const kinds = { provable: 0, system: 0 };
  let dropped = 0;
  let ran = 0;
  const seeds = seedsOf(part);
  const tests = [];
  const name = 'property: on random trees, every path a drop removes is on the git server, on the list the owner confirmed, inside a build folder git ignores as a whole, a provable credential link, or a system file';
  for (let c = 0; c < seeds.length; c += CHUNK) {
    const chunk = seeds.slice(c, c + CHUNK);
    tests.push({ name: `${name} (seeds ${chunk[0]} to ${chunk.at(-1)})`, fn: async () => {
      const { dropProject, there } = await setUp();
      const bad = [];
      for (const seed of chunk) {
        ran++;
        await reset(A);
        const r = rng(seed);
        const files = makeTree(r, seed);
        const silentOk = new Map(files.map((f) => {
          const ok = inIgnoredBuild(f.rel) || provable(f) || systemFile(f);
          if (provable(f)) kinds.provable++;
          if (systemFile(f)) kinds.system++;
          return [f.rel, ok];
        }));
        let confirmed = [];
        const ask = { work: async () => true, defaultBranch: async () => 'wip', confirm: async (_name, items) => ((confirmed = items), true) };
        const q = await quietUi();
        A.use();
        const res = await dropProject('shop', { ctx: A.ctx, ask, ui: q.ui });
        if (fs.existsSync(A.shop)) {
          // Not dropped (refused, stopped): then every file is still where it was.
          for (const f of files) if (!there(f.rel)) bad.push(`seed ${seed}: ${f.rel} is gone though the drop said ${res.result}`);
          continue;
        }
        dropped++;
        const server = onServerNow();
        const listed = confirmed.map((i) => path.posix.join(i.repo.split(path.sep).join('/'), i.path));
        for (const f of files) {
          const full = `${API}/${f.rel}`;
          if (server.has(`${f.rel}\0${blob(f.text)}`)) continue;
          if (listed.some((l) => full === l.replace(/\/$/, '') || (l.endsWith('/') && full.startsWith(l)))) continue;
          if (silentOk.get(f.rel)) continue;
          bad.push(`seed ${seed}: ${f.rel} was removed without being on the server, on the list, or in ignored build output`);
        }
      }
      assert.deepEqual(bad, []);
    } });
  }
  // Over this file's half, after its trees: the checks the one test held over the whole set.
  if (seeds.length) {
    tests.push({ name: `property: the trees of seeds ${seeds[0]} to ${seeds.at(-1)} proved something: enough were dropped, and they held both new cases`, fn: () => {
      assert.equal(ran, seeds.length, `every tree of this half ran: ${ran} of ${seeds.length}`);
      assert.ok(dropped >= seeds.length / 3, `enough trees were dropped to prove something: ${dropped} of ${seeds.length}`);
      assert.ok(kinds.provable > 0 && kinds.system > 0, `the trees held both new cases: ${JSON.stringify(kinds)}`);
    } });
  }
  return tests;
}
