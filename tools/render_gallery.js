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
import { spawnSync } from 'node:child_process';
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
  .term.chat { white-space: pre-wrap; font-size: 19px; line-height: 1.5; padding: 28px 36px; } .term .you { color: #FFFFFF; } .term b { color: #FFFFFF; font-weight: 600; }
  .hero { font-size: 150px; font-weight: 600; line-height: 1; letter-spacing: -.02em; }
  .note { margin-top: 16px; font-family: 'Segoe UI', sans-serif; font-size: 20px; line-height: 1.45; color: ${INK2}; }
  .shotrow { display: flex; gap: 44px; align-items: flex-start; margin-top: 26px; }
  .slide.capture h1 { font-size: 46px; margin-top: 30px; }
  .shotrow img { flex: none; max-width: 930px; max-height: 600px; border-radius: 14px; border: 1.5px solid ${LINE}; background: ${CARD}; }
  .side { flex: 1; font-family: 'Segoe UI', sans-serif; font-size: 22px; line-height: 1.5; color: ${INK}; }
  .side p + p { margin-top: 16px; }
  .side img.inset { display: block; width: 100%; max-width: none; max-height: none; margin: 14px 0 6px; border-radius: 12px; border: 1.5px solid ${LINE}; background: ${CARD}; }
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

// Rows of "n of m" against their own whole.
function meters(rows) {
  return `<div class="bars" style="grid-template-columns: 330px 1fr 250px">${rows.map((r) => `
    <div class="name">${esc(r.name)}${r.small ? `<small>${esc(r.small)}</small>` : ''}</div>
    <div class="meter"><i style="width:${(100 * r.part) / Math.max(r.whole, 1)}%"></i></div>
    <div class="fig">${r.part} of ${r.whole} <small>agree</small></div>`).join('')}</div>`;
}

// The honesty script, run now: its last lines are the capture.
function claimsRun() {
  // The figures of the slides drawn so far in this run, so the check covers these slides and not
  // the previous run's (a renumbered slide would otherwise appear under its old name).
  writeFileSync(FIGURES, `${JSON.stringify(used, null, 1)}\n`);
  writePreview(); // the README's copies of the slides drawn so far, which the check compares
  const r = spawnSync(process.execPath, ['tools/check-claims.js'], { encoding: 'utf8' });
  const lines = (r.stdout || '').trim().split(/\r?\n/).map((l) => l.replace(/\\/g, '/'));
  return { ok: r.status === 0, lines, last: lines[lines.length - 1] || '' };
}

// A live capture from devpost/gallery/captures/, inlined, and the day it was taken.
function capture(name) {
  const file = `${CAPS}/${name}.png`;
  if (!existsSync(file)) throw new Error(`no capture ${file}: run node tools/capture_gallery.js ${name}`);
  return { src: `data:image/png;base64,${readFileSync(file).toString('base64')}`, day: statSync(file).mtime.toISOString().slice(0, 10) };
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
function formPiece(name, from, to, z, mark = null) {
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
  const x1 = Math.min(map.width, Math.max(...qs.map((q) => q.right)) + pad);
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

const shotRow = (name, side) => `<div class="shotrow"><img src="${capture(name).src}" alt=""><div class="side">${side}</div></div>`;

// An item written for this project (src/sample/catalog.js), so the slide shows no third party's
// product. Linux is picked on both portals: the docking station question is hidden on each.
// The literal copy is tools/literal-copy.js's: the same questions field for field, no rules, put on
// the portal for comparison only (Twinform's own publish refuses it).
const HERO = { name: 'Developer Laptop', snow: 'snow-form-narrow', jsm: 'jsm-form-narrow', literal: 'jsm-literal-form-narrow', first: 'Are you an employee or a contractor?', last: 'Do you need local administrator rights?', hidden: 'Include a docking station' };

const SLIDES = [
  {
    id: 'hero',
    headline: () => 'Copied field for field, the form still asks Linux users about a docking station. Twinform\'s rebuild does not.',
    sub: () => `${HERO.name} on the JSM customer portal, Linux picked on both. In ServiceNow a client script hides that question for Linux; a literal copy has no such rule. Twinform's agent carried the script over as a form condition, and parity then played all ${need(`item ${HERO.name} scenarios`)} scenarios the same.`,
    body: () => {
      const z = 1.2;
      const { literal: L, jsm: J, first, last, hidden } = HERO;
      const labelsL = questionsOf(L).questions.map((q) => q.label);
      const labelsJ = questionsOf(J).questions.map((q) => q.label).filter((l) => !/^Price: /.test(l));
      // The two are the same form but for the one question: the slide refuses anything else.
      if (!labelsL.includes(hidden)) throw new Error(`hero: the literal copy does not show "${hidden}"; capture it with Linux picked`);
      if (labelsJ.includes(hidden)) throw new Error(`hero: Twinform's form still shows "${hidden}"`);
      if (labelsL.filter((l) => l !== hidden).join('|') !== labelsJ.join('|')) throw new Error(`hero: the two forms differ in more than "${hidden}" (${labelsL.join(', ')} / ${labelsJ.join(', ')})`);
      return `<div class="pair">
        <div><div class="head"><span class="chip off">Literal copy</span>field for field, no rules</div><div class="frame">${formPiece(L, first, last, z, { label: hidden, note: 'Shown for Linux. ServiceNow hides it.' })}</div></div>
        <div><div class="head"><span class="chip on">Twinform</span>rebuilt by the agent, as published</div><div class="frame">${formPiece(J, first, last, z)}</div></div>
      </div>`;
    },
    badge: () => `Live captures, JSM customer portal, ${capture(HERO.literal).day} · tools/literal-copy.js (the literal copy, for comparison only), results/live-jsm.json`,
    caption: 'The same item rebuilt two ways and opened on the real portal: the literal copy keeps a question ServiceNow hides, Twinform\'s rebuild does not.',
    check: () => need(`item ${HERO.name} literal`) === 'differs' && need(`item ${HERO.name} agent`) === 'same'
      && JSON.parse(readFileSync(`${CAPS}/literal-copy.json`, 'utf8')).literalStatus === 'differs',
  },
  {
    id: 'same-answer',
    headline: () => 'A ServiceNow form and its JSM rebuild, given the same answer',
    sub: () => `${HERO.name}: a client script hides the docking station question when Linux is chosen. The literal JSM copy always showed it; the rebuilt form hides it too. Linux is picked on both portals below. Replayed live, ${need(`item ${HERO.name} servicenow portal agreed`)} of ${need(`item ${HERO.name} servicenow portal scenarios`)} scenarios agree on ServiceNow's portal and ${need(`item ${HERO.name} jsm portal agreed`)} of ${need(`item ${HERO.name} jsm portal scenarios`)} on JSM's.`,
    body: () => {
      const z = 1.3;
      const { snow: S, jsm: J, first, last, hidden } = HERO;
      // The slide sets two forms side by side as the same form: it refuses if they are not.
      const labelsS = questionsOf(S).questions.map((q) => q.label);
      const labelsJ = questionsOf(J).questions.map((q) => q.label).filter((l) => !/^Price: /.test(l));
      if (labelsS.join('|') !== labelsJ.join('|')) throw new Error(`hero: the two captures do not ask the same questions in the same order (${labelsS.join(', ')} / ${labelsJ.join(', ')})`);
      if (labelsS.includes(hidden)) throw new Error(`hero: "${hidden}" is still shown on ServiceNow; pick the answer that hides it`);
      const price = questionsOf(J).questions.find((q) => /^Price: /.test(q.label));
      // The instance's copy of the item may carry no price; then neither portal shows one.
      const priceNote = price ? " The price line is Twinform's: ServiceNow shows the price in an order box beside the form, and JSM has none." : '';
      return `<div class="pair">
        <div><div class="head"><span class="chip">ServiceNow</span>Service Portal, the item in ServiceNow</div><div class="frame">${formPiece(S, first, last, z)}</div></div>
        <div><div class="head"><span class="chip on">JSM</span>customer portal, as Twinform published it</div><div class="frame">${formPiece(J, price ? price.label : first, last, z)}</div></div>
      </div><div class="note">"${esc(hidden)}" is hidden on both.${priceNote}</div>`;
    },
    badge: () => `Live captures, ${capture(HERO.jsm).day} · results/live-snow-sample.json, results/live-jsm.json`,
    caption: 'A ServiceNow item and the JSM form Twinform built from it, with the same answer given on each.',
    check: () => need(`item ${HERO.name} literal`) === 'differs' && need(`item ${HERO.name} agent`) === 'same'
      && need(`item ${HERO.name} servicenow portal agreed`) === need(`item ${HERO.name} servicenow portal scenarios`)
      && need(`item ${HERO.name} jsm portal agreed`) === need(`item ${HERO.name} jsm portal scenarios`),
  },
  {
    id: 'gate',
    layout: 'capture',
    headline: () => 'Twinform will not publish while a decision waits for a person',
    body: () => `${shotRow('gate', `
      <p>"Publish to the portal" was clicked on <span class="k">New Starter Kit</span>, an HR form in the sample catalog that ships with Twinform.</p>
      <p>All ${need('item New Starter Kit scenarios')} scenarios behave the same, but JSM forms have no repeating rows, so its "Equipment" list becomes one long-text question. The agent says so, and the app refuses until a person accepts it.</p>
      <p>The gate is code, not a prompt: an item reaches the portal only when every scenario behaves the same and nothing waits for a person, or a person has accepted each difference in their own name.</p>`)}`,
    badge: () => `Live capture, Twinform admin page, ${capture('gate').day} · tools/capture_gallery.js gate`,
    caption: 'Nothing reaches requesters until it behaves the same, or a person signs off by name.',
    check: () => need('item New Starter Kit literal') === 'same_except_flagged' && need('item New Starter Kit agent') === 'same_except_flagged',
  },
  {
    id: 'ablation',
    headline: () => `Fixed rules leave ${need('corpus current unexplained rules')} items with a difference nobody explained. The agent leaves ${need('corpus current unexplained agent')}.`,
    sub: () => `The public corpus of real ServiceNow catalogs, ${need('corpus current items') === need('corpus items') ? `all ${need('corpus items')} items` : `on the ${need('corpus current items')} items whose agent result is current`}. The rules row gets the agent's own tools and start plan; only the decider changes.`,
    body: () => `<div class="card">${bars([
      { name: 'Literal translation', small: 'field for field, no repair', value: need('corpus current unexplained literal') },
      { name: "The agent's tools, fixed rules", small: 'Forge LLM switched off', value: need('corpus current unexplained rules') },
      { name: 'The agent on Forge LLM', small: 'Claude, choosing each tool call', value: need('corpus current unexplained agent'), accent: true },
    ])}<div class="note">Items with a difference nobody has named for a person. On ServiceNow's demo catalog (${need('demo current items')} items, simpler forms) the three rows are ${need('demo current unexplained literal')}, ${need('demo current unexplained rules')} and ${need('demo current unexplained agent')}. Items that can go on the portal with nobody deciding: ${need('demo current publishable literal')}, ${need('demo current publishable rules')} and ${need('demo current publishable agent')} on the demo catalog; ${need('corpus current publishable literal')}, ${need('corpus current publishable rules')} and ${need('corpus current publishable agent')} on the corpus.</div></div>`,
    badge: 'results/ablation-no-llm.json, results/agent-catalog.json · node tools/ablation.js',
    caption: 'Forge LLM switched off, on the same items. What the model adds is naming the differences the rules leave unexplained.',
  },
  {
    id: 'agent-decisions',
    layout: 'capture',
    headline: () => 'Every change the agent makes is kept next to the result it produced',
    body: () => `${shotRow('agent-decisions', `
      <p><span class="k">Developer Laptop</span>: a client script hides the docking station for Linux. The literal translation ${need('item Developer Laptop literal') === 'differs' ? 'differs' : 'does not differ'}.</p>
      <p>The agent carried the script over as a section condition and a rule that runs when the request is created, each with its reason. Parity then played all ${need('item Developer Laptop scenarios')} scenarios the same.</p>
      <p>Fixed rules driving the same tools reach "${need('item Developer Laptop rules')}" on this item too: what the agent adds here is the record of each change and its reason.</p>`)}`,
    badge: () => `Live capture, Twinform admin page, ${capture('agent-decisions').day} · tools/capture_gallery.js agent-decisions`,
    caption: 'Tool, question and reason for each change, read from the stored result, beside the parity status it led to.',
    check: () => need('item Developer Laptop agent') === 'same',
  },
  {
    id: 'cutover-panel',
    layout: 'capture',
    headline: () => 'What is left before ServiceNow is switched off, on the work item that tracks it',
    body: () => `${shotRow('cutover-panel', `
      <p>The migration owner already follows the cutover on a Jira work item. Twinform adds this panel to it, read from the stored results.</p>
      <p>It counts every item Twinform read: ${need('demo items with variables')} from ServiceNow's demo catalog, ${need('sample items on the instance')} written for this project and ${need('corpus items')} from public catalogs. Of the ${panelCounts().differs + panelCounts().unproven} not explained yet, ${panelCounts().differs} have a difference nobody has named and ${panelCounts().unproven} call ServiceNow's server, which only the live check can decide.</p>
      <p>When results change, it says so on the work item, as the app:</p>
      <img class="inset" src="${capture('progress-comment').src}" alt="">`)}`,
    badge: () => `Live captures, Jira work item, ${capture('cutover-panel').day} · tools/capture_gallery.js cutover-panel progress-comment`,
    caption: 'The cutover status sits on the Jira work item the team already follows, and the counts move as items are fixed or signed off.',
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
    headline: () => 'Inside Jira, Rovo answers the same question through the Twinform agent',
    body: () => {
      const r = JSON.parse(readFileSync(`${CAPS}/rovo-answer.json`, 'utf8'));
      return shotRow('rovo-answer', `
      <p>The Twinform agent ships with the app. Its first conversation starter is the migration owner's question, asked here in Rovo chat on the work item.</p>
      <p>The agent answers through Twinform's read actions, from the stored results: ${r.counts.canGoNow} of ${r.counts.items} items ready, ${r.counts.waitForAPerson} waiting for a person, ${r.counts.notExplainedYet} not explained yet, grouped by what has to be decided.</p>
      <p>The same actions are Twinform's MCP tools, so Rovo, the panel and Claude Code answer from one place.</p>`);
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
    headline: () => 'The same question from Claude Code, through the same skill and Twinform\'s MCP server',
    sub: () => 'The question does not name Twinform. Claude Code had skills/catalog-cutover, the SKILL.md the Rovo agent uses, and Twinform\'s read tools: it chose the skill, then what-is-left. The counts are the ones on the work item.',
    body: () => {
      const r = mcpRecord('mcp-skill');
      const n = r.calls.find((c) => c.counts)?.counts;
      // The answer's markdown bold, drawn as bold. A link to the work item is drawn as its key: the
      // developer's site address means nothing to a judge, who cannot open it.
      // Another company's product name in the answer (ServiceNow's demo catalog has several) is
      // blurred, as in the video.
      const answer = blurBrands(esc(r.answer.replace(/https?:\/\/\S+\/browse\/([A-Z][A-Z0-9]+-\d+)/g, '$1'))).replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
      return `<div class="term chat"><span class="you">❯ ${esc(r.question)}</span>

<span class="ok">●</span> <b>Skill · catalog-cutover</b>  <span class="dim">skills/catalog-cutover/SKILL.md</span>
${r.calls.map((c) => `<span class="ok">●</span> <b>twinform · ${esc(c.tool)}</b>${c.counts ? `\n  <span class="dim">⎿ ${n.items} items · ${n.canGoNow} can go now · ${n.waitForAPerson} wait for a person · ${n.notExplainedYet} not explained · ${n.published} published</span>` : ''}`).join('\n')}

<span class="ok">●</span> ${answer}</div>`;
    },
    badge: () => { const r = mcpRecord('mcp-skill'); return `devpost/gallery/captures/mcp-skill.json, ${r.askedAt.slice(0, 10)}, ${r.client} · node tools/ask_mcp.js --skill`; },
    caption: 'One open skill file serves the Rovo agent and Claude Code alike; in this recorded run Claude Code picked it from the question alone. Run on the developer\'s site, 121 items: ServiceNow\'s demo catalog, a public corpus and the samples.',
    // The skill was chosen, and the answer is grounded: the tool returned the panel's counts, and
    // the answer states them.
    check: () => {
      const r = mcpRecord('mcp-skill');
      const n = r.calls.find((c) => c.tool.startsWith('what-is-left'))?.counts;
      const c = JSON.parse(readFileSync(`${CAPS}/cutover-panel.json`, 'utf8'));
      return r.skill?.invoked === true && !!n && r.calls.every((x) => !x.isError) && n.items === c.items && n.canGoNow === c.canGoNow && n.waitForAPerson === c.waitForAPerson
        && n.notExplainedYet === c.differs + c.unproven && n.published === c.published
        && [n.items, n.canGoNow, n.waitForAPerson, n.notExplainedYet].every((x) => new RegExp(`\\b${x}\\b`).test(r.answer));
    },
  },
  {
    id: 'built-on-forge',
    headline: () => 'One Forge app, with no server of its own',
    sub: () => {
      const m = manifest();
      return `Drawn from manifest.yml: ${Object.keys(m.modules).filter((k) => k !== 'function').length} kinds of Forge module. The only address outside Atlassian it may call is the customer's own ServiceNow instance (${m.permissions.external.fetch.backend.map((b) => b.address).join(', ')}).`;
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
          ${row('jira:adminPage', one('jira:adminPage')[0].key, 'The admin page in Jira settings: import the catalog, rebuild, compare, publish.')}
          ${row('jira:issueContext', one('jira:issueContext')[0].key, 'The cutover panel, shown only on the work item that tracks the migration.')}
          ${row('llm', one('llm')[0].model.join(', '), 'The agent\'s model, on Forge LLM. Runs are paid by the developer and capped per site.')}
          ${row('consumer', `queue ${queue.queue}`, `Agent runs, off the page, each up to ${runMinutes} minutes.`)}
          ${row('trigger', one('trigger')[0].events.join(', '), 'On each new request, computes what ServiceNow\'s scripts computed and writes it into the form.')}
          ${row('scheduledTrigger', sched.map((s) => s.interval).join(', '), 'Each day, reads ServiceNow again so the copy does not drift. Each hour, starts runs that waited for the cap.')}
          ${row('storage', 'storage:app', 'Every result, agent decision and acceptance, in the app\'s own storage.')}
        </div>
        <div class="card"><h2>Rovo <span class="tag">Agent, skill and MCP server</span></h2>
          ${row('rovo:agent', agent.name, `${agent.actions.length} actions: ${agent.actions.map((x) => `<span class="nm">${esc(x)}</span>`).join(', ')}. Rebuilding or accepting shows a card to confirm first.`)}
          ${row('rovo:skill', skill.key, `${esc(skill.source.dir)}/SKILL.md, open source (MIT): the same file works in any agent that reads skills.`)}
          ${row('rovo:mcp', one('rovo:mcp')[0].name, `${tools.length} tools for any MCP client: ${tools.map((x) => `<span class="nm">${esc(x)}</span>`).join(', ')}.`)}
        </div>
      </div>`;
    },
    badge: 'manifest.yml · read by tools/render_gallery.js when the slide is drawn',
    caption: 'Everything Twinform does runs on Forge, its model included, and Rovo and MCP clients answer from the same stored results as the panel.',
  },
  {
    id: 'servicenow-grader',
    headline: () => 'The ServiceNow simulator, graded against ServiceNow itself',
    sub: () => "Every scenario is played on the instance's own Service Portal, through its own g_form, and compared variable by variable with what the simulator predicted. Nothing is submitted.",
    body: () => `<div class="card">${meters([
      { name: 'Sample items', small: `${need('live portal observations')} variable observations`, part: need('live portal agreed'), whole: need('live portal scenarios') },
      { name: "ServiceNow's demo catalog", small: `${need('live portal demo observations')} variable observations`, part: need('live portal demo agreed'), whole: need('live portal demo scenarios') },
      { name: 'Public corpus', small: `${need('live portal corpus observations')} variable observations`, part: need('live portal corpus agreed'), whole: need('live portal corpus scenarios') },
    ])}<div class="note">Scenarios where a script or UI policy changed the form: ${need('live portal changed and agreed')} of ${need('live portal scenarios changed by scripts')}, ${need('live portal demo changed and agreed')} of ${need('live portal demo scenarios changed by scripts')} and ${need('live portal corpus changed and agreed')} of ${need('live portal corpus scenarios changed by scripts')} agree. Not counted: scenarios the simulator calls unproven because they call the server (${need('live portal unproven')}, ${need('live portal demo unproven')} and ${need('live portal corpus unproven')}); it makes no claim on them, and the item waits for a person.</div></div>`,
    badge: 'results/live-snow-sample.json, -demo.json, -corpus.json · node tools/live-snow.js',
    caption: 'The parity engine is only as good as its ServiceNow side, so that side is graded against the real portal.',
  },
  {
    id: 'grader-corrections',
    headline: () => 'Five platform rules the live grader caught the simulator missing',
    sub: () => `Each was seen on the live portal, fixed in the simulator, and pinned by a test. Together they touch ${need('demo items touched by the portal corrections')} items of ServiceNow's demo catalog, and agent results recorded before the fixes are not counted on those items.`,
    body: () => `<div class="card"><div class="rules">
      <div class="id">A12</div><div>A Requested For variable starts on the person filling the form, and is required.<span class="where">Seen on two items of ServiceNow's demo catalog and on Create/Update Plant</span></div>
      <div class="id">A13</div><div>Making a hidden, empty variable mandatory shows it.<span class="where">Seen on Manage Knowledge Ownership Group</span></div>
      <div class="id">A14</div><div>Choices with the same order are listed by value.</div>
      <div class="id">A15</div><div>A checkbox default written "True" means true.</div>
      <div class="id">A16</div><div>A select without "-- None --" cannot be emptied.</div>
    </div></div>`,
    badge: 'src/core/sim/snow.js (A1 to A16) · test/portal.test.js',
    caption: 'The live grader found five rules the simulator missed; each became code with a test.',
  },
  {
    id: 'jsm-grader',
    headline: () => 'The JSM side is graded on the customer portal too',
    sub: () => "The grader reads each published form from the portal's own model, then answers it the way a customer does: clicks, menu picks, typing, each answer read back. Nothing is submitted.",
    body: () => `<div class="card" style="display:flex;gap:56px;align-items:center">
      <div><div class="hero">${need('jsm portal agreed')}<span style="color:${INK2}"> of ${need('jsm portal scenarios')}</span></div><div class="note" style="margin-top:6px">scenarios agree, on the ${need('jsm portal forms')} forms Twinform has published</div></div>
      <div style="flex:1;font-family:'Segoe UI',sans-serif;font-size:21px;line-height:1.5">
        <div>${need('jsm portal observations')} question observations, no disagreement.</div>
        <div>In ${need('jsm portal scenarios changed by conditions')} scenarios a section condition changed the form; ${need('jsm portal changed and agreed')} agree.</div>
        <div style="margin-top:14px">It corrected the simulator once: the portal does not apply a "hide" condition, though the Forms API stores one. Linux still showed the docking station. Twinform now writes each hide as "show when not" (J6), so the published forms have ${need('jsm portal hide conditions')} "hide" conditions and ${need('jsm portal field-check conditions')} with field checks.</div>
      </div></div>`,
    badge: 'results/live-jsm.json · src/core/sim/jsm.js (J1 to J7)',
    caption: 'Both simulators are checked against the platforms they imitate, and the JSM grader changed the code once.',
  },
  {
    id: 'summary-limit',
    layout: 'capture',
    headline: () => 'Where Twinform cannot finish the job, the item says so',
    body: () => `${shotRow('summary-limit', `
      <p>Jira asks every requester for a Summary. <span class="k">Developer Laptop</span> never did in ServiceNow, and the JSM REST API has no way to hide a request type's field.</p>
      <p>Parity compares the questions of the form Twinform writes, so this item reads "Same". The Summary box Jira adds above that form is outside the comparison.</p>
      <p>So once an item is on the portal, its page names the step left to a person, the setting to use, and links to it.</p>`)}`,
    badge: () => `Live capture, Twinform admin page, ${capture('summary-limit').day} · tools/capture_gallery.js summary-limit`,
    caption: 'The item page states the one step Twinform cannot do, beside the button that publishes it.',
  },
  {
    id: 'sources',
    headline: () => 'Where the numbers come from',
    sub: () => 'Real catalogs first. The items written for this project are named as such and counted apart from ServiceNow\'s.',
    body: () => {
      const snowScenarios = need('live portal scenarios') + need('live portal demo scenarios') + need('live portal corpus scenarios');
      const row = (name, tag, own, what, file) => `<div><div class="name">${name}</div><span class="tag${own ? ' own' : ''}">${tag}</span></div><div class="what">${what}<span class="file">${file}</span></div>`;
      return `<div class="card"><div class="srcs">
        ${row("ServiceNow's demo catalog", "ServiceNow's own", true, `${need('active items in the demo catalog')} active items as ServiceNow ships them on a personal developer instance; the ${need('demo items with variables')} that have variables are compared.`, 'results/live-read-catalog.json · node tools/snow-read.js "active=true"')}
        ${row('Public catalogs', 'public, pinned', true, `${need('corpus items')} catalog items from ${need('corpus repositories')} public GitHub repositories, each pinned by commit, loaded into the instance and read back exactly as exported.`, 'tools/fetch-fixtures.sh · results/live-read-corpus.json')}
        ${row('Sample catalog', 'written for this project', false, `${need('sample items on the instance')} items written to cover each kind of rule. They are on the instance too, and never counted as ServiceNow's.`, 'src/sample/catalog.js')}
        ${row('The live portals', 'graders', true, `Both simulators are graded on the platform they imitate: ServiceNow's own Service Portal (${snowScenarios} scenarios) and the JSM customer portal (${need('jsm portal scenarios')}).`, 'results/live-snow-*.json · results/live-jsm.json')}
      </div></div>`;
    },
    badge: 'devpost/sources.md · every figure with the file and the command that writes it',
    caption: 'Each data set can be fetched again with the command beside it, and the public catalogs are pinned by commit.',
  },
  {
    id: 'honesty-script',
    headline: () => 'A script fails the build when a number in the docs stops matching the data',
    sub: () => 'tools/check-claims.js reads every figure in the README, the agent\'s prompt and skill, the pages under devpost/ and these slides, computes it again from the results files, and refuses claims retired as untrue. It runs in CI on every push.',
    body: () => {
      const run = claimsRun();
      if (!run.ok) throw new Error(`check-claims fails: ${run.last}`);
      // A few checks from each kind of file, so the excerpt shows what is covered: three from the
      // README, three from devpost/, and one from each of three slides.
      const oks = run.lines.filter((l) => l.startsWith('ok'));
      const fileOf = (l) => l.replace(/^ok\s+/, '').split(':')[0];
      const slides = [...new Map(oks.filter((l) => fileOf(l).includes('gallery/')).map((l) => [fileOf(l), l])).values()];
      const shown = [...oks.filter((l) => fileOf(l) === 'README.md').slice(0, 3), ...oks.filter((l) => /^devpost\/[^/]+\.md$/.test(fileOf(l))).slice(0, 3), ...slides.slice(1, 4), run.last];
      return `<div class="term">${shown.map((l) => (l === run.last ? `<span class="pass">${esc(l)}</span>` : `<span class="ok">ok</span><span class="dim">${esc(l.slice(2, 120))}</span>`)).join('\n')}</div>`;
    },
    badge: 'tools/check-claims.js, tools/facts.js · run in CI on every push',
    caption: 'The slides are drawn from the same figures, by tools/render_gallery.js, so a changed result re-renders them.',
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
