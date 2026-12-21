// `hoprig store …`: publish an app to Google Play and the App Store with tools, not with a model (docs/STORES.md).
//
//   hoprig store doctor [<app>] [--online] [--json]   what is missing per store, each with its next step
//   hoprig store key play <file>                      give the Play key once (a service account key or your Google sign-in file)
//   hoprig store key apple <AuthKey_ID.p8> --issuer <issuer id>   give the App Store Connect key once
//   hoprig store status [<app>] [--json]              each release, its steps and what the review said last
//   hoprig store upload [<app>] [--play | --apple] [--track internal|closed|open] [--listing] [--aab F] [--ipa F] [--version V]
//   hoprig store promote [<app>] --share <1-100> [--version V]   Play: production, to that share of the users
//   hoprig store submit [<app>] [--version V]         App Store: the version with its texts, sent to App Review
//   hoprig store review [<app>] [--version V]         ask both stores what their review says now
//
// <app>: a folder, or a project's or app's name in the workspace; none: the current folder. An upload, a promote and a
// submit send the app to a store: each asks for a yes on the person's own terminal (never in a shell a coding tool or
// Hoprig started: there the card Tia stages is the way, docs/STORES.md), and goes on from the step it reached when it
// was cut before.
import { loadConfig } from '../config.mjs';
import { toolsDir } from '../paths.mjs';
import { projectsIn } from '../workspace/layout.mjs';
import { terminalAsk } from '../ship/cli.mjs';
import { resolveApp } from './apps.mjs';
import { doctor, doctorLines } from './doctor.mjs';
import { keepAppleKey, keepPlayKey, moveOldAppleKey } from './keys.mjs';
import { listStates, readJournal } from './state.mjs';
import { lookReview, playOf, promote, storesOf, submit, upload, versionOf } from './run.mjs';
import { CARD, DONE, REVIEW, STORE_NAME, said } from './words.mjs';

export const USAGE = `usage: hoprig store doctor [<app>] [--online] [--json]
       hoprig store key play <file>
       hoprig store key apple <AuthKey_ID.p8> --issuer <issuer id>
       hoprig store status [<app>] [--json]
       hoprig store upload [<app>] [--play | --apple] [--track internal|closed|open] [--listing] [--aab <file>] [--ipa <file>] [--version <v>]
       hoprig store promote [<app>] --share <1-100> [--version <v>]
       hoprig store submit [<app>] [--version <v>]
       hoprig store review [<app>] [--version <v>]
  <app>: a folder, or a project's or app's name in the workspace (none: this folder). docs/STORES.md`;

const VALUED = ['--track', '--aab', '--ipa', '--version', '--share', '--issuer'];
const FLAGS = ['--online', '--json', '--play', '--apple', '--listing'];

/** The words of a command: { pos: [], opts: { name: value | true } }; an unknown flag throws. */
export function parse(args) {
  const pos = [];
  const opts = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (VALUED.includes(a)) {
      if (i + 1 >= args.length) throw usage(`${a} needs a value`);
      opts[a.slice(2)] = args[++i];
    } else if (FLAGS.includes(a)) opts[a.slice(2)] = true;
    else if (a.startsWith('--')) throw usage(`${a.slice(0, 30)} is not an option of hoprig store`);
    else pos.push(a);
  }
  return { pos, opts };
}
const usage = (why) => Object.assign(new Error(`${why}\n${USAGE}`), { usage: true });

/**
 * deps (tests only): { out, err, cwd, projectsDir, ask, play, asc, tools }. → the exit code.
 */
export async function main(args, deps = {}) {
  const out = deps.out || ((l) => console.log(l));
  const err = deps.err || ((l) => console.error(l));
  try {
    return await run(args, deps, out);
  } catch (e) {
    err(e.usage ? e.message : `hoprig store: ${e.message}`);
    if (e.detail) err(`  the store said: ${String(e.detail).slice(0, 600)}`);
    return e.usage ? 2 : 1;
  }
}

async function run(args, deps, out) {
  const [cmd, ...rest] = args;
  if (!cmd) throw usage('name what to do');
  const { pos, opts } = parse(rest);
  const where = { cwd: deps.cwd || process.cwd(), projectsDir: deps.projectsDir || projectsIn(loadConfig()) };
  const moved = moveOldAppleKey();
  if (moved) out(DONE.appleKeyMoved(moved.keyId));

  if (cmd === 'key') {
    const [kind, file] = pos;
    if (kind === 'play' && file) {
      const k = keepPlayKey(file);
      out(k.kind === 'service' ? DONE.playKeyService(k.email) : DONE.playKeyUser);
      return 0;
    }
    if (kind === 'apple' && file && opts.issuer) {
      const k = keepAppleKey(file, opts.issuer);
      out(DONE.appleKey(k.keyId));
      return 0;
    }
    throw usage('hoprig store key play <file>, or hoprig store key apple <AuthKey_ID.p8> --issuer <issuer id>');
  }

  if (cmd === 'doctor') {
    let app;
    try {
      app = resolveApp(pos[0], where);
    } catch (e) {
      if (pos[0]) throw e;
      app = { name: '.', root: where.cwd };
    }
    let play = null;
    if (opts.online) {
      try {
        play = playOf(deps);
      } catch {
        /* no key: the doctor says so */
      }
    }
    const d = await doctor(app.root, { online: !!opts.online, play, tools: deps.tools || toolsDir() });
    if (opts.json) out(JSON.stringify(d, null, 2));
    else for (const l of doctorLines(d)) out(l);
    return d.ready.play || d.ready.apple ? 0 : 1;
  }

  const app = resolveApp(pos[0], where);
  if (cmd === 'status') {
    const states = listStates(app.root);
    if (opts.json) {
      out(JSON.stringify({ app: app.name, releases: states, journal: readJournal(app.name).slice(-20) }, null, 2));
      return 0;
    }
    if (!states.length) out(DONE.noRelease(app.name));
    for (const s of states) {
      out(`${app.name} ${s.version}`);
      for (const st of ['play', 'apple']) {
        const steps = Object.entries(s[st].steps);
        if (!steps.length) continue;
        out(`  ${STORE_NAME[st]}: ${steps.map(([n, v]) => `${n} ${v.state}`).join(', ')}`);
        if (s[st].review) out(`    review: ${REVIEW[s[st].review.state] || REVIEW.unknown}${s[st].review.reason ? `: ${s[st].review.reason}` : ''}`);
      }
    }
    return 0;
  }

  if (cmd === 'review') {
    const r = await lookReview(app, { version: opts.version }, deps);
    for (const st of ['play', 'apple']) if (r[st]) out(`${STORE_NAME[st]}: ${app.name} ${r.version} ${REVIEW[r[st].state] || REVIEW.unknown}${r[st].reason ? `: ${r[st].reason}` : ''}${r[st].link ? `\n  ${r[st].link}` : ''}`);
    if (!r.play && !r.apple) out(DONE.nothingSent(app.name, r.version));
    return 0;
  }

  if (!['upload', 'promote', 'submit'].includes(cmd)) throw usage(`${String(cmd).slice(0, 30)} is not a command of hoprig store`);
  const version = versionOf(app.root, opts.version);
  let line;
  if (cmd === 'upload') {
    if (opts.play && opts.apple) throw usage('--play or --apple, not both (neither: both stores of store/store.json)');
    const stores = storesOf(app, opts.play ? 'play' : opts.apple ? 'apple' : null);
    line = CARD.upload(app.name, version, stores, opts.track || 'internal');
    await yes(line, deps);
    const r = await upload(app, { stores, version, track: opts.track, aab: opts.aab, ipa: opts.ipa, listing: !!opts.listing }, deps);
    if (r.done.length) out(DONE.uploaded(app.name, r.version, r.done));
    for (const x of r.rebuilt) out(DONE.rebuilt(app.name, r.version, x.store, x.from, x.to));
    for (const x of r.same) out(DONE.already(app.name, r.version, x.store, x.build));
    return 0;
  }
  if (cmd === 'promote') {
    const share = Number(opts.share);
    if (!opts.share || !Number.isInteger(share) || share < 1 || share > 100) throw usage(said.share);
    line = CARD.promote(app.name, version, share);
    await yes(line, deps);
    await promote(app, { version, share }, deps);
    out(DONE.promoted(app.name, version, share));
    return 0;
  }
  line = CARD.submit(app.name, version);
  await yes(line, deps);
  await submit(app, { version }, deps);
  out(DONE.submitted(app.name, version));
  return 0;
}

/** The person's yes on his own terminal for `line`, or a refusal that says the other way (the card). */
async function yes(line, deps) {
  const ask = deps.ask !== undefined ? deps.ask : terminalAsk();
  if (!ask) throw new Error(`${said.yours}. ${said.notConfirmed}`);
  let a;
  try {
    a = await ask(`${line}.\nType yes to send it: `);
  } catch {
    throw new Error(`${said.yours}. ${said.notConfirmed}`);
  }
  if (String(a).trim().toLowerCase() !== 'yes') throw new Error(said.notConfirmed);
}
