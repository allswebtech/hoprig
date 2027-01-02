// Download media and convert it. The address and the file are a stranger's, so:
//  - yt-dlp (pinned in catalog.json) reaches the network only through proxy.mjs, which refuses this computer and
//    private networks, and it gets no ffmpeg and no other downloader that could go around that;
//  - ffmpeg and ffprobe read local files only, and only as plain media containers (no playlist or list of files that
//    names other files or addresses);
//  - every program is started with an array of arguments, and size, length and time have ceilings.
// Jobs run one at a time and their results are deleted after 24 hours (job.mjs).
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { freeBytes } from '../../pcsetup/unpack.mjs';
import { toolEnv } from '../job.mjs';
import { publicAddress, publicProxy } from './proxy.mjs';

export const LIMITS = { bytes: 2 * 1024 ** 3, seconds: 3 * 3600, downloadMs: 30 * 60_000, convertMs: 3600_000 };
const SPARE = 500 * 1024 ** 2; // left free on the disk

const HEIGHTS = ['1080', '720', '480'];
const AUDIO = { mp3: ['-c:a', 'libmp3lame'], m4a: ['-c:a', 'aac', '-movflags', '+faststart'], wav: ['-c:a', 'pcm_s16le'] };
const FORMATS = ['mp4', ...Object.keys(AUDIO)];
const QUALITY = {
  small: { crf: '30', audio: '96k', height: 720 },
  balanced: { crf: '26', audio: '128k', height: 1080 },
  best: { crf: '20', audio: '192k', height: 2160 },
};

const bad = (words) => Object.assign(new Error(words), { status: 400 });
const one = (value, list, what) => {
  if (!list.includes(value)) throw bad(`Choose the ${what} from the list.`);
  return value;
};

/** An address a download may start from: http or https of a public host, no user name, no other port. */
export function checkLink(text) {
  let u;
  try {
    u = new URL(typeof text === 'string' && text.length <= 2000 ? text.trim() : '');
  } catch {
    throw bad('Paste the address of a page with a video or audio, starting with https://.');
  }
  if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) throw bad('Only a plain http or https address can be downloaded.');
  const host = u.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
  const inside = net.isIP(host) ? !publicAddress(host) : !host.includes('.') || /\.(localhost|local|internal|lan|home\.arpa)$/i.test(host);
  if (inside || u.port) throw bad('That address is on this computer or a private network; it is not fetched.');
  return u.href;
}

export async function check({ options, input }) {
  if (options.mode === 'download') {
    if (input) throw bad('A download takes an address, not a file.');
    const url = checkLink(options.url);
    if (options.kind === 'audio') return { mode: 'download', url, kind: 'audio', to: one(options.to, ['mp3', 'm4a'], 'format') };
    return { mode: 'download', url, kind: one(options.kind, ['video'], 'kind'), height: one(options.height, HEIGHTS, 'size') };
  }
  one(options.mode, ['convert'], 'action');
  if (!input) throw bad('Choose a file first.');
  return { mode: 'convert', to: one(options.to, FORMATS, 'format'), quality: one(options.quality, Object.keys(QUALITY), 'quality') };
}

// What ffmpeg may open: files, as media containers. Not hls, dash, concat or image lists, which name other files.
const SAFE_IN = ['-protocol_whitelist', 'file', '-format_whitelist', 'mov,mp4,m4a,matroska,webm,mp3,wav,ogg,flac,aac,mpegts,mpeg,avi,flv,gif,asf,amr,aiff,caf'];
export const inputArgs = (file) => [...SAFE_IN, '-i', `file:${file}`];

/** What is in a media file: { video, audio, seconds }. */
export async function probe(file, exec) {
  let info;
  try {
    info = JSON.parse((await exec(['ffprobe', '-v', 'error', ...SAFE_IN, '-of', 'json', '-show_entries', 'stream=codec_type:stream_disposition=attached_pic:format=duration', `file:${file}`], { timeout: 60_000 })).stdout);
  } catch (e) {
    if (e.stopped) throw e;
    throw new Error('This is not an audio or video file that can be read.');
  }
  const streams = info.streams || [];
  return {
    video: streams.some((s) => s.codec_type === 'video' && !s.disposition?.attached_pic),
    audio: streams.some((s) => s.codec_type === 'audio'),
    seconds: Number(info.format?.duration) || 0,
  };
}

/** The most a job may write: the ceiling, less when the disk is nearly full. */
function room(dir) {
  const free = freeBytes(dir);
  // Half of it: a download is on the disk twice while it is put together.
  const most = free === null ? LIMITS.bytes : Math.min(LIMITS.bytes, Math.floor((free - SPARE) / 2));
  if (most <= 0) throw new Error('There is not enough room on the disk.');
  return most;
}

/** Run ffmpeg into `out`, telling how far it is. */
async function ffmpeg(args, out, { exec, progress, seconds, most, doing }) {
  progress(doing);
  const threads = String(Math.max(1, os.availableParallelism() - 1)); // one core stays with the dashboard
  await exec(['ffmpeg', '-nostdin', '-v', 'error', '-y', ...args, '-threads', threads, '-fs', String(most), '-progress', 'pipe:1', '-nostats', `file:${out}`], {
    timeout: LIMITS.convertMs,
    onLine: (line) => {
      const at = /^out_time_us=(\d+)/.exec(line);
      if (at && seconds) progress(`${doing} ${Math.min(99, Math.floor(at[1] / 1e4 / seconds))}%`);
    },
  });
  if (fs.statSync(out).size >= most * 0.99) throw new Error('The result would be too large. Choose a smaller quality.');
}

/** A file name from a title or an uploaded name: no folder, no control or reserved character, no leading dot. */
export function cleanName(text, fallback = 'media') {
  const name = String(text || '').replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, ' ').replace(/\s+/g, ' ').replace(/^[ .-]+/, '');
  let short = '';
  for (const c of name) {
    if (Buffer.byteLength(short + c) > 100) break;
    short += c;
  }
  return short.replace(/[ .]+$/, '') || fallback;
}

/** yt-dlp's arguments. `work` is its folder; `most` the byte ceiling; `proxy` the address of proxy.mjs. */
export function downloadArgs({ url, kind, height }, { bin, proxy, work, most }) {
  const p = "[protocol~='^(https?|m3u8(_native)?|http_dash_segments)$']"; // nothing that needs another program
  return [
    bin, '--ignore-config', '--no-plugin-dirs', '--no-cache-dir', '--proxy', proxy,
    '--ffmpeg-location', path.join(work, 'no-ffmpeg'), '--downloader', 'native',
    '--no-js-runtimes', '--js-runtimes', `node:${process.execPath}`, '--no-remote-components',
    '--no-playlist', '--playlist-items', '1', '--match-filters', `!is_live & duration<=?${LIMITS.seconds}`,
    '--max-filesize', String(most), '--socket-timeout', '20', '--retries', '3', '--fragment-retries', '3', '--no-mtime',
    '--newline', '--progress', '--progress-template', 'download:HOPRIG %(progress._percent_str)s',
    '--print-to-file', '%(title).100B', 'title.txt',
    '-f', kind === 'audio' ? `ba${p}/b${p}` : `bv*${p}+ba${p}/b${p}`,
    '-S', kind === 'audio' ? 'acodec:aac' : `res:${height},vcodec:h264,acodec:aac`,
    '-o', 'media.%(ext)s', '--', url,
  ];
}

async function download(options, { toolDir, outDir, signal, exec, progress }, { proxyFor }) {
  const work = path.join(outDir, 'work'); // also the downloader's temporary folder, so a stopped one leaves nothing
  fs.mkdirSync(work, { recursive: true, mode: 0o700 });
  const most = room(work);
  const proxy = await proxyFor({ maxBytes: most });
  const bin = path.join(toolDir, process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp');
  progress('Looking at the address…');
  try {
    await exec(downloadArgs(options, { bin, proxy: proxy.url, work, most }), {
      cwd: work,
      env: { ...toolEnv(), TMPDIR: work, TEMP: work, TMP: work },
      timeout: LIMITS.downloadMs,
      onLine: (line) => {
        const at = /^HOPRIG\s+([\d.]+)%/.exec(line);
        if (at) progress(`Downloading ${Math.floor(at[1])}%`);
      },
    });
  } catch (e) {
    if (signal.aborted || e.stopped) throw e;
    if (proxy.state.refused) throw new Error('That address leads to this computer or a private network; it is not fetched.');
    if (!proxy.state.tooBig) throw new Error(e.message.replace(/^ERROR:\s*/, ''));
  } finally {
    proxy.close();
  }
  if (proxy.state.tooBig) throw new Error('It is too large to download.');

  const parts = fs.readdirSync(work, { withFileTypes: true }).filter((e) => e.isFile() && e.name.startsWith('media.') && !/\.(part|ytdl)$/.test(e.name)).map((e) => path.join(work, e.name));
  if (!parts.length) {
    if (proxy.state.refused) throw new Error('That address leads to this computer or a private network; it is not fetched.');
    throw new Error('Nothing was downloaded. It may be live, longer than 3 hours or too large.');
  }
  const found = [];
  for (const file of parts) found.push({ file, ...(await probe(file, exec)) });
  const sound = found.find((f) => f.audio && !f.video) || found.find((f) => f.audio);
  const picture = options.kind === 'video' ? found.find((f) => f.video) : null;
  if (!picture && !sound) throw new Error('There is no audio or video in it.');
  let title = '';
  try {
    title = fs.readFileSync(path.join(work, 'title.txt'), 'utf8').split('\n')[0];
  } catch {
    /* no title: the file is called "media" */
  }
  const seconds = Math.max(...found.map((f) => f.seconds));
  const to = async (ext, args, doing) => {
    const name = `${cleanName(title)}.${ext}`;
    await ffmpeg(args, path.join(outDir, name), { exec, progress, seconds, most, doing });
    return name;
  };
  if (!picture) {
    const codec = options.kind === 'audio' ? options.to : 'm4a';
    return to(codec, [...inputArgs(sound.file), '-vn', '-sn', ...AUDIO[codec], ...(codec === 'mp3' ? ['-q:a', '2'] : ['-b:a', '192k'])], 'Converting');
  }
  const two = sound && sound !== picture;
  const join = [...inputArgs(picture.file), ...(two ? inputArgs(sound.file) : []), '-map', '0:V:0', '-map', two ? '1:a:0' : '0:a:0?', '-c', 'copy'];
  try {
    return await to('mp4', [...join, '-movflags', '+faststart'], 'Putting it together');
  } catch (e) {
    if (signal.aborted || e.stopped) throw e;
    // A codec that mp4 does not take: Matroska takes any.
    fs.rmSync(path.join(outDir, `${cleanName(title)}.mp4`), { force: true });
    return to('mkv', join, 'Putting it together');
  }
}

async function convert({ to, quality }, { input, outDir, exec, progress }) {
  const has = await probe(input, exec);
  if (has.seconds > LIMITS.seconds) throw new Error('It is longer than 3 hours.');
  if (to === 'mp4' ? !has.video : !has.audio) throw new Error(to === 'mp4' ? 'This file has no video. Choose an audio format.' : 'This file has no sound.');
  const q = QUALITY[quality];
  const args = to === 'mp4'
    ? ['-map', '0:V:0', '-map', '0:a:0?', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', q.crf, '-pix_fmt', 'yuv420p',
      // Never larger than it was; both sides even, as H.264 needs.
      '-vf', `scale=-2:'trunc(min(ih,${q.height})/2)*2'`, '-c:a', 'aac', '-b:a', q.audio, '-movflags', '+faststart']
    : ['-vn', ...AUDIO[to], ...(to === 'wav' ? [] : ['-b:a', q.audio])];
  // The uploaded name without the stamp the upload put before it.
  const own = path.basename(input).replace(/^\d{8}-\d{6}-[0-9a-f]{4}-/, '').replace(/\.[^.]*$/, '');
  const name = `${cleanName(own)}.${to}`;
  await ffmpeg([...inputArgs(input), '-sn', '-dn', ...args], path.join(outDir, name), { exec, progress, seconds: has.seconds, most: room(outDir), doing: 'Converting' });
  return name;
}

/** `proxyFor` is a stand-in of tests. */
export async function run({ options, ...job }, { proxyFor = publicProxy } = {}) {
  try {
    const name = options.mode === 'download' ? await download(options, job, { proxyFor }) : await convert(options, job);
    return { files: [name] };
  } finally {
    fs.rmSync(path.join(job.outDir, 'work'), { recursive: true, force: true });
  }
}
