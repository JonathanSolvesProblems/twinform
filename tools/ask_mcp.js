// Asks Claude Code the migration owner's question over Twinform's MCP server, once, and keeps the
// record for the gallery: the question, the Twinform tools Claude chose to call, the counts the
// tool returned and Claude's answer.
//
//   node tools/ask_mcp.js           writes devpost/gallery/captures/mcp-what-is-left.json
//   node tools/ask_mcp.js --skill   writes devpost/gallery/captures/mcp-skill.json
//   node tools/ask_mcp.js --decide  writes devpost/gallery/captures/mcp-decide.json
//
// With --decide the owner of one form says what it should do instead, and Claude hands that to
// Twinform's agent with rebuild-item. This is a paid agent run, so it is the only mode allowed to
// call that tool, and it runs only with TWINFORM_PAID_RUN=1. The run takes a while, so a second
// turn of the same conversation asks what changed.
//
// With --skill the question does not name Twinform: the folder holds skills/catalog-cutover as a
// Claude Code project skill (the same file the Rovo agent uses), and the record shows whether
// Claude picked the skill and the tools from the question alone. That is the skill working for a
// third-party agent.
//
// It runs `claude -p` (print mode: no dialog is shown, so nothing is answered on anyone's behalf
// and no saved setting changes) from an empty folder, with the Twinform MCP server already added
// to Claude Code (README, "Ask Twinform from Claude Code (MCP)"). Except with --decide, only
// Twinform's read tools are allowed: rebuild-item, which spends Forge LLM, is not.
// No API key is passed, so it uses the normal Claude Code sign-in. Set CLAUDE_EXE to use another
// claude binary.
//
// The tool's result names the ServiceNow instance it read; the record keeps the counts and drops
// that, and the record is refused if Claude's answer names the instance or an email address.

import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SKILL = process.argv.includes('--skill');
const DECIDE = process.argv.includes('--decide');
if (DECIDE && process.env.TWINFORM_PAID_RUN !== '1') throw new Error('--decide starts a paid agent run: set TWINFORM_PAID_RUN=1 to allow it');
const OUT = fileURLToPath(new URL(`../devpost/gallery/captures/${DECIDE ? 'mcp-decide' : SKILL ? 'mcp-skill' : 'mcp-what-is-left'}.json`, import.meta.url));
// What the owner decided on New Starter Kit, which ServiceNow asks only of someone who works remotely.
const DECISION = 'The owner of New Starter Kit decided: always ask where the equipment should be shipped, even when they do not work remotely. Have Twinform change the form.';
const FOLLOW_UP = 'What changed on New Starter Kit, and what is left before it can go on the portal? Answer in under 60 words.';
const QUESTION = DECIDE ? DECISION : SKILL ? 'What is left before we switch ServiceNow off? Answer in under 70 words.'
  : 'What is left before we switch ServiceNow off? Use the twinform tools, and answer in under 70 words.';
// Forge puts the environment in each tool's name.
const TOOLS = ['what-is-left', 'list-items', 'item-status', ...(DECIDE ? ['rebuild-item'] : [])].map((t) => `mcp__twinform__${t}_${process.env.TWINFORM_ENV || 'development'}`);
const PRIVATE = /service-now\.com|dev\d{5,}|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-z]{2,}/i;

const env = { ...process.env };
delete env.ANTHROPIC_API_KEY;
const exe = process.env.CLAUDE_EXE || (process.platform === 'win32' ? 'claude.cmd' : 'claude');
// The question goes in on stdin, so no argument holds a space and no shell quoting is needed.
const args = ['-p', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'default', '--allowedTools', [...TOOLS, ...(SKILL ? ['Skill'] : [])].join(',')];
const cwd = mkdtempSync(join(tmpdir(), 'twinform-ask-'));
if (SKILL) {
  mkdirSync(join(cwd, '.claude', 'skills', 'catalog-cutover'), { recursive: true });
  copyFileSync(fileURLToPath(new URL('../skills/catalog-cutover/SKILL.md', import.meta.url)), join(cwd, '.claude', 'skills', 'catalog-cutover', 'SKILL.md'));
}
const opts = { cwd, env, stdio: ['pipe', 'pipe', 'inherit'] };
// On Windows claude is a .cmd script, which only a shell runs; the arguments hold no space or
// shell character, so they are passed as one command line.
async function ask(question, more = []) {
  const all = [...args, ...more];
  const child = process.platform === 'win32' && !process.env.CLAUDE_EXE ? spawn([exe, ...all].join(' '), { ...opts, shell: true }) : spawn(exe, all, opts);
  child.stdin.end(question);
  let raw = '';
  child.stdout.on('data', (d) => { raw += d; });
  const timer = setTimeout(() => child.kill(), 240000);
  const code = await new Promise((done) => child.on('exit', done));
  clearTimeout(timer);
  const events = raw.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const init = events.find((e) => e.type === 'system' && e.subtype === 'init');
  const server = init?.mcp_servers?.find((s) => s.name === 'twinform');
  if (server?.status !== 'connected') throw new Error(`the twinform MCP server is ${server?.status || 'not configured'} in Claude Code`);
  const final = events.find((e) => e.type === 'result');
  if (code !== 0 || final?.subtype !== 'success') throw new Error(`claude -p ended with ${code}, ${final?.subtype || 'no result'}`);
  return { events, init, final };
}
const { events, init, final } = await ask(QUESTION);

// The Twinform tools Claude called, in order, with what each returned.
const callsIn = (events) => {
  const uses = events.filter((e) => e.type === 'assistant').flatMap((e) => e.message.content.filter((c) => c.type === 'tool_use' && c.name.startsWith('mcp__twinform__')));
  const results = new Map(events.filter((e) => e.type === 'user').flatMap((e) => (Array.isArray(e.message.content) ? e.message.content : []).filter((c) => c.type === 'tool_result')).map((c) => [c.tool_use_id, c]));
  const text = (c) => (typeof c.content === 'string' ? c.content : (c.content || []).map((x) => x.text || '').join(''));
  return uses.map((u) => {
  const r = results.get(u.id);
  let counts = null;
  try {
    const j = JSON.parse(text(r));
    counts = { readAt: j.readAt, items: j.items, canGoNow: j.canGoNow, published: j.published, waitForAPerson: j.waitForAPerson, notExplainedYet: j.notExplainedYet };
  } catch { /* a tool other than what-is-left: keep only that it was called */ }
  return { tool: u.name.replace(/^mcp__twinform__/, ''), input: u.input, isError: !!r?.is_error, counts };
  });
};
const calls = callsIn(events);
if (!calls.length) throw new Error('Claude answered without calling a Twinform tool');
const answer = final.result.trim();
if (PRIVATE.test(answer)) throw new Error('the answer names the ServiceNow instance or an email address; nothing was written');

// With --skill: whether Claude Code loaded the skill, and whether Claude chose it.
const skillCalls = events.filter((e) => e.type === 'assistant').flatMap((e) => e.message.content.filter((c) => c.type === 'tool_use' && c.name === 'Skill')).map((c) => c.input?.skill || c.input?.command || '');
const skill = SKILL ? { loaded: (init.skills || init.slash_commands || []).some((s) => String(s.name || s).includes('catalog-cutover')), invoked: skillCalls.some((s) => s.includes('catalog-cutover')) } : undefined;
// With --decide: the run is queued by the first turn; the second asks about it once it is done.
let then = null;
if (DECIDE) {
  if (!calls.some((c) => c.tool.startsWith('rebuild-item') && !c.isError)) throw new Error('Claude did not start the run');
  await new Promise((r) => setTimeout(r, 75000));
  const next = await ask(FOLLOW_UP, ['--resume', final.session_id]);
  then = { question: FOLLOW_UP, calls: callsIn(next.events), answer: next.final.result.trim() };
  if (PRIVATE.test(then.answer)) throw new Error('the answer names the ServiceNow instance or an email address; nothing was written');
}
const record = { askedAt: new Date().toISOString(), client: `Claude Code ${init.claude_code_version}, claude -p`, model: init.model, question: QUESTION, skill, calls, answer, ...(then ? { then } : {}) };
writeFileSync(OUT, `${JSON.stringify(record, null, 2)}\n`);
console.log(`wrote ${OUT}: ${calls.map((c) => c.tool).join(', ')}${skill ? `; skill loaded ${skill.loaded}, invoked ${skill.invoked}` : ''}`);
