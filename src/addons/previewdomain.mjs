// Previews on the owner's own domain (docs/PREVIEW.md): the pure parts. The steps that talk to cloudflared are in
// fixedlink.mjs (they share its files and its state).
//
// What is made, once: ONE wildcard rule in the Custom address's tunnel, "*.<zone>" -> the private preview proxy, after
// every exact name and before the closing 404. What is made per project: ONE exact name, "<project>-<computer>-
// preview.<zone>", with one DNS record (`tunnel route dns`), never a wildcard record. The rule does not change when a
// name is added, so the tunnel is not restarted and the dashboard does not blink.
import { loadConfig } from '../config.mjs';

/** The proxy's port (a setting of the private proxy, lane 2 of the design): config preview.port (the very setting the proxy listens on), else this default. */
export const DEFAULT_PROXY_PORT = 7435;
export const previewPort = () => Number(loadConfig().preview?.port) || DEFAULT_PROXY_PORT;

// A second level that is part of the public suffix: "example.co.uk" is itself a zone, "pc.example.co.uk" is under it.
const SECOND_LEVEL = new Set(['co', 'com', 'org', 'net', 'gov', 'edu', 'ac', 'or', 'ne', 'go']);

/** The zone: the dashboard's name without its first label ("pc.example.com" gives "example.com"). */
export function zoneOf(host) {
  const l = String(host).toLowerCase().split('.');
  if (l.length <= 2) return l.join('.');
  if (l.length === 3 && l[2].length === 2 && SECOND_LEVEL.has(l[1])) return l.join('.');
  return l.slice(1).join('.');
}

const slug = (s, fallback) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || fallback;

/**
 * The name of a preview, one label: "<project>-<computer>-preview" (letters, digits and "-", lower case, at most 63).
 * `n`: 1 is the plain name, 2 and up add "-2", "-3" (a name that was taken). The project part is cut, never the end.
 */
export function previewLabel({ project, computer }, n = 1) {
  const c = slug(computer, 'pc').slice(0, 30).replace(/-+$/, '') || 'pc';
  const tail = `-${c}-preview${n > 1 ? `-${n}` : ''}`;
  const p = slug(project, 'project').slice(0, 63 - tail.length).replace(/-+$/, '') || 'project';
  return `${p}${tail}`;
}

/** The names tried in order when one is taken: the plain one, then -2, then -3. */
export const LABEL_TRIES = 3;
export const previewLabels = (who) => Array.from({ length: LABEL_TRIES }, (_, i) => previewLabel(who, i + 1));

/** What the card says for a tunnel made with a token: its names are set in the Cloudflare dashboard. */
export const tokenWords = (zone, port) => `Your address was made in the Cloudflare dashboard. There, add one public hostname: *.${zone} → http://127.0.0.1:${port}. Then press Check.`;
export const RECONNECT_WORDS = 'Your dashboard reconnects in a few seconds.';
