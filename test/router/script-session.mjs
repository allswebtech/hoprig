// One scripted session of made-up work that can be replayed against any policy of choosing a provider, on stand-in
// providers (test/router/standins.mjs) that count the cache. Nothing real is sent anywhere.
//
// A script: { prefix: { tools, system }, ttl: '5m' | '1h', steps: [ { at, turnStart, add: [[role, tokens], ...] } ],
//             events: [ { at, provider, window, until } ] }. Times are seconds from the start. A step is one request of
// Claude Code: its `add` messages are appended to the conversation and the whole conversation is sent, the last message
// carrying the cache mark, as Claude Code does. An event empties a provider's window from `at` until `until`.
//
// A policy: { name, pick(ctx) -> provider name or null }. ctx: { now, conv, current (the provider of the last request or
// null), sinceLastMs (since the start of the last request, null at the first), turnStart, limited (names refused in
// this request), order (names), providers: { name: { kind, room (percent left), resetsAt (epoch ms of the tightest window) } } }.
// `null` means every provider is at its limit: the replay waits for the earliest reset.
import { clock, standIn, text } from './standins.mjs';

export const SECOND = 1000;

/** About two hours of work: turns with tool loops (10 to 40 s between requests) and pauses shorter and longer than a cache life. */
export function twoHourScript({ ttl = '5m', limitAt = null, limitUntil = null } = {}) {
  const pauses = [90, 240, 420, 120, 3900, 330, 200, 1500, 150, 280]; // seconds; over 300 is longer than a short cache life
  const steps = [];
  let at = 0;
  let turn = 0;
  while (at < 7200) {
    const loops = 3 + (turn % 4);
    for (let k = 0; k <= loops; k++) {
      const first = turn === 0 && k === 0;
      const add = k === 0 ? (first ? [['user', 400]] : [['assistant', 500 + 40 * turn], ['user', 300 + 20 * turn]]) : [['assistant', 300 + 25 * k], ['user', 1500 + 700 * ((turn + k) % 5)]];
      steps.push({ at, turnStart: k === 0, add });
      at += 10 + ((turn * 7 + k * 13) % 31);
    }
    at += pauses[turn % pauses.length];
    turn++;
  }
  // The limit of plan-a is reached in the middle of a tool loop (a step that is not a turn start) at about half of the
  // steps, and is over in the middle of another tool loop at about seven tenths: work goes on after it, warm.
  const mid = (from) => { let i = Math.floor(steps.length * from); while (steps[i].turnStart) i++; return steps[i].at; };
  const from = limitAt ?? mid(0.5) - 1;
  const until = limitUntil ?? mid(0.7) - 1;
  return { prefix: { tools: 6000, system: 14000 }, ttl, steps, events: [{ at: from, provider: 'plan-a', window: 'fiveHour', until }] };
}

/** The made-up providers of the session: two plans that each report their windows, and a gateway that reports nothing. */
export function sessionProviders({ planCapacity = 50_000_000 } = {}) {
  return {
    'plan-a': { kind: 'anthropic', speedMs: 900, windows: { fiveHour: { capacity: planCapacity } } },
    'plan-b': { kind: 'anthropic', speedMs: 1500, windows: { fiveHour: { capacity: planCapacity } } },
    'gateway-g': { kind: 'gateway', speedMs: 2500 },
  };
}

const request = (script, history, model) => {
  const mark = { type: 'ephemeral', ...(script.ttl === '1h' ? { ttl: '1h' } : {}) };
  return {
    model, max_tokens: 64,
    tools: [{ name: 'tools', description: text(script.prefix.tools), input_schema: { type: 'object' } }],
    system: [{ type: 'text', text: text(script.prefix.system) }],
    messages: history.map(([role, n], i) => ({ role, content: [{ type: 'text', text: text(n), ...(i === history.length - 1 ? { cache_control: mark } : {}) }] })),
  };
};

/** Always the first of the order that is not refused: what the router does today. */
export const orderPolicy = (order) => ({ name: 'order', pick: (c) => order.find((n) => !c.limited.includes(n)) || null });
/** Stays on the provider it is on until that one refuses, then the first of the order that does not. */
export const stickyPolicy = (order) => ({ name: 'sticky', pick: (c) => (c.current && !c.limited.includes(c.current) ? c.current : order.find((n) => !c.limited.includes(n)) || null) });

/**
 * Replays `script` against `policy` on fresh stand-ins built from `specs` ({ name: { kind, speedMs, windows } }).
 * Returns { moves, requests, tokensWithoutCache, coldAtMoves, limitHits, seconds: { answering, stopped }, elapsed,
 * perProvider }. `moves`: [{ at (s), from, to, newTokens, read }]; `tokensWithoutCache`: tokens that were not read from
 * a cache over the whole session; `coldAtMoves`: those on the first answer after each move; `limitHits`: requests
 * refused for a limit; `seconds.answering`: the sum of the answer times, `stopped`: waiting for a reset because every
 * provider was at its limit; `elapsed`: the clock at the end.
 */
export function replay(script, policy, { specs = sessionProviders(), model = 'claude-opus-5-5' } = {}) {
  const clk = clock();
  const t0 = clk.now();
  const stands = {};
  for (const [name, spec] of Object.entries(specs)) {
    const windows = {};
    for (const [w, v] of Object.entries(spec.windows || {})) windows[w] = { ...v };
    stands[name] = standIn(spec.kind, { clock: clk, speedMs: spec.speedMs || 0, windows: spec.windows ? windows : null });
  }
  const order = Object.keys(specs);
  const events = [...(script.events || [])].sort((a, b) => a.at - b.at);
  const out = { policy: policy.name, moves: [], requests: 0, tokensWithoutCache: 0, coldAtMoves: 0, limitHits: 0, seconds: { answering: 0, stopped: 0 }, elapsed: 0, perProvider: {} };
  const history = [];
  let current = null;
  let lastStart = null;
  const view = () => Object.fromEntries(order.map((n) => {
    const ws = Object.values(stands[n].state.windows);
    return [n, { kind: specs[n].kind, room: stands[n].room(), resetsAt: ws.length ? Math.min(...ws.map((w) => w.resetsAt)) : null }];
  }));
  for (const step of script.steps) {
    clk.set(Math.max(clk.now(), t0 + step.at * SECOND));
    while (events.length && t0 + events[0].at * SECOND <= clk.now()) {
      const e = events.shift();
      stands[e.provider].exhaust(e.window, t0 + e.until * SECOND);
    }
    history.push(...step.add);
    const body = request(script, history, model);
    const limited = [];
    const start = clk.now();
    for (;;) {
      const to = policy.pick({ now: clk.now(), conv: 'main', current, sinceLastMs: lastStart === null ? null : start - lastStart, turnStart: step.turnStart, limited: [...limited], order, providers: view() });
      if (to === null) {
        const resets = order.map((n) => view()[n].resetsAt).filter(Boolean);
        const next = Math.min(...resets);
        out.seconds.stopped += (next - clk.now()) / SECOND;
        clk.set(next);
        limited.length = 0;
        continue;
      }
      out.requests++;
      const a = stands[to].serve(body);
      if (a.status === 429) { out.limitHits++; limited.push(to); continue; }
      if (a.status !== 200) throw new Error(`the stand-in refused with ${a.status}`);
      out.seconds.answering += a.meta.ms / SECOND;
      out.tokensWithoutCache += a.meta.newTokens;
      if (current !== null && to !== current) {
        out.moves.push({ at: (start - t0) / SECOND, from: current, to, newTokens: a.meta.newTokens, read: a.meta.read });
        out.coldAtMoves += a.meta.newTokens;
      }
      current = to;
      lastStart = start;
      clk.advance(a.meta.ms);
      break;
    }
  }
  out.elapsed = (clk.now() - t0) / SECOND;
  for (const n of order) out.perProvider[n] = { ...stands[n].totals };
  return out;
}
