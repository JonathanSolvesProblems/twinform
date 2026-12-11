// Other companies' product names in ServiceNow's demo catalog ("Apple iPhone 13", "Amazon Linux
// v1"): every brand in the demo catalog read on 7 Dec 2026. The rules forbid third-party
// trademarks in the video, and the gallery follows the same rule, so any text naming one is
// blurred: on film by tools/broll.js, on the page by tools/render_gallery.js and tools/mcp_replay.js.
// One list, so the three cannot drift apart.

export const BRANDS = ['AWS', 'Amazon', 'Apple', 'iPhone', 'iPad', 'Azure', 'BeyondTrust', 'Camtasia', 'Cisco', 'jabber', 'Oracle', 'Confluent', 'Galaxy Note', 'IntelliJ', 'Miro', 'DocuSign', 'dropbox', 'zoom', 'Pixel 4a', 'Sketch'];

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// A field name counts too ("Amazon_Linux_v1_KeyName"): an underscore beside the brand still
// matches, and so does a plural ("iPhones"). Letters or digits on either side do not ("Miroslav").
export const brandPattern = (list = BRANDS) => list.map((n) => `(?<![a-z0-9])${esc(n)}(?:e?s)?(?![a-z0-9])`).join('|');

// Wraps each brand in already-escaped HTML text in a span the page blurs. Run it on text, not on
// markup: a brand inside a tag's attribute would be wrapped too.
export const blurBrands = (html, cls = 'tf-blur') => html.replace(new RegExp(brandPattern(), 'gi'), (m) => `<span class="${cls}">${m}</span>`);
