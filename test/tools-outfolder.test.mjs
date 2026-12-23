// The dev tools (tools/, not in the published package) write pictures and notes into a folder. Without --out it is a
// folder of the run's own (fs.mkdtempSync: a new name, only its owner may enter), never a fixed name in the shared
// temporary folder: on a computer with other people on it, whoever makes /tmp/<that name> first, or a link inside it,
// would get the files written where he chooses, with the rights of the person who runs the tool.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const DIR = fileURLToPath(new URL('../tools/', import.meta.url));

test('no tool names a fixed folder in the temporary folder: a run makes its own', () => {
  const fixed = [];
  const tools = fs.readdirSync(DIR).filter((f) => /\.(mjs|cjs)$/.test(f));
  assert.ok(tools.length > 20, tools.join(' '));
  for (const f of tools) {
    const src = fs.readFileSync(`${DIR}${f}`, 'utf8');
    for (const m of src.matchAll(/path\.join\((?:os\.)?tmpdir\(\), *(?:'[^'\n]*'|`[^`\n]*`|[A-Za-z_$][\w$]*)\)/g)) {
      if (!src.slice(Math.max(0, m.index - 12), m.index).endsWith('mkdtempSync(')) fixed.push(`${f}: ${m[0]}`);
    }
  }
  assert.deepEqual(fixed, []);
});
