// Asks Claude Code the migration owner's question over Twinform's MCP server, once, and keeps the
// record for the gallery: the question, the Twinform tools Claude chose to call, the counts the
// tool returned and Claude's answer.
//
//   node tools/ask_mcp.js           writes devpost/gallery/captures/mcp-what-is-left.json
//   node tools/ask_mcp.js --skill   writes devpost/gallery/captures/mcp-skill.json
//
// With --skill the question does not name Twinform: the folder holds skills/catalog-cutover as a
// Claude Code project skill (the same file the Rovo agent uses), and the record shows whether
// Claude picked the skill and the tools from the question alone. That is the skill working for a
// third-party agent.
//
// It runs `claude -p` (print mode: no dialog is shown, so nothing is answered on anyone's behalf
// and no saved setting changes) from an empty folder, with the Twinform MCP server already added
// to Claude Code (README, "Ask Twinform from Claude Code (MCP)"). Only Twinform's read tools are
// allowed: rebuild-item, which spends Forge LLM, is not.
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
const OUT = fileURLToPath(new URL(`../devpost/gallery/captures/${SKILL ? 'mcp-skill' : 'mcp-what-is-left'}.json`, import.meta.url));
const QUESTION = SKILL ? 'What is left before we switch ServiceNow off? Answer in under 70 words.'
  : 'What is left before we switch ServiceNow off? Use the twinform tools, and answer in under 70 words.';
// Forge puts the environment in each tool's name.
const TOOLS = ['what-is-left', 'list-items', 'item-status'].map((t) => `mcp__twinform__${t}_${process.env.TWINFORM_ENV || 'development'}`);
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
const child = process.platform === 'win32' && !process.env.CLAUDE_EXE ? spawn([exe, ...args].join(' '), { ...opts, shell: true }) : spawn(exe, args, opts);
child.stdin.end(QUESTION);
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

// The Twinform tools Claude called, in order, with what each returned.
const uses = events.filter((e) => e.type === 'assistant').flatMap((e) => e.message.content.filter((c) => c.type === 'tool_use' && c.name.startsWith('mcp__twinform__')));
const results = new Map(events.filter((e) => e.type === 'user').flatMap((e) => (Array.isArray(e.message.content) ? e.message.content : []).filter((c) => c.type === 'tool_result')).map((c) => [c.tool_use_id, c]));
const text = (c) => (typeof c.content === 'string' ? c.content : (c.content || []).map((x) => x.text || '').join(''));
const calls = uses.map((u) => {
  const r = results.get(u.id);
  let counts = null;
  try {
    const j = JSON.parse(text(r));
    counts = { readAt: j.readAt, items: j.items, canGoNow: j.canGoNow, published: j.published, waitForAPerson: j.waitForAPerson, notExplainedYet: j.notExplainedYet };
  } catch { /* a tool other than what-is-left: keep only that it was called */ }
  return { tool: u.name.replace(/^mcp__twinform__/, ''), input: u.input, isError: !!r?.is_error, counts };
});
if (!calls.length) throw new Error('Claude answered without calling a Twinform tool');
const answer = final.result.trim();
if (PRIVATE.test(answer)) throw new Error('the answer names the ServiceNow instance or an email address; nothing was written');

// With --skill: whether Claude Code loaded the skill, and whether Claude chose it.
const skillCalls = events.filter((e) => e.type === 'assistant').flatMap((e) => e.message.content.filter((c) => c.type === 'tool_use' && c.name === 'Skill')).map((c) => c.input?.skill || c.input?.command || '');
const skill = SKILL ? { loaded: (init.skills || init.slash_commands || []).some((s) => String(s.name || s).includes('catalog-cutover')), invoked: skillCalls.some((s) => s.includes('catalog-cutover')) } : undefined;
const record = { askedAt: new Date().toISOString(), client: `Claude Code ${init.claude_code_version}, claude -p`, model: init.model, question: QUESTION, skill, calls, answer };
writeFileSync(OUT, `${JSON.stringify(record, null, 2)}\n`);
console.log(`wrote ${OUT}: ${calls.map((c) => c.tool).join(', ')}${skill ? `; skill loaded ${skill.loaded}, invoked ${skill.invoked}` : ''}`);
