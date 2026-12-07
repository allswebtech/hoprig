// The second half of the seeds of the property test on random trees (dropsilent-world.mjs; the first half and the
// other cases are in dropsilent.test.mjs), in a file of its own so neither file nears the runner's limit of a file on a
// busy computer.
import test from 'node:test';
import { dropWorld } from './dropfix.mjs';
import { propertyTests } from './dropsilent-world.mjs';

const w = await dropWorld('silent-trees');
test.after(() => w.cleanup());
for (const p of propertyTests(w, 2)) test(p.name, p.fn);
