// Desk's Settings page (the owner's) with Link WhatsApp and the API's connect, loaded when it is opened (desk.js route).
import { api, callUrl, closeSheet, coarse, dayWord, fill, go, h, icon, hooked, S, sheet, timeWord, toast, val, WORDS } from '../desk.js';
import { drawQr } from './qr.js';

export { qrMatrix } from './qr.js';

// ---------- Settings (the owner's) ----------
export async function paintSettings() {
  const pane = S.panes.pagePane;
  delete S.panes.listPane.dataset.built;
  const [{ numbers }, { settings }, { people }] = await Promise.all([api('numbers'), api('settings'), api('people')]);
  S.numbers = numbers;
  S.people = people;
  const fold = (title, open, ...kids) => h('details.fold.panel', { open }, h('summary.fold-head', title), h('div.fold-body', ...kids));
  fill(pane,
    h('header.top', h('a.btn.icon.back', { href: '#/', 'aria-label': WORDS.app, title: WORDS.app }, icon('back')), h('h1.top-title', WORDS.settings)),
    h('div.page-body',
      fold(WORDS.numbers, true, numbers.map((n) => numberRow(n, settings)),
        h('div.acts', h('button.btn.primary', { type: 'button', onclick: linkSheet }, WORDS.linkWhatsApp),
          h('details.fold.inner', h('summary.fold-head.small', WORDS.more), h('button.menu-item', { type: 'button', onclick: apiSheet }, WORDS.connectApi)),
          hooked('accounts'))),
      fold(WORDS.people, false, people.filter((p) => p.role !== 'owner').map(personRow)),
      fold(WORDS.business, false, businessForm(settings)),
      fold(WORDS.hours, false, hoursForm(settings)),
      fold(WORDS.more, false, moreForm(settings))));
}
const STATE_WORDS = { new: 'Not linked yet', linking: 'Linking', open: 'Linked', retrying: 'Connecting again', ended: 'Ended', relink: 'Link WhatsApp again', token: 'Needs a new token' };
function numberRow(n, settings) {
  const channel = S.channels.find((c) => c.kind === n.kind);
  return h('div.num-row',
    h('div.num-head', h('span.row-name', n.label), h('span.tag', channel?.tag ?? n.kind.toUpperCase()), h(`span.st.st-${n.state === 'open' ? 'ok' : ['ended', 'relink', 'token'].includes(n.state) ? 'bad' : 'wait'}`, STATE_WORDS[n.state])),
    n.phone ? h('div.muted', `+${n.phone}`) : null,
    n.kind === 'api' && n.sentThisMonth != null ? h('div.muted', WORDS.freeLine(n.sentThisMonth)) : null,
    n.kind === 'api' && n.tokenEnds ? h('div.muted', `Token ends ${dayWord(n.tokenEnds)}`) : null,
    n.kind === 'api' && n.temporary ? h('p.sheet-text.warn-box', WORDS.onTemporary) : null,
    n.kind === 'api' && n.customGone ? h('p.sheet-text.warn-box', WORDS.customGone) : null,
    h('div.num-acts',
      h('select.field.small-field', { 'aria-label': `${n.label}: who sees it`, onchange: async (e) => (await api('number-edit', { params: { number: n.id }, body: { seenBy: e.target.value } }), toast(WORDS.saved)) },
        Object.entries(WORDS.seenBy).map(([k, w]) => h('option', { value: k, selected: n.seenBy === k }, w))),
      settings.routing === 'per-number' ? h('select.field.small-field', { 'aria-label': `${n.label}: ${WORDS.routing}`, onchange: async (e) => (await api('number-edit', { params: { number: n.id }, body: { routeTo: e.target.value || null } }), toast(WORDS.saved)) },
        h('option', { value: '' }, WORDS.nobody), (S.people || []).filter((p) => p.inDesk).map((p) => h('option', { value: p.id, selected: n.routeTo === p.id }, p.name))) : null,
      n.kind === 'api' && n.state === 'token' ? h('button.btn.small', { type: 'button', onclick: () => tokenSheet(n) }, WORDS.newToken) : null,
      n.kind === 'api' ? h('button.btn.small', { type: 'button', onclick: async () => {
        const hook = await api('number-hook', { params: { number: n.id } });
        sheet(n.label, hookBox(hook.callback, hook.verifyToken));
      } }, 'Callback address') : null,
      n.kind === 'qr' && (n.state === 'relink' || n.state === 'new') ? h('button.btn.small', { type: 'button', onclick: () => linkSheet(n) }, WORDS.linkWhatsApp) : null,
      h('button.btn.small.ghost.danger-text', { type: 'button', onclick: () => sheet(`${WORDS.unlink} ${n.label}`, h('p.sheet-text', n.kind === 'qr' || n.kind === 'api' ? WORDS.unlinkSure : WORDS.removeSure), h('button.btn.danger', { type: 'button', onclick: async () => {
        await api('number-unlink', { params: { number: n.id }, body: {} });
        closeSheet();
        await paintSettings();
      } }, WORDS.unlink)) }, WORDS.unlink)));
}
/** Needs a new token: a new access token for the same API number, so Meta's callback and the chats stay. */
function tokenSheet(n) {
  const token = h('input.field', { name: 'token', type: 'password', autocomplete: 'off', 'aria-label': 'Access token' });
  const form = h('form.stack', { onsubmit: async () => {
    await api('number-token', { params: { number: n.id }, body: { token: val(token).trim() } });
    closeSheet();
    toast(WORDS.saved);
    await paintSettings();
  } }, h('p.sheet-text', WORDS.newTokenHint), h('label.field-row', h('span.field-label', 'Access token'), token),
  h('button.btn.primary', { type: 'submit' }, WORDS.newToken));
  sheet(`${WORDS.newToken}: ${n.label}`, form);
}
function hookBox(callback, verify) {
  const copy = (v) => h('button.btn.small', { type: 'button', onclick: () => navigator.clipboard?.writeText(v).then(() => toast('Copied.')) }, 'Copy');
  return h('div.stack', h('p.sheet-text', WORDS.apiPaste),
    h('label.field-row', h('span.field-label', 'Callback URL'), h('div.copy-row', h('input.field', { type: 'text', readOnly: true, value: callback }), copy(callback))),
    h('label.field-row', h('span.field-label', 'Verify token'), h('div.copy-row', h('input.field', { type: 'text', readOnly: true, value: verify }), copy(verify))));
}

/** Link WhatsApp: the card that says what the QR way means, then the code on a phone or the QR on a wide screen. */
export function linkSheet(existing = null) {
  const byCode = { on: coarse() };
  const label = h('input.field', { type: 'text', maxLength: 60, value: existing?.label || 'WhatsApp', 'aria-label': 'Name of this number' });
  const phone = h('input.field', { type: 'tel', inputMode: 'numeric', autocomplete: 'tel', placeholder: '91 98765 43210', value: existing?.phone || '', 'aria-label': 'Phone number with the country code' });
  const box = h('div.stack');
  const paint = () => fill(box,
    h('p.sheet-text.warn-box', WORDS.qrCard),
    existing?.phone ? h('p.sheet-text', WORDS.relinkOwn(existing.phone)) : null,
    h('label.field-row', h('span.field-label', 'Name of this number'), label),
    byCode.on ? h('label.field-row', h('span.field-label', 'Phone number with the country code'), phone) : null,
    h('button.btn.primary', { type: 'button', onclick: start }, byCode.on ? 'Get the code' : 'Show the QR'),
    h('button.linkish', { type: 'button', onclick: () => ((byCode.on = !byCode.on), paint()) }, byCode.on ? WORDS.byQr : WORDS.byPhone));
  async function start() {
    const digits = val(phone).replace(/\D/g, '');
    if (byCode.on && !/^[1-9][0-9]{5,14}$/.test(digits)) return toast('Type the number with its country code, digits only.');
    // Link again: the same number (its phone comes back to it); a new one would be refused as the phone of another.
    const { number } = await api('number-link', { body: { label: val(label).trim() || 'WhatsApp', ...(byCode.on ? { phone: digits } : {}), ...(existing?.id ? { number: existing.id } : {}) } });
    S.linking = { number, box, state: 'connecting', phone: existing?.phone || null };
    fill(box, h('p.muted', 'Connecting…'));
    if (S.pendingLinking && S.pendingLinking.number === number) showLinking(S.pendingLinking);
  }
  paint();
  sheet(WORDS.linkWhatsApp, box);
}
/** A Linking record from the live socket: the QR to scan, the code to type, or the end. */
export function showLinking(l) {
  S.pendingLinking = l;
  if (!S.linking || S.linking.number !== l.number) return;
  const box = S.linking.box;
  if (l.state === 'qr' && l.qr) {
    const canvas = h('canvas.qr', { role: 'img', 'aria-label': 'QR code to scan with WhatsApp' });
    drawQr(canvas, l.qr);
    fill(box, h('p.sheet-text', WORDS.qrHint), canvas);
  } else if (l.state === 'code' && l.code) {
    fill(box, h('p.sheet-text', WORDS.codeHint), h('div.pair-code', { 'aria-label': `Code ${l.code.split('').join(' ')}` }, l.code.length === 8 ? `${l.code.slice(0, 4)}-${l.code.slice(4)}` : l.code));
  } else if (l.state === 'open') {
    fill(box, h('p.sheet-text.ok-text', WORDS.linked), h('button.btn.primary', { type: 'button', onclick: () => (closeSheet(), paintSettings()) }, WORDS.close));
    S.linking = null;
  } else if (l.state === 'ended') {
    fill(box, h('p.sheet-text', S.linking.phone ? WORDS.relinkEnded(S.linking.phone) : WORDS.linkEnded));
    S.linking = null;
  } else fill(box, h('p.muted', l.state === 'retrying' ? 'Connecting again…' : 'Connecting…'));
}
function apiSheet() {
  const f = (name, label, type = 'text') => h('label.field-row', h('span.field-label', label), h('input.field', { name, type, autocomplete: 'off', 'aria-label': label }));
  const box = h('div.stack');
  const form = h('form.stack', { onsubmit: async () => {
    const v = (n) => val(form.querySelector(`input[name=${n}]`)).trim();
    const out = await api('number-api', { body: { label: v('label') || 'WhatsApp API', phoneNumberId: v('phoneNumberId'), token: v('token'), appSecret: v('appSecret') } });
    fill(box, out.number.temporary ? h('p.sheet-text.warn-box', WORDS.onTemporary) : null, hookBox(out.callback, out.verifyToken));
  } }, f('label', 'Name of this number'), f('phoneNumberId', 'Phone number ID'), f('token', 'Access token', 'password'), f('appSecret', 'App secret', 'password'),
  h('button.btn.primary', { type: 'submit' }, WORDS.connectApi));
  fill(box, h('ul.ways', WORDS.ways.map((w) => h('li', w))), form);
  sheet(WORDS.connectApi, box);
}
function personRow(p) {
  return h('div.num-row',
    h('div.num-head', h('span.row-name', p.name), p.inDesk ? h('span.tag', 'In Inbox') : null, h('span.muted', p.linked ? 'Telegram linked' : 'Telegram not linked')),
    h('div.num-acts',
      p.inDesk
        ? [h('button.btn.small', { type: 'button', onclick: async () => {
          const out = await api('person-link', { params: { person: p.id }, body: {} });
          if (out.sent) toast(WORDS.linkSent);
          else sheet(WORDS.sendLink, h('p.sheet-text', WORDS.copyLink), h('input.field', { type: 'text', readOnly: true, value: out.link || '' }));
        } }, WORDS.sendLink),
        h('button.btn.small', { type: 'button', onclick: () => devicesSheet(p) }, `${WORDS.devices} (${p.devices})`),
        h('button.btn.small.ghost', { type: 'button', onclick: async () => (await api('person-remove', { params: { person: p.id }, body: {} }), paintSettings()) }, WORDS.remove)]
        : h('button.btn.small', { type: 'button', onclick: async () => (await api('person-add', { params: { person: p.id }, body: {} }), paintSettings()) }, WORDS.addToDesk)));
}
async function devicesSheet(p) {
  const { devices } = await api('devices', { params: { person: p.id } });
  sheet(`${WORDS.devices}: ${p.name}`, devices.length ? h('div.menu', devices.map((d) => h('div.num-row', h('div.num-head', h('span.row-name', d.label || 'Device'), h('span.muted', timeWord(d.lastUsed))),
    h('button.btn.small', { type: 'button', onclick: async () => (await api('device-end', { params: { device: d.id }, body: {} }), closeSheet(), paintSettings()) }, WORDS.endDevice)))) : h('p.muted', 'No device is signed in.'));
}
const saveSettings = (settings, patch) => api('settings-save', { body: { ...settings, ...patch } }).then(({ settings: s }) => (Object.assign(settings, s), toast(WORDS.saved)));
function businessForm(settings) {
  const t = h('textarea.field', { rows: 5, maxLength: 8000, value: settings.business, 'aria-label': WORDS.business, placeholder: 'Hours, address, prices you want said' });
  return h('form.stack', { onsubmit: () => saveSettings(settings, { business: t.value }) }, h('p.muted', 'Tia may use this text in her drafts.'), t, h('button.btn', { type: 'submit' }, WORDS.save));
}
// This browser's time zone ("Asia/Kolkata"): the default of Opening hours, not a time shown.
const browserZone = () => new Intl.DateTimeFormat().resolvedOptions().timeZone;
function hoursForm(settings) {
  const zone = h('input.field', { type: 'text', maxLength: 64, value: settings.hours.zone || browserZone(), 'aria-label': 'Time zone' });
  const rows = WORDS.days.map((name, day) => {
    const d = settings.hours.days.find((x) => x.day === day);
    return { day, name, from: h('input.field', { type: 'time', value: d?.from || '', 'aria-label': `${name} from` }), to: h('input.field', { type: 'time', value: d?.to || '', 'aria-label': `${name} to` }) };
  });
  return h('form.stack', { onsubmit: () => saveSettings(settings, { hours: { zone: val(zone).trim(), days: rows.filter((r) => val(r.from) && val(r.to)).map((r) => ({ day: r.day, from: val(r.from), to: val(r.to) })) } }) },
    h('label.field-row', h('span.field-label', 'Time zone'), zone),
    rows.map((r) => h('div.day-row', h('span.day-name', r.name), r.from, h('span.muted', 'to'), r.to)),
    h('p.muted', 'A day left empty is closed.'), h('button.btn', { type: 'submit' }, WORDS.save));
}
function moreForm(settings) {
  const confirm = h('input.field', { type: 'text', 'aria-label': 'Name of this computer' });
  return h('div.stack',
    h('label.toggle', h('input', { type: 'checkbox', checked: settings.tiaDrafts, onchange: (e) => saveSettings(settings, { tiaDrafts: !!e.target.checked }) }), h('span', WORDS.tiaDrafts)),
    h('label.field-row', h('span.field-label', WORDS.routing), h('select.field', { onchange: (e) => saveSettings(settings, { routing: e.target.value }).then(() => paintSettings()) },
      Object.entries(WORDS.routings).map(([k, w]) => h('option', { value: k, selected: settings.routing === k }, w)))),
    h('a.menu-item', { href: callUrl('export'), download: 'desk-export.json' }, WORDS.exportAll),
    h('details.fold.inner', h('summary.fold-head.small.danger-text', WORDS.deleteData),
      h('p.sheet-text', WORDS.deleteDataSure(null)), confirm,
      h('button.btn.danger', { type: 'button', onclick: async () => {
        await api('data-delete', { body: { computer: val(confirm).trim() } });
        toast('Deleted.');
        go('#/');
      } }, WORDS.deleteData)));
}
