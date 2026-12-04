#!/usr/bin/env node
// The stand-in app's demo-data script: three demo rows into the file its DATABASE_URL names (its environment first,
// then .env), in the folder it runs in.
import fs from 'node:fs';
import { dataFile, settings } from './env.mjs';

const dir = process.cwd();
const file = dataFile(dir, settings(dir).DATABASE_URL);
if (!file) {
  console.error('seed: DATABASE_URL names no file');
  process.exit(1);
}
fs.writeFileSync(file, `${JSON.stringify([{ name: 'demo 1' }, { name: 'demo 2' }, { name: 'demo 3' }])}\n`);
console.log(`seed: 3 demo rows`);
