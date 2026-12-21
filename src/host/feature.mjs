// The dashboard's routes for hosting panels (src/host): what is linked, the journal of the changes, and one route per
// change act (src/host/change.mjs). A change route runs on the owner's own press, or as the act of Tia's card he
// confirmed (do_act; a coding session asks through `hoprig mcp`, the same call): the door (src/assistant/door.mjs) lets
// her through only with that card, for exactly its link and values. The route checks the fields again itself.
//
//   GET  /api/host                    { links: [{ name, panel, host, port, user, pinned, token: { kind, expires } }] }
//   GET  /api/host/journal            { entries: [the journal's newest entries] } (src/host/journal.mjs)
//   POST /api/host/<link>/<act>       the act's fields → { entry } when it ended (a deploy: { entry } when it began;
//                                     the journal shows its parts and its end). A failure of the panel is an entry
//                                     with outcome failed and its way back; a wrong field, a missing link or a
//                                     read-only token is a 4xx before anything is sent.
//
// No token or password is ever part of an answer: links are shown by their public facts only.
import { HostError } from './client.mjs';
import { ACT_NAMES, runChange } from './change.mjs';
import { listJournal } from './journal.mjs';
import { listLinks } from './links.mjs';

const STATUS = { param: 400, op: 404, 'no-link': 404, panel: 409, 'read-only': 409, 'no-key': 409, 'not-made': 409 };
// The acts that run longer than a request should wait: the route answers when they began.
const LONG = new Set(['deploy', 'backup']);

/** A link as a page or a read of Tia's may see it: no token, no password. */
export const shownLink = (l) => ({
  name: l.name, panel: l.panel, host: l.host, port: l.port, user: l.user, pinned: Boolean(l.pin),
  token: { kind: (l.token && l.token.kind) || 'unknown', expires: (l.token && l.token.expires) || null },
});

/** opts: { ca, pollMs, waitMs, timeoutMs } for the tests' made-up panel. */
export function hostFeature(ctx, opts = {}) {
  const { HttpError } = ctx;
  const http = (e) => (e instanceof HostError ? new HttpError(STATUS[e.code] || 502, e.message) : e);
  return {
    name: 'host',
    routes: [
      ['GET', /^\/api\/host$/, async () => ({ links: listLinks().map(shownLink) })],
      ['GET', /^\/api\/host\/journal$/, async () => ({ entries: listJournal() })],
      ...ACT_NAMES.map((act) => ['POST', new RegExp(`^/api/host/([a-z0-9-]{1,32})/${act}$`), async (req, m) => {
        const body = await ctx.readJson(req);
        let run;
        try {
          run = runChange(m[1], act, body, opts);
        } catch (e) {
          throw http(e);
        }
        if (LONG.has(act)) {
          run.done.catch(() => {}); // a failure is an entry of its own (runChange never throws from done)
          return { entry: run.entry, running: true };
        }
        return { entry: await run.done };
      }]),
    ],
  };
}
