// Connecting the social accounts (Telegram, Bluesky, Mastodon, YouTube, X, LinkedIn): the keys are checked with the
// network, kept in the account's own folder, and the account starts. The networks' modules load when first used.
import { channelOf } from '../channels/registry.mjs';
import { DeskError, no, notFound, numberSeen } from '../routes.mjs';
import { stateOf, writeKeys } from '../social/account.mjs';
import { pastedCode } from '../social/oauth.mjs';
import { SYSTEM } from '../store.mjs';
import { SendError } from '../transport.mjs';

const MODULES = {
  telegram: '../telegram/transport.mjs',
  bluesky: '../social/bluesky.mjs',
  mastodon: '../social/mastodon.mjs',
  youtube: '../social/youtube.mjs',
  twitter: '../social/x.mjs',
  linkedin: '../social/linkedin.mjs',
};
const KINDS = Object.keys(MODULES);
/** A sign-in the owner has started waits this long for the pasted address; kept in memory only. */
const PENDING_MS = 15 * 60_000;
const CHANNEL = /^(@[A-Za-z0-9_]{4,32}|-100[0-9]{5,20})$/;
const pending = new Map();

const load = (kind) => import(MODULES[kind]);
const CODES = { token: [400, 'social-refused'], rejected: [400, 'social-input'], network: [502, 'social-unreachable'], pace: [429, 'social-wait'] };

/** A network's refusal as the page's code; its words can hold what the network said, so they stay here. */
async function asked(desk, what) {
  try {
    return await what();
  } catch (e) {
    if (e instanceof DeskError) throw e;
    if (e instanceof SendError && CODES[e.code]) throw new DeskError(...CODES[e.code]);
    if (e?.name === 'NetError') throw new DeskError(502, 'social-unreachable');
    desk.log('desk: a social account could not be connected');
    throw new DeskError(502, 'social-unreachable');
  }
}

/** The checked account into Desk: a new one, or `number` signed in again. → its id */
async function keep(ctx, kind, found, { label, number }) {
  const { desk } = ctx;
  const sys = desk.store.view(SYSTEM);
  const same = sys.get('SELECT id FROM number WHERE kind = ? AND external_id = ? AND removed_at IS NULL AND id IN (SELECT id FROM seen)', kind, found.externalId);
  const save = (id) => {
    writeKeys(id, found.keys);
    const state = stateOf(desk.store, id);
    for (const [k, v] of Object.entries(found.settings ?? {})) state.set(k, v);
    sys.run('UPDATE number SET external_id = ? WHERE id = ? AND id IN (SELECT id FROM seen)', found.externalId, id);
  };
  if (number) {
    const n = numberSeen(ctx.view, number);
    if (n.kind !== kind || (same?.id ?? null) !== n.id) no(409, 'social-other');
    save(n.id);
    await desk.detach(n.id);
    if (channelOf(kind).module) await desk.attach(n.id, kind);
    else sys.run("UPDATE number SET state = 'open' WHERE id = ? AND id IN (SELECT id FROM seen)", n.id);
    desk.changed({ kind: 'number', id: n.id }, n.id);
    return n.id;
  }
  if (same) no(409, 'social-already');
  return desk.addAccount({ kind, label: (label?.trim() || found.name || channelOf(kind).name).slice(0, 60), prepare: save });
}

export default {
  HANDLERS: {
    async 'social-accounts'(ctx) {
      const rows = ctx.view.all('SELECT id, kind, label, state FROM number WHERE removed_at IS NULL AND id IN (SELECT id FROM seen) ORDER BY created_at').filter((n) => KINDS.includes(n.kind));
      const accounts = [];
      for (const n of rows) {
        const state = stateOf(ctx.desk.store, n.id);
        let money = {};
        if (n.kind === 'twitter') {
          const { ledger } = await load('twitter');
          money = { capCents: Number(state.get('capCents') || 0), spentMills: ledger(state.get, state.set, ctx.desk.now).spent() };
        }
        accounts.push({ number: n.id, kind: n.kind, label: n.label, state: n.state, channel: n.kind === 'telegram' ? state.get('channel') : null, ...money });
      }
      return { accounts };
    },

    async 'social-connect'(ctx) {
      const { kind, label, number, ...fields } = ctx.body;
      for (const k of Object.keys(fields)) if (typeof fields[k] === 'string') fields[k] = fields[k].trim();
      if (fields.server === null) delete fields.server;
      const net = await load(kind);
      if (net.begin) {
        const started = await asked(ctx.desk, async () => net.begin(fields));
        // One sign-in at a time: starting again replaces it.
        pending.set(ctx.desk, { kind, label, number, fields, ...started, until: ctx.desk.now() + PENDING_MS });
        return { authUrl: started.authUrl };
      }
      const found = await asked(ctx.desk, () => net.connect(fields));
      return { number: await keep(ctx, kind, found, { label, number }) };
    },

    async 'social-finish'(ctx) {
      const p = pending.get(ctx.desk);
      const got = pastedCode(ctx.body.pasted);
      if (!p || p.until < ctx.desk.now() || !got || got.state !== p.state) no(400, 'social-expired');
      pending.delete(ctx.desk);
      const net = await load(p.kind);
      const found = await asked(ctx.desk, () => net.finish(p.fields, got.code, p.verifier));
      return { number: await keep(ctx, p.kind, found, p) };
    },

    async 'social-set'(ctx) {
      const n = numberSeen(ctx.view, ctx.params.number);
      const state = stateOf(ctx.desk.store, n.id);
      const { channel, capCents } = ctx.body;
      if (n.kind === 'telegram' && typeof channel === 'string') {
        if (channel && !CHANNEL.test(channel)) no(400, 'social-input');
        state.set('channel', channel);
      } else if (n.kind === 'twitter' && Number.isSafeInteger(capCents)) {
        if (capCents < 0 || capCents > 1_000_000) no(400, 'social-input');
        state.set('capCents', capCents);
        ctx.desk.scheduler.kick(n.id);
      } else notFound();
      ctx.desk.store.audit({ kind: 'account', actor: 'owner', number: n.id, detail: n.kind === 'twitter' ? { capCents } : { channel: !!channel } });
      return { ok: true };
    },
  },
  stop() {},
  wipe: (desk) => pending.delete(desk),
};
