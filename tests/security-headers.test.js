/**
 * Guards for the deployed security posture.
 *
 * These assertions are deliberately coupled to `vercel.json` and the page markup: a CSP that
 * silently loses a directive, or an `onclick` added back into a page, would not fail any other
 * test but would break the shipped site.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const config = JSON.parse(readFileSync(resolve(root, 'vercel.json'), 'utf8'));

/** @param {string} key */
function header(key) {
  const rule = config.headers.find((entry) => entry.source === '/(.*)');
  const match = rule?.headers.find((entry) => entry.key.toLowerCase() === key.toLowerCase());
  return match?.value ?? '';
}

const csp = header('Content-Security-Policy');
/** @param {string} directive */
function directive(name) {
  const part = csp
    .split(';')
    .map((chunk) => chunk.trim())
    .find((chunk) => chunk === name || chunk.startsWith(`${name} `));
  return part ?? '';
}

const pages = readdirSync(root).filter((file) => file.endsWith('.html'));

describe('security headers', () => {
  it('sets the hardening headers on every response', () => {
    expect(header('X-Frame-Options')).toBe('DENY');
    expect(header('X-Content-Type-Options')).toBe('nosniff');
    expect(header('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    expect(header('Strict-Transport-Security')).toMatch(/max-age=\d{6,}/);
    expect(header('Permissions-Policy')).toMatch(/camera=\(\)/);
  });

  it('locks down framing, objects, base URIs and forms', () => {
    expect(directive('frame-ancestors')).toBe("frame-ancestors 'none'");
    expect(directive('object-src')).toBe("object-src 'none'");
    expect(directive('base-uri')).toBe("base-uri 'self'");
    expect(directive('form-action')).toBe("form-action 'self'");
    expect(directive('default-src')).toBe("default-src 'self'");
  });

  it('never allows unsafe-inline or unsafe-eval for scripts', () => {
    const scriptSrc = directive('script-src');
    expect(scriptSrc).not.toContain('unsafe-inline');
    expect(scriptSrc).not.toContain("'unsafe-eval'");
    // Tesseract's WASM core needs this one capability; it does not allow JavaScript eval.
    expect(scriptSrc).toContain("'wasm-unsafe-eval'");
    expect(csp).not.toMatch(/(?<!wasm-)unsafe-eval/);
  });

  it('allows the workers and blob URLs the tools actually use', () => {
    expect(directive('worker-src')).toContain("'self'");
    expect(directive('worker-src')).toContain('blob:');
    expect(directive('connect-src')).toContain("'self'");
  });

  it('lists no third-party asset hosts', () => {
    // Runtime assets (pdf.js data files, OCR worker/core/language data) are self-hosted.
    for (const host of ['jsdelivr.net', 'unpkg.com', 'cdnjs.cloudflare.com', 'cdn.playwright.dev']) {
      expect(csp).not.toContain(host);
    }
    expect(directive('script-src')).not.toMatch(/cdn/i);
  });

  it('caches the immutable asset trees', () => {
    const sources = config.headers.map((entry) => entry.source);
    expect(sources).toContain('/assets/(.*)');
    expect(sources).toContain('/ocr/(.*)');
    expect(sources).toContain('/pdfjs/(.*)');
  });
});

describe('page markup', () => {
  it('has no inline script or inline event handler', () => {
    for (const page of pages) {
      const markup = readFileSync(resolve(root, page), 'utf8');
      expect(markup, `${page} has an inline <script>`).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/i);
      expect(markup, `${page} has an inline handler`).not.toMatch(/\son[a-z]+\s*=\s*["']/i);
    }
  });

  it('loads the pre-paint script from a same-origin file', () => {
    for (const page of pages) {
      const markup = readFileSync(resolve(root, page), 'utf8');
      expect(markup).toContain('<script src="/theme-early.js">');
    }
    expect(readFileSync(resolve(root, 'public/theme-early.js'), 'utf8')).toContain("classList.add('js-reveal')");
  });

  it('states that processing is local and no files are transmitted', () => {
    const privacy = readFileSync(resolve(root, 'privacy.html'), 'utf8');
    const security = readFileSync(resolve(root, 'security.html'), 'utf8');
    expect(privacy).toMatch(/no backend application server and no database/i);
    expect(privacy).toMatch(/never uploaded to our servers/i);
    expect(security).toMatch(/HTTP POST request or upload payload sent across the network/i);
    expect(security).toMatch(/client-?side/i);
    expect(privacy).toMatch(/on your device/i);
  });
});

describe('Content-Security-Policy vs. what the app loads', () => {
  /** @param {string} name @returns {string[]} */
  function allowList(name) {
    return directive(name).split(/\s+/).slice(1);
  }

  /** @param {string[]} list @param {string} origin */
  const allows = (list, origin) => list.includes(origin) || list.includes('*');

  it('allows every runtime asset origin the engine requests', async () => {
    const { PDFJS_ASSETS, OCR_ASSETS } = await import('../js/pdf-tools.js');
    // The helper resolves against the page origin in a browser; what matters here is that the
    // path is on this site, because `'self'` covers connect-src, worker-src and script-src.
    const url = new URL(PDFJS_ASSETS.standardFonts, 'https://pdfilove.com');
    expect(decodeURIComponent(url.pathname)).toBe('/pdfjs/standard_fonts/');
    expect(allowList('connect-src')).toContain("'self'");
    expect(allowList('worker-src')).toContain("'self'");
    expect(allowList('script-src')).toContain("'self'");
    for (const asset of Object.values(OCR_ASSETS)) {
      const path = new URL(asset, 'https://pdfilove.com').pathname;
      expect(path.startsWith('/ocr/')).toBe(true);
    }
  });

  it('allows the data, blob and worker-script sources the tools need', () => {
    // Canvas exports and inline images produce data:/blob: URLs; object URLs are blob:.
    expect(allowList('img-src')).toEqual(expect.arrayContaining(['data:', 'blob:', "'self'"]));
    expect(allowList('connect-src')).toEqual(expect.arrayContaining(['blob:', 'data:']));
    expect(allowList('style-src')).toContain("'unsafe-inline'");
    // pdf-lib writes fonts/streams through Wasm/ArrayBuffers only; no remote font host is needed.
    expect(allowList('font-src')).toEqual(expect.arrayContaining(["'self'", 'data:']));
  });

  it('restricts frames to the ad origins only', () => {
    const frameSrc = allowList('frame-src');
    expect(frameSrc.every((source) => source.startsWith('https://'))).toBe(true);
    expect(frameSrc).not.toContain("'self'");
    // `srcdoc` frames inherit the parent policy rather than consulting frame-src.
    expect(csp).not.toContain('srcdoc');
  });
});
