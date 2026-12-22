// The public pages the Marketplace listing and the installation link point to: the user guide,
// the privacy policy and the terms of use, written from marketplace/docs.md, privacy.md and
// terms.md so the pages cannot drift from them.
//   node tools/build-site.js [--support <url or mailto:>] [--out <dir>]
// Writes index.html, judges.html (the testing guide), privacy.html and terms.html to marketplace/site (or --out, such as a clone of
// the public twinform-docs repo that GitHub Pages serves): static, no
// tracking, no external font or image. Then try.html, the one page with a script (tools/build-try.js).

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { buildTry, NAV, ICON } from './build-try.js';

const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const support = arg('--support');
const OUT = arg('--out') || 'marketplace/site';

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const inline = (s) => esc(s)
  .replace(/`([^`]+)`/g, '<code>$1</code>')
  .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, t, href) => `<a href="${href}">${t}</a>`);

// Headings, paragraphs (a line run), "-" and "1." lists with indented continuation lines, tables.
function toHtml(md) {
  const lines = md.replace(/\r/g, '').split('\n');
  const out = [];
  for (let i = 0; i < lines.length;) {
    const l = lines[i];
    if (!l.trim()) { i++; continue; }
    const h = l.match(/^(#{1,3}) (.*)/);
    if (h) { out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`); i++; continue; }
    if (l.startsWith('|')) {
      const rows = [];
      while (i < lines.length && lines[i].startsWith('|')) rows.push(lines[i++]);
      const cells = (r) => r.replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      const [head, , ...body] = rows;
      out.push(`<table><thead><tr>${cells(head).map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${body.map((r) => `<tr>${cells(r).map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`);
      continue;
    }
    const li = l.match(/^(-|\d+\.) (.*)/);
    if (li) {
      const tag = li[1] === '-' ? 'ul' : 'ol';
      const items = [];
      while (i < lines.length && /^(-|\d+\.) /.test(lines[i])) {
        let text = lines[i++].replace(/^(-|\d+\.) /, '');
        while (i < lines.length && /^ {2,}\S/.test(lines[i])) text += ` ${lines[i++].trim()}`;
        items.push(`<li>${inline(text)}</li>`);
      }
      out.push(`<${tag}>${items.join('')}</${tag}>`);
      continue;
    }
    let text = l;
    i++;
    while (i < lines.length && lines[i].trim() && !/^(#|\||-|\d+\.) /.test(lines[i]) && !lines[i].startsWith('|')) text += ` ${lines[i++].trim()}`;
    out.push(`<p>${inline(text)}</p>`);
  }
  return out.join('\n');
}

const CSS = `body{margin:0;background:#F5F3EE;color:#16181D;font:17px/1.6 'Segoe UI',system-ui,sans-serif}
main{max-width:780px;margin:0 auto;padding:40px 24px 64px}nav{display:flex;flex-wrap:wrap;gap:6px 20px;font-size:15px;margin-bottom:24px}
h1{font-size:34px;line-height:1.2;margin:0 0 16px}h2{font-size:23px;margin:36px 0 8px}a{color:#0B6E4C}
code{font:14px Consolas,monospace;background:#fff;border:1px solid #E3E0D8;border-radius:4px;padding:1px 4px}
table{border-collapse:collapse;width:100%;background:#fff;font-size:15px;overflow-wrap:anywhere}p,li,code,a{overflow-wrap:anywhere}th,td{border:1px solid #E3E0D8;padding:8px 10px;text-align:left;vertical-align:top}
footer{margin-top:48px;font-size:14px;color:#5A5F68}`;

const page = (title, body) => `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>${ICON}<style>${CSS}</style></head>
<body><main>${NAV}
${body}
<footer>Twinform, a Forge app for Jira Service Management, by JonathanSolvesProblems.</footer></main></body></html>
`;

const fill = (md) => {
  if (!support) return md;
  return md.replace(/SUPPORT ADDRESS/g, `[${support.replace(/^mailto:/, '')}](${support})`)
    .replace(/SUPPORT CONTACT \(to be chosen by Jonathan before publishing\)/g, `[${support.replace(/^mailto:/, '')}](${support})`);
};

mkdirSync(OUT, { recursive: true });
for (const [src, file, title] of [['marketplace/docs.md', 'index.html', 'Twinform user guide'], ['marketplace/judges.md', 'judges.html', 'Testing Twinform'], ['marketplace/privacy.md', 'privacy.html', 'Twinform privacy policy'], ['marketplace/terms.md', 'terms.html', 'Twinform terms of use']]) {
  const md = fill(readFileSync(src, 'utf8'));
  if (/SUPPORT (ADDRESS|CONTACT)/.test(md)) console.log(`${src}: the support address is still a placeholder; pass --support`);
  writeFileSync(`${OUT}/${file}`, page(title, toHtml(md)));
  console.log(`wrote ${OUT}/${file}`);
}
console.log(`wrote ${OUT}/try.html, with ${buildTry(OUT)} engine modules`);
