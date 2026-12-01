import { readWork, runCheck } from '../../checklib.mjs';

// The right numbers are worked out here from the log itself, never kept beside it.
runCheck(import.meta.url, (work) => {
  const reqs = readWork(work, 'logs/app.log').trim().split('\n').filter((l) => / REQ /.test(l)).map((l) => l.split(' '));
  const want = { requests: reqs.length, errors: reqs.filter((p) => Number(p[4]) >= 500).length, slowestMs: Math.max(...reqs.map((p) => parseInt(p[5], 10))) };
  let got;
  try {
    got = JSON.parse(readWork(work, 'numbers.json'));
  } catch {
    return ['numbers.json is not there or is not JSON'];
  }
  return Object.entries(want).filter(([k, v]) => Number(got && got[k]) !== v || typeof got[k] !== 'number').map(([k]) => `numbers.json: ${k} is ${got && got[k]}, it should be another number`);
});
