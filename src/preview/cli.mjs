// `hoprig preview`: every preview of this computer, and Stop, from the terminal. The running dashboard does the work
// (POST /api/previews/command with the preview command token: src/preview/feature.mjs); with no dashboard running
// the command says so. The words are the page's (All previews).
//
//   hoprig preview                    list them: name, state, link, project
//   hoprig preview stop <name>        stop one (its name, or <project>/<name> when two have one name)
//   hoprig preview stop --all         stop every one that runs or starts
import fs from 'node:fs';
import path from 'node:path';
import { stateDir } from '../paths.mjs';
import { runningDashboard } from '../server/dashboardfile.mjs';

export const USAGE = `usage:
  hoprig preview                 the previews of this computer: name, state, link, project
  hoprig preview stop <name>     stop one (<project>/<name> when two have the same name)
  hoprig preview stop --all      stop every preview that runs or starts`;
export const COMMAND_PATH = '/api/previews/command';
export const COMMAND_HEADER = 'x-hoprig-preview-command';
export const commandTokenFile = () => path.join(stateDir(), 'preview-command-token');
export const TOKEN_RE = /^hpv_[0-9a-f]{64}$/;
export const NO_DASHBOARD = 'The dashboard is not running, so it cannot list or stop previews: start it with hoprig serve.';
const STATE = { starting: 'Starting', running: 'Live', stopped: 'Stopped', failed: 'Failed', none: 'Not started' };
/** The page's word for a state. */
export const stateWord = (s) => STATE[s] || s;

export function readCommandToken() {
  try {
    const t = fs.readFileSync(commandTokenFile(), 'utf8').trim();
    return TOKEN_RE.test(t) ? t : null;
  } catch {
    return null;
  }
}

/** The list as lines of text. */
export function listText(list) {
  if (!list.length) return 'No preview on this computer.';
  const rows = list.map((r) => [r.project && r.project !== r.name ? `${r.project}/${r.name}` : r.name, stateWord(r.state), r.address || '-', r.state === 'failed' && r.reason ? r.reason : '']);
  const w = [0, 1, 2].map((i) => Math.max(...rows.map((x) => x[i].length)));
  const head = list.some((r) => r.public && r.state === 'running') ? '\nAnyone who has a link can open it. A preview stops by itself after 2 hours without a visit.' : '';
  return `${rows.map((x) => `${x[0].padEnd(w[0])}  ${x[1].padEnd(w[1])}  ${x[2].padEnd(w[2])}${x[3] ? `  ${x[3]}` : ''}`.trimEnd()).join('\n')}${head}`;
}

/** o: { dashboard, token, fetchImpl, log, err } (tests). → an exit code. */
export async function main(args = [], o = {}) {
  const log = o.log || ((s) => console.log(s));
  const err = o.err || ((s) => console.error(s));
  if (args.some((a) => a === '-h' || a === '--help' || a === 'help')) {
    log(USAGE);
    return 0;
  }
  let body;
  if (!args.length || (args.length === 1 && args[0] === 'list')) body = { action: 'list' };
  else if (args[0] === 'stop' && args.length === 2 && args[1] === '--all') body = { action: 'stop-all' };
  else if (args[0] === 'stop' && args.length === 2 && !args[1].startsWith('-')) body = { action: 'stop', name: args[1] };
  else {
    err(USAGE);
    return 2;
  }
  const d = o.dashboard !== undefined ? o.dashboard : runningDashboard();
  const token = o.token !== undefined ? o.token : readCommandToken();
  if (!d || !token) {
    err(NO_DASHBOARD);
    return 1;
  }
  const host = ['0.0.0.0', '::', ''].includes(d.host) ? '127.0.0.1' : String(d.host).includes(':') ? `[${d.host}]` : d.host;
  let res;
  let data;
  try {
    res = await (o.fetchImpl || fetch)(`http://${host}:${d.port}${COMMAND_PATH}`, { method: 'POST', headers: { 'Content-Type': 'application/json', [COMMAND_HEADER]: token }, body: JSON.stringify(body), signal: AbortSignal.timeout(60_000) });
    data = await res.json();
  } catch {
    err(NO_DASHBOARD);
    return 1;
  }
  if (!res.ok) {
    err(`hoprig preview: ${data && data.error ? data.error : 'the dashboard refused it'}`);
    return 1;
  }
  if (body.action === 'list') log(listText(data.list));
  else if (body.action === 'stop-all') log(data.stopped ? `Stopped ${data.stopped} preview${data.stopped === 1 ? '' : 's'}.` : 'No preview was running.');
  else log(`Stopped ${data.name}.`);
  return 0;
}
