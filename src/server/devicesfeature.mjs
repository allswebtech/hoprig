// The phones (the Hoprig app) signed in to this dashboard, behind the login: the list, a sign-out of one phone, a new
// name, and a phone's own sign-out. The sign-in itself is public and is answered in server.mjs beside the login.
//
//   GET  /api/devices                   the phones: { devices: [{ id, name, platform, created, lastUsed, current }] }
//   POST /api/devices/<id>/revoke       sign one phone out: { revoked: <the phone> }
//   POST /api/devices/<id>/rename       { name } → { device }
//   POST /api/devices/self/signout      from the app: its own key ends; a browser has none (409 not-a-device)
//
// A phone is the owner, so a signed-in phone or browser may press each. Never a computer's token (the machines gate
// refuses /api/devices) and never Tia: signing a phone in or out is the person's own press (her door, acts.json).
import { recordHubActivity } from '../machines/tokenaudit.mjs';

export function devicesFeature(ctx) {
  const { HttpError } = ctx;
  const idOf = (id) => {
    const found = ctx.devices.list(ctx.deviceTag()).find((d) => d.id === id);
    if (!found) throw new HttpError(404, 'no such phone');
    return found;
  };
  return {
    name: 'devices',
    routes: [
      ['GET', /^\/api\/devices$/, async (req) => {
        const me = ctx.deviceOf(req);
        return { devices: ctx.devices.list(ctx.deviceTag()).map((d) => ({ ...d, current: !!me && me.id === d.id })) };
      }],
      ['POST', /^\/api\/devices\/self\/signout$/, async (req) => {
        const me = ctx.deviceOf(req);
        if (!me) throw Object.assign(new HttpError(409, 'only the app signs itself out; a browser signs out on its own page'), { details: { code: 'not-a-device' } });
        ctx.devices.revoke(me.id);
        recordHubActivity(`${me.name} signed out`);
        return { ok: true };
      }],
      ['POST', /^\/api\/devices\/([0-9a-f]{12})\/revoke$/, async (req, m) => {
        const d = idOf(m[1]);
        ctx.devices.revoke(d.id);
        recordHubActivity(`${d.name} was signed out`);
        return { revoked: d };
      }],
      ['POST', /^\/api\/devices\/([0-9a-f]{12})\/rename$/, async (req, m) => {
        const b = await ctx.readJson(req);
        const d = idOf(m[1]);
        if (typeof b.name !== 'string' || !b.name.trim()) throw new HttpError(400, 'give the phone a name');
        return { device: ctx.devices.rename(d.id, b.name) };
      }],
    ],
  };
}
