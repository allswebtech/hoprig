// The routes of the move on each made-up computer, and the stand-in link that runs the other computer's route in this
// process (the made-up homes are the process environment, so a call switches to the target's home and back).
import { Readable } from 'node:stream';

export async function moveFeaturesFor(world) {
  const { hubMoveFeature } = await import('../../src/move/routes.mjs');
  const { loadMachines } = await import('../../src/machines/store.mjs');
  const { A, N } = world;
  const revoked = [];
  const feats = new Map();
  const byLabel = { gamma: N, alpha: A };
  let current = A;

  /** Run a route of computer `c` as `by` ('page' = his cookie, 'computer' = a token, 'self' = Tia's door). */
  async function run(c, method, url, body, { by = 'page', tokenId = null, headers = {} } = {}) {
    const back = current;
    c.use();
    current = c;
    const [pathOnly, q] = url.split('?');
    const route = feats.get(c).routes.find(([m, re]) => m === method && re.test(pathOnly));
    if (!route) {
      back.use();
      current = back;
      return { status: 404, json: { error: 'no such route' } };
    }
    const raw = Buffer.from(JSON.stringify(body ?? {}));
    const req = Object.assign(Readable.from([raw]), { body: body ?? {}, by, tokenId, headers: { ...headers, 'content-length': String(raw.length) } });
    try {
      const json = await route[2](req, null, new URLSearchParams(q || ''));
      return { status: 200, json };
    } catch (e) {
      return { status: e.status || 500, json: { error: e.message, code: e.code }, message: e.message, code: e.code };
    } finally {
      back.use();
      current = back;
    }
  }

  const make = (c, gw, other) => {
    const f = hubMoveFeature(
      { readJson: async (req) => req.body ?? {}, caller: (req) => req.by || 'page' },
      {
        places: () => ({ dir: c.ws, projects: c.projects }),
        gw,
        now: () => world.clock.t,
        poll: false,
        hubToken: (req) => (req.by === 'computer' ? req.tokenId : null),
        hubIds: async () => new Set(['hubtok']),
        machines: async () => {
          c.use();
          return loadMachines();
        },
        call: async (m, o) => {
          // A test cuts the link: all calls (world.linkDown) or only some paths (world.dropPaths).
          if (world.linkDown || (world.dropPaths || []).includes(o.path)) throw new Error('the link is down');
          // A test cuts one call by what it carries (before it reaches the other computer), or loses its answer (after).
          if (world.cut && world.cut(o)) throw new Error('the link is down');
          world.calls?.push({ machine: m.name, path: o.path, body: o.body });
          const target = byLabel[m.label || m.name] || other;
          if (o.path === '/api/move/receive' && world.sent) world.sent.push(o.body.sealed);
          const r = await run(target, o.method || 'GET', o.path, o.body, { by: 'computer', tokenId: world.callTokenId || 'hubtok' });
          if (world.cut && world.cut(o, r)) throw new Error('the answer was lost');
          if (world.alter) return world.alter(o, r);
          // A computer on the path that changes what the receiver answers (a test sets world.mitm).
          return { status: r.status, json: world.mitm && o.path === '/api/move/expect' && r.status === 200 ? world.mitm(r.json) : r.json };
        },
        revoke: (id) => revoked.push(id),
        defer: (fn) => (world.deferred ||= []).push(fn),
        pullBrain: async () => {}, // the brains are in step by the world's syncBrains(): a test that changes a brain file keeps it
        handoverMs: 2000,
        handoverPollMs: 20,
        // The hand-over of the old computer, run here in turn (two homes in one process cannot wait on each other):
        // the old computer looks at the receiver once, sees it confirming and hands over.
        handover: async () => {
          const by = world.handoverBy || A;
          by.use();
          current = by;
          try {
            await feats.get(by).core.tick();
          } finally {
            c.use();
            current = c;
          }
          // what the real wait checks: the old computer said it handed over
          const { readState } = await import('../../src/move/stage.mjs');
          const s = readState();
          if (!s || s.handed !== true) throw new Error('no answer in time');
        },
        stopPublic: async () => world.publicStopped?.push(true),
        ...(world.featureOpts || {}),
      },
    );
    feats.set(c, f);
    return f;
  };
  const featA = make(A, world.gwA, N);
  const featN = make(N, world.gwN, A);
  return {
    featA, featN, revoked,
    run,
    /** One look of computer `c` (its poll), run in its own home; the home that was current is back afterwards. */
    tickOf: async (c) => {
      const back = current;
      c.use();
      current = c;
      try {
        await feats.get(c).core.tick();
      } finally {
        back.use();
        current = back;
      }
    },
    page: (c, method, url, body, o) => run(c, method, url, body, { by: 'page', ...o }),
    hub: (c, method, url, body) => run(c, method, url, body, { by: 'computer', tokenId: 'hubtok' }),
    token: (c, method, url, body, o) => run(c, method, url, body, { by: 'computer', tokenId: 'othertok', ...o }),
    tia: (c, method, url, body) => run(c, method, url, body, { by: 'self' }),
    /** A build of the same routes for a computer with other options (a test that needs another clock, say). */
    rebuild: () => {
      world.featA = make(A, world.gwA, N);
      world.featN = make(N, world.gwN, A);
    },
  };
}
