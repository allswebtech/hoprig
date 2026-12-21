// A fake asc: started as `node fakeasc.mjs <recording> <asc's own arguments...>`, it answers each call with the next
// recorded answer whose first words match (fixtures/asc-7.21.2/*.json: the JSON asc 7.21.2 prints when its output is
// not a terminal, in the shapes of its own result types), and writes what it was asked and the asc settings of its
// environment (never a key's contents) to <recording>.log, one JSON line a call. A call nobody recorded exits 9.
import fs from 'node:fs';

const [recording, ...args] = process.argv.slice(2);
const script = JSON.parse(fs.readFileSync(recording, 'utf8'));
const log = `${recording}.log`;
const done = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).length : 0;
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith('ASC_') || k === 'DO_NOT_TRACK'));
fs.appendFileSync(log, `${JSON.stringify({ args, env })}\n`);
// The answers are taken in order: the n-th call gets the first unused answer whose words match.
const used = new Set();
let n = 0;
for (const l of fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).slice(0, done) : []) {
  const a = JSON.parse(l).args;
  const i = script.calls.findIndex((c, k) => !used.has(k) && c.match.every((w, j) => a[j] === w));
  if (i >= 0) used.add(i);
  n++;
}
// asc 7.21.2 refuses an upload that names no app (its --app flag is required), before it asks App Store Connect.
if (args[0] === 'publish' && args[1] === 'testflight' && !args.includes('--app')) {
  process.stderr.write('Error: --app is required\n');
  process.exit(2);
}
const i = script.calls.findIndex((c, k) => !used.has(k) && c.match.every((w, j) => args[j] === w));
if (i < 0) {
  process.stderr.write(`fake asc: nothing recorded for call ${n + 1}: ${args.join(' ')}\n`);
  process.exit(9);
}
const c = script.calls[i];
if (c.stderr) process.stderr.write(`${c.stderr}\n`);
if (c.stdout !== undefined) process.stdout.write(`${JSON.stringify(c.stdout)}\n`);
process.exit(c.exit || 0);
