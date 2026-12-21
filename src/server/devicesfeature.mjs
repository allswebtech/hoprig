// The phones (the Hoprig app) signed in to this dashboard, behind the login: the list, a sign-out of one phone, a new
// name, and a phone's own sign-out. The sign-in itself is public and is answered in server.mjs beside the login.
//
//   GET  /api/devices                   the phones: { devices: [{ id, name, platform, created, lastUsed, current }] }; a
//                                       browser signed in by a code is one (platform "browser"), its Sign out ends its cookie
//   POST /api/devices/<id>/revoke       sign one phone out: { revoked: <the phone> }
//   POST /api/devices/<id>/rename       { name } → { device }
//   POST /api/devices/self/signout      from the app: its own key ends; a browser has none (409 not-a-device)
//   POST /api/devices/self/push         from the app: { url, format?, events? } its push address (notify.mjs
//                                       cleanPhonePush), or { url: null } for none → { push: { format, events } | null }
//   POST /api/devices/self/push/test    from the app: one test push to this phone's own address → { sent }, or 502
//
// A phone is the owner, so a signed-in phone or browser may press each. Never a computer's token (the machines gate
// refuses /api/devices) and never Tia: signing a phone in or out is the person's own press (her door, acts.json).
import { recordHubActivity } from '../machines/tokenaudit.mjs';
import { cleanPhonePush, sendNotification } from './notify.mjs';

/** What the app reads back of its push address: never the address itself (it has it). */
const pushView = (p) => (p ? { format: p.format, events: p.events } : null);

export function devicesFeature(ctx) {
  const { HttpError } = ctx;
  // A browser signed in by a one-time code (the QR's address) is a phone too: listed beside the app's, platform "browser".
  const linked = () => (ctx.sessions ? ctx.sessions.named(ctx.deviceTag()).map((s) => ({ ...s, platform: 'browser' })) : []);
  const all = () => [...ctx.devices.list(ctx.deviceTag()), ...linked()].sort((a, b) => b.created - a.created);
  const idOf = (id) => {
    const found = all().find((d) => d.id === id);
    if (!found) throw new HttpError(404, 'no such phone');
    return found;
  };
  return {
    name: 'devices',
    routes: [
      ['GET', /^\/api\/devices$/, async (req) => {
        const me = ctx.deviceOf(req);
        const mine = me ? me.id : ctx.linkedOf ? ctx.linkedOf(req) : null;
        return { devices: all().map((d) => ({ ...d, current: !!mine && mine === d.id })) };
      }],
      ['POST', /^\/api\/devices\/self\/signout$/, async (req) => {
        const me = ctx.deviceOf(req);
        if (!me) throw Object.assign(new HttpError(409, 'only the app signs itself out; a browser signs out on its own page'), { details: { code: 'not-a-device' } });
        ctx.devices.revoke(me.id);
        recordHubActivity(`${me.name} signed out`);
        return { ok: true };
      }],
      ['POST', /^\/api\/devices\/self\/push$/, async (req) => {
        const me = ctx.deviceOf(req);
        if (!me) throw Object.assign(new HttpError(409, 'only the app gives a push address of its own; a browser uses Settings → Notifications'), { details: { code: 'not-a-device' } });
        let push;
        try {
          push = cleanPhonePush(await ctx.readJson(req));
        } catch (e) {
          if (e.status) throw e;
          throw new HttpError(400, e.message);
        }
        ctx.devices.setPush(me.id, push);
        return { push: pushView(push) };
      }],
      ['POST', /^\/api\/devices\/self\/push\/test$/, async (req) => {
        await ctx.readJson(req);
        const me = ctx.deviceOf(req);
        if (!me) throw Object.assign(new HttpError(409, 'only the app tests its own push address'), { details: { code: 'not-a-device' } });
        const mine = ctx.phones().filter((p) => p.id === me.id);
        if (!mine.length) throw Object.assign(new HttpError(409, 'this phone gave no push address yet'), { details: { code: 'no-push' } });
        const r = await sendNotification(null, { force: true, status: 'waiting', session: 'test', title: 'Test notification', message: 'Notifications from your sessions will look like this.' }, { fetchImpl: ctx.notifyFetch, phones: mine });
        if (!r.sent) throw new HttpError(502, `not delivered: ${r.error}`);
        return { sent: true };
      }],
      ['POST', /^\/api\/devices\/([0-9a-f]{12})\/revoke$/, async (req, m) => {
        const d = idOf(m[1]);
        if (d.platform === 'browser') ctx.sessions.destroyId(d.id); // that browser's cookie ends
        else ctx.devices.revoke(d.id);
        recordHubActivity(`${d.name} was signed out`);
        return { revoked: d };
      }],
      ['POST', /^\/api\/devices\/([0-9a-f]{12})\/rename$/, async (req, m) => {
        const b = await ctx.readJson(req);
        const d = idOf(m[1]);
        if (typeof b.name !== 'string' || !b.name.trim()) throw new HttpError(400, 'give the phone a name');
        if (d.platform === 'browser') throw new HttpError(409, 'a browser keeps the name of its kind');
        return { device: ctx.devices.rename(d.id, b.name) };
      }],
    ],
  };
}
