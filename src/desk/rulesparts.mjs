// The rules' parts of Desk's server (src/desk/server.mjs startDesk `parts`, the list in src/desk/routes.mjs):
//   rules      { list, add, edit, approve, switch, mode, remove, accept, dismiss }: the owner's rules and proposals
//              (approve.mjs), each with the signed-in viewer of the route, so only the owner's sign-in does any of it
//   draft(ctx) Tia's draft for a chat, asked by a person (tia.mjs draftFor, his own view)
//   onIngest   runs after a transport's event is stored (inbound.mjs), and the week's proposals at most every 6 h
//   guard(t)   a transport whose send checks a rule's row right before it goes (approve.mjs outboxAllowed): a rule
//              that is no longer approved, on and the same, a held chat, an opted-out contact or a closed window
//              refuses the send (`rejected`: the outbox marks the row failed and audits it). Checked at the moment of
//              sending, whatever happened between the queue and the send. The outbox's sender (outbox.mjs) makes the
//              same check itself before it calls any transport, so a start of Desk without this guard misses nothing;
//              the guard stays as the second wall.
// `bind(desk)` gives the parts the running Desk (its dashboard call, its clock, its outbox and live socket); cli.mjs
// calls it right after startDesk. Only Desk's own modules and pure ones of Hoprig: Desk's process loads it under its
// permissions.
import { SYSTEM } from './store.mjs';
import { callDashboard } from './localapi.mjs';
import { SendError } from './transport.mjs';
import { DeskError } from './routes.mjs';
import { ApproveError, RULE_KEY, acceptProposal, addRule, approveRule, deleteRule, dismissProposal, editRule, listRules, outboxAllowed, setRuleMode, switchRule } from './approve.mjs';
import { afterIngest } from './inbound.mjs';
import { draftFor, proposeRules } from './tia.mjs';
import { pushOwner } from './tell.mjs';

const PROPOSALS_EVERY_MS = 6 * 3600_000;
// The page's words come from these codes (web/desk/desk.js).
const STATUS = { owner: [403, 'owner-only'], shape: [400, 'rule-shape'], unknown: [404, 'not-found'], stale: [409, 'rule-changed'], refused: [409, 'refused'] };

const asDesk = (e) => {
  if (e instanceof ApproveError) {
    const [status, code] = STATUS[e.code] || [409, 'refused'];
    return new DeskError(status, code);
  }
  return e;
};
const wrap = (fn) => async (ctx) => {
  try {
    return await fn(ctx);
  } catch (e) {
    throw asDesk(e);
  }
};

/** A transport whose send of a rule's row is checked right before it goes. Every other part of it is the transport's own. */
export function guardSends(store, t, now = Date.now) {
  // The outbox's third argument ({ author }) goes on: the QR transport paces, caps and walls a rule's send by it.
  const send = async (chat, message, ...rest) => {
    if (message && typeof message.key === 'string' && message.key.startsWith(RULE_KEY)) {
      const row = store.view(SYSTEM).get('SELECT id FROM outbox WHERE key = ? AND number_id IN (SELECT id FROM seen)', message.key);
      const why = row ? outboxAllowed(store, row.id, now()) : 'gone';
      if (why) throw new SendError('rejected', `a rule's send was stopped: ${why}`);
    }
    return t.send(chat, message, ...rest);
  };
  return new Proxy(t, {
    get(target, prop) {
      if (prop === 'send') return send;
      const v = Reflect.get(target, prop, target);
      return typeof v === 'function' ? v.bind(target) : v;
    },
  });
}

/** → { parts: { rules, draft, onIngest }, guard(t), bind(desk) } */
export function rulesParts({ store, key = null, dashboard = (route, body) => callDashboard(route, body, { key }), now = Date.now, log = () => {}, rand = Math.random }) {
  let desk = null;
  let proposedAt = 0;
  const clock = () => (desk ? desk.now() : now());
  const call = (route, body) => (desk ? desk.dashboard(route, body) : dashboard(route, body));
  const ruleChanged = (id) => desk?.changed({ kind: 'rule', id }, null, { ownerOnly: true });
  const one = (fn) => wrap(async (ctx) => {
    const rule = fn(ctx);
    ruleChanged(rule.id);
    return { rule };
  });

  const rules = {
    list: wrap((ctx) => listRules(ctx.desk.store, ctx.viewer, { now: ctx.desk.now() })),
    add: one((ctx) => addRule(ctx.desk.store, ctx.viewer, ctx.body, { now: ctx.desk.now() })),
    edit: one((ctx) => editRule(ctx.desk.store, ctx.viewer, ctx.params.rule, ctx.body, { now: ctx.desk.now() })),
    approve: one((ctx) => approveRule(ctx.desk.store, ctx.viewer, ctx.params.rule, ctx.body, { now: ctx.desk.now() })),
    switch: one((ctx) => switchRule(ctx.desk.store, ctx.viewer, ctx.params.rule, ctx.body.on, { now: ctx.desk.now() })),
    mode: one((ctx) => setRuleMode(ctx.desk.store, ctx.viewer, ctx.params.rule, ctx.body.mode, { now: ctx.desk.now() })),
    remove: wrap((ctx) => {
      deleteRule(ctx.desk.store, ctx.viewer, ctx.params.rule, { now: ctx.desk.now() });
      ruleChanged(ctx.params.rule);
      return { ok: true };
    }),
    accept: one((ctx) => acceptProposal(ctx.desk.store, ctx.viewer, ctx.params.card, { now: ctx.desk.now() })),
    dismiss: wrap((ctx) => {
      dismissProposal(ctx.desk.store, ctx.viewer, ctx.params.card, { now: ctx.desk.now() });
      ruleChanged(ctx.params.card);
      return { ok: true };
    }),
  };

  const draft = wrap(async (ctx) => {
    const r = await draftFor(ctx.desk.store, ctx.viewer, ctx.params.chat, { call: (route, body) => ctx.desk.dashboard(route, body), now: ctx.desk.now() });
    if (r.card || r.routed) {
      const n = store.view(SYSTEM).get('SELECT number_id FROM chat WHERE id = ? AND number_id IN (SELECT id FROM seen)', ctx.params.chat)?.number_id ?? null;
      if (n) ctx.desk.changed({ kind: r.card ? 'card' : 'chat', id: r.card ? r.card.id : ctx.params.chat }, n);
    }
    return { card: r.card, resting: r.resting };
  });

  const onIngest = async (result) => {
    const at = clock();
    const out = await afterIngest(store, result, { call, now: at, rand });
    if (out.outbox) desk?.outbox.kick();
    if ((out.card || out.assigned) && result.chatId) {
      const n = store.view(SYSTEM).get('SELECT number_id FROM chat WHERE id = ? AND number_id IN (SELECT id FROM seen)', result.chatId)?.number_id ?? null;
      if (n) desk?.changed({ kind: out.card ? 'card' : 'chat', id: out.card || result.chatId }, n);
    }
    if (result?.type === 'message' && result.stored && at - proposedAt > PROPOSALS_EVERY_MS) {
      proposedAt = at;
      proposeRules(store, { call, now: at })
        .then((made) => {
          if (made.length) {
            ruleChanged(made[0].rule);
            pushOwner({ call }, { kind: 'rule-proposed', count: made.length }).catch(() => {});
          }
        })
        .catch(() => log('desk: the week\'s proposals were not made'));
    }
    return out;
  };

  return {
    parts: { rules, draft, onIngest },
    guard: (t) => guardSends(store, t, clock),
    bind(d) {
      desk = d;
    },
  };
}
