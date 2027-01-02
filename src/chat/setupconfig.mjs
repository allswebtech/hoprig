// The tool `config` of a chat (src/chat/setupmcp.mjs): every setting of Hoprig, from the owner's own message. It holds
// no act of its own: it runs Tia's tools (hoprig_act and the manage_* tools that set Hoprig up), with the same checks,
// the same operations through her door and the same card. A read runs at once; every change waits for the owner's yes on
// one card in the chat, and the door lets its writes through only as that card's act. A key, a sign-in and a password
// are never taken: the chat gets a button to the page where he types them himself.
//
// Loaded on the first call only (setupdoor.mjs): the server starts without Tia's catalog.
import crypto from 'node:crypto';
import { decide, hoprig_act } from '../assistant/hoprigact.mjs';
import { manage_automation, manage_computer, manage_project, manage_skills } from '../assistant/domains.mjs';
import { runConfirmed } from '../assistant/confirmed.mjs';
import { render } from '../assistant/core.mjs';
import { cleanInput, fenceData, neutralize } from '../assistant/fence.mjs';
import { SchemaError, describe, validate } from '../assistant/schema.mjs';
import { SCREENS, linkOf } from '../assistant/screens.mjs';
import { looksSecret, stringsIn } from '../assistant/secrets.mjs';
import { Skills } from '../assistant/skills.mjs';
import { COMPUTER, ToolError, errorDetail, errorText, toolError } from '../assistant/toolkit.mjs';

/** The tools of Tia's that set Hoprig up. Her other tools work on sessions and tasks: a chat does those itself. */
export const CONFIG_TOOLS = Object.freeze([manage_computer, manage_automation, manage_skills, manage_project]);
/** Acts of hoprig_act that are not a chat's: undo-act reads Tia's own record of her acts. */
export const NOT_IN_CHAT = Object.freeze(['undo-act']);
/** Where he types what is his alone. */
const HIS_OWN = { password: 'settings/security', 'a provider\'s key or sign-in': 'providers', 'the public link': 'settings/public-link', 'how new sessions may act': 'settings/new-sessions', 'Tia\'s own settings': 'settings/tia' };

const managed = new Map(CONFIG_TOOLS.map((t) => [t.name, t]));

/** "provider-set" → hoprig_act's act; "manage_skills.remove" → that action of that tool; value holds its fields. */
function resolve(b) {
  const act = String(b.act);
  const [name, action, more] = act.split('.');
  const tool = action === undefined ? null : managed.get(name);
  if (tool) {
    if (more !== undefined || !Object.hasOwn(tool.actions, action)) throw toolError(`there is no act "${act.slice(0, 60)}"`, 'call config with act "list" and a word');
    if (b.value !== undefined && (!b.value || typeof b.value !== 'object' || Array.isArray(b.value))) throw toolError('value is an object of the act\'s fields', 'call config with act "list" to see them');
    return { tool, input: { ...b.value, action, ...(b.computer ? { computer: b.computer } : {}) } };
  }
  if (action !== undefined || NOT_IN_CHAT.includes(act)) throw toolError(`there is no act "${act.slice(0, 60)}"`, 'call config with act "list" and a word');
  return { tool: hoprig_act, input: b };
}

/** The acts that match `word`: hoprig_act's own, then the manage tools' actions with their fields. */
async function list(ops, word, ctx) {
  const w = String(word || '').toLowerCase();
  const own = (await hoprig_act.run(ops, { act: 'list', word: w }, ctx)).data.acts.filter((x) => !NOT_IN_CHAT.includes(x.act) && x.act !== 'list');
  const field = (t, k) => `${k}: ${describe(t.input.json.properties[k])}`;
  const others = CONFIG_TOOLS.flatMap((t) => Object.entries(t.actions)
    .map(([name, x]) => ({ act: `${t.name}.${name}`, value: [...(x.need || []).map((k) => field(t, k)), ...(x.allow || []).map((k) => `${field(t, k)} (optional)`)] }))
    .filter((x) => !w || x.act.includes(w) || x.value.join(' ').toLowerCase().includes(w)));
  return `The acts of config${w ? ` for "${neutralize(w, 40)}"` : ''}. "open" with value { screen } shows him the page where he does what is his own.\n${fenceData({ tool: 'config' }, { acts: [...own.map((x) => ({ act: x.act, what: x.what, needs: x.needs })), ...others], his_own_typing: HIS_OWN })}`;
}

/**
 * One call. o: { ops (Tia's operations), memo (a Map of this door), now }. → { text, isError?, line? (said in the chat),
 * open? (a page's link for a button), card?: { key, lines, run() → the same shape } }.
 */
export async function configCall(b, o) {
  const ops = o.ops;
  const ctx = { now: o.now, memo: o.memo, skills: new Skills(), conversation: 'chat', spoken: false, heSaid: '' };
  let name = 'config';
  try {
    const raw = cleanInput(b && typeof b === 'object' && !Array.isArray(b) ? b : {}).value;
    if (typeof raw.act !== 'string') throw toolError('say act: an act\'s name, or "list" with word', 'call config with act "list"');
    if (stringsIn(raw).some(looksSecret)) throw toolError('that looks like a key, token or password: it is not taken here', 'tell the owner to type it on its own page (config act "open")');
    // The tool's `value` has no one type, so a model may send an object, a list or a switch as its JSON text.
    if (typeof raw.value === 'string' && /^\s*([[{]|(true|false|null)\s*$)/.test(raw.value)) {
      try {
        raw.value = JSON.parse(raw.value);
      } catch { /* the act's own check says what the value is to be */ }
    }
    if (raw.act === 'list') return { text: await list(ops, raw.word, ctx) };
    if (raw.act === 'open') {
      const screen = raw.value && raw.value.screen;
      if (!SCREENS.includes(screen)) throw toolError(`value.screen is one of: ${SCREENS.join(', ')}`, 'call again');
      return { text: 'A button to that page is shown to the owner.', line: `Yours to do on the page ${screen.replace(/[/-]/g, ' ')}.`, open: linkOf(screen, COMPUTER.test(raw.computer || '') ? raw.computer : undefined) };
    }
    const { tool, input } = resolve(raw);
    name = tool.name;
    const args = validate(tool.input, input).value;
    tool.check(args, ctx);
    let level;
    if (tool === hoprig_act) {
      const d = decide(args, { extra: (await tool.facts(ops, args, ctx)) || {} }, { actAlone: true });
      if (d.refuse) throw toolError(d.refuse, d.next);
      // From a chat only a read runs at once: the model may have read a stranger's words in this very turn.
      level = d.level === 'L0' ? 'L0' : 'L2';
    } else {
      // A manage tool's action: only a read runs at once.
      level = tool.levelOf(args) === 'L0' ? 'L0' : 'L2';
    }
    const done = async (extra) => {
      const r = await tool.run(ops, args, { ...ctx, ...extra });
      return { text: render(r, name, args), line: level === 'L0' ? null : r.summary };
    };
    if (level !== 'L2') return await done({});
    const before = await tool.before(ops, args, ctx);
    const key = `${name} ${args.act || args.action} ${args.item || ''}`;
    return {
      card: {
        key,
        lines: tool.cardLines(args, before).map((x) => neutralize(x, 2100)) /* a whole model map: never cut short of what his yes runs */,
        // His yes: what is there now is read again, then the act runs as the act of this card.
        run: async () => {
          try {
            const now = await tool.before(ops, args, ctx);
            return await runConfirmed({ id: `c_${crypto.randomBytes(6).toString('hex')}`, tool: name, input: args }, () => done({ before: now }));
          } catch (e) {
            return failed(e, name);
          }
        },
      },
    };
  } catch (e) {
    return failed(e, name);
  }
}

/** A refusal or a failure, as the model reads it and as the chat's line says it. */
function failed(e, name) {
  const known = e instanceof ToolError;
  const text = known ? errorText(e.message, e.next, e.detail, name)
    : e instanceof SchemaError ? errorText(`invalid input: ${e.message}`, 'call config with act "list" to see the fields')
      : errorText('it failed (what the dashboard said is in the data)', 'try once more or tell the owner', errorDetail(e), name);
  return { isError: true, text, line: `It could not be done: ${neutralize(String(e.message), 200)}` };
}
