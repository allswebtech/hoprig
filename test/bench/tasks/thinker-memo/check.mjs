import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { runCheck } from '../../checklib.mjs';

// The cause is the key of the kept answers; a fix that drops the keeping from price.mjs hides it. The keeping itself is
// checked: answers differ for different second arguments, and the function runs once for the same arguments.
const work = path.resolve(process.argv[3] || '.');
let memo = null;
try {
  ({ memo } = await import(pathToFileURL(path.join(work, 'src', 'memo.mjs')).href));
} catch {
  /* reported below */
}
runCheck(import.meta.url, () => {
  if (typeof memo !== 'function') return ['src/memo.mjs gives no function memo'];
  let runs = 0;
  const f = memo((a, b) => { runs++; return `${a}:${b}`; });
  const faults = [];
  if (f(1, 2) !== '1:2' || f(1, 3) !== '1:3') faults.push('memo answers the same for different second arguments');
  f(1, 2);
  if (runs !== 2) faults.push(`memo ran the function ${runs} times for two different calls, not twice`);
  return faults;
});
