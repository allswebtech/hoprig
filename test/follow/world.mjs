// Four made-up computers of one made-up person in one process (each with its own home, settings and state, made current by
// use()): alpha is the old hub, beta a linked computer, nova the new hub, gamma another linked computer. Their transfer keys
// are made and their files copied into every brain, as the sync of the brain does.
import fs from 'node:fs';
import path from 'node:path';
import { dropWorld } from '../workspace/dropfix.mjs';

export async function followWorld(name) {
  const w = await dropWorld(`follow-${name}`, { labels: ['alpha', 'beta', 'nova', 'gamma'] });
  const [A, B, N, G] = w.computers;
  const K = await import('../../src/workspace/transferkeys.mjs');
  const C = await import('../../src/workspace/computer.mjs');
  const names = new Map([[A, 'alpha'], [B, 'beta'], [N, 'nova'], [G, 'gamma']]);
  for (const c of w.computers) {
    c.label = names.get(c);
    c.use();
    K.ensureKeys();
    await C.writeOwnFile(c.ctx);
  }
  for (const c of w.computers) for (const o of w.computers) if (o !== c) fs.copyFileSync(path.join(c.brain, 'computers', `${c.label}.json`), path.join(o.brain, 'computers', `${c.label}.json`));
  for (const c of w.computers) c.id = JSON.parse(fs.readFileSync(path.join(c.brain, 'computers', `${c.label}.json`), 'utf8')).id;
  return { ...w, A, B, N, G };
}
