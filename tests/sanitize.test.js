import { describe, expect, it } from 'vitest';
import {
  escapeHtml,
  sanitizeCss,
  sanitizeDocumentHtml,
  sanitizeIconMarkup,
  sanitizeText
} from '../js/sanitize.js';

/**
 * Sanitisation is the boundary between an uploaded file and the DOM, so these tests use the
 * same hostile inputs a real visitor could supply: a filename that looks like markup, a PDF
 * title with an event handler, and an HTML file full of active content.
 */
describe('sanitizeDocumentHtml', () => {
  it('removes scripts, event handlers and javascript: URLs', () => {
    const clean = sanitizeDocumentHtml(`
      <html><head><title>Report</title><style>@import url("https://tracker.example/x.css");</style></head>
      <body>
        <script>alert(1)</script>
        <p onclick="alert(2)" onmouseover="alert(3)">Body copy</p>
        <a href="javascript:alert(4)">click</a>
        <iframe src="https://evil.example"></iframe>
        <object data="evil.swf"></object>
        <form action="https://evil.example"><input name="a"></form>
      </body></html>
    `);

    expect(clean).not.toMatch(/<script/i);
    expect(clean).not.toMatch(/onclick|onmouseover/i);
    expect(clean).not.toMatch(/javascript:/i);
    expect(clean).not.toMatch(/<iframe|<object|<form|<input/i);
    expect(clean).not.toMatch(/@import/i);
    expect(clean).not.toMatch(/evil\.example/);
    expect(clean).toContain('Body copy');
  });

  it('drops remote images but keeps inline base64 images', () => {
    const remote = sanitizeDocumentHtml('<p><img src="https://tracker.example/pixel.gif" alt="x"></p>');
    expect(remote).not.toMatch(/tracker\.example/);
    expect(remote).not.toMatch(/<img/i);

    const inline = sanitizeDocumentHtml('<p><img src="data:image/png;base64,iVBORw0KGgo=" alt="dot"></p>');
    expect(inline).toContain('data:image/png;base64');
  });

  it('keeps ordinary document structure and same-page anchors', () => {
    const clean = sanitizeDocumentHtml('<h1 id="top">Title</h1><p><a href="#top">Back</a></p><table><tr><td>1</td></tr></table>');
    expect(clean).toContain('Title');
    expect(clean).toContain('href="#top"');
    expect(clean).toContain('<td>1</td>');
  });

  it('never lets a document paint over the app shell', () => {
    const clean = sanitizeDocumentHtml('<div style="position:fixed;top:0;left:0;width:100vw;height:100vh">overlay</div>');
    expect(clean).not.toMatch(/position\s*:\s*fixed/i);
    expect(clean).toContain('overlay');
  });

  it('treats an empty or non-string value as empty markup', () => {
    expect(sanitizeDocumentHtml('')).toBe('');
    expect(sanitizeDocumentHtml(undefined)).toBe('');
    expect(sanitizeDocumentHtml(null)).not.toMatch(/null/);
  });
});

describe('sanitizeCss', () => {
  it('strips network-capable and script-capable CSS', () => {
    const css = sanitizeCss(`
      @import url("https://cdn.example/a.css");
      .a { background: url("https://cdn.example/p.png"); behavior: url(x.htc); }
      .b { width: expression(alert(1)); -moz-binding: url(x.xml); }
    `);
    expect(css).not.toMatch(/@import/i);
    expect(css).not.toMatch(/url\(/i);
    expect(css).not.toMatch(/expression/i);
    expect(css).not.toMatch(/behavior|-moz-binding/i);
  });

  it('escapes closing tags so CSS cannot break out of a <style> element', () => {
    expect(sanitizeCss('.a { color: red } </style><script>alert(1)</script>')).not.toContain('</style');
  });
});

describe('sanitizeIconMarkup', () => {
  it('keeps a plain drawing and drops anything executable', () => {
    const icon = sanitizeIconMarkup('<svg viewBox="0 0 16 16" onload="alert(1)"><script>alert(2)</script><path d="M0 0h16v16H0z" fill="currentColor"/></svg>');
    expect(icon).toMatch(/^<svg/);
    expect(icon).toContain('viewBox="0 0 16 16"');
    expect(icon).toContain('d="M0 0h16v16H0z"');
    expect(icon).not.toMatch(/script|onload/i);
    expect(icon).toContain('aria-hidden="true"');
  });

  it('rejects anything that is not an SVG', () => {
    expect(sanitizeIconMarkup('<div onclick="alert(1)">x</div>')).toBe('');
    expect(sanitizeIconMarkup('<svg><foreignObject><img src=x onerror=alert(1)></foreignObject></svg>')).not.toMatch(/foreignObject|onerror/i);
    expect(sanitizeIconMarkup(undefined)).toBe('');
  });
});

describe('escapeHtml / sanitizeText', () => {
  it('escapes the characters that would break out of markup', () => {
    expect(escapeHtml('<img src=x onerror=alert(1)>.pdf')).toBe('&lt;img src=x onerror=alert(1)&gt;.pdf');
    expect(escapeHtml(`"'&`)).toBe('&quot;&#39;&amp;');
    expect(escapeHtml(null)).toBe('');
  });

  it('strips control characters and bidi overrides from names', () => {
    expect(sanitizeText('invoice\u202Egnp.exe')).toBe('invoicegnp.exe');
    expect(sanitizeText('\u0000\u0008 name \u007F')).toBe('name');
    expect(sanitizeText('  spaced  ')).toBe('spaced');
  });

  it('leaves ordinary names untouched', () => {
    expect(sanitizeText('Report 2024 – Q3 (final).pdf')).toBe('Report 2024 – Q3 (final).pdf');
  });
});
