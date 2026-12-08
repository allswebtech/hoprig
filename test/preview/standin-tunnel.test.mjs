// The stand-in quick tunnel of the unit tests (fakeTunnels, unitkit.mjs) holds its port from the moment it gives its
// address, and lets connections through only once `late` has passed. It used to ask the system for a port, let it go
// and listen on it `late` ms later: under a loaded suite another program took the port in between and the relay's
// listen threw EADDRINUSE (unit-ready A3, 8 Dec 2026). Here another program asks for the port while the tunnel is late.
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';
import { fakeTunnels, get } from './unitkit.mjs';

const box = sandbox('standin-tunnel');
test.after(() => box.cleanup());
const LATE = 1500;
const tryListen = (s, port) => new Promise((resolve) => {
  s.once('error', (e) => resolve(e.code));
  s.listen(port, '127.0.0.1', () => resolve('taken'));
});

for (const kind of [{}, { flaky: 1 }]) {
  test(`a late stand-in tunnel${kind.flaky ? ' (http relay)' : ''} holds its port at once; it answers only after late`, async () => {
    const app = http.createServer((q, r) => r.end('the app'));
    await new Promise((r) => app.listen(0, '127.0.0.1', r));
    const tunnels = fakeTunnels({ late: LATE, ...kind });
    const other = net.createServer();
    try {
      const t = await tunnels.start(app.address().port, { log: path.join(box.root, `tunnel-${kind.flaky ? 'http' : 'tcp'}.log`) });
      // another program asks for the port while the tunnel is late: the old stand-in had let it go
      assert.equal(await tryListen(other, Number(new URL(t.url).port)), 'EADDRINUSE', 'the port was free while the tunnel was late');
      await assert.rejects(get(t.url, '/'), 'no answer before late');
      await new Promise((r) => setTimeout(r, LATE + 300));
      if (kind.flaky) assert.equal((await get(t.url, '/')).status, 530, 'the http relay: first an edge that does not know the name');
      assert.match((await get(t.url, '/')).text, /the app/);
    } finally {
      if (other.listening) await new Promise((r) => other.close(r));
      http.globalAgent.destroy(); // the kept sockets of get(): the relay and the app close at once
      await tunnels.closeAll();
      app.closeAllConnections();
      await new Promise((r) => app.close(r));
    }
  });
}
