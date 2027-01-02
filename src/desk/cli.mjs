// `hoprig desk serve`: Desk's own process. The add-on (src/addons/desk.mjs) starts it as
//   node <deskNodeFlags()> src/desk/cli.mjs serve --port <port>
// with HOPRIG_DESK_DASHBOARD set and no provider key in its environment, so this file is the process's main script:
// it imports nothing that reads outside Desk's allows at load time (only node: modules, `ws` and Desk's own modules).
// It is not in the help's short list; `hoprig desk serve` in the command tree comes here.
//
// The transports: each channel (channels/registry.mjs) names its module, which gives `createTransport({ number, kind,
// store, poll })`, a transport of the contract (transport.mjs); with the store it reads when the contact last wrote, so
// a reply after a restart of Desk is not refused. A module is loaded at the first account of its kind; one that does not
// load keeps its numbers off.
// The parts of the server: the API way's (api/parts.mjs: number-api, number-hook, Meta's callback) and the rules' (the
// rules, Tia's drafts, the steps after each event). A rule's send is checked again right before it goes in the outbox itself
// (outbox.mjs), and once more on the transport (d5.guard).
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { CHANNEL_KINDS, channelOf } from './channels/registry.mjs';
import { readLocalKey } from './localapi.mjs';
import { deskDataDir, deskKeyDir, DESK_PORT, signinFile, storeFile } from './paths.mjs';
import { startDesk } from './server.mjs';
import { openSignin } from './signin.mjs';
import { openStore } from './store.mjs';
import { rulesParts } from './rulesparts.mjs';
import { makeApiParts } from './api/parts.mjs';

/** Each kind's transport module. */
export const KIND_MODULES = Object.freeze(Object.fromEntries(CHANNEL_KINDS.filter((k) => channelOf(k).module).map((k) => [k, channelOf(k).module])));

/** kind → its createTransport, or null; each module is loaded once, when first asked for. */
function transportMakers(kinds, say) {
  const loaded = new Map();
  const load = async (kind) => {
    if (!Object.hasOwn(kinds, kind)) return null;
    try {
      const m = await import(new URL(kinds[kind], import.meta.url).href);
      return typeof m.createTransport === 'function' ? m.createTransport : null;
    } catch (e) {
      if (e?.code !== 'ERR_MODULE_NOT_FOUND') say(`Inbox: the ${kind} way did not load; its numbers stay off.`);
      return null;
    }
  };
  return (kind) => {
    if (!loaded.has(kind)) loaded.set(kind, load(kind));
    return loaded.get(kind);
  };
}

/** The port: --port <n>, else HOPRIG_DESK_PORT, else Desk's own 7436. → a port, or null when the value is not one. */
export function portOf(argv, env) {
  const i = argv.indexOf('--port');
  const raw = i >= 0 ? argv[i + 1] : env.HOPRIG_DESK_PORT;
  if (raw === undefined || raw === '') return DESK_PORT;
  return /^\d{1,5}$/.test(String(raw)) && Number(raw) <= 65535 ? Number(raw) : null;
}

/**
 * Run Desk until a stop signal. `toolVars`: the variables a coding tool's shell carries (gatewaycli.mjs
 * CODING_TOOL_VARS, handed in by the command tree): Desk refuses to start inside one. → a running Desk, or null with a
 * line said and process.exitCode 1.
 */
export async function serve({ argv = [], env = process.env, toolVars = [], say = (l) => process.stdout.write(`${l}\n`), kinds = KIND_MODULES, signals = true } = {}) {
  const fail = (l) => {
    say(l);
    process.exitCode = 1;
    return null;
  };
  const tool = toolVars.find((k) => env[k]);
  if (tool) return fail('Inbox does not start inside a coding tool. Turn it on in the dashboard: Add-ons, Inbox.');
  const port = portOf(argv, env);
  if (port === null) return fail('Inbox: --port takes a port number.');
  for (const d of [deskKeyDir(), deskDataDir()]) fs.mkdirSync(d, { recursive: true, mode: 0o700 });
  const key = readLocalKey();
  if (!key) return fail('Inbox has no local key yet. Turn it on in the dashboard: Add-ons, Inbox.');
  const makerOf = transportMakers(kinds, say);
  const store = openStore(storeFile());
  const signin = openSignin(signinFile());
  // The rules, Tia's drafts, the steps after each event, and a rule's send checked again right before it goes.
  const d5 = rulesParts({ store, key, log: (l) => say(l) });
  let running;
  try {
    running = await startDesk({
      store, signin, key, port,
      parts: {
        ...makeApiParts(),
        ...d5.parts,
        makeTransport: async ({ number, kind, allowTemporary, poll }) => {
          const make = await makerOf(kind);
          if (!make) throw new Error(`no ${kind} way`);
          return d5.guard(await make({ number, kind, store, poll, ...(kind === 'api' && allowTemporary ? { allowTemporary } : {}) }));
        },
      },
      log: (l) => say(l),
    });
    d5.bind(running.desk);
  } catch (e) {
    store.close();
    signin.close();
    return fail(e?.code === 'EADDRINUSE' ? `Inbox: port ${port} is taken by another program.` : `Inbox did not start: ${String(e?.message || e).slice(0, 300)}`);
  }
  say(`Inbox listens on ${running.url}`);
  const stop = async () => {
    await running.close();
    store.close();
    signin.close();
  };
  if (signals) {
    let stopping = false;
    for (const s of ['SIGTERM', 'SIGINT']) {
      process.on(s, () => {
        if (stopping) return;
        stopping = true;
        stop().finally(() => process.exit(0));
      });
    }
  }
  return { ...running, stop };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [sub, ...rest] = process.argv.slice(2);
  if (sub !== 'serve') {
    process.stdout.write('Inbox: the one command here is serve.\n');
    process.exitCode = 2;
  } else await serve({ argv: rest });
}
