// Follow-ups, consent, contact lists, segments, template campaigns, a first message on a QR number and the overview:
// names and shapes only. The server side is grow.mjs.
const OK = { ok: 'bool' };
const SETTINGS = {
  quietOn: 'bool', quietFrom: 'string:5', quietTo: 'string:5', zone: 'string:60',
  standingOn: 'bool', standingHours: 'int', standingText: 'text', standingNumbers: ['id'],
  firstOn: 'bool', firstPerDay: 'int',
};
const SEGMENT = { name: 'string:60', stages: ['string:10'], label: 'id?', wroteDays: 'int?' };
const CAMPAIGN = { number: 'id', name: 'string:60', template: 'string:512', language: 'string:20', params: ['string:1024'], segment: 'id?', dailyLimit: 'int', from: 'string:5', to: 'string:5' };

export const RECORDS = {
  GrowSettings: SETTINGS,
  GrowWaiting: { id: 'id', chat: 'id', name: 'string:200', text: 'text', at: 'ms' },
  GrowSegment: { id: 'id', ...SEGMENT },
  GrowCampaign: {
    id: 'id', ...CAMPAIGN, state: 'enum:draft|running|paused|done', audience: 'int',
    waiting: 'int', queued: 'int', sent: 'int', failed: 'int', skipped: 'int',
  },
  GrowSource: { label: 'string:60', channel: 'string:20', wrote: 'int', answered: 'int', won: 'int' },
};

export const ROUTES = [
  { name: 'grow-settings', method: 'GET', path: '/api/grow/settings', who: 'owner', body: null, answer: { settings: 'GrowSettings' } },
  { name: 'grow-settings-save', method: 'POST', path: '/api/grow/settings', who: 'owner', body: SETTINGS, answer: { settings: 'GrowSettings' } },
  { name: 'grow-followups', method: 'GET', path: '/api/grow/followups', who: 'person', body: null, answer: { followups: ['GrowWaiting'] } },
  { name: 'grow-follow', method: 'POST', path: '/api/grow/chats/:chat/followup', who: 'person', body: { hours: 'int', text: 'text' }, answer: { followup: 'id', at: 'ms' } },
  { name: 'grow-follow-cancel', method: 'POST', path: '/api/grow/followups/:followup/cancel', who: 'person', body: {}, answer: OK },
  { name: 'grow-consent', method: 'POST', path: '/api/grow/chats/:chat/consent', who: 'owner', body: { given: 'bool', proof: 'string:300?' }, answer: OK },
  { name: 'grow-import', method: 'POST', path: '/api/grow/import', who: 'owner', body: { number: 'id', csv: 'text', proof: 'string:300?' }, answer: { added: 'int', known: 'int', skipped: 'int', agreed: 'int' } },
  { name: 'grow-segments', method: 'GET', path: '/api/grow/segments', who: 'owner', body: null, answer: { segments: ['GrowSegment'] } },
  { name: 'grow-segment-save', method: 'POST', path: '/api/grow/segments', who: 'owner', body: { id: 'id?', ...SEGMENT }, answer: OK },
  { name: 'grow-segment-delete', method: 'POST', path: '/api/grow/segments/:segment/delete', who: 'owner', body: {}, answer: OK },
  { name: 'grow-campaigns', method: 'GET', path: '/api/grow/campaigns', who: 'owner', body: null, answer: { campaigns: ['GrowCampaign'] } },
  { name: 'grow-campaign-save', method: 'POST', path: '/api/grow/campaigns', who: 'owner', body: { id: 'id?', ...CAMPAIGN }, answer: { id: 'id' } },
  { name: 'grow-campaign-start', method: 'POST', path: '/api/grow/campaigns/:campaign/start', who: 'owner', body: {}, answer: OK },
  { name: 'grow-campaign-pause', method: 'POST', path: '/api/grow/campaigns/:campaign/pause', who: 'owner', body: {}, answer: OK },
  { name: 'grow-campaign-delete', method: 'POST', path: '/api/grow/campaigns/:campaign/delete', who: 'owner', body: {}, answer: OK },
  { name: 'grow-campaign-test', method: 'POST', path: '/api/grow/campaigns/:campaign/test', who: 'owner', body: { phone: 'string:30' }, answer: OK },
  { name: 'grow-first-state', method: 'GET', path: '/api/grow/first', who: 'person', body: null, answer: { on: 'bool', left: 'int' } },
  { name: 'grow-first', method: 'POST', path: '/api/grow/first', who: 'person', body: { key: 'string:40', number: 'id', phone: 'string:30', text: 'text' }, answer: { chat: 'id' } },
  {
    name: 'grow-overview', method: 'GET', path: '/api/grow/overview', who: 'owner', body: null,
    answer: { days: 'int', funnel: { wrote: 'int', answered: 'int', talking: 'int', won: 'int', lost: 'int' }, sources: ['GrowSource'], waiting: 'int', replyMs: 'int?', replies: 'int', aiCalls: 'int', aiMicros: 'int' },
  },
];

// `eager`: the follow-up and consent rows of a chat are there from the start, for a member too.
export const PAGES = [
  { id: 'overview', module: 'grow', title: 'Overview', who: 'owner' },
  { id: 'followups', module: 'grow', title: 'Follow-ups', who: 'person', eager: true },
  { id: 'campaigns', module: 'grow', title: 'Campaigns', who: 'owner' },
];
