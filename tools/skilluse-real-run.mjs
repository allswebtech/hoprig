#!/usr/bin/env node
// Dev-only (not in the published package, not part of npm test): does a helper of a Lead chat have the skills, and is
// it told to use them? The real Claude Code, one stand-in provider (test/standin/claude-sse.mjs), a temporary project
// with one made-up skill, and Lead's own start arguments (src/models/lead.mjs startArgs). The stand-in answers the
// lead with a call of the helper hoprig-runner and records the helper's request. Run it by hand after every update of
// Claude Code:
//   node tools/skilluse-real-run.mjs [--claude <path of claude>]
// It passes when the helper's request holds the Skill tool, the made-up skill's name and the helper's sentence about
// skills, and the lead's words hold the lead's sentence. Everything runs in a folder of its own under the system's
// temporary folder (its own HOME and Claude config, a made-up key): nothing of the person's setup is read or written.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SKILL = 'made-up-release-notes';
const LEAD_SENTENCE = 'Where an installed skill fits a part, name it in that part\'s brief';
const HELPER_SENTENCE = 'Where an installed skill fits this part, or the brief names one, use it before working by hand.';
const HELPER = 'hoprig-runner';

const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : null;
};
const onPath = (prog) => (process.env.PATH || '').split(path.delimiter).map((d) => path.join(d, prog)).find((f) => fs.existsSync(f));
const claude = arg('--claude') || onPath('claude');
if (!claude) {
  console.log('no claude found: give its path with --claude');
  process.exit(2);
}

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'skilluse-real-')));
const home = path.join(root, 'home');
const config = path.join(root, 'claude');
const project = path.join(root, 'project');
for (const d of [home, config, path.join(project, '.claude', 'skills', SKILL)]) fs.mkdirSync(d, { recursive: true });
// Hoprig's own code reads its folders from these: set before it is loaded, so it never sees the person's.
for (const [k, d] of [['HOME', home], ['CLAUDE_CONFIG_DIR', config], ['HOPRIG_CONFIG_DIR', 'config'], ['HOPRIG_STATE_DIR', 'state'], ['HOPRIG_PROFILES_DIR', 'profiles'], ['HOPRIG_WORKSPACE_DIR', 'workspace']]) {
  const dir = path.isAbsolute(d) ? d : path.join(root, d);
  fs.mkdirSync(dir, { recursive: true });
  process.env[k] = dir;
}
const { claudeSse } = await import('../test/standin/claude-sse.mjs');
const { agentsFor, leadWords, pickTiers } = await import('../src/models/tiers.mjs');
const { startArgs } = await import('../src/models/lead.mjs');
fs.writeFileSync(path.join(project, '.claude', 'skills', SKILL, 'SKILL.md'), `---\nname: ${SKILL}\ndescription: Writes release notes for this made-up project. Use when asked for release notes.\n---\n\n# Release notes\n\nList the changes since the last tag.\n`);

const textOf = (x) => (typeof x === 'string' ? x : Array.isArray(x) ? x.map((b) => (b && typeof b.text === 'string' ? b.text : '')).join('\n') : '');
const toolNames = (json) => (Array.isArray(json && json.tools) ? json.tools.map((t) => t && t.name).filter(Boolean) : []);
const isHelper = (json) => textOf(json && json.system).includes('You do one part of a larger task, handed to you by the lead');
const isLead = (json) => textOf(json && json.system).includes('You lead this task.');

let handed = false;
let helperReq = null;
let leadSystem = '';
const standin = await claudeSse({
  name: 'skilluse',
  answer: ({ json }) => {
    if (isHelper(json)) {
      helperReq ||= json;
      return { text: 'The part is done.' };
    }
    if (isLead(json) && !handed) {
      const agent = toolNames(json).find((n) => n === 'Agent' || n === 'Task');
      if (agent) {
        handed = true;
        leadSystem = textOf(json.system);
        return { tool: { name: agent, input: { subagent_type: HELPER, description: 'Write the release notes', prompt: 'Write the release notes of this project.' } } };
      }
    }
    return { text: 'ok' };
  },
});

const tiers = pickTiers({ models: ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5', 'claude-fable-5'].map((id) => ({ id, label: '' })) });
const plan = { can: true, tiers, agents: agentsFor(tiers), words: leadWords(tiers) };
const args = ['-p', 'Write the release notes of this project.', '--output-format', 'stream-json', '--verbose', '--max-turns', '4', '--model', 'claude-opus-5-5', ...startArgs(plan)];
const env = {
  PATH: [path.dirname(process.execPath), '/usr/bin', '/bin'].join(path.delimiter), HOME: home, CLAUDE_CONFIG_DIR: config,
  ANTHROPIC_BASE_URL: standin.url, ANTHROPIC_API_KEY: ['sk', 'made-up-for-a-test-run'].join('-'), DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1',
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_AUTOUPDATER: '1',
};

let version = null;
let initSkills = null;
const out = await new Promise((resolve) => {
  const p = spawn(claude, args, { cwd: project, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let buf = '';
  p.stdout.on('data', (d) => {
    buf += d;
    for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      try {
        const m = JSON.parse(line);
        if (m.type === 'system' && m.subtype === 'init') {
          version = m.claude_code_version || null;
          initSkills = (m.skills || []).map((s) => String(s.name || s));
        }
      } catch {
        /* not a line of JSON */
      }
    }
  });
  p.stderr.resume();
  const timer = setTimeout(() => p.kill('SIGTERM'), 120000);
  p.on('close', (code) => {
    clearTimeout(timer);
    resolve(code);
  });
});
await standin.close();

const helperText = helperReq ? JSON.stringify(helperReq) : '';
const checks = [
  ['the lead was given its sentence about skills', leadSystem.includes(LEAD_SENTENCE)],
  [`the lead handed a part to ${HELPER}`, handed],
  ['the helper asked the provider', !!helperReq],
  ['the helper has the Skill tool', toolNames(helperReq).includes('Skill')],
  [`the helper is given the made-up skill's name (${SKILL})`, helperText.includes(SKILL)],
  ['the helper\'s prompt holds its sentence about skills', textOf(helperReq && helperReq.system).includes(HELPER_SENTENCE)],
];
console.log(`Claude Code ${version || 'version not said'} (exit ${out}); its own list at the start ${initSkills && initSkills.includes(SKILL) ? 'holds' : 'lacks'} ${SKILL}`);
console.log(`requests to the stand-in: ${standin.log.length}`);
for (const [what, ok] of checks) console.log(`${ok ? 'yes' : 'NO '}  ${what}`);
fs.rmSync(root, { recursive: true, force: true });
const bad = checks.filter(([, ok]) => !ok).length;
console.log(bad ? `${bad} check(s) failed` : 'every check passed');
process.exit(bad ? 1 : 0);
