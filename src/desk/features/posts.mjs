// Posts: compose once for several accounts, approve, and the queue sends each at its time (src/desk/posts/).
import crypto from 'node:crypto';
import fs from 'node:fs';
import { DeskError, RAW, serveAs } from '../routes.mjs';
import { SYSTEM } from '../store.mjs';
import allsweb, { writeKey } from '../posts/allsweb.mjs';
import { makeFeed, readSources, writeSources } from '../posts/feed.mjs';
import { accounts, addMedia, approve, dropStrays, json, load, mediaPath, record, remove, removeMedia, save, takeBack, takeBackAccount, told as changed } from '../posts/posts.mjs';
import { asPublishError } from '../posts/publisher.mjs';
import { makeQueue } from '../posts/queue.mjs';

const SLOTS_KEY = 'posts-slots';
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const LIST_MAX = 200;
const parts = new WeakMap();

const one = (desk, id) => record(load(desk.store.view(SYSTEM), id));
const no = (code, status = 400) => {
  throw new DeskError(status, code);
};

function cleanSource(s, known) {
  let url = null;
  try {
    url = new URL(s.url);
  } catch {
    url = null;
  }
  if (url?.protocol !== 'https:' || url.username || url.password) no('post-feed');
  const days = [...new Set(s.when.days)].filter((d) => d >= 0 && d <= 6);
  if (!TIME.test(s.when.time) || (s.when.kind === 'weekly' && !days.length)) no('post-time');
  if (!s.accounts.length || s.accounts.some((a) => !known.has(a))) no('post-account');
  return { id: s.id || crypto.randomBytes(8).toString('hex'), name: s.name.trim() || url.hostname.slice(0, 60), url: url.href, accounts: s.accounts, when: { kind: s.when.kind, time: s.when.time, days } };
}

export default {
  start(desk) {
    const queue = makeQueue(desk);
    const feed = makeFeed(desk);
    parts.set(desk, { queue, feed });
    queue.recover();
    dropStrays(desk);
    void queue.run();
    feed.arm();
  },
  /** Delete Desk's data: the vendor's scheduled copies are taken back first (their keys go right after). */
  // A post that waited when the backup was made may have gone out since: he decides. A vendor's copy is only looked at.
  restored(desk) {
    const view = desk.store.view(SYSTEM);
    view.run("UPDATE post_target SET state = 'missed' WHERE state IN ('waiting', 'sending') AND json_extract(data, '$.scheduled') IS NULL AND number_id IN (SELECT id FROM seen)");
  },
  unlink: takeBackAccount,
  async wipe(desk) {
    for (const p of desk.store.view(SYSTEM).all('SELECT id FROM post')) {
      try {
        await takeBack(desk, p.id);
      } catch {
        desk.log('desk: a scheduled post stayed at the vendor');
      }
    }
    desk.scheduler.remove('posts:due');
    desk.scheduler.remove('posts:feed');
  },
  HANDLERS: {
    async posts(ctx) {
      const { desk, view } = ctx;
      const ids = view.all('SELECT id FROM post ORDER BY COALESCE(due_at, created_at) DESC, id LIMIT ?', LIST_MAX);
      return {
        posts: ids.map((p) => one(desk, p.id)),
        // Without what only the approval's check uses.
        accounts: (await accounts(desk)).map(({ length, captionMax, ...a }) => a),
        slots: json(view.get('SELECT value FROM setting WHERE key = ?', SLOTS_KEY)?.value, []),
        sources: readSources(desk).map(({ id, name, url, accounts: to, when, ran, error }) => ({ id, name, url, accounts: to, when, ran: ran ?? null, error: error ?? null })),
      };
    },
    async 'posts-save'(ctx) {
      const { desk, body } = ctx;
      // An empty list of media on the wire: the account takes all of the post's.
      const targets = body.targets.map((t) => ({ account: t.account, body: t.body, media: t.media.length ? t.media : null }));
      const id = await save(desk, { id: body.id, body: body.body, due: body.due, targets });
      changed(desk, id);
      return { post: one(desk, id) };
    },
    async 'posts-approve'(ctx) {
      const { desk, params, body } = ctx;
      await approve(desk, params.post, body);
      await parts.get(desk).queue.run();
      changed(desk, params.post);
      return { post: one(desk, params.post) };
    },
    async 'posts-delete'(ctx) {
      await remove(ctx.desk, ctx.params.post);
      await parts.get(ctx.desk).queue.run();
      changed(ctx.desk, ctx.params.post);
      return { ok: true };
    },
    async 'posts-media-add'(ctx) {
      const out = await addMedia(ctx.desk, ctx.params.post, ctx.body);
      if (out.done) changed(ctx.desk, ctx.params.post);
      return out;
    },
    async 'posts-media-remove'(ctx) {
      await removeMedia(ctx.desk, ctx.params.post, ctx.params.media);
      changed(ctx.desk, ctx.params.post);
      return { ok: true };
    },
    async 'posts-media'(ctx) {
      const m = ctx.view.get('SELECT id, type FROM post_media WHERE id = ?', ctx.params.media);
      if (!m) no('not-found', 404);
      const bytes = fs.readFileSync(mediaPath(m.id));
      const as = serveAs(m.type, bytes);
      ctx.res.writeHead(200, { 'content-type': as.type, 'content-length': bytes.length, 'content-disposition': as.inline ? 'inline' : 'attachment', 'content-security-policy': "sandbox; default-src 'none'" });
      ctx.res.end(bytes);
      return RAW;
    },
    async 'posts-slots'(ctx) {
      const slots = [...new Set(ctx.body.slots)].sort();
      if (slots.length > 12 || slots.some((s) => !TIME.test(s))) no('post-time');
      ctx.view.run('INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', SLOTS_KEY, JSON.stringify(slots));
      return { ok: true };
    },
    async 'posts-sources'(ctx) {
      const { desk, body } = ctx;
      if (body.sources.length > 20) no('post-feed');
      const known = new Set((await accounts(desk)).map((a) => a.id));
      const was = readSources(desk);
      writeSources(desk, body.sources.map((s) => {
        const next = cleanSource(s, known);
        const old = was.find((x) => x.id === next.id && x.url === next.url);
        // A new source starts now: its past slot does not run at once; "Check now" does.
        return { ...next, seen: old?.seen, ran: old?.ran ?? desk.now(), error: old?.error ?? null };
      }));
      parts.get(desk).feed.arm();
      return { ok: true };
    },
    async 'posts-sources-run'(ctx) {
      return { made: await parts.get(ctx.desk).feed.run(true) };
    },
    /** The accounts an AllsWeb Social key reaches; those in `add` become Inbox accounts (a known one takes the new key). */
    async 'posts-connect'(ctx) {
      const { desk, body } = ctx;
      const key = body.key.trim();
      if (!/^[\x21-\x7e]{8,300}$/.test(key)) no('post-key');
      let offers;
      try {
        offers = await (desk.parts.allsweb ?? allsweb).accounts(key);
      } catch (e) {
        const { retry } = asPublishError(e);
        no(retry ? 'post-vendor' : 'post-key', retry ? 502 : 400);
      }
      const sys = desk.store.view(SYSTEM);
      const have = new Map(sys.all("SELECT account_state.number_id, account_state.value FROM account_state JOIN number ON number.id = account_state.number_id WHERE account_state.key = 'external' AND number.kind = 'allsweb' AND number.removed_at IS NULL AND account_state.number_id IN (SELECT id FROM seen)").map((r) => [r.value, r.number_id]));
      for (const o of offers) {
        if (!body.add.includes(o.external)) continue;
        const keep = (id) => {
          writeKey(id, key);
          for (const [k, v] of [['external', o.external], ['workspace', o.workspace], ['network', o.network], ['limits', JSON.stringify(o.limits)]]) {
            sys.run('INSERT INTO account_state (number_id, key, value) SELECT ?, ?, ? WHERE ? IN (SELECT id FROM seen) ON CONFLICT (number_id, key) DO UPDATE SET value = excluded.value', id, k, v, id);
          }
        };
        if (have.has(o.external)) keep(have.get(o.external));
        else have.set(o.external, await desk.addAccount({ kind: 'allsweb', label: `${o.network} ${o.handle}`.slice(0, 60), prepare: async (id) => keep(id) }));
      }
      return { accounts: offers.map((o) => ({ external: o.external, network: o.network, handle: String(o.handle).slice(0, 200), added: have.has(o.external) })) };
    },
  },
};
