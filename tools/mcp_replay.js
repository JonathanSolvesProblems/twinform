// Turns a recorded MCP run (devpost/gallery/captures/mcp-skill.json, written by tools/ask_mcp.js)
// into a page that replays it as a terminal: the question typed, the skill chosen, Twinform's
// tool called with the counts it returned, the answer streamed. The demo video films this page
// (tools/broll.js record ... --url file:///.../devpost/gallery/mcp-replay.html), so the MCP bonus
// is shown moving, from the real record, without filming another product's interface or logo
// (the rules forbid third-party trademarks in the video). The page says it is a replay and names
// the record it plays; nothing in it is typed by hand.
//
//   node tools/mcp_replay.js [captures file]   writes devpost/gallery/mcp-replay.html

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { blurBrands } from './brands.js';

const src = process.argv[2] || 'devpost/gallery/captures/mcp-skill.json';
const rec = JSON.parse(readFileSync(src, 'utf8'));
const OUT = fileURLToPath(new URL('../devpost/gallery/mcp-replay.html', import.meta.url));

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
// The question exactly as asked, its length instruction included: this is labelled a replay of
// the recorded run, and slide 07 shows the same words.
const question = rec.question;
// A link in the answer, written out or as Markdown, is shown as the work item key it points at,
// not the site's address. Each line of a list is a line of its own, with a bullet.
const answer = rec.answer.replace(/\[([^\]]+)\]\(https?:\/\/[^)\s]+\)/g, '$1').replace(/https?:\/\/[^\s)]+\/browse\/([A-Z][A-Z0-9]+-\d+)/g, '$1');
const paras = answer.split(/\n+/).map((p) => p.trim().replace(/^[-*]\s+/, '• ')).filter(Boolean).map((p) => blurBrands(esc(p)).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\b([A-Z][A-Z0-9]+-\d+)\b/g, '<u>$1</u>'));
const counts = rec.calls.map((c) => c.counts || {});
const when = new Date(rec.askedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

const calls = rec.calls.map((c, i) => {
  const k = counts[i];
  const line = [k.items != null && `${k.items} items`, k.canGoNow != null && `${k.canGoNow} can go now`, k.waitForAPerson != null && `${k.waitForAPerson} wait for a person`, k.notExplainedYet != null && `${k.notExplainedYet} not explained yet`].filter(Boolean).join(' · ');
  return `<div class="step call" data-wait="900"><span class="dot"></span>twinform · <b>${esc(c.tool.replace(/_(development|staging|production)$/, ''))}</b>${c.isError ? ' <span class="err">error</span>' : ''}</div>
  <div class="step result" data-wait="1100">↳ ${esc(line)}</div>`;
}).join('\n');

const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Twinform over MCP (replay)</title>
<style>
  * { box-sizing: border-box; margin: 0; }
  body { width: 100vw; height: 100vh; overflow: hidden; background: #F5F3EE; color: #16181D; font-family: Bahnschrift, 'Segoe UI', sans-serif; padding: 40px 64px; }
  h1 { font-size: 46px; font-weight: 600; letter-spacing: -0.01em; }
  .sub { margin-top: 12px; font-size: 24px; color: #5A5F68; font-family: 'Segoe UI', sans-serif; }
  .badge { display: inline-block; margin-top: 18px; padding: 6px 12px; border: 1.5px solid #16181D; border-radius: 8px; font-family: 'Cascadia Mono', Consolas, monospace; font-size: 15.5px; }
  .term { margin-top: 24px; height: calc(100vh - 250px); background: #16181D; border-radius: 16px; padding: 30px 40px; color: #E8E6E1; font-family: 'Cascadia Mono', Consolas, monospace; font-size: 22px; line-height: 1.5; overflow: hidden; }
  .step { opacity: 0; transform: translateY(6px); transition: opacity .35s, transform .35s; margin-bottom: 14px; }
  .step.on { opacity: 1; transform: none; }
  .ask { color: #FFFFFF; } .ask .p { color: #0F8A5F; }
  .skill { color: #9AA0A8; } .skill b { color: #E8E6E1; font-weight: 600; }
  .call b { color: #FFFFFF; } .dot { display: inline-block; width: 12px; height: 12px; border-radius: 6px; background: #0F8A5F; margin-right: 12px; vertical-align: 2px; }
  .result { color: #9AA0A8; padding-left: 26px; }
  .answer p { margin-bottom: 10px; font-family: 'Segoe UI', sans-serif; font-size: 25px; line-height: 1.42; color: #E8E6E1; }
  .tf-blur { filter: blur(7px); }
  .answer b { color: #FFFFFF; } .answer u { text-decoration-color: #0F8A5F; text-underline-offset: 4px; }
  .err { color: #E5484D; }
  .cursor { display: inline-block; width: 12px; height: 26px; background: #E8E6E1; vertical-align: -4px; animation: blink 1s steps(1) infinite; }
  @keyframes blink { 50% { opacity: 0; } }
</style></head><body>
<h1>Any MCP client can ask Twinform what is left</h1>
<div class="sub">The question names no tool. The open-source catalog-cutover skill picks Twinform's MCP tools, which answer from the stored parity results.</div>
<div class="badge">Replay of a recorded run, ${esc(when)} · ${esc(src.replace(/\\/g, '/'))}</div>
<div class="term">
  <div class="step ask on"><span class="p">&gt;</span> <span id="q"></span><span class="cursor" id="cur"></span></div>
  ${rec.skill?.invoked ? '<div class="step skill" data-wait="700">skill <b>catalog-cutover</b> chosen from the question</div>' : ''}
  ${calls}
  <div class="step answer" data-wait="500" id="ans"></div>
</div>
<script>
const Q = ${JSON.stringify(question)};
const P = ${JSON.stringify(paras)};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  await sleep(1200);
  const q = document.getElementById('q');
  for (const ch of Q) { q.textContent += ch; await sleep(42); }
  document.getElementById('cur').remove();
  for (const el of document.querySelectorAll('.step:not(.on)')) {
    await sleep(Number(el.dataset.wait || 600));
    el.classList.add('on');
  }
  const ans = document.getElementById('ans');
  for (const p of P) {
    const el = document.createElement('p'); ans.appendChild(el);
    // Stream word by word, keeping the tags whole and every space (the one after </b> too).
    const parts = p.match(/<[^>]+>|\\s+|[^<\\s]+/g) || [];
    let html = '';
    for (const part of parts) { html += part; el.innerHTML = html; if (/^[^<\\s]/.test(part)) await sleep(55); }
    await sleep(250);
  }
  document.body.dataset.done = '1';
})();
</script>
</body></html>
`;
writeFileSync(OUT, html);
console.log(`wrote ${OUT} from ${src} (${rec.calls.length} call(s), ${paras.length} answer paragraph(s))`);
