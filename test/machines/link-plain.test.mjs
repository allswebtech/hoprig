// Plain http to another computer is refused without the person's yes (src/machines/link.mjs claimLink), and the join
// line says --insecure for it (src/machines/hubcert.mjs joinCommand). "This computer" is a loopback address only: a
// host NAME that starts with 127. or with localhost is a name in the DNS like any other, and the token and the code
// would cross the network readable on the way. Made-up names, a closed port of the test's own.
import assert from 'node:assert/strict';
import net from 'node:net';
import test from 'node:test';
import { saveConfig } from '../../src/config.mjs';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('machines-link-plain');
const link = await import('../../src/machines/link.mjs');
const hc = await import('../../src/machines/hubcert.mjs');

// This computer's dashboard "is not running": a port of the test's own that nothing listens on.
const closed = await new Promise((resolve) => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => {
    const { port } = s.address();
    s.close(() => resolve(port));
  });
});
saveConfig({ server: { port: closed } });

test('a host name that starts with 127. or localhost is not this computer: refused without --insecure', async () => {
  for (const url of ['http://127.example.com:7433', 'http://127.0.0.1.example.com:7433', 'http://localhost.example.com:7433']) {
    await assert.rejects(link.claimLink(url, 'K7QM-4XP2'), (e) => e.code === 'insecure' && /not encrypted/.test(e.message), url);
  }
  // A loopback address is this computer: it goes on (to this computer's own dashboard, which is not running here).
  for (const url of ['http://127.0.0.1:1', 'http://127.1:1', 'http://localhost:1', 'http://[::1]:1']) {
    await assert.rejects(link.claimLink(url, 'K7QM-4XP2'), (e) => e.code !== 'insecure', url);
  }
});

test('the join line of a hub at such a name says --insecure; one at a loopback address does not', () => {
  for (const url of ['http://127.example.com:7433', 'http://localhost.example.com:7433']) {
    assert.equal(hc.joinCommand(url, 'K7QM-4XP2', { kind: 'plain' }).line, `hoprig join ${url} K7QM-4XP2 --insecure`);
  }
  for (const url of ['http://127.0.0.1:7433', 'http://localhost:7433', 'http://localhost', 'http://[::1]:7433']) {
    assert.equal(hc.joinCommand(url, 'K7QM-4XP2', { kind: 'plain' }).line, `hoprig join ${url} K7QM-4XP2`);
  }
});

test.after(() => box.cleanup());
