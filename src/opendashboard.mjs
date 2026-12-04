// `hoprig open`: open the dashboard, the one word for what `d` of the main menu does (src/mainmenu/entries.mjs
// DASHBOARD). It decides by the same rule (src/mainmenu/facts.mjs dashboardState) and then runs the same command as
// typed: `hoprig link --open` (it runs, a browser is here), `hoprig link` (it runs, no browser here: a link for a
// phone), `hoprig service start` (it does not run, the background service is installed) or `hoprig serve` (neither).
import { DASHBOARD, commandLine } from './mainmenu/entries.mjs';
import { dashboardState } from './mainmenu/facts.mjs';

export const OPEN_USAGE = `usage:
  hoprig open                 open the dashboard: in this computer's browser when one is here, else a link
                                 and QR code that signs your phone in; when the dashboard does not run, it
                                 starts it (the background service when it is installed, else in this terminal).
                                 The same as the menu's d: it runs hoprig link --open, hoprig link,
                                 hoprig service start or hoprig serve, and says which.`;

/** The command words `hoprig open` runs now. */
export function openArgv(env = process.env) {
  return (DASHBOARD[dashboardState(env)] || DASHBOARD.terminal).argv;
}

/**
 * `hoprig open [words]`: the words to run (an array), or an exit code (a stray word: the usage, 2). `say`: where the
 * one line that names the command goes.
 */
export function openWords(args = [], { env = process.env, say = (l) => process.stderr.write(`${l}\n`) } = {}) {
  if (args.length) {
    process.stderr.write(`${OPEN_USAGE}\n`);
    return 2;
  }
  const argv = openArgv(env);
  say(`hoprig open: ${commandLine(argv)}`);
  return argv;
}
