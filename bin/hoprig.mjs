#!/usr/bin/env node
// hoprig: Claude Code and OpenCode under several providers, and a web dashboard.
import '../src/nodeguard.mjs'; // first: on a Node.js that is too old, one plain sentence and exit code 1
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { autoStatusLines, getAutoSwitch, limitModelNames, limitedProfiles, setAutoSwitch } from '../src/autoswitch.mjs';
import { exitAfterRun } from '../src/exitwatch.mjs';
import { hookMain } from '../src/hook.mjs';
import { launch } from '../src/launch.mjs';
import { applyLaunch } from '../src/launchfile.mjs';
import { routerMain } from '../src/router.mjs';
import { moveStatusLines } from '../src/router/moves.mjs';
import { profileUsage, routerAddress } from '../src/routerstate.mjs';
import { addProfile, ago, askNext, clock, menuProfiles } from '../src/menu.mjs';
import { profilesDir } from '../src/paths.mjs';
import { deleteProfile, publicProfile, readProfile, validName } from '../src/profiles.mjs';
import { mapCommand } from '../src/providers/mapcli.mjs';
import { HELP_ALL } from '../src/helpall.mjs';
import { helpRequest } from '../src/helpwords.mjs';
import { needsYes } from '../src/yes.mjs';

// The top help, in the main menu's order (src/mainmenu/entries.mjs). Room for the next lane: the commands that close
// the gaps between the command line and the dashboard get their rows here when they exist; nothing is said of them now.
const HELP = `Hoprig — Claude Code and OpenCode under several providers, and a dashboard for every computer

Every day
  hoprig                      the menu: start or continue a session here, and the things of every day
  hoprig <provider>           start under that provider: hoprig api -c continues the last session;
                              hoprig api -- "fix the tests" starts and sends that as the first message
  hoprig open                 open the dashboard (in this browser, or a link for your phone; it starts it
                              when it does not run)
  hoprig link                 a one-time link and QR code that signs your phone in
                              (hoprig link --open: in this computer's own browser)
  hoprig auto status          your providers: which can work, which is at a limit and until when
  hoprig get <name>           get a project, with its code and its AI memory, onto this computer
  hoprig doctor               Health: check that everything works
  hoprig update               bring the gateway, Hoprig and Claude Code up to date, in order, at a quiet
                              moment (Settings, Version and updates); hoprig update --check only looks

Providers
  hoprig add [name]           add a provider: another Claude account, an API key, or a gateway
  hoprig profiles             list your providers (hoprig rm <name> deletes one)
  hoprig auto                 start in Auto mode: at a provider's limit, work goes on under the next
                              one by itself (hoprig auto on | off | order a b c)

More ways to work
  hoprig chat [folder]        code in a chat in your browser instead (Hoprig opens it for you)
  hoprig opencode [provider]  start OpenCode instead of Claude Code
  hoprig tasks                Work: your tasks and what needs you today
  hoprig sync                 bring your projects on this computer up to date with git

The dashboard and this computer
  hoprig serve                start the web dashboard (hoprig service install keeps it running)
  hoprig stop                 stop the dashboard (it stays stopped until hoprig service start)
  hoprig public on | off      Public link: open the dashboard from anywhere, no server of your own needed
  hoprig setup                install what is missing and set everything up, step by step
  hoprig machines             Computers: the other computers your dashboard shows

More: workspace, project, pc, drop, adopt, sessions, ship, store, hisab, check, preview, ios, box, backup, field, skills, desk,
  addons, gateways (one press sets up a gateway for other providers: hoprig addons), mcp, join, pair, tokens,
  passwd, service, move-to-user, tools, claude, demo, host, version, help.
  hoprig help <command> explains each one; hoprig help all lists every command with its options.

Your providers are files in ${profilesDir()}
`;
// `hoprig` alone (args undefined) or with a flag first: the main menu (src/mainmenu/), loaded only here. The words it
// chooses run through main as if they had been typed.
async function startFromMenu(args) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    console.error('hoprig: no terminal to show the menu in. Name the profile: hoprig <profile> [args]');
    console.error('hoprig: every command is listed by: hoprig help');
    return 2;
  }
  const { mainMenu } = await import('../src/mainmenu/index.mjs');
  return mainMenu(args, (words) => main(words));
}

function start(name, args) {
  return launch(name, args, { askNext });
}

function autoCommand(args) {
  const [sub, ...rest] = args;
  const onOff = (v) => (v === 'on' ? true : v === 'off' ? false : null);
  if (sub === 'on' || sub === 'off') setAutoSwitch({ enabled: sub === 'on' });
  else if (sub === 'order') {
    if (!rest.length) {
      console.error('usage: hoprig auto order <profile> <profile> ...   (most preferred first)');
      return 2;
    }
    setAutoSwitch({ order: rest });
  } else if (sub === 'return' && onOff(rest[0]) !== null) setAutoSwitch({ returnToPreferred: onOff(rest[0]) });
  else if (sub !== undefined) {
    console.error('usage: hoprig auto [on | off | order <profiles...> | return on|off]');
    return 2;
  }
  const as = getAutoSwitch();
  for (const line of autoStatusLines()) console.log(line);
  console.log(`Order:     ${as.order.length ? as.order.join(' → ') : '(not set: hoprig auto order sub api)'}`);
  const pct = (w) => (w ? `${w.pct}%${w.resetsAt ? ` (resets ${clock(w.resetsAt)})` : ''}` : 'n/a');
  for (const [name, u] of Object.entries(profileUsage())) {
    // The figures are kept after the session that showed them: say how old they are.
    console.log(`Usage:     ${name}: 5-hour ${pct(u.fiveHour)}, week ${pct(u.week)}${u.at ? `  (seen ${ago(u.at)})` : ''}`);
  }
  const limited = limitedProfiles();
  for (const [name, l] of Object.entries(limited)) {
    // A limit of one model: the provider works on the others.
    const only = limitModelNames(l);
    console.log(`${only ? `${only} at its limit` : 'At its limit'}: ${name}, until ${l.exact ? '' : 'about '}${clock(l.until)}${only ? ', other models free' : ''}${l.text ? `  (${l.text})` : ''}`);
  }
  for (const line of moveStatusLines()) console.log(line);
  // One provider: with Auto mode on there is nowhere to move to; off, nothing moves at all, whatever the order.
  if (as.order.length === 1) console.log(as.enabled ? 'With one provider in the order there is nowhere to move to. Add another: hoprig auto order <provider> <provider>' : 'Auto mode is off: a session stays on the provider it was started on.');
  const subs = as.order.map((n) => readProfile(n)).filter((p) => p && p.kind !== 'api');
  if (subs.length > 1) {
    console.log('Note: this order has more than one subscription. Going from one of your subscriptions to another restarts');
    console.log('Claude Code as the next one. Whether continuing past a limit on a second subscription is acceptable is yours');
    console.log('to judge against Anthropic\'s terms (README: "Is this allowed?"). The surest order is one subscription,');
    console.log('then an API key.');
  }
  return 0;
}

async function main(words) {
  if (words === undefined) {
    applyLaunch(); // started by the dashboard: its launch file holds the folder and the arguments (src/launchfile.mjs)
    words = process.argv.slice(2);
  }
  const [cmd, ...rest] = words;
  if (cmd === undefined) return startFromMenu(undefined);
  if (cmd === 'help' || cmd === '-h' || cmd === '--help') {
    // "hoprig help <command>" is "hoprig <command> help": that command's own help.
    if (cmd === 'help' && rest[0] === 'all') {
      process.stdout.write(HELP_ALL);
      return 0;
    }
    if (cmd === 'help' && rest[0] !== undefined) {
      const { helpText } = await import('../src/helptext.mjs');
      const text = await helpText(rest[0], rest[1] !== undefined && !rest[1].startsWith('-') ? rest[1] : null, HELP);
      if (text !== null) {
        process.stdout.write(`${text.replace(/\n+$/, '')}\n`);
        return 0;
      }
    }
    process.stdout.write(HELP);
    return 0;
  }
  if (cmd === 'version' || cmd === '--version') {
    const pkg = JSON.parse(fs.readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8'));
    console.log(pkg.version);
    return 0;
  }
  if (cmd.startsWith('-')) return startFromMenu([cmd, ...rest]);
  // "hoprig <command> [<subcommand>] help" (or --help, -h) only prints help: the command's own code does not run at
  // all, whatever it would make of the word (src/helpwords.mjs says where a word is not Hoprig's to read).
  const asked = helpRequest(cmd, rest);
  if (asked) {
    const { helpText } = await import('../src/helptext.mjs');
    const text = await helpText(cmd, asked.sub, HELP);
    if (text !== null) {
      process.stdout.write(`${text.replace(/\n+$/, '')}\n`);
      return 0;
    }
  }

  switch (cmd) {
    case 'hook':
      await hookMain();
      return 0;
    case 'profiles': {
      if (rest[0] === 'map') return mapCommand(rest.slice(1));
      // Usage and limits where a person looks for them: the same lines as "hoprig auto status" (one code).
      if (rest[0] === 'usage') {
        if (rest.length > 1) {
          console.error('usage: hoprig profiles usage');
          return 2;
        }
        return autoCommand([]);
      }
      // Every provider ("auto" too when it can be used, so wrapper scripts accept it as a profile name); its `tools`
      // name only the offered coding tools (publicProfile).
      const list = menuProfiles({ all: true }).map(publicProfile);
      if (rest.includes('--json')) console.log(JSON.stringify(list));
      else for (const p of list) console.log(`${p.name}\t${p.kind}\t${p.label}`);
      return 0;
    }
    case 'add':
      return (await addProfile(rest[0])) ? 0 : 1;
    case 'rm': {
      const yes = rest.includes('--yes') || rest.includes('-y');
      const [name, ...extra] = rest.filter((a) => a !== '--yes' && a !== '-y');
      if (!name || extra.length || name.startsWith('-')) {
        console.error('usage: hoprig rm <name> [--yes]');
        return 2;
      }
      if (!validName(name) || !readProfile(name)) {
        console.log(`There is no profile "${name}".`);
        return 1;
      }
      // A person says yes to a delete (src/yes.mjs): the profile's sign-in or key would be gone.
      const no = await needsYes({ yes, command: 'hoprig rm', act: `Deleting the profile "${name}"`, question: `Delete the profile "${name}"? Its sign-in or key goes with it.`, done: 'deleted' });
      if (no !== null) return no;
      const ok = deleteProfile(name);
      // Tia's lists name it no more, as the page's Remove does.
      if (ok) (await import('../src/assistant/tia.mjs')).forgetProvider(name);
      console.log(ok ? `Deleted the profile "${name}".` : `There is no profile "${name}".`);
      return ok ? 0 : 1;
    }
    case 'run': {
      if (!rest[0]) {
        console.error('usage: hoprig run <profile> [args for Claude Code]');
        return 2;
      }
      return start(rest[0], rest.slice(1));
    }
    case 'chat': {
      const chat = await import('../src/chat/cli.mjs');
      return chat.main(rest);
    }
    case 'preview': {
      const preview = await import('../src/preview/cli.mjs');
      return preview.main(rest);
    }
    case 'ios': {
      const ios = await import('../src/ios/cli.mjs');
      return ios.main(rest);
    }
    case 'router-url':
      console.log(routerAddress().url.replace(/\/[0-9a-f]{32,}$/, '/<key>'));
      return 0;
    case 'auto':
      // "auto on / off / order … / return … / status" are settings; anything else starts a session in Auto mode.
      if (['on', 'off', 'order', 'return', 'status'].includes(rest[0])) return autoCommand(rest[0] === 'status' ? [] : rest);
      return start('auto', rest);
    case 'router': {
      const pkg = JSON.parse(fs.readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8'));
      return routerMain(pkg.version);
    }
    case 'setup':
    case 'doctor':
    case 'claude':
    case 'update': {
      const setup = await import('../src/setup/cli.mjs');
      return (await setup.main(cmd, rest)) ?? 0;
    }
    case 'move-to-user': {
      const move = await import('../src/setup/movecli.mjs');
      return move.main(rest);
    }
    case 'codex':
    case 'opencode': {
      const terminal = await import('../src/codetools/terminal.mjs');
      return terminal.toolCommand(cmd, rest);
    }
    case 'tools': {
      const tools = await import('../src/codetools/cli.mjs');
      return tools.main(rest);
    }
    case 'pc':
    case 'get':
    case 'project': {
      const pc = await import('../src/pcsetup/cli.mjs');
      return (await pc.main(cmd, rest)) ?? 0;
    }
    case 'drop': {
      const drop = await import('../src/workspace/dropcli.mjs');
      return drop.main(rest);
    }
    case 'adopt': {
      const adopt = await import('../src/adopt/cli.mjs');
      return adopt.main(rest);
    }
    case 'sessions': {
      const adopt = await import('../src/adopt/cli.mjs');
      return adopt.sessionsMain(rest);
    }
    case 'workspace': {
      const ws = await import('../src/workspace/cli.mjs');
      return ws.main(rest);
    }
    case 'sync': {
      const ws = await import('../src/workspace/cli.mjs');
      return ws.main(['sync', ...rest]);
    }
    case 'tasks': {
      const work = await import('../src/work/cli.mjs');
      return work.main(rest);
    }
    case 'ship': {
      const ship = await import('../src/ship/cli.mjs');
      return ship.main(rest);
    }
    case 'host': {
      const host = await import('../src/host/cli.mjs');
      return host.main(rest);
    }
    case 'store': {
      const store = await import('../src/store/cli.mjs');
      return store.main(rest);
    }
    case 'hisab': {
      const hisab = await import('../src/hisab/cli.mjs');
      return hisab.main(rest);
    }
    case 'demo': {
      const demo = await import('../src/demo/cli.mjs');
      const code = await demo.main(cmd, rest);
      return Number.isInteger(code) ? code : null; // the demo dashboard keeps running until Ctrl+C
    }
    case 'check': {
      const check = await import('../src/check/index.mjs');
      return check.main(rest);
    }
    case 'box': {
      const box = await import('../src/box/cli.mjs');
      return box.main(rest);
    }
    case 'field': {
      const field = await import('../src/field/cli.mjs');
      return field.main(rest);
    }
    case 'backup': {
      const backup = await import('../src/backup/cli.mjs');
      return backup.main(rest);
    }
    case 'skills': {
      const hub = await import('../src/skillhub/cli.mjs');
      return (await hub.main(cmd, rest)) ?? 0;
    }
    case 'addons': {
      const addons = await import('../src/addons/cli.mjs');
      return addons.main(cmd, rest);
    }
    case 'gateways': {
      const gw = await import('../src/addons/gatewaycli.mjs');
      return gw.main(rest);
    }
    case 'public': {
      const pub = await import('../src/addons/publiccli.mjs');
      return pub.main(rest);
    }
    case 'desk': {
      // `desk serve` is Desk's own process (what the add-on starts); the rest is the owner's (src/addons/deskcli.mjs).
      if (rest[0] === 'serve') {
        const [{ serve }, { CODING_TOOL_VARS }] = await Promise.all([import('../src/desk/cli.mjs'), import('../src/addons/gatewaycli.mjs')]);
        const running = await serve({ argv: rest.slice(1), toolVars: CODING_TOOL_VARS });
        return running ? null : 1; // a Desk that runs keeps the process until it is stopped
      }
      const desk = await import('../src/addons/deskcli.mjs');
      return desk.main(rest);
    }
    case 'mcp': {
      const assistant = await import('../src/assistant/cli.mjs');
      const code = await assistant.main(cmd, rest);
      return Number.isInteger(code) ? code : null; // the MCP server keeps running until its client closes it
    }
    case 'open': {
      // The menu's d under one word: the command it chooses runs through main as if it had been typed.
      const { openWords } = await import('../src/opendashboard.mjs');
      const chosen = openWords(rest);
      return Array.isArray(chosen) ? main(chosen) : chosen;
    }
    case 'link':
    case 'join':
    case 'pair':
    case 'tokens':
    case 'machines': {
      const machines = await import('../src/machines/cli.mjs');
      return (await machines.main(cmd, rest)) ?? 0;
    }
    case 'keep': {
      // Started by the service manager while the dashboard is down (src/keeper/keep.mjs); a person never types it.
      const { main: keep } = await import('../src/keeper/keep.mjs');
      return keep(rest);
    }
    case '__own-skill': {
      // Run by `hoprig update` from the new folder right after its switch (src/setup/selfupdate.mjs switchHere).
      const { skillsAfterUpdate } = await import('../src/setup/overview.mjs');
      const said = await skillsAfterUpdate().catch(() => null);
      if (said) console.log(said);
      return 0;
    }
    case '__service-restart': {
      // The helper of a restart asked for on the dashboard's own page (src/server/selfrestart.mjs). Not through the
      // dashboard's own modules: after an update that is missing one of them it must still run, to check the start and
      // put the old version back.
      const { restartAfterExit } = await import('../src/server/selfrestart.mjs');
      return restartAfterExit(rest[0]);
    }
    case 'serve':
    case 'stop':
    case 'passwd':
    case 'service': {
      let server;
      try {
        server = await import('../src/server/cli.mjs');
      } catch (e) {
        if (e.code !== 'ERR_MODULE_NOT_FOUND') throw e;
        console.error(`hoprig: the dashboard cannot load (${e.message}).\nRun "hoprig doctor": it says what is missing (often the terminal module, which needs build tools to install).`);
        return 1;
      }
      // A number is an exit code; anything else means "keep running" (the server is up).
      const code = await server.main(cmd, rest);
      return Number.isInteger(code) ? code : null;
    }
    default:
      if (validName(cmd) && readProfile(cmd)) return start(cmd, rest);
      console.error(`hoprig: "${cmd}" is neither a command nor a profile.\n`);
      process.stderr.write(HELP);
      return 2;
  }
}

// End with `code` only after everything printed has left the process. Output to a pipe is written in the
// background on some systems: exiting right away cut `hoprig doctor --json` at 8 KB when another program read it
// (seen on macOS with Node 20). An empty write's callback runs after all earlier writes are out. A command that ran a
// minute or more (a session's launcher, the keeper) exits through the watcher of src/exitwatch.mjs, as Node 24 to 26
// may hang in process.exit() for ever; a short one (a hook call, a status) starts none.
function exitWhenWritten(code) {
  process.exitCode = code;
  process.stdout.write('', () => process.stderr.write('', () => exitAfterRun(code)));
}

main().then(
  (code) => {
    if (code !== null) exitWhenWritten(code);
  },
  (e) => {
    console.error(`hoprig: ${e.message}`);
    exitWhenWritten(1);
  },
);
