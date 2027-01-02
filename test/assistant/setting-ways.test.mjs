// The guard of "the whole of Hoprig's config from a chat and from Tia": every key the dashboard's settings take is read
// from the code and must be in src/assistant/settingways.json with the act that changes it or a written reason; and
// every tool of Tia's that the inventory names for a changing route is reachable from a chat's tool config, or is one of
// those that work on sessions and tasks, which a chat does itself. A new setting with neither fails here.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { sandbox } from '../server/helpers.mjs';

const box = sandbox('settingways');
test.after(() => box.cleanup());
const read = (rel) => fs.readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8');
const { CONFIG_TOOLS } = await import('../../src/chat/setupconfig.mjs');
const { ACTS } = await import('../../src/assistant/hoprigact.mjs');
const { SETTINGS } = await import('../../src/assistant/owner-tools.mjs');
const WAYS = JSON.parse(read('src/assistant/settingways.json'));
const ROWS = JSON.parse(read('src/assistant/inventory.json')).rows;

/** The text of one function or route of a source file: from `start` up to `end`. */
function part(file, start, end) {
  const text = read(file);
  const a = text.indexOf(start);
  const b = text.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, `${file}: "${start}" is there`);
  return text.slice(a, b);
}
const keys = (text, re) => [...new Set([...text.matchAll(re)].map((m) => m[1]))].sort();
/** The keys each part of the settings takes, as the code that checks them names them. */
const CODE = () => ({
  server: keys(part('src/server/settings.mjs', 'export function cleanServerPatch', '\n}\n'), /k === '(\w+)'/g),
  autoSwitch: keys(part('src/autoswitch.mjs', 'export function setAutoSwitch', '\n}\n'), /'(\w+)' in patch/g),
  sessionDefaults: keys(part('src/config.mjs', 'export function cleanSessionDefaults', '\n}\n'), /k === '(\w+)'/g),
  top: keys(part('src/server/server.mjs', "['POST', /^\\/api\\/settings$/", "['POST', /^\\/api\\/settings\\/password$/"), /\bb\.(\w+) !== undefined/g),
});

/** The problems of `ways` against the keys of `code`; [] when they agree. */
function problems(code, ways) {
  const out = [];
  for (const [group, list] of Object.entries(code)) {
    for (const k of list) {
      const w = (ways[group] || {})[k];
      if (!w) out.push(`${group}.${k}: a setting with no way from a chat and Tia and no written reason (src/assistant/settingways.json)`);
      else if (w.way) {
        const [act, key] = w.way.split(' ');
        if (!ACTS[act] || (key && !SETTINGS[key])) out.push(`${group}.${k}: there is no "${w.way}"`);
      } else if (typeof w.why !== 'string' || w.why.length < 40) out.push(`${group}.${k}: one sentence of why`);
    }
    for (const k of Object.keys(ways[group] || {})) if (!list.includes(k)) out.push(`${group}.${k}: no such setting any more`);
  }
  return out;
}

test('every setting of the dashboard has a way from a chat and Tia, or a written reason', () => {
  const code = CODE();
  assert.ok(code.server.length >= 8 && code.autoSwitch.length >= 6 && code.sessionDefaults.length >= 5 && code.top.length >= 5, JSON.stringify(code));
  assert.deepEqual(problems(code, WAYS), []);
  assert.match(problems({ ...code, server: [...code.server, 'newThing'] }, WAYS).join('\n'), /server\.newThing: a setting with no way/);
});

// Tia's tools that work on sessions, chats and tasks: a chat does that work itself and needs no tool of hers for it.
const WORK_TOOLS = ['start_session', 'send_to_session', 'stop_session', 'switch_account', 'start_chat', 'send_to_chat', 'manage_work', 'run_command'];

test('every tool that changes the dashboard is reachable from a chat, or works on sessions and tasks', () => {
  const reach = new Set(['hoprig_act', ...CONFIG_TOOLS.map((t) => t.name), ...WORK_TOOLS]);
  // The steps of a tool with no route (rows "act …") are its own: watch_session, notify_owner and the like.
  for (const r of ROWS.filter((x) => x.kind === 'route')) for (const h of r.hers || []) assert.ok(reach.has(h.tool), `${r.act}: ${h.tool} is not reachable from a chat`);
});
