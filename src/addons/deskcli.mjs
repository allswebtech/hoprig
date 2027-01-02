// `hoprig desk`: Desk (docs/DESK.md) from a terminal, for a computer with no browser near.
//
//   hoprig desk                          on or off, its address, each number's state, how many chats wait
//   hoprig desk on | off                 the add-on's Turn on (its libraries the first time) and Turn off (src/addons/desk.mjs)
//   hoprig desk link [--phone <number>]  link a WhatsApp number: its QR code here, or an 8-character code to type on the phone
//   hoprig desk unlink <number>          log a number out on WhatsApp and delete its keys
//   hoprig desk export [--contact <id>]  one JSON file of a contact, or of everything
//   hoprig desk api-check [off]          allow Connect the WhatsApp API on Desk's temporary address, for a check of your
//                                        own; it ends by itself when that address changes (Desk's memory only)
// `hoprig desk serve` is what the add-on runs (Desk's own process, src/desk/cli.mjs): not in the list.
//
// Each refuses inside a coding tool's shell (CODING_TOOL_VARS): what a session types must not turn Desk on or read a
// customer's chats. link, unlink, export and api-check ask Desk over its local socket (src/desk/localapi.mjs TO_DESK:
// POST /local/link, /local/unlink, /local/export, /local/api-check); a route missing from that table says so and points
// to Desk's page. api-check is on no page: the Custom public link stays the way for real use, for everyone.
import fs from 'node:fs';
import path from 'node:path';
import { CODING_TOOL_VARS } from './gatewaycli.mjs';
import { desk as theDesk, deskSettings } from './desk.mjs';
import { NUMBER_ID, deskDataDir, deskSocket } from '../desk/paths.mjs';
import { TO_DESK, callDesk, readLocalKey } from '../desk/localapi.mjs';

export const USAGE = `usage: hoprig desk                    Inbox (your WhatsApp numbers): on or off, its address, each number, what waits
       hoprig desk on | off           turn Inbox on (it installs its libraries the first time) or off (its chats stay)
       hoprig desk link [--phone <number>]
                                      link a WhatsApp number: a QR code to scan here, or with --phone (the number
                                      with its country code) an 8-character code to type on the phone
       hoprig desk unlink <number>    log that number out on WhatsApp and delete its keys
       hoprig desk export [--contact <id>]
                                      one JSON file of everything in Inbox, or of one contact
       hoprig desk api-check [off]    for a check only: allow Connect the WhatsApp API on Inbox's temporary
                                      address until that address changes (real use needs the Custom public link)`;

const LINK_WAIT_MS = 3 * 60_000;
const PHONE = /^\+?[0-9]{8,15}$/;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const NOT_HERE = (what) => `${what} is not in this build of Inbox's local routes yet: use Inbox's page (hoprig desk on, then Open Inbox in the dashboard).`;

/**
 * `o` (tests): desk (the add-on), call (callDesk), routes (TO_DESK), env, out, err, cwd, now, qr (text → lines),
 * waitMs, pollMs. → the exit code.
 */
export async function main(args = [], o = {}) {
  const desk = o.desk || theDesk;
  const call = o.call || callDesk;
  const routes = o.routes || TO_DESK;
  const env = o.env || process.env;
  const out = o.out || ((t) => console.log(t));
  const err = o.err || ((t) => console.error(t));
  const [sub, ...rest] = args;
  const tool = CODING_TOOL_VARS.find((k) => env[k]);
  if (tool) {
    err(`hoprig desk is yours to run, in a terminal of your own: not from inside a coding tool's session (${tool} is set).`);
    return 2;
  }
  const local = (route, body) => {
    if (!Object.hasOwn(routes, route)) return Promise.reject(Object.assign(new Error(NOT_HERE(route)), { missing: true }));
    const key = readLocalKey();
    if (!key) return Promise.reject(new Error('Inbox is off: turn it on first (hoprig desk on).'));
    return call(route, body, { key, socket: deskSocket() });
  };
  const fails = (e) => {
    err(e && e.missing ? e.message : `Inbox did not answer: ${(e && e.message) || 'no reason given'}. Is it on? hoprig desk`);
    return 1;
  };

  if (sub === undefined || sub === 'status') {
    if (rest.length) return usage(err);
    const st = deskSettings();
    if (!st.on) {
      out('Inbox is off. Turn it on: hoprig desk on');
      return 0;
    }
    const s = await desk.look();
    if (!s) {
      out('Inbox is on but does not answer. Start it again: hoprig desk on');
      return 1;
    }
    const a = desk.address();
    out(a.url ? `Inbox is on: ${a.url}` : 'Inbox is on, on this computer only: set up the public link to open it from elsewhere.');
    for (const n of s.numbers) out(`  ${n.label} (${n.kind === 'qr' ? 'QR' : 'API'}, ${n.id}): ${n.state}${n.phone ? `, +${n.phone}` : ''}`);
    if (!s.numbers.length) out('  No WhatsApp number yet: hoprig desk link');
    out(`${s.waiting} chat${s.waiting === 1 ? '' : 's'} wait${s.waiting === 1 ? 's' : ''}, ${s.rulesToApprove} rule${s.rulesToApprove === 1 ? '' : 's'} to approve.`);
    return 0;
  }

  if (sub === 'on' || sub === 'off') {
    if (rest.length) return usage(err);
    const say = (l) => out(`  ${l}`);
    if (sub === 'off') {
      const r = await desk.stop({ onLine: say });
      if (!r.ok) return err(r.error), 1;
      out(r.said);
      return 0;
    }
    if (!(await desk.status()).installed) {
      out('Installing Inbox\'s libraries from its exact lock…');
      const i = await desk.install({ onLine: say });
      if (!i.ok) return err(i.error || 'Inbox\'s libraries were not installed.'), 1;
    }
    const r = await desk.start({ onLine: say });
    if (!r.ok) return err(r.error), 1;
    out(r.said);
    return 0;
  }

  if (sub === 'link') {
    let phone = null;
    if (rest.length === 2 && rest[0] === '--phone' && PHONE.test(rest[1])) phone = rest[1].replace(/^\+/, '');
    else if (rest.length) return usage(err);
    let r;
    try {
      r = await local('POST /local/link', phone ? { phone } : {});
    } catch (e) {
      return fails(e);
    }
    const qrLines = o.qr || (async (text) => (await import('../setup/qr.mjs')).qrText(text));
    const waitMs = o.waitMs ?? LINK_WAIT_MS;
    const pollMs = o.pollMs ?? 2000;
    let shown = null;
    for (let t = 0; ; t += pollMs) {
      if (r.state === 'open') {
        out(`Linked: ${r.number}. Inbox brings the earlier chats in batches; hoprig desk shows how far.`);
        return 0;
      }
      if (r.state === 'ended') {
        err('WhatsApp ended the link. Try again: hoprig desk link');
        return 1;
      }
      const now = r.code || r.qr || null;
      if (now && now !== shown) {
        shown = now;
        if (r.code) out(`On the phone: WhatsApp, Linked devices, Link a device, Link with phone number instead. Type: ${r.code}`);
        else {
          out('On the phone: WhatsApp, Linked devices, Link a device, then scan:');
          out(await qrLines(r.qr));
        }
      }
      if (t >= waitMs) {
        err('No link within 3 minutes. Try again: hoprig desk link');
        return 1;
      }
      await sleep(pollMs);
      try {
        r = await local('POST /local/link', { number: r.number });
      } catch (e) {
        return fails(e);
      }
    }
  }

  if (sub === 'unlink') {
    if (rest.length !== 1 || !NUMBER_ID.test(rest[0])) return usage(err);
    try {
      const r = await local('POST /local/unlink', { number: rest[0] });
      if (r.state !== 'unlinked') return err(`Inbox has no number ${rest[0]}: hoprig desk lists them.`), 1;
    } catch (e) {
      return fails(e);
    }
    out(`Unlinked ${rest[0]}: it is logged out on WhatsApp and its keys are deleted.`);
    return 0;
  }

  if (sub === 'export') {
    let contact = null;
    if (rest.length === 2 && rest[0] === '--contact' && /^[A-Za-z0-9_-]{1,64}$/.test(rest[1])) contact = rest[1];
    else if (rest.length) return usage(err);
    let r;
    try {
      r = await local('POST /local/export', contact ? { contact } : {});
    } catch (e) {
      if (contact && e && e.status === 404) return err(`Inbox has no contact ${contact}.`), 1;
      return fails(e);
    }
    // Desk names a file of its own data folder; anything else is not taken (nor deleted).
    if (!r || typeof r.file !== 'string' || !path.resolve(r.file).startsWith(path.resolve(deskDataDir()) + path.sep)) return err('Inbox gave no export file of its own.'), 1;
    const day = new Date(o.now ? o.now() : Date.now()).toISOString().slice(0, 10);
    const to = path.join(o.cwd || process.cwd(), `desk-export-${contact || 'all'}-${day}.json`);
    try {
      fs.copyFileSync(r.file, to, fs.constants.COPYFILE_EXCL);
      fs.chmodSync(to, 0o600);
    } catch (e) {
      return err(e.code === 'EEXIST' ? `${to} is there already: move it away first.` : `The export could not be written: ${e.message}`), 1;
    } finally {
      fs.rmSync(r.file, { force: true });
    }
    out(`Wrote ${to} (${r.bytes} bytes). It holds your customers' chats: keep it to yourself.`);
    return 0;
  }

  if (sub === 'api-check') {
    if (rest.length > 1 || (rest.length === 1 && rest[0] !== 'off')) return usage(err);
    const on = rest.length === 0;
    let r;
    try {
      r = await local('POST /local/api-check', { on });
    } catch (e) {
      return fails(e);
    }
    if (r.state === 'off') {
      out('Connect the WhatsApp API needs the Custom public link again.');
      return 0;
    }
    if (r.state === 'custom') {
      out('Inbox has the Custom public link: Connect the WhatsApp API needs nothing more.');
      return 0;
    }
    if (r.state === 'none') {
      err('Inbox has no temporary address now: turn the public link on (Temporary) first.');
      return 1;
    }
    out(`For a check only: Connect the WhatsApp API is allowed on Inbox's temporary address ${r.url}.`);
    out('Meta\'s messages stop when that address changes. Real use needs the Custom public link: Settings, Public link.');
    out('Once the Custom public link is set, paste the number\'s new callback address into Meta again (Inbox, Settings, Numbers, Callback address).');
    out('It ends by itself when Inbox starts again or the address changes; hoprig desk api-check off ends it now.');
    return 0;
  }

  return usage(err);
}

function usage(err) {
  err(USAGE);
  return 2;
}
