import { readWork, runCheck } from '../../checklib.mjs';

// The specs pass on the start too: what the task asks is that the check of a size is written once.
runCheck(import.meta.url, (work) => {
  const src = readWork(work, 'src/shapes.mjs');
  const times = src.split('size must be a non-negative number').length - 1;
  return times === 1 ? [] : [`the check of a size is written ${times} times in src/shapes.mjs, not once`];
});
