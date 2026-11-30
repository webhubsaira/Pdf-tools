/**
 * Sanitisation for untrusted HTML documents and text before they are rendered.
 *
 * Two different jobs live here:
 *
 * 1. `sanitizeDocumentHtml` is for the **HTML/TXT to PDF** tool. That tool renders the
 *    visitor's own document into a hidden frame, so the markup must be inert: no scripts,
 *    no inline event handlers, no `javascript:` URLs, no `<iframe>`/`<object>`, no remote
 *    images (which would leak that a file was opened), and no CSS that can reach out to the
 *    network or escape the frame. DOMPurify does the heavy lifting; the extra passes cover
 *    what an HTML sanitiser deliberately allows but a *document renderer* must not.
 *
 * 2. `sanitizeIconMarkup`, `escapeHtml` and `sanitizeText` handle the small values that end
 *    up in the app shell: tool icons, filenames, document metadata and status messages.
 *
 * Rule of thumb enforced here: untrusted values reach the DOM through `textContent`, or
 * through this module's allow-lists — never through raw `innerHTML`.
 */
import DOMPurify from 'dompurify';

/** Elements that may appear in a converted HTML document. */
const DOCUMENT_TAGS = [
  'html', 'head', 'body', 'title', 'meta', 'style',
  'div', 'section', 'article', 'aside', 'header', 'footer', 'main', 'nav',
  'p', 'br', 'hr', 'span', 'small', 'strong', 'b', 'em', 'i', 'u', 's', 'sub', 'sup', 'a',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre', 'code', 'kbd', 'samp',
  'ul', 'ol', 'li', 'dl', 'dt', 'dd',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption', 'colgroup', 'col',
  'figure', 'figcaption', 'img', 'abbr', 'cite', 'q', 'time', 'mark'
];

/** Attributes that carry no behaviour; `style` is filtered separately below. */
const DOCUMENT_ATTRIBUTES = [
  'class', 'id', 'style', 'title', 'lang', 'dir', 'role',
  'align', 'valign', 'colspan', 'rowspan', 'span', 'width', 'height', 'border', 'cellpadding', 'cellspacing',
  'alt', 'src', 'datetime', 'cite', 'start', 'reversed', 'type',
  // `href` only survives for same-document anchors; `scrubElement` removes every other value.
  'href'
];

/**
 * Strip every remote or active value out of CSS.
 *
 * `url(...)` becomes `none`, so an `@import`, a background image or a `src:` inside `@font-face`
 * can never fetch anything. `expression()` (legacy IE script execution) and
 * `behavior`/`-moz-binding` are removed, and `position: fixed` is downgraded so a document
 * cannot paint over the app around its frame.
 *
 * @param {string} css
 */
export function sanitizeCss(css) {
  let output = String(css ?? '');
  output = output.replace(/@import[^;]*;?/gi, '');
  // One level of nested parentheses is enough to swallow `url(javascript:alert(1))` whole.
  output = output.replace(/url\s*\((?:[^()]|\([^)]*\))*\)/gi, 'none');
  output = output.replace(/expression\s*\((?:[^()]|\([^)]*\))*\)/gi, 'none');
  output = output.replace(/(?:^|;)\s*(?:behavior|-moz-binding)\s*:[^;]*/gi, '');
  output = output.replace(/position\s*:\s*fixed/gi, 'position:static');
  return output.replace(/<\//g, '<\\/');
}

/**
 * Remove `on*` handlers and dangerous URL schemes from one element.
 * @param {Element} element
 */
function scrubElement(element) {
  for (const attribute of Array.from(element.attributes)) {
    const name = attribute.name.toLowerCase();
    const value = attribute.value;
    if (name.startsWith('on')) {
      element.removeAttribute(attribute.name);
      continue;
    }
    if (name === 'style') {
      element.setAttribute('style', sanitizeCss(value));
      continue;
    }
    if (name === 'src' || name === 'href' || name === 'xlink:href' || name === 'srcset' || name === 'action' || name === 'formaction') {
      // Only inline raster images and same-document anchors survive: a remote URL would
      // tell a third party that this document was opened.
      const isInlineImage = /^data:image\/(?:png|jpe?g|gif|webp|bmp);base64,[a-z0-9+/=\s]+$/i.test(value.trim());
      const isAnchor = value.trim().startsWith('#');
      if (!isInlineImage && !isAnchor) element.removeAttribute(attribute.name);
      continue;
    }
    if (name === 'style' || DOCUMENT_ATTRIBUTES.includes(name)) continue;
    element.removeAttribute(attribute.name);
  }
}

/**
 * Sanitise a complete HTML document for local rendering.
 *
 * @param {string} html raw markup from an untrusted file
 * @returns {string} markup that is safe to place in a sandboxed frame
 */
export function sanitizeDocumentHtml(html) {
  const source = String(html ?? '');
  // An empty file would otherwise come back as `<html><head></head><body></body></html>`,
  // which turns into a blank page in the converted result.
  if (!source.trim()) return '';

  // DOMPurify needs a DOM; in Node (tests, build tooling) fall back to a conservative
  // text-only rendering rather than trusting the input.
  if (typeof window === 'undefined' || !window.document) {
    return String(html ?? '')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]*>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  const clean = DOMPurify.sanitize(source, {
    WHOLE_DOCUMENT: true,
    ALLOWED_TAGS: DOCUMENT_TAGS,
    ALLOWED_ATTR: DOCUMENT_ATTRIBUTES,
    ALLOW_DATA_ATTR: false,
    ALLOW_UNKNOWN_PROTOCOLS: false,
    FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'select', 'textarea', 'link', 'base', 'meta', 'svg', 'math', 'template'],
    FORBID_ATTR: ['srcdoc', 'formaction', 'ping', 'http-equiv'],
    KEEP_CONTENT: true
  });

  // DOMPurify works on strings, so run a second pass over the parsed tree for the things
  // an HTML sanitiser intentionally leaves alone but a document renderer must not keep.
  const parsed = new DOMParser().parseFromString(clean, 'text/html');
  parsed.querySelectorAll('script,iframe,object,embed,link,base,form,input,textarea,select,button').forEach((element) => element.remove());
  for (const element of parsed.querySelectorAll('*')) scrubElement(element);
  // Drop remote images entirely instead of leaving a broken <img> behind.
  parsed.querySelectorAll('img').forEach((image) => {
    if (!image.getAttribute('src')) image.remove();
  });
  parsed.querySelectorAll('style').forEach((style) => {
    style.textContent = sanitizeCss(style.textContent || '');
  });
  return parsed.documentElement ? parsed.documentElement.outerHTML : clean;
}

/** Elements and attributes allowed in an icon from the tool registry. */
const ICON_TAGS = ['svg', 'path', 'circle', 'rect', 'line', 'polyline', 'polygon', 'ellipse', 'g', 'use'];
const ICON_ATTRIBUTES = [
  'xmlns', 'viewbox', 'width', 'height', 'fill', 'stroke', 'stroke-width', 'stroke-linecap',
  'stroke-linejoin', 'stroke-dasharray', 'stroke-dashoffset', 'd', 'cx', 'cy', 'r', 'rx', 'ry',
  'x', 'y', 'x1', 'x2', 'y1', 'y2', 'points', 'transform', 'opacity', 'class'
];

/**
 * Reduce an icon to a plain SVG drawing.
 *
 * Icons in `js/tools.js` are inline SVG strings injected with `innerHTML`. Restricting them
 * to the drawing subset means even a compromised or copy-pasted registry entry cannot smuggle
 * in `<script>`, event handlers or a `<foreignObject>` with HTML inside it.
 *
 * Anything that is not an SVG is dropped entirely.
 *
 * @param {unknown} markup
 * @returns {string}
 */
export function sanitizeIconMarkup(markup) {
  const source = String(markup ?? '').trim();
  if (!source.startsWith('<svg') || typeof DOMParser === 'undefined') return '';
  const parsed = new DOMParser().parseFromString(source, 'image/svg+xml');
  const svg = parsed.documentElement;
  if (!svg || svg.nodeName.toLowerCase() !== 'svg' || parsed.querySelector('parsererror')) return '';

  // The root <svg> needs the same scrub as its children (that is where `onload` lands).
  for (const element of [svg, ...Array.from(svg.querySelectorAll('*'))]) {
    if (!ICON_TAGS.includes(element.nodeName.toLowerCase())) {
      element.remove();
      continue;
    }
    for (const attribute of Array.from(element.attributes)) {
      if (!ICON_ATTRIBUTES.includes(attribute.name.toLowerCase())) element.removeAttribute(attribute.name);
    }
  }
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  return svg.outerHTML;
}

/**
 * Escape a value for interpolation into an HTML template.
 *
 * Prefer `textContent` whenever possible; this exists for the handful of places that build
 * markup as a string.
 *
 * @param {unknown} value
 * @returns {string}
 */
export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[character]);
}

/**
 * Make a value safe to show as text (filenames, document metadata, extracted text).
 *
 * @param {unknown} value
 * @returns {string}
 */
export function sanitizeText(value) {
  return String(value ?? '')
    // Strip control characters, including the directional overrides used to disguise
    // file extensions ("invoice\u202Egnp.exe").
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u202A-\u202E\u2066-\u2069]/g, '')
    .trim();
}
