// The README's preview images: byte-for-byte copies of nine gallery slides, so a slide drawn
// again from new results reaches the README too. tools/render_gallery.js writes them with the
// slides, and tools/check-claims.js fails when a copy no longer matches its slide.
//
//   node tools/preview.js   writes preview/ again from devpost/gallery/

import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const GALLERY = 'devpost/gallery';
const OUT = 'preview';

// [preview file, gallery slide it copies]
export const PREVIEW = [
  ['01-rebuild-vs-copy.png', '01-hero.png'],
  ['02-try-both-forms.png', '02-try-both.png'],
  ['03-owner-decides.png', '03-decision.png'],
  ['04-publish-gate.png', '04-gate.png'],
  ['05-what-the-model-adds.png', '05-result.png'],
  ['06-cutover-panel.png', '07-cutover-panel.png'],
  ['07-rovo-agent.png', '08-rovo-answer.png'],
  ['08-mcp.png', '09-mcp-answer.png'],
  ['09-built-on-forge.png', '11-built-on-forge.png'],
];

export function writePreview() {
  mkdirSync(OUT, { recursive: true });
  for (const [to, from] of PREVIEW) copyFileSync(`${GALLERY}/${from}`, `${OUT}/${to}`);
  return PREVIEW.length;
}

// One check per image, in the shape tools/check-claims.js prints.
export function previewChecks() {
  return PREVIEW.map(([to, from]) => {
    const copy = existsSync(`${OUT}/${to}`) ? readFileSync(`${OUT}/${to}`) : null;
    const slide = existsSync(`${GALLERY}/${from}`) ? readFileSync(`${GALLERY}/${from}`) : null;
    const ok = !!copy && !!slide && copy.equals(slide);
    const said = !copy ? 'missing' : ok ? 'same bytes' : 'different bytes';
    return { doc: `${OUT}/${to}`, line: 'image', fact: `copy of ${GALLERY}/${from}`, said, is: ok ? said : 'same bytes (re-run node tools/preview.js)', ok };
  });
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(`wrote ${writePreview()} images to ${OUT}/`);
}
