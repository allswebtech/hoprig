// C1 of "say how to work, in the chat": planSetup (src/chat/setup.mjs) turns what the owner said (set_up's fields)
// into a plan from the dashboard's own facts, handed in: what changes now, what at the reply's end, what asks on a
// card first, or the one sentence that refuses it. Pure: nothing here reads a file or asks a provider.
import assert from 'node:assert/strict';
import test from 'node:test';

const { planSetup, lineOf, askLines, SAY } = await import('../../src/chat/setup.mjs');

const LISTS = {
  max: ['haiku', 'sonnet', 'opus', 'fable'],
  gate: ['g-small', 'g-mid', 'g-big'],
  kimi: ['k-small', 'k-mid', 'k-big'],
  auto: ['haiku', 'sonnet', 'opus'],
  wide: ['w1', 'w2', 'w3', 'w4', 'w5', 'w6', 'w7', 'w8', 'w9', 'w10'],
};
const TIERS = {
  max: { fast: 'haiku', strong: 'sonnet', strongest: 'opus', top: 'fable' },
  gate: { fast: 'g-small', strong: 'g-mid', strongest: 'g-big', top: null },
  kimi: { fast: 'k-small', strong: 'k-mid', strongest: 'k-big', top: 'k-big' },
  auto: { fast: 'haiku', strong: 'sonnet', strongest: 'opus', top: 'opus' },
  wide: { fast: null, strong: null, strongest: null, top: null },
};
function facts(o = {}) {
  return {
    chat: { profile: 'max', model: 'opus', effort: null, ultracode: false, permissionMode: 'manual', lead: false, ...(o.chat || {}) },
    profiles: [
      { name: 'auto', label: 'Auto', tools: ['claude'], billed: false },
      { name: 'codexonly', label: 'Codex sign-in', tools: ['codex'], billed: false },
      { name: 'gate', label: 'Gate', tools: ['claude', 'opencode'], billed: false },
      { name: 'kimi', label: 'Kimi', tools: ['claude'], billed: true },
      { name: 'max', label: 'Max', tools: ['claude'], billed: false },
      { name: 'wide', label: 'Wide', tools: ['claude'], billed: false },
      { name: 'sub', label: 'Sub', tools: ['claude'], billed: false, signin: true },
    ],
    ids: (name) => LISTS[name] || [],
    problem: (name, id) => ((LISTS[name] || []).includes(id) ? null : 'not listed'),
    tiers: (name) => TIERS[name] || null,
    auto: { enabled: false, order: ['max', 'gate'], payPerUse: false, ...(o.auto || {}) },
    defaults: { ...(o.defaults || {}) },
    caps: { model: true, effort: true, mode: true, ...(o.caps || {}) },
    helpersRefused: (label) => `REFUSED ${label}`,
    helperTiers: (name) => (name === 'gate' ? { fast: 'g-small', strong: 'g-mid', strongest: 'g-big', top: null } : TIERS[name] || null),
  };
}

test('C1: a call with no field reads: nothing is planned', () => {
  assert.deepEqual(planSetup({}, facts()), { read: true });
  assert.deepEqual(planSetup({ go_on: true }, facts()), { read: true }, 'go_on alone changes nothing');
});

test('C1: a provider must exist and serve Claude Code, in fixed words with the names of the list', () => {
  assert.equal(planSetup({ scope: 'chat', lead_provider: 'nope' }, facts()).refused, 'There is no provider "nope". Yours: Auto, Gate, Kimi, Max, Wide, Sub.');
  assert.equal(planSetup({ scope: 'chat', lead_provider: 'codexonly' }, facts()).refused, 'Codex sign-in does not serve Claude Code.');
  assert.equal(planSetup({ auto_order: ['max', 'nope'] }, facts()).refused, 'There is no provider "nope". Yours: Auto, Gate, Kimi, Max, Wide, Sub.');
  assert.equal(planSetup({ scope: 'chat', lead_provider: 'AUTO' }, facts()).chat.profile, 'auto', 'a label in other letters names it too');
});

test('C1: a model must be in its provider list; a word gives that provider model or is refused', () => {
  assert.equal(planSetup({ scope: 'chat', lead_model: 'x-9' }, facts()).refused, 'Max does not list the model "x-9". It lists: haiku, sonnet, opus, fable.');
  assert.equal(planSetup({ scope: 'chat', lead_provider: 'wide', lead_model: 'x' }, facts()).refused, 'Wide does not list the model "x". It lists: w1, w2, w3, w4, w5, w6, w7, w8.', 'the first eight');
  const p = planSetup({ scope: 'chat', lead_provider: 'gate', lead_model: 'strongest' }, facts());
  assert.equal(p.refused, null);
  assert.deepEqual(p.chat, { profile: 'gate', model: 'g-big' });
  assert.equal(planSetup({ scope: 'chat', lead_provider: 'gate', lead_model: 'top' }, facts()).refused, 'Gate names no top model. It lists: g-small, g-mid, g-big.');
});

test('C1: the lead model is checked against the lead provider after the change', () => {
  assert.equal(planSetup({ scope: 'chat', lead_provider: 'gate' }, facts()).refused, 'Gate does not list the model "opus". It lists: g-small, g-mid, g-big.');
  assert.deepEqual(planSetup({ scope: 'chat', lead_provider: 'auto' }, facts()).chat, { profile: 'auto' }, 'Auto takes opus');
});

test('C1: what is applied at once and what waits for the reply end', () => {
  const live = planSetup({ scope: 'chat', lead_model: 'sonnet', lead_effort: 'high' }, facts());
  assert.deepEqual([live.now, live.later], [['chat.model', 'chat.effort'], []]);
  assert.equal(live.card, null);
  const cannot = planSetup({ scope: 'chat', lead_model: 'sonnet' }, facts({ caps: { model: false } }));
  assert.deepEqual([cannot.now, cannot.later], [[], ['chat.model']], 'a model the engine cannot change live waits');
  const moved = planSetup({ scope: 'chat', lead_provider: 'gate', lead_model: 'fast', lead_effort: 'low' }, facts());
  assert.deepEqual(moved.later, ['chat.profile', 'chat.model', 'chat.effort'], 'with another provider, all of it at the one new start');
  assert.deepEqual(planSetup({ scope: 'chat', lead_on: true }, facts()).later, ['chat.lead']);
  assert.deepEqual(planSetup({ scope: 'chat', ultracode: true }, facts()).later, ['chat.ultracode']);
  assert.deepEqual(planSetup({ scope: 'chat', ultracode: false }, facts({ chat: { ultracode: true } })).now, ['chat.ultracode']);
});

test('C1: the values the change replaces are kept for Undo', () => {
  const p = planSetup({ scope: 'chat', lead_model: 'sonnet', lead_effort: 'high', lead_on: true }, facts({ chat: { effort: 'low' } }));
  assert.deepEqual(p.before, { chat: { model: 'opus', effort: 'low', lead: false } });
  const d = planSetup({ scope: 'default', lead_model: 'fast', lead_provider: 'gate' }, facts({ defaults: { model: 'opus' } }));
  assert.deepEqual(d.before, { default: { model: 'opus' }, auto: { order: ['max', 'gate'] } });
  assert.deepEqual(d.defaults, { model: 'g-small' }, 'the word on the provider put first');
  assert.deepEqual(d.auto, { order: ['gate', 'max'] });
});

test('C1: scope default with a provider puts it first in the order, and the line says what that means', () => {
  const off = planSetup({ scope: 'default', lead_provider: 'gate' }, facts());
  assert.deepEqual(off.auto, { order: ['gate', 'max'] });
  assert.equal(off.words, 'Gate is now first in your order: with Auto mode off, a new chat starts on it where the folder has no provider of its own yet.');
  const on = planSetup({ scope: 'default', lead_provider: 'gate' }, facts({ auto: { enabled: true } }));
  assert.equal(on.words, 'Gate is now first in your order: with Auto mode on, a new chat starts on it while it is free.');
  const added = planSetup({ scope: 'default', lead_provider: 'wide' }, facts());
  assert.deepEqual(added.auto, { order: ['wide', 'max', 'gate'] }, 'one not in the order goes in, in front');
});

test('C1: refused in fixed words: Ultracode as a default, a mode only the page sets, more for new sessions, helpers', () => {
  assert.equal(planSetup({ scope: 'default', ultracode: true }, facts()).refused, 'Ultracode is turned on in a chat, not for new chats.');
  assert.equal(planSetup({ scope: 'chat', permission_mode: 'bypassPermissions' }, facts()).refused, 'Bypass permissions, Allow everything and every other mode are chosen on the page only: the mode button under the message box.');
  assert.equal(planSetup({ scope: 'default', permission_mode: 'acceptEdits' }, facts()).refused, 'The permission mode of new sessions lets more run only from Settings → New sessions.');
  assert.equal(planSetup({ scope: 'default', permission_mode: 'plan' }, facts()).refused, null, 'stricter for new sessions is fine');
  assert.equal(planSetup({ scope: 'chat', lead_model: 'opus' }, facts()).refused, 'Nothing to change: this is the set-up already.');
  assert.equal(planSetup({ lead_model: 'sonnet' }, facts()).refused, SAY.SCOPE);
  assert.equal(planSetup({ scope: 'chat', pay_per_use: true }, facts()).refused, 'set_up does not turn pay-per-use providers on: config does (act auto-mode, value { pay_per_use: true }, on his card).');
  assert.match(planSetup({ scope: 'chat', color: 'red' }, facts()).refused, /^"color" is not a field of set_up\./);
});

test('C1: a provider billed by use that this chat did not use asks on a card first', () => {
  const p = planSetup({ scope: 'chat', lead_provider: 'kimi', lead_model: 'k-big' }, facts());
  assert.deepEqual(p.card, ['Kimi is billed by use: every request there is paid per token.']);
  const same = planSetup({ scope: 'chat', lead_model: 'k-mid' }, facts({ chat: { profile: 'kimi', model: 'k-big' } }));
  assert.equal(same.card, null, 'a model change on the provider it uses already asks nothing');
});

test('C1: Lead model or Ultracode on, on a provider billed by use, asks first', () => {
  const on = { chat: { profile: 'kimi', model: 'k-big' } };
  assert.deepEqual(planSetup({ scope: 'chat', lead_on: true }, facts(on)).card, ['Lead model costs 3 to 6 times the tokens, and Kimi is billed by use.']);
  assert.deepEqual(planSetup({ scope: 'chat', ultracode: true }, facts(on)).card, ['Ultracode starts many agents, and Kimi is billed by use.']);
  assert.equal(planSetup({ scope: 'chat', lead_on: true }, facts()).card, null);
});

test('C1: Auto mode that would then use a provider billed by use asks first; adding one to the order is the owner switch', () => {
  const paidIn = { auto: { order: ['max', 'kimi'], payPerUse: true } };
  assert.deepEqual(planSetup({ auto_on: true }, facts(paidIn)).card, ['Auto mode would then use Kimi, which is billed by use.']);
  assert.equal(planSetup({ auto_on: true }, facts()).card, null);
  assert.equal(planSetup({ auto_order: ['max', 'kimi'] }, facts()).refused, 'set_up does not turn pay-per-use providers on: config does (act auto-mode, value { pay_per_use: true }, on his card).');
  const reorder = planSetup({ auto_order: ['gate', 'max'] }, facts({ auto: { enabled: true } }));
  assert.equal(reorder.card, null);
  assert.deepEqual(reorder.now, ['auto.order']);
});

test('C1: a permission mode that lets more run asks first; a stricter one is applied at once, also from Bypass', () => {
  const more = planSetup({ scope: 'chat', permission_mode: 'acceptEdits' }, facts());
  assert.deepEqual(more.card, ['Accept edits lets more run without asking than Manual.']);
  const less = planSetup({ scope: 'chat', permission_mode: 'plan' }, facts({ chat: { permissionMode: 'bypassPermissions' } }));
  assert.equal(less.card, null);
  assert.deepEqual(less.now, ['chat.mode']);
  assert.deepEqual(less.chat, { mode: 'plan' });
});

test('C1: the line names only what changed, per scope, with what waits said after it', () => {
  const p = planSetup({ scope: 'chat', lead_provider: 'gate', lead_model: 'strongest', lead_effort: 'high', lead_on: true, permission_mode: 'plan' }, facts());
  assert.equal(p.words, 'Changed for this chat: provider Gate · model g-big · effort high · Lead model on · permission mode Plan.');
  assert.equal(lineOf(p, { waits: true }), 'Changed for this chat: provider Gate · model g-big · effort high · Lead model on · permission mode Plan. It starts with the next reply.');
  assert.equal(lineOf(p, { waits: true, work: true }), 'Changed for this chat: provider Gate · model g-big · effort high · Lead model on · permission mode Plan. It starts when its background work has ended.');
  const d = planSetup({ scope: 'default', lead_model: 'sonnet', lead_on: true, auto_on: true }, facts());
  assert.equal(d.words, 'Changed for every new chat: model sonnet · Lead model on. Changed for this computer: Auto mode on.');
  const o = planSetup({ auto_order: ['gate', 'max', 'wide'] }, facts());
  assert.equal(o.words, 'Changed for this computer: order Gate → Max → Wide.');
  assert.equal(planSetup({ auto_order: ['max', 'auto'] }, facts()).refused, 'Auto mode is not a provider of its own order.');
  const viaAuto = planSetup({ scope: 'default', lead_provider: 'auto' }, facts());
  assert.deepEqual([viaAuto.auto, viaAuto.words], [{ enabled: true }, 'Changed for this computer: Auto mode on.'], 'new chats on Auto: Auto mode on');
});

test('C4 (seen in the real look): the card names what would change, never as changed already', () => {
  const p = planSetup({ scope: 'chat', lead_provider: 'kimi', lead_model: 'k-big' }, facts());
  assert.deepEqual(askLines(p), ['For this chat: provider Kimi · model k-big.']);
  const d = planSetup({ scope: 'default', lead_provider: 'gate', lead_on: true }, facts());
  assert.deepEqual(askLines(d), ['For every new chat: Lead model on.', 'For this computer: order Gate → Max.']);
});

test('C6: the owner example in words: the lead on a provider at its top model, the helpers on another with a coder and a fast runner', () => {
  const said = { scope: 'chat', lead_provider: 'kimi', lead_model: 'top', helpers_provider: 'gate', helpers_models: { coder: 'g-big', runner: 'fast' } };
  const p = planSetup(said, facts({ chat: { profile: 'kimi', model: 'k-mid' } }));
  assert.equal(p.refused, null);
  assert.deepEqual(p.chat, { model: 'k-big', lead: true, helpers: { provider: 'gate', models: { coder: 'g-big', runner: 'g-small' } } });
  assert.deepEqual(p.later, ['chat.lead', 'chat.helpers'], 'the helpers are given at a start');
  assert.equal(p.words, 'Changed for this chat: model k-big · Lead model on · helpers on Gate (code: g-big, running: g-small).');
  assert.deepEqual(p.before.chat, { model: 'k-mid', lead: false, helpers: null });
  // The same for every new chat: Settings' default holds Lead and the helpers.
  const d = planSetup({ ...said, scope: 'default' }, facts({ auto: { payPerUse: true } }));
  assert.deepEqual(d.defaults, { model: 'k-big', lead: true, helpers: { provider: 'gate', models: { coder: 'g-big', runner: 'g-small' } } });
  assert.deepEqual(d.auto, { order: ['kimi', 'max', 'gate'] });
});

test('C6: helpers turn Lead model on and the line says so; same is the chat provider; a sign-in can never take them', () => {
  assert.deepEqual(planSetup({ scope: 'chat', helpers_provider: 'gate' }, facts()).chat, { lead: true, helpers: { provider: 'gate' } });
  const back = planSetup({ scope: 'chat', helpers_provider: 'same' }, facts({ chat: { lead: true, helpers: { provider: 'gate' } } }));
  assert.deepEqual([back.chat, back.words], [{ helpers: null }, 'Changed for this chat: helpers on Max.']);
  assert.equal(planSetup({ scope: 'chat', helpers_provider: 'sub' }, facts()).refused, 'REFUSED Sub', 'the sentence of the page (src/router/via.mjs helpersRefused)');
  assert.equal(planSetup({ scope: 'chat', helpers_provider: 'gate', helpers_models: { coder: 'x-1' } }, facts()).refused, 'Gate does not list the model "x-1". It lists: g-small, g-mid, g-big.');
  assert.equal(planSetup({ scope: 'chat', helpers_provider: 'gate', helpers_models: { tester: 'g-big' } }, facts()).refused, 'helpers_models names runner, coder and thinker only.');
  assert.equal(planSetup({ scope: 'chat', helpers_models: { coder: 'g-big' } }, facts()).refused, 'Say helpers_provider with helpers_models: the provider whose models they are.');
  assert.equal(planSetup({ scope: 'chat', helpers_provider: 'gate', lead_on: false }, facts()).refused, 'Helpers are Lead model\'s: turn Lead model on first.');
  assert.equal(planSetup({ scope: 'chat', helpers_provider: 'gate' }, facts({ chat: { lead: true, helpers: { provider: 'gate' } } })).refused, 'Nothing to change: this is the set-up already.');
});

test('C6: helpers on a provider billed by use ask on a card first', () => {
  const p = planSetup({ scope: 'chat', helpers_provider: 'kimi' }, facts());
  assert.deepEqual(p.card, ['Kimi is billed by use: every request there is paid per token.']);
  const again = planSetup({ scope: 'chat', helpers_provider: 'kimi', helpers_models: { runner: 'k-small' } }, facts({ chat: { lead: true, helpers: { provider: 'kimi', models: { coder: 'k-big' } } } }));
  assert.deepEqual([again.card, again.chat], [null, { helpers: { provider: 'kimi', models: { coder: 'k-big', runner: 'k-small' } } }], 'used already: no card, and a model said is added to the ones kept');
});

test('C6 (seen in its test): a word for a helper comes from the helpers list without the bare family names', () => {
  const f = { ...facts(), helperTiers: (n) => (n === 'gate' ? { fast: 'g-small-id', strong: null, strongest: null, top: null } : null) };
  assert.deepEqual(planSetup({ scope: 'chat', helpers_provider: 'gate', helpers_models: { runner: 'fast' } }, f).chat.helpers, { provider: 'gate', models: { runner: 'g-small-id' } });
  assert.equal(planSetup({ scope: 'chat', helpers_provider: 'gate', helpers_models: { thinker: 'top' } }, f).refused, 'Gate names no top model. It lists: g-small, g-mid, g-big.');
});

test('helpers on the chat own provider with models said keep the models; said without models they are the lead own, as before', () => {
  const p = planSetup({ scope: 'chat', helpers_provider: 'max', helpers_models: { runner: 'opus', coder: 'opus', thinker: 'opus' } }, facts({ chat: { lead: true } }));
  assert.deepEqual([p.refused, p.chat], [null, { helpers: { provider: 'max', models: { coder: 'opus', runner: 'opus', thinker: 'opus' } } }]);
  assert.equal(p.words, 'Changed for this chat: helpers on Max (code: opus, running: opus, hard thinking: opus).');
  assert.deepEqual(planSetup({ scope: 'chat', helpers_provider: 'same', helpers_models: { runner: 'strongest' } }, facts({ chat: { lead: true } })).chat, { helpers: { provider: 'max', models: { runner: 'opus' } } }, 'a word is the lead provider own model of the tier');
  // Billed by use: the lead runs there already, so its own helpers ask nothing more.
  assert.equal(planSetup({ scope: 'chat', helpers_provider: 'kimi', helpers_models: { runner: 'k-big' } }, facts({ chat: { profile: 'kimi', model: null, lead: true } })).card, null);
  assert.deepEqual(planSetup({ scope: 'chat', helpers_provider: 'max' }, facts({ chat: { lead: true, helpers: { provider: 'gate' } } })).chat, { helpers: null });
});

test('MUST-FIX 2: an order that puts a provider billed by use first asks on a card, also for a chat moved to Auto', () => {
  const KIMI = 'Kimi is billed by use: every request there is paid per token.';
  // Pay-per-use on, Auto off: new chats would start on Kimi (the first usable provider of the order).
  assert.deepEqual(planSetup({ auto_order: ['kimi', 'max'] }, facts({ auto: { payPerUse: true } })).card, [KIMI]);
  // Auto on with Kimi in its order already: Kimi first is new, so it asks too.
  assert.deepEqual(planSetup({ auto_order: ['kimi', 'max'] }, facts({ auto: { enabled: true, order: ['max', 'kimi'], payPerUse: true } })).card, [KIMI]);
  // Kimi first already: nothing new.
  assert.equal(planSetup({ auto_order: ['kimi', 'gate'] }, facts({ auto: { order: ['kimi', 'max'], payPerUse: true } })).card, null);
  // The way through scope default asks once, not twice.
  assert.deepEqual(planSetup({ scope: 'default', lead_provider: 'kimi' }, facts({ auto: { order: ['max', 'kimi'], payPerUse: true } })).card, [KIMI]);
  // A chat moved to Auto, whose first usable provider is billed by use.
  assert.deepEqual(planSetup({ scope: 'chat', lead_provider: 'auto' }, facts({ auto: { order: ['kimi', 'max'], payPerUse: true } })).card, [KIMI]);
  assert.equal(planSetup({ scope: 'chat', lead_provider: 'auto' }, facts()).card, null, 'a first provider not billed by use asks nothing');
});
