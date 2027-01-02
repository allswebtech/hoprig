// The server side of meta.list.mjs: the pasted Page token is tried against Graph before anything is stored.
import fs from 'node:fs';
import { CHANNEL_KINDS } from '../channels/registry.mjs';
import { actorOf, DeskError, no, numberSeen, RAW } from '../routes.mjs';
import { SYSTEM } from '../store.mjs';
import { client, isPermissionError, isTokenError, readKeys, writeKeys } from '../meta/client.mjs';
import { clearTickets, ticketOf, useAddress } from '../meta/tickets.mjs';

const KINDS = ['messenger', 'fbpage', 'instagram'].filter((k) => CHANNEL_KINDS.includes(k));

const refused = (e) => {
  if (e instanceof DeskError) return e;
  if (isPermissionError(e)) return new DeskError(409, 'meta-permission');
  if (isTokenError(e) || e?.code === 100) return new DeskError(409, 'meta-token');
  return new DeskError(502, 'meta-unreached');
};

/** Whose token this is: the Page, and its Instagram account when one is linked. A wrong app secret fails here. */
async function whose(token, appSecret) {
  let graph;
  try {
    graph = client({ token, appSecret });
  } catch {
    no(400, 'meta-token');
  }
  const me = await graph.get('/me', { fields: 'id,name,instagram_business_account{id,username}' });
  return { graph, page: me };
}

/** One read of each thing the account will poll, so a missing permission is said now. */
const PROBES = {
  messenger: (g, k) => g.get(`/${k.pageId}/conversations`, { platform: 'messenger', limit: 1 }),
  fbpage: (g, k) => g.get(`/${k.pageId}/feed`, { fields: 'id,comments.limit(1){id,from}', limit: 1 }),
  instagram: async (g, k) => {
    await g.get(`/${k.pageId}/conversations`, { platform: 'instagram', limit: 1 });
    await g.get(`/${k.selfId}/media`, { fields: 'id,comments.limit(1){id}', limit: 1 });
  },
};

const accounts = (desk) => desk.store.view(SYSTEM).all('SELECT id, kind FROM number WHERE removed_at IS NULL AND id IN (SELECT id FROM seen)').filter((n) => KINDS.includes(n.kind));

export default {
  HANDLERS: {
    async 'meta-connect'(ctx) {
      const { body, desk, viewer } = ctx;
      const token = body.token.trim();
      const appSecret = body.appSecret.trim();
      const chosen = KINDS.filter((k) => body[k]);
      if (!chosen.length) no(400, 'meta-nothing');
      const made = [];
      try {
        const { graph, page } = await whose(token, appSecret);
        const ig = page.instagram_business_account;
        if (chosen.includes('instagram') && !ig?.id) no(409, 'meta-no-instagram');
        const keysOf = (kind) => ({
          token, appSecret, pageId: page.id,
          selfId: kind === 'instagram' ? ig.id : page.id,
          username: kind === 'instagram' ? ig.username ?? null : null,
          name: (kind === 'instagram' ? ig.username : page.name) ?? null,
        });
        const have = new Set(accounts(desk).map((n) => `${n.kind}:${readKeys(n.id)?.selfId}`));
        for (const kind of chosen) {
          if (have.has(`${kind}:${keysOf(kind).selfId}`)) no(409, 'meta-already');
          await PROBES[kind](graph, keysOf(kind));
        }
        for (const kind of chosen) {
          const keys = keysOf(kind);
          const label = String(keys.name || kind).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 60) || kind;
          made.push(await desk.addAccount({ kind, label, actor: actorOf(viewer), prepare: async (id) => writeKeys(id, keys) }));
        }
      } catch (e) {
        throw refused(e);
      }
      return { numbers: made };
    },
    async 'meta-token'(ctx) {
      const { body, desk, params } = ctx;
      const n = numberSeen(desk.store.view(SYSTEM), params.number);
      if (!KINDS.includes(n.kind)) no(404, 'not-found');
      const token = body.token.trim();
      const appSecret = body.appSecret.trim();
      let page;
      try {
        ({ page } = await whose(token, appSecret));
      } catch (e) {
        throw refused(e);
      }
      const old = readKeys(n.id);
      // After a restore there are no keys to compare with; the account's own id is in the store then.
      const self = old?.selfId ?? desk.store.view(SYSTEM).get('SELECT external_id FROM number WHERE id = ? AND id IN (SELECT id FROM seen)', n.id)?.external_id;
      const now = n.kind === 'instagram' ? page.instagram_business_account : page;
      if (self && now?.id !== self) no(409, 'meta-other-page');
      if (!now?.id) no(409, 'meta-no-instagram');
      await desk.detach(n.id);
      writeKeys(n.id, { token, appSecret, pageId: page.id, selfId: now.id, username: now.username ?? null, name: (n.kind === 'instagram' ? now.username : now.name) ?? null });
      await desk.attach(n.id, n.kind);
      desk.changed({ kind: 'number', id: n.id }, n.id);
      return { number: n.id };
    },
    async 'meta-media'(ctx) {
      const file = ticketOf(ctx.params.ticket, ctx.desk.now());
      let size;
      try {
        size = fs.statSync(file.path).size;
      } catch {
        throw new DeskError(404, 'not-found');
      }
      ctx.res.writeHead(200, { 'content-type': file.type, 'content-length': size });
      fs.createReadStream(file.path).on('error', () => ctx.res.destroy()).pipe(ctx.res);
      return RAW;
    },
  },
  start(desk) {
    useAddress(() => desk.address());
  },
  stop: clearTickets,
  wipe: clearTickets,
};
