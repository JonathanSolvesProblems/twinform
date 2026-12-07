// The agent is asked to end with plain sentences for the migration owner, but a model can still
// write markdown (a run of " - **Label:** text" bullets). A prompt cannot promise a format, so the
// page does not rely on it: this turns the summary into paragraphs of plain and bold segments,
// which the admin page draws with UI Kit's Text and Strong instead of showing raw asterisks.

export function summaryParts(text) {
  const blocks = String(text || '')
    // A bullet written inline (" - **Plant list:** ...") or on its own line starts a new paragraph.
    .replace(/\s+-\s+(?=\*\*)/g, '\n')
    .split(/\n+/)
    .map((b) => b.replace(/^\s*(?:[-*•]|#{1,6})\s+/, '').trim())
    .filter(Boolean);
  return blocks.map((b) => {
    const segs = [];
    const re = /\*\*(.+?)\*\*/g;
    let at = 0;
    for (let m = re.exec(b); m; m = re.exec(b)) {
      if (m.index > at) segs.push({ text: b.slice(at, m.index) });
      segs.push({ text: m[1], bold: true });
      at = m.index + m[0].length;
    }
    if (at < b.length) segs.push({ text: b.slice(at) });
    // An asterisk pair left unmatched is markdown, not text a person wrote.
    return segs.map((s) => ({ ...s, text: s.text.replace(/\*\*/g, '') })).filter((s) => s.text);
  });
}
