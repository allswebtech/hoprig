// Where the run's processes live (Linux). A run started by Hoprig's own dashboard, a Work task's run or an App chat,
// sits in the dashboard's service (hoprig.service) or in the chat's scope (hoprig-chat-<id>-<tag>.scope), and so does
// every program a test starts. The product's own proof of a start then fails as it must on a person's computer: a
// gateway that runs inside the dashboard's service or a chat's scope is refused (src/addons/gatewaystage.mjs placeOf),
// so the gateway update tests failed on a computer that runs Hoprig and passed on one that does not. There the run goes
// into a scope of its own under the chats' slice (src/server/service/scopes.mjs SLICE), so the chats' memory limits
// still hold it; anywhere else, and where the scope cannot be made, it runs as before. Started from a chat, the scope is
// bound to the chat's own (BindsTo): when the chat's scope is stopped (the chat ended), the tests end with it, as they
// did inside it. Its time is limited too (RuntimeMaxSec), past the runner's own limit: a runner killed before it could
// end its tests leaves nothing running for long.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { posix } from 'node:path';

export const CHATS_SLICE = 'hoprig-chats.slice';
const HOPRIG_PLACE = /\/(hoprig\.service|hoprig-chat-[^/]+\.scope)$/;

/** The cgroup of a /proc/<pid>/cgroup text (cgroup v2 line "0::<path>"), or ''. */
export const cgroupOf = (text) => (String(text || '').split('\n').find((l) => l.startsWith('0::')) || '').slice(3).trim();

/** Is this cgroup the dashboard's service or a chat's scope? */
export const inHoprigPlace = (cgroup) => HOPRIG_PLACE.test(String(cgroup || ''));

/** The arguments that put a command into a scope of its own: `<bin> ...SCOPE_ARGS -- <command> <args>`. */
export const SCOPE_ARGS = ['--user', '--scope', '--quiet', '--collect', `--slice=${CHATS_SLICE}`];
// What systemd-run needs to find the user manager. The run's own environment leaves them out (tools/test.mjs LET_IN):
// systemd-run gets them, and `env -u` takes them away again before the test process starts, so it sees the run's
// environment exactly.
export const BUS_VARS = ['XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS'];

/** The properties of the scope: bound to the chat's scope `unit` (null: none), ended after `maxMs` (0: no limit). */
export function scopeProps(unit, maxMs) {
  return [...(unit ? ['-p', `BindsTo=${unit}`, '-p', `After=${unit}`] : []), ...(maxMs > 0 ? ['-p', `RuntimeMaxSec=${Math.ceil(maxMs / 1000)}`] : [])];
}

/**
 * The start of a test process in a scope: { command, args, env } for spawn. `wrap`: scopeWrap's answer; `runEnv`: the
 * run's own environment; `from`: where the bus variables come from.
 */
export function scopedStart(wrap, argv, runEnv, from = process.env) {
  const bus = Object.fromEntries(BUS_VARS.filter((k) => from[k] && !(k in runEnv)).map((k) => [k, from[k]]));
  const drop = Object.keys(bus).flatMap((k) => ['-u', k]);
  return { command: wrap.bin, args: [...SCOPE_ARGS, ...wrap.props, '--', wrap.env, ...drop, ...argv], env: { ...runEnv, ...bus } };
}

/**
 * The systemd-run and env to start the run's test processes with, and the scope's properties ({ bin, env, props }),
 * or null (run them as before). `nested`: a runner a test started (its PATH has the outer run's traps, and the outer
 * run made the scope already). `maxMs`: the scope's time limit. Linux only: the paths are POSIX ones.
 */
export function scopeWrap({ platform = process.platform, nested = false, cgroup = null, pathEnv = process.env.PATH, exists = existsSync, probe = probeScope, maxMs = 0 } = {}) {
  if (platform !== 'linux' || nested) return null;
  const own = cgroup ?? cgroupOf(readOr('/proc/self/cgroup'));
  if (!inHoprigPlace(own)) return null;
  const find = (name) => String(pathEnv || '').split(posix.delimiter).filter((d) => d.startsWith('/')).map((d) => posix.join(d, name)).find((f) => exists(f));
  const bin = find('systemd-run');
  const env = find('env');
  const unit = own.endsWith('.scope') ? posix.basename(own) : null; // a chat's scope; the dashboard's service restarts without its runs
  const props = scopeProps(unit, maxMs);
  return bin && env && probe(bin, props) ? { bin, env, props } : null;
}

// One scope that runs `true`, with the same properties: the user manager is there and takes them (an older systemd
// may not know one).
function probeScope(bin, props) {
  const r = spawnSync(bin, [...SCOPE_ARGS, ...props, '--', 'true'], { stdio: 'ignore', timeout: 15_000 });
  return r.status === 0;
}

function readOr(file) {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}
