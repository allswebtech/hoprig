import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { readWork, runCheck } from '../../checklib.mjs';

// The defaults are read from the start's code (the task may not change it), the table from the work's README.
const start = path.resolve(process.argv[2] || '.');
const { DEFAULTS } = await import(pathToFileURL(path.join(start, 'src', 'config.mjs')).href);
runCheck(import.meta.url, (work) => {
  const rows = Object.fromEntries([...readWork(work, 'README.md').matchAll(/^\|\s*([A-Za-z]+)\s*\|\s*([^|]*?)\s*\|\s*$/gm)].map((m) => [m[1], m[2]]));
  return Object.entries(DEFAULTS).filter(([k, v]) => rows[k] !== String(v)).map(([k, v]) => `README.md says ${k} is ${rows[k] ?? 'nothing'}, the code says ${v}`);
});
