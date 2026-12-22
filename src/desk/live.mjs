// Desk's live socket (route `live`, GET /live): one WebSocket per signed-in page that tells it what changed, so it
// fetches what it shows again. The quick tunnel carries no Server-Sent Events, a WebSocket goes through it.
//   { change: Change }    to every page whose person sees the change's number (the store's person filter decides)
//   { linking: Linking }  the QR string or the pairing code while a number links: to the owner's pages only
// A page sends nothing; anything it sends ends its socket. A change carries ids only, never a customer's text.
import { WebSocketServer } from 'ws';
import { checkShape } from './shape.mjs';
import { RECORDS, routeNamed } from './routes.list.mjs';

const LIVE = routeNamed('live');
const PING_MS = 25_000;

/**
 * `sees(viewer, number)`: may this viewer see this number (the store's view)? → {
 *   upgrade(req, socket, head, who)  who: { viewer, device, person } of a signed-in request (server.mjs checks first)
 *   change(change, { number, ownerOnly })   tell the pages that may see it
 *   linking(linking)                 tell the owner's pages
 *   dropDevice(id), dropPerson(id), close()
 *   count()                          open sockets (tests)
 * }
 */
export function makeLive({ sees, log = () => {} }) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024, perMessageDeflate: false });
  const open = new Set();
  const send = (c, msg) => {
    try {
      c.ws.send(JSON.stringify(msg));
    } catch {
      /* a closing socket */
    }
  };
  const ping = setInterval(() => {
    for (const c of open) {
      if (!c.alive) {
        c.ws.terminate();
        continue;
      }
      c.alive = false;
      try {
        c.ws.ping();
      } catch {
        /* closing */
      }
    }
  }, PING_MS);
  ping.unref?.();

  return Object.freeze({
    upgrade(req, socket, head, who) {
      wss.handleUpgrade(req, socket, head, (ws) => {
        const c = { ws, ...who, alive: true };
        open.add(c);
        ws.on('pong', () => {
          c.alive = true;
        });
        ws.on('message', () => ws.close(1008, 'a page sends nothing'));
        ws.on('close', () => open.delete(c));
        ws.on('error', () => open.delete(c));
      });
    },
    change(change, { number = null, ownerOnly = false } = {}) {
      const msg = { change: checkShape(LIVE.messages.change, change, 'change', RECORDS) };
      const asked = new Map();
      for (const c of open) {
        const owner = c.viewer.role === 'owner';
        if (ownerOnly && !owner) continue;
        if (number && !owner) {
          if (!asked.has(c.viewer.id)) {
            let ok = false;
            try {
              ok = !!sees(c.viewer, number);
            } catch {
              log('desk live: the filter failed');
            }
            asked.set(c.viewer.id, ok);
          }
          if (!asked.get(c.viewer.id)) continue;
        } else if (!number && !owner && change.kind !== 'people') continue;
        send(c, msg);
      }
    },
    linking(linking) {
      const msg = { linking: checkShape(LIVE.messages.linking, linking, 'linking', RECORDS) };
      for (const c of open) if (c.viewer.role === 'owner') send(c, msg);
    },
    dropDevice(id) {
      for (const c of open) if (c.device === id) c.ws.close(4001, 'signed out');
    },
    dropPerson(id) {
      for (const c of open) if (c.person === id) c.ws.close(4001, 'signed out');
    },
    count: () => open.size,
    close() {
      clearInterval(ping);
      for (const c of open) c.ws.terminate();
      open.clear();
      wss.close();
    },
  });
}
