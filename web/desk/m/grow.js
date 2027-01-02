// The growth tools (src/desk/features/grow.mjs): the Overview numbers, follow-ups with their quiet hours and the first
// message on a QR number, and the owner's template campaigns with their people (CSV import, segments). In a chat: the
// follow-up and the marketing consent.
import { addCalls, addHook, api, chatHash, closeSheet, fill, go, h, icon, isOwner, menuItem, openChat, S, sheet, toast, val, whenWords as when, WORDS } from '../desk.js';

export const TEXT = Object.freeze({
  follow: 'Follow up if no answer', consentOn: 'They agreed to marketing', consentOff: 'Take back marketing consent',
  hours: 'Hours without an answer', message: 'Message', set: 'Set follow-up', followSet: 'Follow-up set.', cancel: 'Cancel',
  followNote: 'It goes only if they have not written by then, never in quiet hours, and only inside the reply window.',
  waiting: (t) => `Follow-up ${t}`, proof: 'How and when did they agree?', agreed: 'Saved.',
  nothing: 'Nothing waits.', quiet: 'Quiet hours', quietOn: 'No follow-up or campaign message in quiet hours', from: 'From', to: 'To', zone: 'Time zone',
  standing: 'Follow up by itself', standingOn: 'Send this to every chat I answered and got nothing back from', standingNote: 'Saving approves exactly this text. It looks only at chats answered after you switch it on.',
  numbers: 'On these numbers', firstTitle: 'First message on a QR number', firstOn: 'Let a person start a chat on a QR number',
  firstWarn: 'WhatsApp may block a number that writes to people first. Only to someone who expects it, one at a time.', perDay: 'New people a day',
  newMessage: 'New message', phone: 'Phone with country code', number: 'From number', send: 'Send', left: (n) => `${n} new ${n === 1 ? 'person' : 'people'} left today`,
  save: 'Save', saved: 'Saved.',
  wrote: 'Wrote to you', answered: 'Answered', talking: 'Talking', won: 'Won', lost: 'Lost', waitingNow: 'Waiting for an answer', reply: 'Typical first reply', ai: 'Tia', sources: 'Where they wrote',
  people: 'People', import: 'Import a contact list (CSV)', importNote: 'Columns: phone (with country code), name, proof. A header row is not needed.', proofAll: 'How they agreed (for rows without proof)', importRun: 'Import',
  imported: (r) => `${r.added} added, ${r.known} known, ${r.skipped} left out, ${r.agreed} marked as agreed.`,
  segments: 'Segments', addSegment: 'Add segment', name: 'Name', stages: 'Stage (none: every stage)', label: 'Label', anyLabel: 'Any', wroteDays: 'Wrote in the last days (empty: any time)', remove: 'Delete', everyone: 'Everyone who agreed',
  campaigns: 'Campaigns', addCampaign: 'Add campaign', template: 'Approved template', segment: 'To', values: 'Values ({name|friend}: their name, else "friend")', value: (i) => `Value ${i}`,
  daily: 'Most messages a day', window: 'Send between', start: 'Start', pause: 'Pause', edit: 'Edit', test: 'Test send', testPhone: 'Your phone with country code', testSent: 'Test sent.',
  startSure: (n) => `${n} ${n === 1 ? 'person' : 'people'} agreed and will get it. Meta charges for each message.`, noApi: 'Campaigns need a WhatsApp API number: connect one in Settings.',
  states: { draft: 'Draft', running: 'Running', paused: 'Paused', done: 'Done' },
});

addCalls(
  {
    'grow-settings': ['GET', '/api/grow/settings'], 'grow-settings-save': ['POST', '/api/grow/settings'],
    'grow-followups': ['GET', '/api/grow/followups'], 'grow-follow': ['POST', '/api/grow/chats/:chat/followup'], 'grow-follow-cancel': ['POST', '/api/grow/followups/:followup/cancel'],
    'grow-consent': ['POST', '/api/grow/chats/:chat/consent'], 'grow-import': ['POST', '/api/grow/import'],
    'grow-segments': ['GET', '/api/grow/segments'], 'grow-segment-save': ['POST', '/api/grow/segments'], 'grow-segment-delete': ['POST', '/api/grow/segments/:segment/delete'],
    'grow-campaigns': ['GET', '/api/grow/campaigns'], 'grow-campaign-save': ['POST', '/api/grow/campaigns'], 'grow-campaign-start': ['POST', '/api/grow/campaigns/:campaign/start'],
    'grow-campaign-pause': ['POST', '/api/grow/campaigns/:campaign/pause'], 'grow-campaign-delete': ['POST', '/api/grow/campaigns/:campaign/delete'], 'grow-campaign-test': ['POST', '/api/grow/campaigns/:campaign/test'],
    'grow-first-state': ['GET', '/api/grow/first'], 'grow-first': ['POST', '/api/grow/first'], 'grow-overview': ['GET', '/api/grow/overview'],
  },
  {
    'grow-time': 'Give the times as hours and minutes, and a time zone such as Asia/Kolkata.',
    'grow-number': 'A number is out of its range.',
    'grow-standing': 'Write the text and pick a number.',
    'grow-stopped': 'They asked you to stop. Nothing goes to them.',
    'grow-proof': 'Write how they agreed.',
    'grow-template': 'This number has no approved template of that name.',
    'grow-nobody': 'Nobody who agreed is left to send to.',
    'grow-segment': 'The segment of this campaign is gone. Edit the campaign.',
    'grow-state': 'This campaign is not running.',
    'grow-changed': 'The campaign changed. Start it again.',
    'grow-phone': 'Type the phone with its country code.',
    'grow-first-off': 'First messages are off. The owner turns them on under Follow-ups.',
    'grow-first-time': 'First messages go between 09:00 and 21:00, outside quiet hours.',
    'grow-first-cap': 'No more new people today.',
    'grow-first-wait': 'Wait a moment between two new people.',
    'grow-first-known': 'You have a chat with this person already.',
    'window-later': 'The reply window closes before then. Pick fewer hours.',
    'too-many': 'There are too many of these already.',
  },
);

const grow = (chat) => chat?.extra?.grow || { followups: [], agreed: null, follow: false };
const field = (label, el) => h('label.field-row', h('span.field-label', label), el);
const input = (label, value = '', more = {}) => h('input.field', { type: 'text', 'aria-label': label, value: String(value ?? ''), autocomplete: 'off', ...more });
const number = (label, value, min, max) => input(label, value, { type: 'number', min: String(min), max: String(max), step: '1' });
const select = (label, options, value) => h('select.field', { 'aria-label': label }, options.map(([v, w]) => h('option', { value: v, selected: v === value }, w)));
const check = (words, on) => {
  const box = h('input', { type: 'checkbox', checked: !!on });
  return [box, h('label.check', box, h('span', words))];
};
const submit = (words) => h('button.btn.primary', { type: 'submit' }, words);
const panel = (title, open, ...kids) => h('details.fold.panel', { open }, h('summary.fold-head', title), h('div.fold-body', ...kids));
const digits = (v) => Math.round(Number(v)) || 0;

// ---------- in a chat ----------
const refresh = () => (S.chatId ? openChat(S.chatId) : null);

export function followSheet(chat) {
  const hours = number(TEXT.hours, 20, 1, 168);
  const text = h('textarea.field', { rows: 4, maxLength: 4000, 'aria-label': TEXT.message });
  sheet(TEXT.follow, h('p.sheet-text', TEXT.followNote),
    h('form.stack', { onsubmit: async () => {
      await api('grow-follow', { params: { chat: chat.id }, body: { hours: digits(val(hours)), text: val(text) } });
      closeSheet();
      toast(TEXT.followSet);
      await refresh();
    } }, field(TEXT.hours, hours), field(TEXT.message, text), submit(TEXT.set)));
}

export function consentSheet(chat) {
  const proof = input(TEXT.proof, '', { maxLength: 300 });
  const save = async (given) => {
    await api('grow-consent', { params: { chat: chat.id }, body: { given, ...(given ? { proof: val(proof) } : {}) } });
    closeSheet();
    toast(TEXT.agreed);
    await refresh();
  };
  if (grow(chat).agreed) return sheet(TEXT.consentOff, h('button.btn.danger', { type: 'button', onclick: () => save(false) }, TEXT.consentOff));
  return sheet(TEXT.consentOn, h('form.stack', { onsubmit: () => save(true) }, field(TEXT.proof, proof), submit(TEXT.save)));
}

function chatMenu(chat) {
  const g = grow(chat);
  return [
    chat.kind === 'direct' && g.follow ? menuItem(TEXT.follow, () => followSheet(chat)) : null,
    isOwner() && g.agreed !== null ? menuItem(g.agreed ? TEXT.consentOff : TEXT.consentOn, () => consentSheet(chat)) : null,
  ];
}
const cancel = async (id, after) => {
  await api('grow-follow-cancel', { params: { followup: id }, body: {} });
  await after();
};
const chatAbove = (chat) => grow(chat).followups.map((f) => h('div.window-line', h('span', `${TEXT.waiting(when(f.at))}: ${f.text.slice(0, 80)}`),
  h('button.btn.small', { type: 'button', onclick: () => cancel(f.id, refresh) }, TEXT.cancel)));

export function setup() {
  addHook('chatMenu', chatMenu);
  addHook('chatAbove', chatAbove);
}

// ---------- the pages ----------
const page = (pane, title, ...kids) => fill(pane,
  h('header.top', h('a.btn.icon.back', { href: '#/', 'aria-label': WORDS.app, title: WORDS.app }, icon('back')), h('h1.top-title', title)),
  h('div.page-body', ...kids));

// The same format as web/chat/words.js money(), which Inbox's page (its own origin) cannot load.
const money = (n) => '$' + (n >= 0.00995 ? n.toFixed(2) : n > 0 ? n.toFixed(4) : '0');
const duration = (ms) => (ms === null ? '-' : ms < 90_000 ? `${Math.round(ms / 1000)} s` : ms < 5_400_000 ? `${Math.round(ms / 60_000)} min` : `${(ms / 3_600_000).toFixed(1)} h`);

async function overview(pane) {
  const o = await api('grow-overview');
  const line = (words, value) => h('div.grow-line', h('span', words), h('strong', String(value)));
  page(pane, 'Overview',
    h('p.muted', `The last ${o.days} days. Direct chats only.`),
    panel('Now', true, line(TEXT.waitingNow, o.waiting), line(TEXT.reply, duration(o.replyMs))),
    panel('Funnel', true, line(TEXT.wrote, o.funnel.wrote), line(TEXT.answered, o.funnel.answered), line(TEXT.talking, o.funnel.talking), line(TEXT.won, o.funnel.won), line(TEXT.lost, o.funnel.lost)),
    o.sources.length ? panel(TEXT.sources, true, o.sources.map((s) => line(`${s.label} (${S.channels.find((c) => c.kind === s.channel)?.tag ?? s.channel})`, `${s.wrote} wrote, ${s.answered} answered, ${s.won} won`))) : null,
    panel(TEXT.ai, true, line('Calls', o.aiCalls), line('Cost, as the provider reports it', money(o.aiMicros / 1e6))));
}

function settingsForms(s, repaint) {
  const save = async (change) => {
    await api('grow-settings-save', { body: { ...s, ...change } });
    toast(TEXT.saved);
    await repaint();
  };
  const [quietOn, quietRow] = check(TEXT.quietOn, s.quietOn);
  const from = input(TEXT.from, s.quietFrom, { type: 'time' });
  const to = input(TEXT.to, s.quietTo, { type: 'time' });
  const zone = input(TEXT.zone, s.zone);
  const [standingOn, standingRow] = check(TEXT.standingOn, s.standingOn);
  const hours = number(TEXT.hours, s.standingHours, 1, 168);
  const text = h('textarea.field', { rows: 4, maxLength: 4000, 'aria-label': TEXT.message, value: s.standingText });
  const picks = S.numbers.filter((n) => S.channels.find((c) => c.kind === n.kind)?.inbox).map((n) => ({ n, parts: check(n.label, s.standingNumbers.includes(n.id)) }));
  const [firstOn, firstRow] = check(TEXT.firstOn, s.firstOn);
  const perDay = number(TEXT.perDay, s.firstPerDay, 1, 20);
  return [
    panel(TEXT.standing, s.standingOn, h('form.stack', { onsubmit: () => save({ standingOn: !!standingOn.checked, standingHours: digits(val(hours)), standingText: val(text), standingNumbers: picks.filter((p) => p.parts[0].checked).map((p) => p.n.id) }) },
      standingRow, field(TEXT.hours, hours), field(TEXT.message, text), h('div.field-label', TEXT.numbers), picks.map((p) => p.parts[1]), h('p.muted', TEXT.standingNote), submit(TEXT.save))),
    panel(TEXT.quiet, false, h('form.stack', { onsubmit: () => save({ quietOn: !!quietOn.checked, quietFrom: val(from), quietTo: val(to), zone: val(zone).trim() }) },
      quietRow, field(TEXT.from, from), field(TEXT.to, to), field(TEXT.zone, zone), submit(TEXT.save))),
    panel(TEXT.firstTitle, false, h('form.stack', { onsubmit: () => save({ firstOn: !!firstOn.checked, firstPerDay: digits(val(perDay)) }) },
      h('p.sheet-text.warn-box', TEXT.firstWarn), firstRow, field(TEXT.perDay, perDay), submit(TEXT.save))),
  ];
}

const qrNumbers = () => S.numbers.filter((n) => S.channels.find((c) => c.kind === n.kind)?.firstMessage === 'press');
let firstKey = 0;
function firstForm(left) {
  const from = select(TEXT.number, qrNumbers().map((n) => [n.id, n.label]));
  const phone = input(TEXT.phone, '', { type: 'tel' });
  const text = h('textarea.field', { rows: 3, maxLength: 4000, 'aria-label': TEXT.message });
  const key = `first-${Date.now().toString(36)}-${(firstKey += 1)}`;
  return panel(TEXT.newMessage, true, h('form.stack', { onsubmit: async () => {
    const { chat } = await api('grow-first', { body: { key, number: val(from) || qrNumbers()[0]?.id, phone: val(phone), text: val(text) } });
    go(chatHash(chat));
  } }, h('p.muted', TEXT.left(left)), field(TEXT.number, from), field(TEXT.phone, phone), field(TEXT.message, text), submit(TEXT.send)));
}

async function followups(pane) {
  const [{ followups: waiting }, first, settings] = await Promise.all([
    api('grow-followups'), api('grow-first-state'), isOwner() ? api('grow-settings').then((r) => r.settings) : null,
  ]);
  const repaint = () => followups(pane);
  page(pane, 'Follow-ups',
    first.on && qrNumbers().length ? firstForm(first.left) : null,
    panel('Waiting', true, waiting.length ? waiting.map((f) => h('div.num-row',
      h('div.num-head', h('a.row-name', { href: chatHash(f.chat) }, f.name), h('span.muted', when(f.at))),
      h('div.card-text', f.text),
      h('div.num-acts', h('button.btn.small', { type: 'button', onclick: () => cancel(f.id, repaint) }, TEXT.cancel)))) : h('p.muted', TEXT.nothing)),
    settings ? settingsForms(settings, repaint) : null);
}

// ---------- campaigns ----------
const apiNumbers = () => S.numbers.filter((n) => S.channels.find((c) => c.kind === n.kind)?.campaigns);

function importForm(repaint) {
  const from = select(TEXT.number, apiNumbers().map((n) => [n.id, n.label]));
  const file = h('input.field', { type: 'file', accept: '.csv,text/csv,text/plain', 'aria-label': 'CSV file' });
  const proof = input(TEXT.proofAll, '', { maxLength: 300 });
  return panel(TEXT.import, false, h('form.stack', { onsubmit: async () => {
    const picked = file.files?.[0];
    if (!picked) return toast('Pick the file.');
    const lines = (await picked.text()).split('\n');
    // In parts the server takes, each under the header row.
    const head = /phone/i.test(lines[0]) ? lines.shift() : null;
    const total = { added: 0, known: 0, skipped: 0, agreed: 0 };
    let part = [];
    let size = 0;
    const send = async () => {
      if (!part.length) return;
      const r = await api('grow-import', { body: { number: val(from) || apiNumbers()[0].id, csv: (head ? [head, ...part] : part).join('\n'), ...(val(proof).trim() ? { proof: val(proof) } : {}) } });
      for (const k of Object.keys(total)) total[k] += r[k];
      part = [];
      size = 0;
    };
    for (const l of lines) {
      if (size + l.length > 50_000 || part.length >= 1000) await send();
      part.push(l);
      size += l.length + 1;
    }
    await send();
    toast(TEXT.imported(total));
    await repaint();
  } }, h('p.muted', TEXT.importNote), field(TEXT.number, from), field('CSV file', file), field(TEXT.proofAll, proof), submit(TEXT.importRun)));
}

function segmentSheet(segment, labels, repaint) {
  const name = input(TEXT.name, segment?.name ?? '', { maxLength: 60 });
  const stages = Object.entries(WORDS.stages).map(([id, words]) => ({ id, parts: check(words, segment?.stages.includes(id)) }));
  const label = select(TEXT.label, [['', TEXT.anyLabel], ...labels.map((l) => [l.id, l.name])], segment?.label ?? '');
  const days = number(TEXT.wroteDays, segment?.wroteDays ?? '', 1, 3650);
  sheet(TEXT.addSegment, h('form.stack', { onsubmit: async () => {
    await api('grow-segment-save', { body: { ...(segment ? { id: segment.id } : {}), name: val(name), stages: stages.filter((s) => s.parts[0].checked).map((s) => s.id), label: val(label) || null, wroteDays: val(days) ? digits(val(days)) : null } });
    closeSheet();
    await repaint();
  } }, field(TEXT.name, name), h('div.field-label', TEXT.stages), stages.map((s) => s.parts[1]), field(TEXT.label, label), field(TEXT.wroteDays, days), submit(TEXT.save)));
}

export async function campaignSheet(campaign, segments, repaint) {
  const numbers = apiNumbers();
  const from = select(TEXT.number, numbers.map((n) => [n.id, n.label]), campaign?.number);
  const name = input(TEXT.name, campaign?.name ?? '', { maxLength: 60 });
  const template = h('select.field', { 'aria-label': TEXT.template });
  const values = h('div.stack');
  const segment = select(TEXT.segment, [['', TEXT.everyone], ...segments.map((s) => [s.id, s.name])], campaign?.segment ?? '');
  const daily = number(TEXT.daily, campaign?.dailyLimit ?? 50, 1, 1000);
  const start = input(TEXT.from, campaign?.from ?? '10:00', { type: 'time' });
  const end = input(TEXT.to, campaign?.to ?? '19:00', { type: 'time' });
  let templates = [];
  let params = [];
  const chosen = () => templates[digits(val(template))] || templates[0];
  const paintValues = () => {
    const t = chosen();
    const kept = campaign && t?.name === campaign.template ? campaign.params : [];
    params = Array.from({ length: t?.params ?? 0 }, (_, i) => input(TEXT.value(i + 1), kept[i] ?? '', { maxLength: 1024 }));
    fill(values, t?.text ? h('p.sheet-text', t.text) : null, params.length ? h('div.muted', TEXT.values) : null, params.map((p, i) => field(TEXT.value(i + 1), p)));
  };
  const load = async () => {
    templates = (await api('number-templates', { params: { number: val(from) || campaign?.number || numbers[0].id } })).templates;
    const at = Math.max(0, templates.findIndex((t) => t.name === campaign?.template && t.language === campaign?.language));
    fill(template, templates.map((t, i) => h('option', { value: String(i), selected: i === at }, `${t.name} (${t.language})`)));
    template.value = String(at);
    paintValues();
  };
  from.addEventListener('change', load);
  template.addEventListener('change', paintValues);
  await load();
  sheet(TEXT.addCampaign, h('form.stack', { onsubmit: async () => {
    const t = chosen();
    if (!t) return toast(WORDS.errors['grow-template']);
    await api('grow-campaign-save', { body: { ...(campaign ? { id: campaign.id } : {}), number: val(from) || campaign?.number || numbers[0].id, name: val(name), template: t.name, language: t.language, params: params.map((p) => val(p)), segment: val(segment) || null, dailyLimit: digits(val(daily)), from: val(start), to: val(end) } });
    closeSheet();
    await repaint();
  } }, field(TEXT.number, from), field(TEXT.name, name), field(TEXT.template, template), values, field(TEXT.segment, segment), field(TEXT.daily, daily), field(`${TEXT.window}: ${TEXT.from}`, start), field(TEXT.to, end), submit(TEXT.save)));
}

function campaignRow(c, segments, repaint) {
  const call = (route, body = {}) => api(route, { params: { campaign: c.id }, body });
  const act = (words, run, cls = '') => h(`button.btn.small${cls}`, { type: 'button', onclick: run }, words);
  const startIt = () => sheet(`${TEXT.start}: ${c.name}`, h('p.sheet-text', TEXT.startSure(c.state === 'paused' ? c.waiting : c.audience)),
    h('button.btn.primary', { type: 'button', onclick: async () => (await call('grow-campaign-start'), closeSheet(), repaint()) }, TEXT.start));
  const testIt = () => {
    const phone = input(TEXT.testPhone, '', { type: 'tel' });
    sheet(TEXT.test, h('form.stack', { onsubmit: async () => (await call('grow-campaign-test', { phone: val(phone) }), closeSheet(), toast(TEXT.testSent)) }, field(TEXT.testPhone, phone), submit(TEXT.send)));
  };
  return h('div.num-row',
    h('div.num-head', h('span.row-name', c.name), h('span.tag', TEXT.states[c.state])),
    h('div.muted', `${c.template} · ${c.audience} agreed · ${c.sent} sent, ${c.waiting + c.queued} waiting, ${c.failed} failed, ${c.skipped} skipped · ${c.dailyLimit} a day, ${c.from} to ${c.to}`),
    h('div.num-acts',
      c.state === 'running' ? act(TEXT.pause, async () => (await call('grow-campaign-pause'), repaint())) : c.state === 'done' ? null : act(TEXT.start, startIt, '.primary'),
      act(TEXT.test, testIt), act(TEXT.edit, () => campaignSheet(c, segments, repaint)),
      act(TEXT.remove, async () => (await call('grow-campaign-delete'), repaint()), '.ghost.danger-text')));
}

async function campaigns(pane) {
  const [{ campaigns: list }, { segments }, { labels }] = await Promise.all([api('grow-campaigns'), api('grow-segments'), api('organise-lists')]);
  const repaint = () => campaigns(pane);
  if (!apiNumbers().length) return page(pane, TEXT.campaigns, h('p.muted', TEXT.noApi));
  return page(pane, TEXT.campaigns,
    panel(TEXT.campaigns, true, list.map((c) => campaignRow(c, segments, repaint)),
      h('div.acts', h('button.btn.primary', { type: 'button', onclick: () => campaignSheet(null, segments, repaint) }, TEXT.addCampaign))),
    importForm(repaint),
    panel(TEXT.segments, false, segments.map((s) => h('div.num-row', h('div.num-head', h('span.row-name', s.name)), h('div.num-acts',
      h('button.btn.small', { type: 'button', onclick: () => segmentSheet(s, labels, repaint) }, TEXT.edit),
      h('button.btn.small.ghost.danger-text', { type: 'button', onclick: async () => (await api('grow-segment-delete', { params: { segment: s.id }, body: {} }), repaint()) }, TEXT.remove)))),
    h('div.acts', h('button.btn', { type: 'button', onclick: () => segmentSheet(null, labels, repaint) }, TEXT.addSegment))));
}

const PAGES = { overview, followups, campaigns };
export async function paint(pane) {
  // The numbers name the forms; a page opened from its address has not listed them yet.
  if (isOwner()) S.numbers = (await api('numbers')).numbers;
  const page = location.hash.slice(2);
  await (Object.hasOwn(PAGES, page) ? PAGES[page] : followups)(pane);
}
