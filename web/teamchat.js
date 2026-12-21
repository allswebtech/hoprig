// Settings → Team chat: the one Telegram bot that tells the people of Work → Team their tasks (src/team). The token
// is pasted once, checked with Telegram and kept in Hoprig's key folder; the page never shows it again. The bot is
// read by one long poll from this computer: nothing of the dashboard is opened to the internet.
import { api, btn, confirmSheet, fill, h, toast } from './lib.js';
import { registerSettingsPage } from './registry.js';
import { field, panel, saveBar, steps } from './shell.js';

const SUMMARY_OFF = 'Not set up';
async function summary() {
  try {
    const d = await api('/api/work/team');
    return d.bot.set ? `Bot @${d.bot.username}${d.bot.error ? ' · needs a look' : ''}` : SUMMARY_OFF;
  } catch {
    return '';
  }
}

function teamChatPage({ isAlive }) {
  const box = h('div');
  async function load() {
    let d;
    try {
      d = await api('/api/work/team');
    } catch (e) {
      return fill(box, h('p.form-error', e.message));
    }
    if (!isAlive()) return;
    if (d.bot.set) {
      return fill(box, panel({ icon: 'comment', title: `Bot @${d.bot.username}`, desc: d.bot.error ? d.bot.error : 'Tasks given to a linked person go to his chat; his answers come back to the task.' },
        h('p.hint', 'Link each person once in Work, Team, People.'),
        h('div.savebar', btn('secondary', { label: 'Remove the bot', onclick: async () => {
          if (!await confirmSheet({ title: 'Remove the bot?', text: 'Tasks stop going to people\'s chats. The links of the people are kept for a new bot.', ok: 'Remove', danger: true })) return;
          try {
            await api('/api/work/team/bot/remove', {});
            load();
          } catch (e) {
            toast(e.message, { kind: 'error' });
          }
        } }))));
    }
    const token = h('input.field.mono', { type: 'password', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', placeholder: '123456789:AA…', 'aria-label': 'Bot token' });
    fill(box, panel({ icon: 'comment', title: 'Set up the bot', desc: 'Once, in about a minute. Telegram is free.' },
      steps(
        [h('p', 'In Telegram, open BotFather, send /newbot and give the bot a name.')],
        [h('p', 'Paste the token BotFather gives here. Hoprig keeps it in its key folder and never shows it again.'), field('Bot token', token)]),
      saveBar('Save', async () => {
        await api('/api/work/team/bot', { token: token.value.trim() });
        load();
      }, 'Saved: the bot is set up')));
  }
  box.ready = load();
  return [box];
}

registerSettingsPage({
  id: 'team-chat', title: 'Team chat', icon: 'comment', order: 73, onlyHere: true,
  desc: 'The Telegram bot that tells the people of your team their tasks.',
  summary, render: teamChatPage,
});
