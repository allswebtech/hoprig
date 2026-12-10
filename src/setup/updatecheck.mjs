// `hoprig update --check`: Check now of Settings → Version and updates, from a terminal. The same items and the same
// rows as the page (src/automation/updateitems.mjs through src/automation/updater.mjs view, asked afresh), each in the
// page's state word, with the command that updates it. Nothing is installed or changed.
import { APP } from './checks.mjs';

/** The page's state word of a row (web/updates.js stateOf; test/setup/updatecheck.test.mjs holds the two the same). */
export function stateWord(it) {
  if (it.error) return 'Could not look';
  if (!it.installed) return 'Not installed';
  if (it.updateAvailable) return 'Update available';
  if (!it.latest) return it.method === 'git checkout' ? 'Git checkout' : it.canUpdate ? 'Newest unknown' : 'Installed';
  return 'Up to date';
}

/** The command that updates a row's item from a terminal: `hoprig update <id>` (`hoprig update` alone does all of them). */
const updateCommand = (it) => `${APP} update ${it.id}`;

/** The lines of a check, from the updater's rows. */
export function checkLines(rows) {
  const lines = [];
  for (const it of rows) {
    const word = stateWord(it);
    let line = `  ${it.title}: ${word}`;
    if (it.error) line += ` (${it.error})`;
    else if (it.updateAvailable) line += `, ${it.installed} → ${it.latest}${updateCommand(it) ? `  (${updateCommand(it)})` : ''}`;
    else if (it.installed) line += `, ${it.installed}${it.why && !it.canUpdate ? `  (${it.why})` : ''}`;
    lines.push(line);
  }
  const n = rows.filter((i) => i.updateAvailable).length;
  lines.push(`${n ? `${n} update${n === 1 ? '' : 's'} available (${APP} update brings everything up to date, in order)` : 'Nothing new'}. On the dashboard: Settings, Version and updates.`);
  return lines;
}

/** `hoprig update [item] --check` (the --check already taken out of `args`). o: { items (stand-ins), write } → exit code. */
export async function updateCheck(args = [], { items, write = (s) => process.stdout.write(s) } = {}) {
  const { GATEWAY_ID } = await import('../automation/updates.mjs');
  const ids = [GATEWAY_ID, 'hoprig', 'claude', 'opencode', 'codex', 'cloudflared'];
  const only = args.length === 1 && ids.includes(args[0]) ? args[0] : null;
  if (args.length && !only) {
    write(`usage: ${APP} update [${ids.join(' | ')}] --check\n`);
    return 2;
  }
  const [{ createUpdater }, { realItems }, { loadConfig, saveConfig }] = await Promise.all([
    import('../automation/updater.mjs'), import('../automation/updateitems.mjs'), import('../config.mjs'),
  ]);
  const updater = createUpdater({ items: items || realItems(), cards: async () => [], config: () => loadConfig() || {}, saveConfig });
  const v = await updater.view({ fresh: true });
  const rows = only ? v.items.filter((r) => r.id === only) : v.items;
  if (only && !rows.length) {
    write(`${only} is not used on this computer.\n`);
    return 0;
  }
  write(`Version and updates (Check now of Settings; nothing is installed):\n${checkLines(rows).join('\n')}\n`);
  // The rows are of the install this command runs from; the service's unit may start another one (selfupdate.mjs).
  const { serviceDiffers } = await import('./selfupdate.mjs');
  if (await serviceDiffers()) write(`The background service's files differ from what this version writes: the dashboard there may run another Node.js or another install of ${APP} than the one checked here. To run this version there: ${APP} service install\n`);
  return 0;
}
