// The team's routes, part of Work's (src/work/feature.mjs: behind the owner's login, never Tia's token):
//   GET  /api/work/team                          the bot ({ set, username, running, error }), the people, the live code
//   POST /api/work/team/people { name, role? }   add a person
//   POST /api/work/team/people/<id> { name?, role? }   change one
//   POST /api/work/team/people/<id>/remove {}
//   POST /api/work/team/people/<id>/link {}      a one-time code for his chat: { code, open, send, expiresAt }
//   POST /api/work/team/people/<id>/unlink {}
//   POST /api/work/team/bot { token }            check the token with Telegram (getMe), keep it, start the poll
//   POST /api/work/team/bot/remove {}            forget it, stop the poll
// No route returns the token or a chat's id.
import { addPerson, changeTeam, codeState, dropBot, editPerson, keepBot, newCode, personOf, publicPerson, readBot, readTeam, removePerson } from './people.mjs';
import { TOKEN_RE, TOKEN_WORDS, botApi } from './telegram.mjs';

const fail = (status, message) => Object.assign(new Error(message), { status });
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const only = (b, allowed) => {
  if (!isObj(b)) throw fail(400, 'the body must be a JSON object');
  for (const k of Object.keys(b)) if (!allowed.includes(k)) throw fail(400, `"${String(k).slice(0, 30)}" is not something this takes`);
};
const idOf = (m) => {
  let id;
  try {
    id = decodeURIComponent(m[1]);
  } catch {
    throw fail(400, 'that is not a person');
  }
  return id;
};

/** o: { door (door.mjs), readJson, ownerOnly, fetch, base, now }. → routes [[method, re, fn]]. */
export function teamRoutes(o) {
  const now = () => (o.now ? o.now() : Date.now());
  const view = () => {
    const bot = readBot();
    const team = readTeam();
    const st = o.door.status();
    return {
      bot: bot ? { set: true, username: bot.username || '', running: st.running, error: st.error } : { set: false },
      people: team.people.map(publicPerson),
      code: codeState(team, now()),
    };
  };
  const body = async (req, allowed) => {
    o.ownerOnly(req);
    const b = await o.readJson(req);
    only(b, allowed);
    return b;
  };
  return [
    ['GET', /^\/api\/work\/team$/, async (req) => {
      o.ownerOnly(req);
      return view();
    }],
    ['POST', /^\/api\/work\/team\/people$/, async (req) => {
      const b = await body(req, ['name', 'role']);
      const p = await changeTeam((t) => addPerson(t, b));
      return { person: publicPerson(p), ...view() };
    }],
    ['POST', /^\/api\/work\/team\/people\/([^/]+)$/, async (req, m) => {
      const b = await body(req, ['name', 'role']);
      const p = await changeTeam((t) => editPerson(t, idOf(m), b));
      return { person: publicPerson(p), ...view() };
    }],
    ['POST', /^\/api\/work\/team\/people\/([^/]+)\/remove$/, async (req, m) => {
      await body(req, []);
      await changeTeam((t) => removePerson(t, idOf(m)));
      return view();
    }],
    ['POST', /^\/api\/work\/team\/people\/([^/]+)\/link$/, async (req, m) => {
      await body(req, []);
      const bot = readBot();
      if (!bot) throw fail(409, 'set up the team chat\'s bot first: Settings, Team chat');
      const c = await changeTeam((t) => newCode(t, idOf(m), now()));
      // The bot's Start button sends "/start <code>" by itself; the code alone is for a chat opened another way.
      return { code: c.code, expiresAt: c.expiresAt, open: bot.username ? `https://t.me/${bot.username}?start=${c.raw}` : null, send: `/link ${c.code}` };
    }],
    ['POST', /^\/api\/work\/team\/people\/([^/]+)\/unlink$/, async (req, m) => {
      await body(req, []);
      await changeTeam((t) => {
        personOf(t, idOf(m)).chat = null;
      });
      return view();
    }],
    ['POST', /^\/api\/work\/team\/bot$/, async (req) => {
      const b = await body(req, ['token']);
      const token = typeof b.token === 'string' ? b.token.trim() : '';
      if (!TOKEN_RE.test(token)) throw fail(400, 'that is not a bot token: BotFather gives one like 123456789:AA… (numbers, a colon, then letters)');
      let me;
      try {
        me = await botApi(token, { fetch: o.fetch, base: o.base }).getMe();
      } catch (e) {
        throw fail(400, TOKEN_WORDS[e.code] || `Telegram could not check the token: ${e.message}`);
      }
      if (!isObj(me) || me.is_bot !== true) throw fail(400, 'that token is not a bot\'s');
      // Another bot counts its updates anew.
      if ((readBot() || {}).token !== token) await changeTeam((t) => void (t.offset = 0));
      keepBot({ token, username: me.username, id: me.id });
      await o.door.restart();
      return view();
    }],
    ['POST', /^\/api\/work\/team\/bot\/remove$/, async (req) => {
      await body(req, []);
      dropBot();
      await o.door.restart();
      return view();
    }],
  ];
}
