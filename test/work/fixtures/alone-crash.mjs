// A dashboard that starts a run that ends by itself (DO:sleep) and then dies at once (SIGKILL, no close): what a crash
// leaves. argv: the item's id. Prints the run's id. The temporary computer comes from the environment (helpers.mjs).
// It dies once the coding tool has said its line (it writes $FAKE_ALONE_ARGS.said then), not after a time: on a loaded
// computer the tool had not even started 300 ms later, and the test found no line of it to read. Not before that line
// either: the tool's own write to a pipe nobody reads any more would end it.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fake-alone.mjs');
const { loadConfig } = await import('../../../src/config.mjs');
const { aloneRunner } = await import('../../../src/work/alone.mjs');
const said = `${process.env.FAKE_ALONE_ARGS}.said`;
process.env.FAKE_ALONE_SAID = said; // the tool's environment is this one (resolveEnv)
const cfg = loadConfig();
const r = aloneRunner({ config: () => cfg, command: { command: process.execPath, args: [FAKE] }, resolveEnv: async () => ({ ...process.env }), defaultProvider: async () => 'sub' });
const s = await r.startAlone({ item: process.argv[2], minutes: 30 });
process.stdout.write(`${s.run.id}\n`);
const look = setInterval(() => {
  if (!fs.existsSync(said)) return;
  clearInterval(look);
  process.kill(process.pid, 'SIGKILL');
}, 20);
