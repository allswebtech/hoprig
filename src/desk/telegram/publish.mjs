// A post to a Telegram channel (or group) the customer bot is an admin of; which one is the account's setting `channel`.
import fs from 'node:fs';
import { readKeys } from '../social/account.mjs';
import { SendError } from '../transport.mjs';
import { CAPTION_MAX, sendOne, TEXT_MAX, UPLOAD_MAX } from './api.mjs';

export default {
  limits: { network: 'telegram', textMax: TEXT_MAX, captionMax: CAPTION_MAX, length: (text) => text.length, mediaMax: 1, types: ['image/jpeg', 'image/png', 'video/mp4', 'application/pdf'], maxBytes: UPLOAD_MAX },
  schedules: false,
  async publish(job) {
    const channel = job.setting('channel');
    if (!channel) throw new SendError('rejected', 'Say which channel this bot posts to (Inbox, Social accounts).');
    const media = job.media?.[0] ?? null;
    if (media && job.text.length > CAPTION_MAX) throw new SendError('too-big', `With a file, Telegram takes at most ${CAPTION_MAX} characters.`);
    const sent = await sendOne(readKeys(job.number)?.token, { chat: channel, text: job.text, media, bytes: media ? fs.readFileSync(media.path) : null, publishing: true });
    const name = sent.chat?.username;
    return { externalId: `${sent.chat?.id ?? channel}:${sent.message_id}`, url: name ? `https://t.me/${name}/${sent.message_id}` : null };
  },
};
