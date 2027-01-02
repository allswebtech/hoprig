// Connecting the hosted social inbox (Zernio, the owner's own key). The key is checked, kept in the account's own
// folder, and the account starts. The network's modules load when first used.
import { DeskError, no, numberSeen } from '../routes.mjs';
import { stateOf, writeKeys } from '../social/account.mjs';
import { SYSTEM } from '../store.mjs';

const CODES = { token: [400, 'hosted-key'], rejected: [400, 'hosted-refused'], network: [502, 'hosted-unreachable'], pace: [429, 'hosted-wait'] };

export default {
  HANDLERS: {
    async 'hosted-list'(ctx) {
      const rows = ctx.view.all("SELECT id, state FROM number WHERE kind = 'hosted' AND removed_at IS NULL AND id IN (SELECT id FROM seen) ORDER BY created_at");
      return {
        inboxes: rows.map((n) => {
          const state = stateOf(ctx.desk.store, n.id);
          const accounts = JSON.parse(state.get('accounts') || '[]').map((a) => ({ platform: a.platform.slice(0, 60), username: a.username.slice(0, 200), ok: a.ok }));
          return { number: n.id, state: n.state, accounts, comments: state.get('commentsError') || null };
        }),
      };
    },
    async 'hosted-connect'(ctx) {
      const { desk } = ctx;
      const key = ctx.body.key.trim();
      if (!/^[\x21-\x7e]{10,400}$/.test(key)) no(400, 'hosted-key');
      const [{ accounts }, { idOfKey }] = await Promise.all([import('../hosted/api.mjs'), import('../hosted/transport.mjs')]);
      let found;
      try {
        found = await accounts(key);
      } catch (e) {
        throw new DeskError(...(CODES[e?.code] ?? CODES.network));
      }
      const sys = desk.store.view(SYSTEM);
      const save = (id) => {
        writeKeys(id, { key });
        stateOf(desk.store, id).set('accounts', JSON.stringify(found));
        sys.run('UPDATE number SET external_id = ? WHERE id = ? AND id IN (SELECT id FROM seen)', idOfKey(key), id);
      };
      // A new key for an inbox that is there: its chats and cursors stay.
      if (ctx.body.number) {
        const n = numberSeen(ctx.view, ctx.body.number, { kind: 'hosted' });
        await desk.detach(n.id);
        save(n.id);
        await desk.attach(n.id, 'hosted');
        desk.changed({ kind: 'number', id: n.id }, n.id);
        return { number: n.id };
      }
      if (sys.get("SELECT 1 AS one FROM number WHERE kind = 'hosted' AND external_id = ? AND removed_at IS NULL AND id IN (SELECT id FROM seen)", idOfKey(key))) no(409, 'hosted-already');
      return { number: await desk.addAccount({ kind: 'hosted', label: 'Social (Zernio)', prepare: save }) };
    },
  },
  // Which network each chat is on, for its tag in the list and the chat.
  decorateInbox(rows, { desk }) {
    for (const r of rows) {
      if (r.channel !== 'hosted') continue;
      const platform = platformOf(desk, r.chat);
      if (platform) r.extra = { ...r.extra, hosted: { platform } };
    }
  },
  decorateChat(chat, { desk }) {
    const platform = platformOf(desk, chat.id);
    if (platform) chat.extra = { ...chat.extra, hosted: { platform } };
  },
};

function platformOf(desk, chatId) {
  const c = desk.store.view(SYSTEM).get("SELECT chat.number_id AS n, chat.thread AS t FROM chat JOIN number ON number.id = chat.number_id WHERE chat.id = ? AND number.kind = 'hosted' AND chat.number_id IN (SELECT id FROM seen)", chatId);
  return c ? stateOf(desk.store, c.n).get(`p:${c.t}`) : null;
}
