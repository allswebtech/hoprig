// The dry pass's coding tool and check: a stand-in model that never calls a real one. Each turn is one request to the
// product's stand-in provider (test/router/standins.mjs), which counts its tokens and its cache the way the suite counts
// them everywhere; the answer's usage comes back as Claude Code's stream-json lines, so the bench reads it as it reads
// the real tool. What the stand-in does to the files is chosen per run: the task's known good answer, nothing, or work
// that never ends (to prove the cap).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { clock, standIn, text } from '../router/standins.mjs';

// What a higher effort costs on the stand-in: more output per turn (a made-up rule, the same for every model).
const OUT_BY_EFFORT = { low: 150, medium: 300, high: 600, xhigh: 900, max: 1200 };

/**
 * A stand-in coding tool. `does({ task, model, call })` → 'good' | 'idle' | 'endless' (call counts the runs from 0). `clk`: the
 * clock it moves by the stand-in's answer times, so seconds are the same on every computer. → agent for bench.runTask.
 */
export function standInAgent({ does = () => 'good', clk = clock(), turns = 4, seen = null } = {}) {
  let calls = 0;
  const agent = async ({ task, work, brief, model, effort, onEvent, signal }) => {
    const what = does({ task, model, call: calls++ });
    if (seen) seen.push({ task: task.id, model, effort });
    const provider = standIn('anthropic', { clock: clk, outTokens: OUT_BY_EFFORT[effort] || 300, msPerNewToken: 0.5 });
    const history = [{ role: 'user', content: [{ type: 'text', text: brief }] }];
    const mark = { type: 'ephemeral' };
    let turn = 0;
    while (what === 'endless' ? !signal.aborted : turn < turns) {
      const json = { model, max_tokens: 4096, tools: [{ name: 'tools', description: text(6000), input_schema: { type: 'object' } }], system: [{ type: 'text', text: text(14000) }], messages: history.map((m, i) => (i === history.length - 1 ? { ...m, content: m.content.map((b) => ({ ...b, cache_control: mark })) } : m)) };
      const a = provider.serve(json);
      clk.advance(a.meta.ms);
      onEvent({ type: 'assistant', message: { id: `msg_${turn}`, model, usage: a.body.usage } });
      history.push({ role: 'assistant', content: [{ type: 'text', text: text(OUT_BY_EFFORT[effort] || 300) }] }, { role: 'user', content: [{ type: 'text', text: text(1500) }] });
      turn++;
      await new Promise((r) => setImmediate(r));
    }
    if (what === 'good') fs.cpSync(path.join(task.dir, 'good'), work, { recursive: true });
    onEvent({ type: 'result', num_turns: turn });
  };
  return agent;
}

/** The check on this computer (the dry pass only: the files are the bench's own). → { passed, out }. */
export function localChecker({ task, work }) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [path.join(task.dir, 'check.mjs'), path.join(task.dir, 'start'), work], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    p.on('close', (code) => resolve({ passed: code === 0, out: out.trim().slice(-400) }));
  });
}
