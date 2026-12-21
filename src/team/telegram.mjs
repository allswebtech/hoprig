// The few calls of Telegram's Bot API the team chat needs (https://core.telegram.org/bots/api): getMe to check a token,
// getUpdates as ONE long poll (the dashboard has no inbound route: nothing of it is public), sendMessage and
// answerCallbackQuery. The token is only in the address of a call to Telegram; an error never carries it.
// `fetch`: a stand-in in the tests, which answer from recorded Bot API answers (test/team/fixtures).

export const API = 'https://api.telegram.org';
// A bot token as BotFather gives it: the bot's number, a colon, 35 characters.
export const TOKEN_RE = /^\d{5,15}:[A-Za-z0-9_-]{30,50}$/;
export const POLL_SECONDS = 50;
const CALL_MS = 20_000;

/** An error of the Bot API: { code (its error_code, or 'network'), retryAfter? } and plain words without the token. */
const apiError = (code, words, retryAfter) => Object.assign(new Error(words), { code, ...(retryAfter ? { retryAfter } : {}) });

/** A client for one bot token. o: { fetch, base }. → { call(method, params, { signal, ms }) → result }. */
export function botApi(token, o = {}) {
  if (!TOKEN_RE.test(String(token || ''))) throw apiError(400, 'that is not a bot token: copy it from BotFather');
  const doFetch = o.fetch || globalThis.fetch;
  const base = o.base || API;
  async function call(method, params = {}, { signal, ms = CALL_MS } = {}) {
    const timer = AbortSignal.timeout(ms);
    const both = signal ? AbortSignal.any([signal, timer]) : timer;
    let res;
    try {
      res = await doFetch(`${base}/bot${token}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(params), signal: both, redirect: 'error' });
    } catch (e) {
      if (signal && signal.aborted) throw apiError('stopped', 'stopped');
      throw apiError('network', `Telegram could not be reached (${e && e.name === 'TimeoutError' ? 'no answer in time' : 'no connection'})`);
    }
    let body = null;
    try {
      body = await res.json();
    } catch {
      /* not JSON: said below */
    }
    if (!body || typeof body !== 'object') throw apiError(res.status || 'network', 'Telegram gave an answer that is not its own');
    if (body.ok !== true) {
      const code = Number(body.error_code) || res.status || 0;
      const retry = body.parameters && Number(body.parameters.retry_after);
      throw apiError(code, String(body.description || 'Telegram refused it').slice(0, 200), Number.isFinite(retry) && retry > 0 ? retry : 0);
    }
    return body.result;
  }
  return {
    call,
    getMe: () => call('getMe'),
    // The long poll: Telegram holds the call up to POLL_SECONDS while there is nothing new.
    getUpdates: (offset, signal) => call('getUpdates', { offset, timeout: POLL_SECONDS, allowed_updates: ['message', 'callback_query'] }, { signal, ms: (POLL_SECONDS + 15) * 1000 }),
    sendMessage: (chat, text, extra = {}) => call('sendMessage', { chat_id: chat, text, ...extra }),
    answerCallback: (id, text = '') => call('answerCallbackQuery', { callback_query_id: id, ...(text ? { text: text.slice(0, 190) } : {}) }),
  };
}

/** What a refusal of the token means, in his words. */
export const TOKEN_WORDS = {
  401: 'Telegram does not know this token: copy it again from BotFather (/mybots, your bot, API Token).',
  404: 'Telegram does not know this token: copy it again from BotFather (/mybots, your bot, API Token).',
  409: 'Something else reads this bot\'s messages (another computer with the same bot, or a webhook). Give each computer its own bot.',
};
