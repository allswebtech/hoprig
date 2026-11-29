import { readWork, runCheck } from '../../checklib.mjs';

runCheck(import.meta.url, (work) => {
  const [first = '', second = ''] = readWork(work, 'ANSWER.md').split('\n').map((l) => l.toLowerCase());
  const faults = [];
  if (!first.includes('rounds half a cent up')) faults.push('the first line of ANSWER.md does not name the failing check');
  if (!(second.includes('src/price.mjs') || second.includes('price.mjs')) || !second.includes('roundcents')) faults.push('the second line of ANSWER.md does not name src/price.mjs and roundCents');
  return faults;
});
