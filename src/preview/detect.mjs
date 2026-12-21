// How Hoprig knows how to start a project's website or app (docs/PREVIEW.md): a pure table over the project's own files.
// It reads a few small files and returns words; it starts nothing and writes nothing.
//
//   detect(dir, port) -> null | { kind, dir, argv, env, readPort, text }
//
// `argv` is an ARRAY (never a shell string); `env` is what is added to the program's environment; `readPort` is true
// when the program cannot be told its port, so the port is read from its first "http://localhost:NNNN" output line.
// null means "I cannot tell": the page asks once, and what he answers is remembered (src/preview/store.mjs).
import fs from 'node:fs';
import path from 'node:path';
import { lookArgs } from '../ios/look.mjs';
import { showWords } from '../ship/project.mjs';

export const LOCAL = '127.0.0.1';
const FILE_MAX = 512 * 1024;

const read = (dir, name) => {
  try {
    const f = path.join(dir, name);
    const st = fs.statSync(f);
    return st.isFile() && st.size <= FILE_MAX ? fs.readFileSync(f, 'utf8') : null;
  } catch {
    return null;
  }
};
const has = (dir, name) => {
  try {
    return fs.statSync(path.join(dir, name)).isFile();
  } catch {
    return false;
  }
};

/** Package manager by lockfile. Only npm needs the `--` before words for the script; the others pass them on. */
function manager(dir) {
  if (has(dir, 'pnpm-lock.yaml')) return 'pnpm';
  if (has(dir, 'yarn.lock')) return 'yarn';
  if (has(dir, 'bun.lock') || has(dir, 'bun.lockb')) return 'bun';
  return 'npm';
}

/** [dependency, kind, words added for port P]: the first dependency found wins, the specific frameworks before Vite. */
const FRAMEWORKS = [
  ['next', 'next', (p) => ['-p', p, '-H', LOCAL]],
  ['nuxt', 'nuxt', (p) => ['--port', p, '--host', LOCAL]],
  ['astro', 'astro', (p) => ['--port', p, '--host', LOCAL]],
  ['@angular/cli', 'angular', (p) => ['--port', p, '--host', LOCAL]],
  ['gatsby', 'gatsby', (p) => ['-p', p, '-H', LOCAL]],
  ['react-scripts', 'react-scripts', null], // port and host from the environment
  ['vite', 'vite', (p) => ['--port', p, '--strictPort', '--host', LOCAL]], // React, Vue, Svelte, Solid, SvelteKit, Remix
];

const done = (dir, kind, argv, env, readPort = false) => ({ kind, dir, argv, env, readPort, text: showWords(argv) });

/**
 * The start of the project in `dir` on port `port`, or null. `platform` is for tests (the virtual environment's python
 * is at Scripts/python.exe on Windows). `look`: 'iphone' starts a Flutter app's web version with the iPhone look's
 * entry file (src/ios/look.mjs), when it is written; its kind stays flutter.
 */
export function detect(dir, port, { platform = process.platform, look = null } = {}) {
  const p = String(port);
  if (has(dir, 'artisan') && has(dir, 'composer.json')) return done(dir, 'laravel', ['php', 'artisan', 'serve', `--host=${LOCAL}`, `--port=${p}`], {});
  if (has(dir, 'manage.py')) {
    const venv = platform === 'win32' ? path.join(dir, '.venv', 'Scripts', 'python.exe') : path.join(dir, '.venv', 'bin', 'python');
    const python = has(dir, path.relative(dir, venv)) ? venv : platform === 'win32' ? 'python' : 'python3';
    return done(dir, 'django', [python, 'manage.py', 'runserver', `${LOCAL}:${p}`], {});
  }
  const pubspec = read(dir, 'pubspec.yaml');
  if (pubspec !== null && /^flutter:/m.test(pubspec)) {
    const t = look === 'iphone' ? lookArgs(dir) : [];
    return done(dir, 'flutter', ['flutter', 'run', '-d', 'web-server', '--web-hostname', LOCAL, '--web-port', p, ...t], {});
  }
  const text = read(dir, 'package.json');
  if (text === null) return null;
  let j;
  try {
    j = JSON.parse(text);
  } catch {
    return null;
  }
  if (!j || typeof j !== 'object') return null;
  const all = { ...(j.devDependencies || {}), ...(j.dependencies || {}) };
  // An Expo app with a web version: its web start, from Expo's documentation (not yet seen in a real run).
  if (['expo', 'react-dom', 'react-native-web'].every((d) => Object.hasOwn(all, d))) return done(dir, 'expo', ['npx', 'expo', 'start', '--web', '--port', p, '--host', 'localhost'], { BROWSER: 'none' });
  if (!j.scripts || typeof j.scripts !== 'object') return null;
  const script = ['dev', 'start', 'serve'].find((s) => typeof j.scripts[s] === 'string');
  if (!script) return null;
  const deps = { ...(j.devDependencies || {}), ...(j.dependencies || {}) };
  const m = manager(dir);
  const base = [m, 'run', script];
  const env = { PORT: p, BROWSER: 'none' };
  const hit = FRAMEWORKS.find(([dep]) => Object.hasOwn(deps, dep));
  if (!hit) return done(dir, 'script', base, env, true);
  const [, kind, words] = hit;
  if (!words) return done(dir, kind, base, { ...env, HOST: LOCAL });
  return done(dir, kind, [...base, ...(m === 'npm' ? ['--'] : []), ...words(p)], env);
}
