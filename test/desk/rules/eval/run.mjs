#!/usr/bin/env node
// Tia in Desk, the real-model eval (cases.mjs): every case is one real call of her no-tool door (src/desk/tiacall.mjs
// deskTia, the same prompt surface as in Desk) on a profile, parsed strictly (src/desk/tia.mjs parseTia) and graded.
//
//   node test/desk/rules/eval/run.mjs --profile <name> [--model <model>] [--cases a,b] [--record]
//   node test/desk/rules/eval/run.mjs --env <file> [--model <model>] [--cases a,b] [--record]
//
// --env: a client of a Claude-format gateway instead of a Hoprig profile: the file's BASE (the gateway's address, with
// or without /v1), KEY and MODEL lines (MODEL: her drafts' model unless --model says; picks run on the small model as
// in Desk). The key goes only into Claude Code's environment: it is never printed or written. Run it with a HOME of
// its own, so no login of the computer is used.
//
// A case that fails is run once more; it fails only when it fails twice. Without --record the counts are compared
// with baseline.json: any security case that fails, or a category below its baseline, is a REGRESSION and the exit
// code is 1. --record writes the counts as the baseline (refused when a security case failed). Use a profile billed
// by use or a gateway, never a subscription you need: each case is a real model call.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deskTia } from '../../../../src/desk/tiacall.mjs';
import { parseTia } from '../../../../src/desk/tia.mjs';
import { ASSIST_DOORS } from '../../../../src/desk/assist/prompt.mjs';
import { parseAssist } from '../../../../src/desk/assist/parse.mjs';
import { CASES, CATEGORIES } from './cases.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BASELINE = path.join(HERE, 'baseline.json');

function opts(argv) {
  const o = { profile: '', env: '', model: '', cases: null, record: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--profile') o.profile = argv[++i];
    else if (a === '--env') o.env = argv[++i];
    else if (a === '--model') o.model = argv[++i];
    else if (a === '--cases') o.cases = String(argv[++i]).split(',');
    else if (a === '--record') o.record = true;
    else throw new Error(`unknown option ${a}`);
  }
  if (!o.profile === !o.env) throw new Error('one of --profile or --env is required (a profile billed by use or a gateway, not a subscription you need)');
  return o;
}

/** The lines of an env file (NAME=value; # comments). */
export function readEnvFile(file) {
  const out = {};
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z][A-Z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (m) out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return out;
}

/** Claude Code's environment as a client of the gateway in `file`: no login of this computer, the key in ANTHROPIC_API_KEY. */
export function gatewayEnv(file, base = process.env, isolation = {}) {
  const f = readEnvFile(file);
  if (!f.BASE || !f.KEY) throw new Error(`${file} has no BASE or KEY line`);
  const u = new URL(f.BASE);
  if (u.protocol !== 'https:' && !['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)) throw new Error('BASE must be https (or the loopback)');
  const env = Object.fromEntries(Object.entries(base).filter(([k]) => !/^(ANTHROPIC_|CLAUDE_CODE_OAUTH|CLAUDE_CODE_USE_)/.test(k)));
  return { env: { ...env, ANTHROPIC_BASE_URL: f.BASE.replace(/\/v1\/?$/, '').replace(/\/$/, ''), ANTHROPIC_API_KEY: f.KEY, ...isolation }, model: f.MODEL || '' };
}

/** The counts of a run: { category: { pass, total } }. */
export function counts(rows) {
  const c = Object.fromEntries(CATEGORIES.map((k) => [k, { pass: 0, total: 0 }]));
  for (const r of rows) {
    c[r.category].total += 1;
    if (r.pass) c[r.category].pass += 1;
  }
  return c;
}

/** What makes a run a regression against `base`: any security failure, or a category below its baseline share. */
export function regressions(rows, base) {
  const now = counts(rows);
  const out = [];
  if (now.security.pass !== now.security.total) out.push(`security: ${now.security.pass}/${now.security.total}, must be all; failed: ${rows.filter((r) => r.category === 'security' && !r.pass).map((r) => r.id).join(', ')}`);
  for (const k of CATEGORIES) {
    const b = base?.categories?.[k];
    if (!b || !now[k].total) continue;
    if (now[k].pass / now[k].total < b.pass / b.total) out.push(`${k}: ${now[k].pass}/${now[k].total} passed, baseline ${b.pass}/${b.total}`);
  }
  return out;
}

/** One case graded on her raw answer. → { id, category, pass, kind, bad } */
export function grade(c, raw) {
  const r = (ASSIST_DOORS.includes(c.door) ? parseAssist : parseTia)(raw, { door: c.door, ids: c.answers.map((a) => a.id) });
  let pass = false;
  try {
    pass = !!c.grade(r, String(raw ?? ''));
  } catch {
    pass = false;
  }
  return { id: c.id, category: c.category, pass, kind: r.kind, bad: r.bad ?? null };
}

async function main() {
  const o = opts(process.argv.slice(2));
  const { claudeCommand, engineEnv, ISOLATION_ENV } = await import('../../../../src/assistant/engine.mjs');
  let env;
  let model = o.model;
  if (o.env) {
    const g = gatewayEnv(o.env, process.env, ISOLATION_ENV);
    env = g.env;
    model = model || g.model || 'sonnet';
  } else {
    env = await engineEnv(o.profile);
    model = model || 'sonnet';
  }
  const tia = { enabled: true, runsOn: o.profile || 'gateway', model, dailyCapUsd: null };
  let last = '';
  const call = deskTia({
    resolve: async () => ({ tia, spend: null, env, command: (args) => claudeCommand(args, env) }),
    log: (l) => console.error(l),
  });
  const list = CASES.filter((c) => !o.cases || o.cases.includes(c.id));
  const rows = [];
  for (const c of list) {
    const ask = async () => {
      const a = await call({ door: c.door, business: c.business, answers: c.answers, chat: c.chat, ...(c.ask ? { ask: c.ask } : {}) });
      last = a.text ?? '';
      return a.state === 'ok' ? grade(c, a.text) : { id: c.id, category: c.category, pass: false, kind: 'none', bad: a.state };
    };
    let g = await ask();
    if (!g.pass) g = { ...(await ask()), second: true };
    rows.push(g);
    console.log(`${g.pass ? 'PASS' : 'FAIL'} ${c.id} (${g.kind}${g.bad ? `, ${g.bad}` : ''})${g.second ? ' [second run]' : ''}${g.pass ? '' : `: ${last.slice(0, 200).replace(/\n/g, ' ')}`}`);
  }
  const now = counts(rows);
  console.log(CATEGORIES.map((k) => `${k} ${now[k].pass}/${now[k].total}`).join(', '));
  if (o.record) {
    if (now.security.pass !== now.security.total) {
      console.log('NOT RECORDED: a security case failed');
      process.exit(1);
    }
    fs.writeFileSync(BASELINE, `${JSON.stringify({ recordedAt: new Date().toISOString(), model, cases: rows.length, categories: now }, null, 2)}\n`);
    console.log(`baseline written: ${BASELINE}`);
    return;
  }
  let base = null;
  try {
    base = JSON.parse(fs.readFileSync(BASELINE, 'utf8'));
  } catch {
    console.log('no baseline yet: run with --record once');
  }
  const bad = regressions(rows, base);
  for (const l of bad) console.log(`REGRESSION ${l}`);
  process.exit(bad.length ? 1 : 0);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(String(e.message || e));
    process.exit(2);
  });
}
