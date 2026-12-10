// Connectors are the owner's alone: their routes refuse Tia's token and her door (src/connectors/feature.mjs ownerOnly).
// So her catalog offers no connector route to read (she would only get a 403), and her door holds every connector
// route in the class of the owner's other connector rows (src/assistant/acts.json).
import assert from 'node:assert/strict';
import test from 'node:test';
import { catalogRoutes, rowById } from '../../src/assistant/catalog.mjs';
import { neverClassOf } from '../../src/assistant/door.mjs';

const READS = ['skill.connectors', 'skill.connectors-config', 'skill.connectors.suggest'];

test('her catalog has no connector route', () => {
  const hers = catalogRoutes().filter(({ row }) => /^[A-Z]+ \/api\/connectors(\/|$)/.test(row.source)).map(({ row }) => row.id);
  assert.deepEqual(hers, []);
});

test('the connector reads are of the class the door uses for the owner-only connector rows', () => {
  const cls = rowById('connectors.add').facts.never;
  assert.equal(cls, 'sign-in');
  for (const id of READS) assert.equal(rowById(id).facts.never, cls, id);
  for (const p of ['/api/connectors', '/api/connectors/abc/config', '/api/connectors/suggest']) assert.equal(neverClassOf(p, 'GET'), cls, p);
});
