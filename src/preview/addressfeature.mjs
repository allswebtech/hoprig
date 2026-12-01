// The address of a preview, as a server feature (src/preview/address.mjs holds the rules): { name, addresses, start, close }.
// It joins the parts that exist: the runner (when a preview ends, its address ends), the private proxy (an entry per
// address), his own domain's steps (addons/fixedlink.mjs) and a quick tunnel per random address (the same cloudflared
// the public link installs). Nothing here is a route: the Preview routes (src/check/feature.mjs) call `addresses`.
import { spawn } from 'node:child_process';
import { findBin, readFixed } from '../addons/cloudflared.mjs';
import { hostName } from '../paths.mjs';
import { customSteps, fixedPreviewHost, previewsWanted } from '../addons/fixedlink.mjs';
import { restartCustom } from '../addons/linkswitch.mjs';
import { install, tunnelArgv, tunnelState } from '../addons/publiclink.mjs';
import { withoutSecrets } from '../secretenv.mjs';
import { makeAddresses } from './address.mjs';

/** One quick tunnel to the proxy's port, started on his press; { ok, url, stop() } or { ok: false, error }. */
export async function startQuickTunnel(toPort, { bin = findBin(), waitMs = 60_000, spawnFn = spawn } = {}) {
  if (!bin) return { ok: false, error: 'cloudflared is not installed yet.' };
  const argv = tunnelArgv(bin, toPort);
  const child = spawnFn(argv[0], argv.slice(1), { stdio: ['ignore', 'pipe', 'pipe'], env: withoutSecrets(process.env), windowsHide: true });
  let text = '';
  const take = (d) => { text = (text + d).slice(-20_000); };
  child.stdout.on('data', take);
  child.stderr.on('data', take);
  let gone = false;
  child.on('exit', () => { gone = true; });
  child.on('error', () => { gone = true; });
  const stop = async () => {
    if (gone) return;
    try { child.kill('SIGTERM'); } catch { /* gone */ }
    for (let i = 0; i < 20 && !gone; i++) await new Promise((r) => setTimeout(r, 100));
    if (!gone) try { child.kill('SIGKILL'); } catch { /* gone */ }
  };
  let seen = tunnelState(text);
  for (let waited = 0; waited < waitMs && !gone; waited += 100) {
    seen = tunnelState(text);
    if (seen.url && seen.registered) return { ok: true, url: seen.url, stop };
    await new Promise((r) => setTimeout(r, 100));
  }
  seen = tunnelState(text);
  if (seen.url && seen.registered) return { ok: true, url: seen.url, stop };
  await stop();
  const why = seen.errors.length ? seen.errors.join(' ') : text.trim().split('\n').slice(-1).join('');
  return { ok: false, error: `${seen.url ? 'cloudflared got an address but could not connect to Cloudflare' : 'cloudflared gave no address'}${why ? `: ${why}` : ''}` };
}

const tunnels = {
  available: () => !!findBin(),
  install: () => install(),
  start: (port) => startQuickTunnel(port),
};

/** The steps of his own domain, as address.mjs reads them. */
export const fixedSide = {
  hostname: () => { const st = readFixed(); return st && st.mode ? st.hostname || null : null; },
  mode: () => (readFixed() || {}).mode || null,
  on: () => previewsWanted(),
  hostFor: fixedPreviewHost,
  name: (who) => customSteps['preview-name'](who),
  setup: () => customSteps['previews-on']({}),
  check: () => customSteps['previews-check']({}),
  restart: () => { restartCustom().catch(() => {}); },
};

/** o: { fixed, tunnels, computer (for tests) }; proxy: the proxy feature; runner: a function that gives the runner (when it exists). */
export function previewAddressFeature(ctx, o = {}, { proxy, runner }) {
  const computer = o.computer || hostName().split('.')[0];
  const addresses = makeAddresses({ proxy, fixed: o.fixed || fixedSide, tunnels: o.tunnels || tunnels, computer });
  let off = () => {};
  return {
    name: 'preview-address',
    addresses,
    start() {
      const r = runner();
      if (r && r.onEnd) off = r.onEnd((v) => void addresses.end(v.id).catch(() => {})); // Stop, archive, a program that ended: its address ends too
    },
    async close() {
      off();
      await addresses.close();
    },
  };
}
