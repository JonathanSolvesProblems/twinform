// The Devpost gallery, rendered from the same figures the docs state. Every number on a slide is
// read from tools/facts.js (which computes it from the committed results files), and every
// capture from devpost/gallery/captures/ (tools/capture_gallery.js takes them from the live site),
// so a changed result re-renders the slide instead of leaving a stale image behind.
//
//   node tools/render_gallery.js            every slide
//   node tools/render_gallery.js ablation   one slide, by id
// Writes devpost/gallery/NN-<id>.png (1800 x 1200, Devpost's 3:2) and devpost/gallery/captions.md.
//
// Look: the paper, ink and one accent of the Twinform brand. The accent marks the one thing a
// chart is about and the rest is gray (an emphasis chart, not a categorical one); every bar
// carries its value as a label, so nothing is read from color alone.

import { mkdirSync, writeFileSync, existsSync, readFileSync, statSync, readdirSync, unlinkSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { parse as parseYaml } from 'yaml';
import { blurBrands } from './brands.js';
import { loadFacts } from './facts.js';
import { writePreview } from './preview.js';

const OUT = 'devpost/gallery';
const CAPS = `${OUT}/captures`;
const panelCounts = () => JSON.parse(readFileSync(`${CAPS}/cutover-panel.json`, 'utf8'));
const only = process.argv[2];
const f = loadFacts();
// The figures each slide used, written to devpost/gallery/figures.json: tools/check-claims.js
// fails when one no longer matches the results, so a stale slide cannot ship unnoticed.
const FIGURES = `${OUT}/figures.json`;
const used = only && existsSync(FIGURES) ? JSON.parse(readFileSync(FIGURES, 'utf8')) : {};
let current = null;
const need = (k) => {
  if (f[k] === null || f[k] === undefined) throw new Error(`no figure for "${k}": run the tool that writes it first`);
  if (current) used[current][k] = f[k];
  return f[k];
};
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const INK = '#16181D';
const INK2 = '#5A5F68';
const PAPER = '#F5F3EE';
const CARD = '#FFFFFF';
const ACCENT = '#0F8A5F';
const GRAY = '#9AA0A8';
const LINE = '#E3E0D8';

// The mark: two form cards, one behind the other, the front one in the accent.
const MARK = `<svg width="34" height="28" viewBox="0 0 34 28" aria-hidden="true"><rect x="1" y="1" width="20" height="24" rx="3" fill="none" stroke="${INK}" stroke-width="2"/><rect x="12" y="3" width="20" height="24" rx="3" fill="${ACCENT}"/><rect x="16" y="9" width="12" height="2.5" rx="1.2" fill="${CARD}"/><rect x="16" y="15" width="8" height="2.5" rx="1.2" fill="${CARD}"/></svg>`;

const CSS = `
  * { box-sizing: border-box; margin: 0; }
  body { width: 1500px; height: 1000px; background: ${PAPER}; color: ${INK}; font-family: Bahnschrift, 'Segoe UI', sans-serif; font-variation-settings: 'wdth' 100; }
  .slide { position: relative; width: 1500px; height: 1000px; padding: 56px 72px 48px; display: flex; flex-direction: column; }
  .top { display: flex; align-items: center; justify-content: space-between; color: ${INK2}; font-size: 20px; letter-spacing: .02em; }
  .brand { display: flex; align-items: center; gap: 12px; color: ${INK}; font-size: 24px; font-weight: 600; }
  h1 { margin-top: 36px; font-size: 54px; line-height: 1.08; font-weight: 600; max-width: 1280px; letter-spacing: -.01em; }
  .sub { margin-top: 18px; font-size: 25px; line-height: 1.35; color: ${INK2}; max-width: 1250px; font-family: 'Segoe UI', sans-serif; }
  .body { flex: 1; display: flex; flex-direction: column; justify-content: center; }
  .foot { display: flex; gap: 28px; align-items: flex-start; border-top: 1.5px solid ${LINE}; padding-top: 20px; }
  .badge { flex: none; display: inline-flex; flex-direction: column; gap: 4px; max-width: 640px; border: 1.5px solid ${INK}; border-radius: 10px; padding: 10px 14px; background: ${CARD}; }
  .badge b { font-size: 13px; letter-spacing: .14em; color: ${INK2}; font-weight: 600; }
  .badge span { font-family: 'Cascadia Mono', Consolas, monospace; font-size: 15.5px; line-height: 1.35; }
  .cap { font-family: 'Segoe UI', sans-serif; font-size: 19px; line-height: 1.45; color: ${INK2}; }
  .card { background: ${CARD}; border: 1.5px solid ${LINE}; border-radius: 16px; padding: 28px 32px; }
  .bars { display: grid; grid-template-columns: 330px 1fr; row-gap: 22px; column-gap: 24px; align-items: center; }
  .bars .name { font-size: 22px; line-height: 1.2; text-align: right; color: ${INK}; }
  .bars .name small { display: block; font-size: 16px; color: ${INK2}; font-family: 'Segoe UI', sans-serif; }
  .track { position: relative; height: 24px; }
  .bar { height: 24px; border-radius: 0 4px 4px 0; }
  .val { position: absolute; top: 50%; transform: translateY(-50%); font-size: 30px; font-weight: 600; padding-left: 12px; }
  .legend { display: flex; gap: 34px; margin-bottom: 26px; font-family: 'Segoe UI', sans-serif; font-size: 19px; color: ${INK2}; }
  .legend.four { display: grid; grid-template-columns: 1fr 1fr; gap: 10px 34px; }
  .legend span { display: flex; align-items: center; gap: 10px; } .legend i { width: 26px; height: 18px; display: inline-block; }
  .track.two { height: 54px; display: flex; gap: 3px; align-items: center; }
  .track.two .bar { height: 54px; display: flex; align-items: center; justify-content: center; font-size: 24px; font-weight: 600; color: #fff; }
  .track.two .bar b { background: ${CARD}; border-radius: 6px; padding: 1px 9px; }
  .track.two .sum { font-size: 40px; font-weight: 600; padding-left: 16px; }
  .side .quote { font-family: Bahnschrift, 'Segoe UI', sans-serif; font-size: 25px; line-height: 1.35; border-left: 5px solid ${ACCENT}; padding-left: 18px; }
  .meter { position: relative; height: 24px; border-radius: 12px; background: #DCEFE7; }
  .meter i { position: absolute; inset: 0 auto 0 0; border-radius: 12px; background: ${ACCENT}; }
  .fig { font-size: 30px; font-weight: 600; white-space: nowrap; }
  .fig small { font-size: 18px; color: ${INK2}; font-weight: 400; font-family: 'Segoe UI', sans-serif; }
  .rules { display: grid; grid-template-columns: 92px 1fr; row-gap: 18px; column-gap: 20px; font-size: 25px; line-height: 1.3; }
  .rules .id { font-family: 'Cascadia Mono', Consolas, monospace; font-size: 22px; color: ${CARD}; background: ${INK}; border-radius: 8px; text-align: center; padding: 4px 0; align-self: start; }
  .srcs { display: grid; grid-template-columns: 300px 1fr; row-gap: 22px; column-gap: 28px; }
  .srcs .name { font-size: 25px; font-weight: 600; line-height: 1.2; }
  .srcs .tag { display: inline-block; margin-top: 8px; font-family: 'Cascadia Mono', Consolas, monospace; font-size: 15px; letter-spacing: .04em; text-transform: uppercase; padding: 3px 9px; border-radius: 6px; border: 1.5px solid ${INK}; }
  .srcs .tag.own { background: ${ACCENT}; border-color: ${ACCENT}; color: #fff; }
  .srcs .what { font-family: 'Segoe UI', sans-serif; font-size: 20px; line-height: 1.45; }
  .srcs .file { display: block; font-family: 'Cascadia Mono', Consolas, monospace; font-size: 15px; color: ${INK2}; margin-top: 4px; }
  .rules .where { display: block; font-size: 17px; color: ${INK2}; font-family: 'Segoe UI', sans-serif; margin-top: 4px; }
  .term { background: #121418; color: #D9DCE1; border-radius: 16px; padding: 26px 30px; font-family: 'Cascadia Mono', Consolas, monospace; font-size: 19px; line-height: 1.55; white-space: pre; overflow: hidden; }
  .term .ok { color: #7FD1AE; } .term .dim { color: #8B919B; } .term .pass { color: #FFFFFF; font-weight: 700; }
  .duo { display: grid; grid-template-columns: 1fr 1fr; gap: 28px; align-items: stretch; margin-top: 14px; }
  .duo .head { font-family: 'Segoe UI', sans-serif; font-size: 21px; color: ${INK2}; margin-bottom: 10px; }
  .duo > div { display: flex; flex-direction: column; } .duo .term.chat { flex: 1; font-size: 15.5px; line-height: 1.42; padding: 18px 24px; }
  .meter i.un { border-radius: 0; background: repeating-linear-gradient(135deg, ${GRAY} 0 4px, #E9EAEC 4px 11px); }
  .meter { overflow: hidden; }
  .term.chat { white-space: pre-wrap; font-size: 19px; line-height: 1.5; padding: 28px 36px; } .term .you { color: #FFFFFF; } .term b { color: #FFFFFF; font-weight: 600; }
  .hero { font-size: 150px; font-weight: 600; line-height: 1; letter-spacing: -.02em; }
  .note { margin-top: 16px; font-family: 'Segoe UI', sans-serif; font-size: 20px; line-height: 1.45; color: ${INK2}; }
  .shotrow { display: flex; gap: 44px; align-items: flex-start; margin-top: 26px; }
  .shotrow.two > div:first-child { flex: none; width: 790px; } .shotrow.two > div > img { display: block; width: 100%; margin-bottom: 22px; }
  .slide.capture h1 { font-size: 46px; margin-top: 30px; }
  .shotrow img { flex: none; max-width: 930px; max-height: 600px; border-radius: 14px; border: 1.5px solid ${LINE}; background: ${CARD}; }
  .side { flex: 1; font-family: 'Segoe UI', sans-serif; font-size: 22px; line-height: 1.5; color: ${INK}; }
  .side p + p { margin-top: 16px; }
  .side .band { overflow: hidden; width: 100%; aspect-ratio: 1 / 0.293; margin: 14px 0 18px; border-radius: 12px; border: 1.5px solid ${LINE}; background: ${CARD}; }
  .side .band img { display: block; width: 100%; max-width: none; max-height: none; border: 0; border-radius: 0; margin: -28.6% 0 0; padding: 0; box-shadow: none; }
  .side img.inset { display: block; width: 100%; max-width: none; max-height: none; margin: 14px 0 6px; border-radius: 12px; border: 1.5px solid ${LINE}; background: ${CARD}; }
  .side img.inset.pad { padding: 4px 8px 4px 16px; }
  .side .small { font-size: 18px; color: ${INK2}; }
  .side .k { font-family: Bahnschrift, 'Segoe UI', sans-serif; font-weight: 600; }
  .pair { display: grid; grid-template-columns: 1fr 1fr; gap: 40px; align-items: start; margin-top: 22px; }
  .pair .head { font-family: 'Segoe UI', sans-serif; font-size: 20px; color: ${INK2}; margin-bottom: 10px; display: flex; align-items: center; }
  .pair .chip.on { background: ${ACCENT}; border-color: ${ACCENT}; color: #fff; }
  .pair .frame { background: ${CARD}; border: 1.5px solid ${LINE}; border-radius: 14px; padding: 12px 16px; display: flex; flex-direction: column; gap: 8px; }
  .piece { background-repeat: no-repeat; }
  .skip { font-family: 'Segoe UI', sans-serif; font-size: 16px; color: ${INK2}; border-top: 1.5px dashed ${LINE}; border-bottom: 1.5px dashed ${LINE}; padding: 5px 0; }
  .mods { display: grid; grid-template-columns: 1.3fr 1fr; gap: 28px; align-items: start; margin-top: 12px; }
  .mods .nm { white-space: nowrap; }
  .tf-blur { filter: blur(7px); }
  .mods .card { padding: 20px 26px 12px; }
  .mods h2 { font-size: 24px; font-weight: 600; margin-bottom: 6px; display: flex; align-items: center; gap: 12px; }
  .mods .tag { font-family: 'Cascadia Mono', Consolas, monospace; font-size: 13px; letter-spacing: .04em; text-transform: uppercase; padding: 3px 9px; border-radius: 6px; background: ${ACCENT}; color: #fff; font-weight: 400; }
  .mods .row { display: grid; grid-template-columns: 210px 1fr; column-gap: 18px; padding: 9px 0; border-top: 1.5px solid ${LINE}; }
  .mods h2 + .row { border-top: 0; }
  .mods code { font-family: 'Cascadia Mono', Consolas, monospace; font-size: 17px; font-weight: 600; }
  .mods .key { display: block; font-family: 'Cascadia Mono', Consolas, monospace; font-size: 13.5px; color: ${INK2}; margin-top: 3px; overflow-wrap: anywhere; }
  .mods .what { font-family: 'Segoe UI', sans-serif; font-size: 18px; line-height: 1.4; }
  .ring { position: absolute; border: 3px solid #C9372C; border-radius: 10px; }
  .ring span { position: absolute; right: -8px; top: 50%; transform: translate(100%, -50%); padding-left: 14px; font-family: 'Segoe UI', sans-serif; font-size: 18px; line-height: 1.3; color: #C9372C; font-weight: 600; width: 190px; }
  .pair .chip.off { border-color: #C9372C; color: #C9372C; }
  .card.tight { padding: 18px 32px 16px; } .card.tight .legend { margin-bottom: 14px; font-size: 18px; } .card.tight .bars { row-gap: 10px !important; } .card.tight .track.two, .card.tight .track.two .bar { height: 42px; } .card.tight .bars .name { font-size: 20px; } .card.tight .bars .name small { font-size: 15px; }
  .said { display: grid; grid-template-columns: 420px 1fr; gap: 10px 24px; margin-top: 16px; font-family: 'Segoe UI', sans-serif; }
  .said p { grid-column: 1 / -1; font-size: 20px; color: ${INK2}; }
  .said > div { background: ${CARD}; border: 1.5px solid ${LINE}; border-left: 6px solid ${GRAY}; border-radius: 12px; padding: 14px 20px 16px; }
  .said > div.on { border-left-color: ${ACCENT}; }
  .said b { display: block; font-family: Bahnschrift, 'Segoe UI', sans-serif; font-size: 20px; font-weight: 600; margin-bottom: 6px; }
  .said q { display: block; font-size: 19px; line-height: 1.4; color: ${INK}; } .said q.to { margin-top: 8px; }
  .said small { display: block; margin: 9px 0 4px; font-size: 16px; color: ${INK2}; }
  .chip { display: inline-block; font-family: 'Segoe UI', sans-serif; font-size: 17px; padding: 4px 12px; border-radius: 999px; border: 1.5px solid ${INK2}; color: ${INK}; margin-right: 8px; }
`;

// Horizontal bars for one measure: the accent on the row the slide is about, gray on the rest.
function bars(rows, { max } = {}) {
  const top = max || Math.max(...rows.map((r) => r.value), 1);
  const W = 860;
  return `<div class="bars">${rows.map((r) => {
    const w = Math.max(r.value ? 6 : 0, Math.round((r.value / top) * W));
    return `<div class="name">${esc(r.name)}${r.small ? `<small>${esc(r.small)}</small>` : ''}</div>
      <div class="track"><div class="bar" style="width:${w}px;background:${r.accent ? ACCENT : GRAY}"></div><div class="val" style="left:${w}px">${r.value}</div></div>`;
  }).join('')}</div>`;
}

// What became of the same public forms in each tier: one bar per tier, four parts that add up to all
// of them. The part the slide is about is red, as a difference is in the app; every part carries its
// number, and the one nobody can prove is striped, so nothing is read from color alone.
const RED = '#C9372C';
function split(rows) {
  const total = need('corpus current items');
  const W = 945;
  const stripes = `repeating-linear-gradient(135deg, ${GRAY} 0 4px, #E9EAEC 4px 11px)`;
  const PARTS = [
    { key: 'publishable', text: 'Can go live, nobody has to decide', style: `background:${ACCENT};color:#fff` },
    { key: 'named', text: "Change named, needs a person's decision", style: `background:#BFE3D3;color:${INK}` },
    { key: 'unproven', text: "Calls ServiceNow's server, unexplained", style: `background:${stripes};color:${INK}` },
    { key: 'unexplained', text: 'Comes out wrong, and no note names it', style: `background:${RED};color:#fff` },
  ];
  return `<div class="legend four">${PARTS.map((p) => `<span><i style="${p.style}"></i>${p.text}</span>`).join('')}</div>
  <div class="bars" style="grid-template-columns:290px 1fr;row-gap:24px">${rows.map((r) => {
    const parts = PARTS.map((p) => ({ ...p, n: need(`corpus current ${p.key} ${r.tier}`) }));
    if (parts.reduce((t, p) => t + p.n, 0) !== total) throw new Error(`slide result: the ${r.tier} parts do not add up to ${total}`);
    return `<div class="name">${esc(r.name)}<small>${esc(r.small)}</small></div>
      <div class="track two">${parts.filter((p) => p.n).map((p) => `<div class="bar" style="width:${Math.round((p.n / total) * W)}px;border-radius:0;${p.style}">${p.key === 'unproven' ? `<b>${p.n}</b>` : p.n}</div>`).join('')}</div>`;
  }).join('')}</div>`;
}

// Rows of "n of m", each bar the scenarios answered on that portal: the ones that agree, then, striped,
// the ones the check cannot decide and does not count.
function meters(rows) {
  const w = (n, r) => (100 * n) / Math.max(r.whole + r.unproven, 1);
  return `<div class="legend"><span><i style="background:${ACCENT}"></i>The portal does what the simulator said</span><span><i style="background:repeating-linear-gradient(135deg, ${GRAY} 0 4px, #E9EAEC 4px 11px)"></i>Calls ServiceNow's server: marked unproven, not counted</span></div>
  <div class="bars" style="grid-template-columns: 370px 1fr 330px">${rows.map((r) => `
    <div class="name">${esc(r.name)}${r.small ? `<small>${esc(r.small)}</small>` : ''}</div>
    <div class="meter"><i style="width:${w(r.part, r)}%;border-radius:0"></i>${r.unproven ? `<i class="un" style="left:${w(r.whole, r)}%;width:${w(r.unproven, r)}%"></i>` : ''}</div>
    <div class="fig">${r.part} of ${r.whole} <small>agree${r.unproven ? `, ${r.unproven} unproven` : ''}</small></div>`).join('')}</div>`;
}
// How many scenarios of one item the ServiceNow grader plays at most (tools/live-snow.js --max).
const mostPerItem = (name) => JSON.parse(readFileSync(`results/live-snow-${name}.json`, 'utf8')).maxScenariosPerItem;

// A live capture from devpost/gallery/captures/, inlined, and the day it was taken.
function capture(name) {
  const file = `${CAPS}/${name}.png`;
  if (!existsSync(file)) throw new Error(`no capture ${file}: run node tools/capture_gallery.js ${name}`);
  return { src: `data:image/png;base64,${readFileSync(file).toString('base64')}`, day: statSync(file).mtime.toLocaleDateString('en-CA') };
}
// The Claude Code session that asked Twinform over MCP (tools/ask_mcp.js).
// The app's own manifest, so the stack slide says what is deployed, not what was planned.
let manifestCache;
function manifest() {
  manifestCache ||= parseYaml(readFileSync('manifest.yml', 'utf8'));
  return manifestCache;
}

function mcpRecord(name) {
  const file = `${CAPS}/${name}.json`;
  if (!existsSync(file)) throw new Error(`no ${file}: run node tools/ask_mcp.js${name === 'mcp-skill' ? ' --skill' : ''}`);
  return JSON.parse(readFileSync(file, 'utf8'));
}
// A capture's question map (tools/capture_gallery.js writes it beside the capture).
function questionsOf(name) {
  const file = `${CAPS}/${name}.json`;
  if (!existsSync(file)) throw new Error(`no ${file}: run node tools/capture_gallery.js ${name}`);
  return JSON.parse(readFileSync(file, 'utf8'));
}
// One piece of a form capture, from the question labelled `from` to the one labelled `to`, at `z`
// times the size the portal draws it (CSS pixels), cut where the questions' text and controls end.
// mark: the label of one question in the piece to outline, with a note beside it.
// whole: keep the capture's full width, so a menu is drawn with both its ends.
function formPiece(name, from, to, z, mark = null, whole = false) {
  const map = questionsOf(name);
  const at = (label) => {
    const i = map.questions.findIndex((q) => q.label === label);
    if (i < 0) throw new Error(`${name}: no question "${label}" in the capture`);
    return i;
  };
  const qs = map.questions.slice(at(from), at(to) + 1);
  const pad = 10 * map.scale;
  const y0 = Math.max(0, qs[0].top - pad);
  const y1 = Math.min(map.height, qs[qs.length - 1].bottom + pad);
  // One left edge for every piece of a capture, so the pieces line up.
  const x0 = Math.max(0, Math.min(...map.questions.map((q) => q.left)) - pad);
  const x1 = whole ? map.width : Math.min(map.width, Math.max(...qs.map((q) => q.right)) + pad);
  const k = z / map.scale;
  let ring = '';
  if (mark) {
    const q = qs.find((x) => x.label === mark.label);
    if (!q) throw new Error(`${name}: no question "${mark.label}" to mark between "${from}" and "${to}"`);
    const r = (v) => Math.round(v * k);
    ring = `<div class="ring" style="left:${r(q.left - x0) - 8}px;top:${r(q.top - y0) - 6}px;width:${r(q.right - q.left) + 16}px;height:${r(q.bottom - q.top) + 12}px"><span>${esc(mark.note)}</span></div>`;
  }
  return `<div class="piece" style="position:relative;width:${Math.round((x1 - x0) * k)}px;height:${Math.round((y1 - y0) * k)}px;background-image:url(${capture(name).src});background-size:${Math.round(map.width * k)}px auto;background-position:${-Math.round(x0 * k)}px ${-Math.round(y0 * k)}px">${ring}</div>`;
}

// The text a capture shows (tools/capture_gallery.js writes it beside the image), so a slide can check
// that the picture still says what the slide does.
const shownOn = (name) => JSON.parse(readFileSync(`${CAPS}/${name}.json`, 'utf8')).shown || '';
// What the owner of "Income" asked for, as sent to the agent on the live site.
const DECISION = 'Ask "Has Co-Borrower" as a tick box, and show the co-borrower income section only when it is ticked.';

// A sentence of the Rovo agent's answer, word for word as it was captured.
function rovoSaid(r, re) {
  const m = r.answer.match(re);
  if (!m) throw new Error(`slide rovo-answer: the answer has no ${re}`);
  return m[0].trim();
}
// The panel's "not explained yet", in words.
function notExplained() {
  const { differs, unproven } = panelCounts();
  if (!differs && unproven === 1) return 'The one not explained yet calls ServiceNow\'s server, which the check cannot run: a person tries it by hand.';
  return `Of the ${differs + unproven} not explained yet, ${differs} have a difference nobody has named and ${unproven} call ServiceNow's server: a person tries those by hand.`;
}

const shotRow = (name, side) => `<div class="shotrow"><img src="${capture(name).src}" alt=""><div class="side">${side}</div></div>`;

// An item written for this project (src/sample/catalog.js), so the slide shows no third party's
// product. Linux is picked on both portals: the docking station question is hidden on each.
// The literal copy is tools/literal-copy.js's: the same questions field for field, no rules, put on
// the portal for comparison only (Twinform's own publish refuses it).
const HERO = { name: 'Developer Laptop', snow: 'snow-form-narrow', jsm: 'jsm-form-narrow', literal: 'jsm-literal-form-narrow', first: 'Are you an employee or a contractor?', last: 'Do you need local administrator rights?', hidden: 'Include a docking station' };

// What the fixed rules and the agent each wrote about the same question, word for word from the results
// files. bug: what the agent found wrong in the ServiceNow form itself. live: ServiceNow's own portal was
// graded on every scenario of that form, and it behaves as both say.
function BOTH_SAID(name = 'Co-Borrower', variable = 'owned') {
  const rules = JSON.parse(readFileSync('results/ablation-no-llm.json', 'utf8')).rows.find((r) => r.name === name).rules.notes.find((n) => n.detail.includes(variable));
  const { notes } = JSON.parse(readFileSync('results/agent-notes.json', 'utf8')).forms.find((x) => x.name === name);
  const sentence = (re) => { const n = notes.find((x) => re.test(x.detail)); if (!n) throw new Error(`slide result: no note of the agent's says ${re}`); return n.detail.match(re)[0]; };
  const seen = JSON.parse(readFileSync('results/live-snow-corpus.json', 'utf8')).items.find((x) => x.name === name);
  return {
    rules,
    agent: sentence(/ServiceNow marks "Home is Owned by Borrower\(s\)" as mandatory.*?so on JSM it is optional\./),
    bug: sentence(/ServiceNow never shows "Property Value".*?the condition is never met\./),
    live: seen.decided === seen.scenariosInItem && seen.agree === seen.decided,
  };
}

const SLIDES = [
  {
    id: 'hero',
    headline: () => 'Copied field for field, the form still asks Linux users about a docking station. Twinform\'s rebuild does not.',
    sub: () => `A sample form I wrote, live on the JSM portal with Linux picked. ServiceNow hides that question with a script, which a copy misses. The agent carried it over, and all ${need(`item ${HERO.name} scenarios`)} scenarios then behaved the same.`,
    body: () => {
      const z = 1.17;
      const { literal: L, jsm: J, first, last, hidden } = HERO;
      const labelsL = questionsOf(L).questions.map((q) => q.label);
      const labelsJ = questionsOf(J).questions.map((q) => q.label).filter((l) => !/^Price: /.test(l));
      // The two are the same form but for the one question: the slide refuses anything else.
      if (!labelsL.includes(hidden)) throw new Error(`hero: the literal copy does not show "${hidden}"; capture it with Linux picked`);
      if (labelsJ.includes(hidden)) throw new Error(`hero: Twinform's form still shows "${hidden}"`);
      if (labelsL.filter((l) => l !== hidden).join('|') !== labelsJ.join('|')) throw new Error(`hero: the two forms differ in more than "${hidden}" (${labelsL.join(', ')} / ${labelsJ.join(', ')})`);
      return `<div class="pair">
        <div><div class="head"><span class="chip off">Copy</span>fields and policies, not the script</div><div class="frame">${formPiece(L, first, last, z, { label: hidden, note: 'Shown for Linux. ServiceNow hides it.' }, true)}</div></div>
        <div><div class="head"><span class="chip on">Twinform</span>rebuilt by the agent, as published</div><div class="frame">${formPiece(J, first, last, z, null, true)}</div></div>
      </div>`;
    },
    badge: () => `Live captures, JSM customer portal, ${capture(HERO.literal).day} · tools/literal-copy.js (the copy, for comparison only), results/live-jsm.json`,
    caption: 'One form, two ways: the copy keeps a question ServiceNow hides for Linux. Twinform\'s rebuild hides it too.',
    check: () => need(`item ${HERO.name} literal`) === 'differs' && need(`item ${HERO.name} agent`) === 'same'
      && JSON.parse(readFileSync(`${CAPS}/literal-copy.json`, 'utf8')).literalStatus === 'differs',
  },
  {
    id: 'try-both',
    layout: 'capture',
    headline: () => 'Pick an answer, and both forms react side by side',
    body: () => `${shotRow('twin-literal', `
      <p>Here Linux is picked on <span class="k">Developer Laptop</span>. ServiceNow stops asking about the docking station. The copy still asks, so the question turns red.</p>
      <p>Switch to "Rebuilt by the agent", with the same answers:</p>
      <div class="band"><img src="${capture('twin-rebuilt').src}" alt=""></div>
      <p>Red is a difference nobody has explained. Yellow is one a person decided on, or still has to.</p>
      <p>The same two forms run in your browser, with no account: the first "Try it out" link.</p>`)}`,
    badge: () => `Live capture, Twinform admin page, ${capture('twin-literal').day} · tools/capture_gallery.js twin-literal, twin-rebuilt`,
    caption: 'You can be the requester on any item: what each form shows, requires and hides is compared as you answer.',
    check: () => need('item Developer Laptop literal') === 'differs' && need('item Developer Laptop agent') === 'same' && /1 question differs/.test(shownOn('twin-literal')) && /Same questions/.test(shownOn('twin-rebuilt')),
  },
  {
    id: 'decision',
    layout: 'capture',
    headline: () => 'Decide in a sentence, and the agent changes the form',
    body: () => `${shotRow('income-ticked', `
      <p class="quote">${esc(DECISION)}</p>
      <p><span class="k">Income</span> is from ServiceNow's sample loan app. ServiceNow looks the co-borrower up from the page link, which a JSM form cannot do.</p>
      <p>The agent added the tick box, tied the section to it, took back the two notes that were no longer true, and left the loan case link for the owner.</p>
      <p>Both forms were then played again. With these answers one question still differs, the tick box itself, and it says who decided it.</p>`)}`,
    badge: () => `Live capture, Twinform admin page, ${capture('income-ticked').day} · tools/capture_gallery.js income-ticked`,
    caption: 'What JSM cannot do becomes a question for the person who owns the form, answered in plain words.',
    check: () => need('item Income literal') === 'differs' && shownOn('income-decided').includes(DECISION) && /1 question differs/.test(shownOn('income-ticked')) && /The owner of the form decided this/.test(shownOn('income-ticked')),
  },
  {
    id: 'gate',
    layout: 'capture',
    headline: () => 'Publish refuses until someone signs for what changed',
    body: () => `<div class="shotrow two"><div><img src="${capture('gate').src}" alt=""><div class="side">
      <p>This is <span class="k">Income</span> right after the decision. Five things wait: the tick box, and what was already named, such as the link to the loan case.</p>
      <p>The app refuses, whatever the agent says. The agent that changes the form has no tool that publishes or accepts.</p></div></div><div class="side">
      <p>Once a person had accepted each one, in their own name, the form went live. On the JSM portal, ticking the box shows the section:</p>
      <img class="inset pad" src="${capture('income-portal').src}" alt=""></div></div>`,
    badge: () => `Live captures, Twinform admin page and JSM customer portal, ${capture('gate').day} · tools/capture_gallery.js gate income-portal`,
    caption: 'Nothing reaches employees until it behaves the same, or a named person has accepted each difference.',
    check: () => /Not published/.test(shownOn('gate')) && /5 decisions wait for a person/.test(shownOn('gate'))
      && (() => { const p = JSON.parse(readFileSync(`${CAPS}/income-portal.json`, 'utf8')); return !p.before.includes('Income (Co-Borrower)') && p.after.includes('Income (Co-Borrower)'); })(),
  },
  {
    id: 'result',
    headline: () => `Copied, ${need('corpus current unexplained literal')} of ${need('corpus current items')} public forms come out wrong. Fixed rules can name what changed. The agent can say why.`,
    sub: () => `From ${need('corpus repositories')} public ServiceNow catalogs on GitHub. The rules get the agent's own tools, but no model.`,
    body: () => {
      const { rules, agent, bug } = BOTH_SAID();
      const words = (n) => esc(n).replace(/`/g, '');
      return `<div class="card tight">${split([
      { name: 'Copied field for field', small: 'fields and policies, no repair', tier: 'literal' },
      { name: 'Fixed rules', small: "the agent's tools, no model", tier: 'rules' },
      { name: 'The agent', small: 'Claude on Forge LLM', tier: 'agent' },
    ])}</div>
    <div class="said"><p>What each wrote about the same question on "Co-Borrower", from ServiceNow's sample loan app:</p>
      <div><b>Fixed rules</b><q>${words(rules.detail)}</q><q class="to">${words(rules.proposal)}</q></div>
      <div class="on"><b>The agent</b><q>${words(agent)}</q><small>It also found this on the same form, and ServiceNow's own portal agrees:</small><q>${words(bug)}</q></div>
    </div>`;
    },
    badge: 'results/ablation-no-llm.json, agent-catalog.json, agent-notes.json · node tools/ablation.js',
    caption: 'The same forms with Claude switched off: what the model adds, and what it does not.',
    check: () => need('corpus current publishable literal') === need('corpus current publishable agent') && need('corpus current publishable rules') === need('corpus current publishable agent')
      && need('corpus current unexplained rules') === 0 && need('corpus current unexplained agent') === 0 && BOTH_SAID().live,
  },
  {
    id: 'catalog',
    layout: 'capture',
    headline: () => `One click published ${need('batch published')} forms in ${need('batch seconds')} seconds. The page says why the rest wait.`,
    body: () => `${shotRow('catalog', `
      <p>Every form on the ServiceNow instance I test with: ${need('demo items with variables')} from ServiceNow's demo catalog, ${need('sample items on the instance')} I wrote as samples, and the ${need('corpus items')} public forms.</p>
      <p>All ${panelCounts().published} that are ready are published, each checked again on the way out. ${need('demo current publishable agent')} of them are simple demo forms.</p>
      <p>The other ${panelCounts().items - panelCounts().ready} are held back. A form can match in every scenario and still wait, when it has a script nobody could carry over or a table asked as text. The page says which.</p>
      <p>Each night Twinform reads ServiceNow again and checks what changed.</p>`)}`,
    badge: () => `Live capture, Twinform admin page, ${capture('catalog').day}, other companies' product names blurred · results/publish-batch.json`,
    caption: 'Filter by what is ready, what waits for a person, what nobody has explained and what is published.',
    check: () => { const m = shownOn('catalog').match(/(\d+) of (\d+) forms can go on the portal now/); const c = panelCounts(); return !!m && +m[1] === c.ready && +m[2] === c.items && c.published === c.ready && !/Publish \d+ ready form/.test(shownOn('catalog')) && need('batch refused') === 0; },
  },
  {
    id: 'cutover-panel',
    layout: 'capture',
    headline: () => 'What is left before the switch, on the Jira work item',
    body: () => `${shotRow('cutover-panel', `
      <p>The migration already has a work item in Jira. Twinform adds this panel to it: what can go now, what waits for a decision and why, and which ServiceNow workflows are still to set up.</p>
      <p>It counts every item Twinform read: ${need('demo items with variables')} from ServiceNow's demo catalog, ${need('sample items on the instance')} written for this project and ${need('corpus items')} from public catalogs. ${notExplained()}</p>
      <p>When results change, it says so on the work item, as the app:</p>
      <img class="inset" src="${capture('progress-comment').src}" alt="">`)}`,
    badge: () => `Live captures, Jira work item, ${capture('cutover-panel').day}, other companies' product names blurred · tools/capture_gallery.js cutover-panel progress-comment`,
    caption: 'The status sits where the team already looks, and the counts move as forms are fixed or signed off.',
    // The counts in the image are the ones the capture read; they must cover every item read, once.
    check: () => {
      const c = JSON.parse(readFileSync(`${CAPS}/cutover-panel.json`, 'utf8'));
      const said = JSON.parse(readFileSync(`${CAPS}/progress-comment.json`, 'utf8'));
      return c.items === need('demo items with variables') + need('sample items on the instance') + need('corpus items')
        && c.ready + c.waitForAPerson + c.differs + c.unproven === c.items && c.ready === c.canGoNow
        // The comment beside it says the same counts.
        && said.items === c.items && said.canGoNow === c.canGoNow && said.waitForAPerson === c.waitForAPerson && said.notExplainedYet === c.differs + c.unproven;
    },
  },
  {
    id: 'rovo-answer',
    layout: 'capture',
    headline: () => 'Ask the Twinform agent in Rovo what is left',
    body: () => {
      const r = JSON.parse(readFileSync(`${CAPS}/rovo-answer.json`, 'utf8'));
      return shotRow('rovo-answer', `
      <p>The Twinform agent ships with the app. Its first conversation starter is the migration owner's question, asked here in Rovo chat on the work item.</p>
      <p>The agent answers through Twinform's read actions, from the stored results: ${r.counts.canGoNow} of ${r.counts.items} items ready, ${r.counts.waitForAPerson} waiting for a person, ${r.counts.notExplainedYet} not explained yet, grouped by what has to be decided.</p>
      <p>Further down, the same answer names the form that is not ready for a decision:</p>
      <p class="quote">${esc(rovoSaid(r, /\d+ items? (?:is|are) not explained yet[^\n]*/))}</p>
      <p>Twinform's MCP tools read the same results, so Rovo, the panel and Claude Code give the same answer.</p>`);
    },
    badge: () => `Live capture, Rovo chat in Jira, ${capture('rovo-answer').day} · tools/capture_gallery.js rovo-answer`,
    caption: 'The migration owner asks in plain words where the work already is, and the answer is the panel\'s counts.',
    // The answer's counts are the panel's.
    check: () => {
      const r = JSON.parse(readFileSync(`${CAPS}/rovo-answer.json`, 'utf8')).counts;
      const c = JSON.parse(readFileSync(`${CAPS}/cutover-panel.json`, 'utf8'));
      return r.items === c.items && r.canGoNow === c.canGoNow && r.waitForAPerson === c.waitForAPerson && r.notExplainedYet === c.differs + c.unproven;
    },
  },
  {
    id: 'mcp-answer',
    layout: 'capture',
    headline: () => 'Claude Code asks what is left, and passes on a decision',
    sub: () => 'Over Atlassian\'s MCP server. Left, nobody names Twinform: Claude Code picked the skill file, the one the Rovo agent uses. Right, it hands an owner\'s decision to Twinform\'s agent.',
    body: () => {
      const r = mcpRecord('mcp-skill');
      const d = mcpRecord('mcp-decide');
      const n = r.calls.find((c) => c.counts)?.counts;
      const short = (tool) => esc(tool.replace(/_development$/, ''));
      // The answer's markdown bold, drawn as bold. A link to the work item is drawn as its key: the
      // developer's site address means nothing to a judge, who cannot open it.
      // Another company's product name in the answer (ServiceNow's demo catalog has several) is
      // blurred, as in the video.
      const drawn = (text) => blurBrands(esc(text.replace(/\[([^\]]+)\]\(https?:[^)]+\)/g, '$1').replace(/https?:\/\/\S+\/browse\/([A-Z][A-Z0-9]+-\d+)/g, '$1'))).replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
      const answer = drawn(r.answer);
      return `<div class="duo"><div><div class="head">ITO-9642 is the work item the migration is tracked on</div><div class="term chat"><span class="you">❯ ${esc(r.question)}</span>

<span class="ok">●</span> <b>Skill · catalog-cutover</b>  <span class="dim">skills/catalog-cutover/SKILL.md</span>
${r.calls.map((c) => `<span class="ok">●</span> <b>twinform · ${short(c.tool)}</b>${c.counts ? `\n  <span class="dim">⎿ ${n.items} items · ${n.canGoNow} can go now · ${n.waitForAPerson} wait for a person · ${n.notExplainedYet} not explained · ${n.published} published</span>` : ''}`).join('\n')}

<span class="ok">●</span> ${answer}</div></div>
      <div><div class="head">It can start the agent. It has no tool that accepts or publishes</div><div class="term chat"><span class="you">❯ ${esc(d.question)}</span>

${d.calls.map((c) => `<span class="ok">●</span> <b>twinform · ${short(c.tool)}</b>${c.input.decision ? `\n  <span class="dim">⎿ decision: ${esc(c.input.decision)}</span>` : ''}`).join('\n')}
  <span class="dim">⎿ the full answer is in mcp-decide.json</span>

<span class="you">❯ ${esc(d.then.question)}</span>

<span class="ok">●</span> ${drawn(d.then.answer)}</div></div></div>`;
    },
    badge: () => { const r = mcpRecord('mcp-skill'); return `devpost/gallery/captures/mcp-skill.json, mcp-decide.json, ${new Date(r.askedAt).toLocaleDateString('en-CA')}, ${r.client} · node tools/ask_mcp.js --skill, --decide`; },
    caption: 'Claude Code can ask, and can pass on a decision. A person still accepts what differs.',
    // The skill was chosen, and the answer is grounded: the tool returned the panel's counts, and
    // the answer states them.
    check: () => {
      const r = mcpRecord('mcp-skill');
      const n = r.calls.find((c) => c.tool.startsWith('what-is-left'))?.counts;
      const c = JSON.parse(readFileSync(`${CAPS}/cutover-panel.json`, 'utf8'));
      const d = mcpRecord('mcp-decide');
      const tools = parseYaml(readFileSync('manifest.yml', 'utf8')).modules['rovo:mcp'][0].tools;
      return d.calls.every((x) => !x.isError) && d.calls.some((x) => x.input.decision) && /named person must accept two differences/.test(d.then.answer)
        && !tools.some((t) => /accept|publish/.test(t)) && r.skill?.invoked === true && !!n && r.calls.every((x) => !x.isError) && n.items === c.items && n.canGoNow === c.canGoNow && n.waitForAPerson === c.waitForAPerson
        && n.notExplainedYet === c.differs + c.unproven && n.published === c.published
        && [n.items, n.canGoNow, n.waitForAPerson].every((x) => new RegExp(`\\b${x}\\b`).test(r.answer))
        // One form left unexplained may be named instead of counted.
        && (new RegExp(`\\b${n.notExplainedYet}\\b`).test(r.answer) || (n.notExplainedYet === 1 && /is (?:unproven|not explained)/.test(r.answer)));
    },
  },
  {
    id: 'graded-live',
    headline: () => 'The check is graded on the real portals',
    sub: () => 'Twinform plays both forms in simulators. A script then answers the same forms on ServiceNow\'s Service Portal and on the JSM customer portal, and compares which questions are shown, which are required, and each value. It never submits, so what happens after Submit is not graded.',
    body: () => `<div class="card">${meters([
      { name: "ServiceNow's portal, samples", small: 'every scenario', unproven: need('live portal unproven'), part: need('live portal agreed'), whole: need('live portal scenarios') },
      { name: "ServiceNow's portal, demo catalog", small: `up to ${mostPerItem('demo')} scenarios an item`, unproven: need('live portal demo unproven'), part: need('live portal demo agreed'), whole: need('live portal demo scenarios') },
      { name: "ServiceNow's portal, public forms", small: `up to ${mostPerItem('corpus')} scenarios an item`, unproven: need('live portal corpus unproven'), part: need('live portal corpus agreed'), whole: need('live portal corpus scenarios') },
      { name: 'JSM customer portal', small: `${need('jsm portal forms')} published forms, one with ${need('item Developer Laptop jsm portal scenarios')} scenarios`, unproven: 0, part: need('jsm portal agreed'), whole: need('jsm portal scenarios') },
    ])}<div class="note">These are the scores after the fixes. ServiceNow's portal proved my simulator wrong five times, for example a required empty question that shows itself when a policy hides it. JSM's proved it wrong once: the portal ignores a "hide" condition that the API saves. Each one became code with a test.</div></div>`,
    badge: 'results/live-snow-sample.json, -demo.json, -corpus.json, live-jsm.json · node tools/live-snow.js, live-jsm.js',
    caption: 'A scenario that calls ServiceNow\'s server is marked unproven and never counted as agreeing.',
    check: () => mostPerItem('sample') === null && need('live portal agreed') === need('live portal scenarios'),
  },
  {
    id: 'built-on-forge',
    headline: () => 'One Forge app, with no server of its own',
    sub: () => {
      const m = manifest();
      return `Drawn from manifest.yml: ${Object.keys(m.modules).filter((k) => k !== 'function').length} kinds of Forge module, and Forge storage. The only address outside Atlassian it may call is the customer's own ServiceNow instance (${m.permissions.external.fetch.backend.map((b) => b.address).join(', ')}).`;
    },
    body: () => {
      const m = manifest();
      const one = (type) => {
        const list = m.modules[type];
        if (!list?.length) throw new Error(`slide built-on-forge: manifest.yml has no ${type} module`);
        return list;
      };
      const fn = (key) => m.modules.function.find((f) => f.key === key);
      const row = (type, key, what) => `<div class="row"><div><code>${esc(type)}</code><span class="key">${esc(key)}</span></div><div class="what">${what}</div></div>`;
      const queue = one('consumer')[0];
      const runMinutes = Math.round((fn(queue.function)?.timeoutSeconds || 0) / 60);
      const sched = one('scheduledTrigger');
      const agent = one('rovo:agent')[0];
      const tools = one('rovo:mcp')[0].tools;
      const skill = one('rovo:skill')[0];
      if (!m.permissions.scopes.includes('storage:app')) throw new Error('slide built-on-forge: manifest.yml no longer asks for storage:app');
      return `<div class="mods">
        <div class="card"><h2>Forge</h2>
          ${row('jira:adminPage', one('jira:adminPage')[0].key, 'The app: import the catalog, try both forms, decide, publish.')}
          ${row('jira:issueContext', one('jira:issueContext')[0].key, 'The cutover panel, shown only on the work item that tracks the migration.')}
          ${row('llm', one('llm')[0].model.join(', '), 'The agent\'s model, on Forge LLM. Runs are paid by the developer and capped per site.')}
          ${row('consumer', `queue ${queue.queue}`, `Agent runs, off the page, each up to ${runMinutes} minutes.`)}
          ${row('trigger', one('trigger')[0].events.join(', '), 'On each new request, computes what ServiceNow\'s scripts computed and writes it into the form.')}
          ${row('scheduledTrigger', sched.map((s) => s.interval).join(', '), 'Each day, reads ServiceNow again so the copy does not drift. Each hour, starts runs that waited for the cap.')}
          ${row('storage', 'storage:app', 'Every result, agent decision and acceptance, in the app\'s own storage.')}
        </div>
        <div class="card"><h2>Rovo <span class="tag">Agent, skill and MCP server</span></h2>
          ${row('rovo:agent', agent.name, 'Answers in Rovo chat, where the team already works.')}
          ${row('action', `${one('action').length} actions`, `${agent.actions.map((x) => `<span class="nm">${esc(x)}</span>`).join(', ')}. Rebuilding or accepting shows a card to confirm first.`)}
          ${row('rovo:skill', skill.key, `${esc(skill.source.dir)}/SKILL.md, open source (MIT): the same file works in any agent that reads skills.`)}
          ${row('rovo:mcp', one('rovo:mcp')[0].name, `${tools.length} tools for any MCP client: ${tools.map((x) => `<span class="nm">${esc(x)}</span>`).join(', ')}.`)}
        </div>
      </div>`;
    },
    badge: 'manifest.yml · read by tools/render_gallery.js when the slide is drawn',
    caption: 'Everything Twinform does runs on Forge, its model included, and Rovo and MCP clients answer from the same stored results as the panel.',
  },
  {
    id: 'left-for-you',
    layout: 'capture',
    headline: () => 'What Twinform cannot do for you, it lists with a link',
    body: () => `${shotRow('left-for-you', `
      <p>Jira adds a Summary question that ServiceNow never asked, and gives apps no way to hide it or to put a request type in a portal group. So a published form names each step and links to the page where you do it.</p>
      <p>Whether the form is in a group is read from Jira each time, so the step goes away once you have done it.</p>
      <p>Approvals and workflows are named beside the form, not rebuilt.</p>`)}`,
    badge: () => `Live capture, Twinform admin page, ${capture('left-for-you').day} · tools/capture_gallery.js left-for-you`,
    caption: 'The page names the steps an app can\'t do in Jira, and links to each one.',
    check: () => /left for you in Jira/.test(shownOn('left-for-you')),
  },
];

mkdirSync(CAPS, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1500, height: 1000 }, deviceScaleFactor: 1.2 });
const captions = [];
const total = SLIDES.length;
try {
  for (const [k, s] of SLIDES.entries()) {
    const n = String(k + 1).padStart(2, '0');
    const file = `${OUT}/${n}-${s.id}.png`;
    const badge = typeof s.badge === 'function' ? s.badge() : s.badge;
    captions.push(`## ${n}-${s.id}.png\n\n${s.caption}\n\nSource: ${badge}\n`);
    if (only && only !== s.id) continue;
    current = `${n}-${s.id}.png`;
    used[current] = {};
    // A slide built on a reading of the results (this item still differs) checks it first.
    if (s.check && !s.check()) throw new Error(`slide ${s.id}: the results no longer support what it says`);
    const html = `<!doctype html><html><head><meta charset="utf-8"><style>${CSS}</style></head><body><div class="slide${s.layout ? ` ${s.layout}` : ''}">
      <div class="top"><div class="brand">${MARK}Twinform</div><div>${n} / ${String(total).padStart(2, '0')}</div></div>
      <h1>${esc(s.headline())}</h1>${s.sub ? `<div class="sub">${esc(s.sub())}</div>` : ''}
      <div class="body">${s.body()}</div>
      <div class="foot"><div class="badge"><b>SOURCE</b><span>${esc(badge)}</span></div><div class="cap">${esc(s.caption)}</div></div>
    </div></body></html>`;
    await page.setContent(html, { waitUntil: 'load' });
    // A slide whose text runs past its frame is a broken slide, not a smaller one.
    const over = await page.evaluate(() => {
      const h = document.querySelector('.slide').scrollHeight;
      const wide = [...document.querySelectorAll('.card, .term')].some((e) => e.scrollWidth > e.clientWidth + 1);
      return h > 1000 ? `${h - 1000}px too tall` : wide ? 'a card is too wide' : null;
    });
    if (over) throw new Error(`slide ${s.id}: content overflows the frame (${over})`);
    await page.screenshot({ path: file });
    console.log(`wrote ${file}`);
  }
} finally {
  await browser.close();
}
// A full run leaves only this run's slides: a slide renumbered or removed does not linger.
if (!only) {
  const keep = new Set(Object.keys(used));
  for (const x of readdirSync(OUT)) if (/^\d\d-.+\.png$/.test(x) && !keep.has(x)) unlinkSync(`${OUT}/${x}`);
}
writeFileSync(FIGURES, `${JSON.stringify(used, null, 1)}\n`);
writePreview();
writeFileSync(`${OUT}/captions.md`, `# Gallery captions\n\nWritten by tools/render_gallery.js with the slides; paste each caption with its image.\n\n${captions.join('\n')}`);
