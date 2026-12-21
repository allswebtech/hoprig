#!/usr/bin/env node
// Writes src/assistant/cardkinds.json from src/assistant/cardkinds.mjs (cardKindsDoc): what a card is, for the phone
// app, which keeps a copy for its own tests. test/assistant/cardkinds-doc.test.mjs holds the file to the code.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cardKindsDoc } from '../src/assistant/cardkinds.mjs';

export const FILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'assistant', 'cardkinds.json');
export const text = () => `${JSON.stringify(cardKindsDoc(), null, 2)}\n`;

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  fs.writeFileSync(FILE, text());
  process.stdout.write(`wrote ${path.relative(process.cwd(), FILE)}\n`);
}
