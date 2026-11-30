import { describe, expect, it } from 'vitest';
import {
  MAX_CANVAS_EDGE,
  MAX_PARSED_PAGES,
  MAX_RASTER_PAGES,
  PDFJS_ASSETS,
  OCR_ASSETS,
  assertPageBudget,
  canvasDimensions,
  pdfjsDocumentOptions,
  runtimeAssetUrl
} from '../js/pdf-tools.js';

/**
 * Everything pdf.js and tesseract.js fetch at runtime has to come from this origin: the
 * Content-Security-Policy in `vercel.json` lists no CDN, and a remote fetch would also tell a
 * third party when a document was opened.
 */
/**
 * The helper returns an absolute URL in a browser (resolved against the page origin) and a
 * bare path where there is no origin. Reduce both to the path so the assertions describe
 * what a deployed page actually requests.
 * @param {string} url
 */
function assetPath(url) {
  return url.startsWith('/') ? url : new URL(url).pathname;
}

describe('runtime asset locations', () => {
  const urls = [
    ...Object.values(PDFJS_ASSETS),
    ...Object.values(OCR_ASSETS)
  ];

  it('never points at a remote origin', () => {
    for (const url of urls) {
      expect(assetPath(url)).toMatch(/^\/(pdfjs|ocr)\//);
      // Same-origin only: no host other than the one the app is served from.
      if (!url.startsWith('/')) expect(new URL(url).origin).toBe(window.location.origin);
    }
  });

  it('keeps the trailing slash pdf.js requires for data directories', () => {
    // pdf.js throws `Invalid factory url` unless a directory URL ends in a slash.
    expect(assetPath(PDFJS_ASSETS.cmaps).endsWith('/')).toBe(true);
    expect(assetPath(PDFJS_ASSETS.standardFonts).endsWith('/')).toBe(true);
    expect(assetPath(PDFJS_ASSETS.wasm).endsWith('/')).toBe(true);
    expect(assetPath(OCR_ASSETS.lang)).toBe('/ocr/lang');
  });

  it('normalises paths and rejects directory traversal', () => {
    expect(assetPath(runtimeAssetUrl('pdfjs/cmaps/'))).toBe('/pdfjs/cmaps/');
    expect(assetPath(runtimeAssetUrl('pdfjs/cmaps'))).toBe('/pdfjs/cmaps');
    expect(assetPath(runtimeAssetUrl('/ocr/lang//'))).toBe('/ocr/lang/');
    // A path can never climb out of the public directory the app is served from.
    expect(assetPath(runtimeAssetUrl('pdfjs/../../../etc/passwd'))).toBe('/etc/passwd');
  });
});

describe('pdfjsDocumentOptions', () => {
  const data = new Uint8Array([1, 2, 3]);

  it('disables scripting, XFA and eval for untrusted documents', () => {
    const options = pdfjsDocumentOptions(data);
    expect(options.enableScripting).toBe(false);
    expect(options.enableXfa).toBe(false);
    expect(options.isEvalSupported).toBe(false);
  });

  it('serves every data file from this origin', () => {
    const options = pdfjsDocumentOptions(data);
    expect(options.cMapUrl).toBe(PDFJS_ASSETS.cmaps);
    expect(options.cMapPacked).toBe(true);
    expect(options.standardFontDataUrl).toBe(PDFJS_ASSETS.standardFonts);
    expect(options.wasmUrl).toBe(PDFJS_ASSETS.wasm);
  });

  it('cannot be used to re-enable scripting via extra options', () => {
    const options = pdfjsDocumentOptions(data, { password: 'secret' });
    expect(options.password).toBe('secret');
    expect(options.enableScripting).toBe(false);
  });
});

describe('PDF bomb guards', () => {
  it('rejects page counts above the processing budget', () => {
    expect(() => assertPageBudget(MAX_RASTER_PAGES + 1, 'Compress PDF')).toThrow(/limited to \d+ pages/);
    expect(() => assertPageBudget(MAX_RASTER_PAGES, 'Compress PDF')).not.toThrow();
    expect(() => assertPageBudget(MAX_PARSED_PAGES + 1, 'Reading this PDF', MAX_PARSED_PAGES)).toThrow(/limited to/);
  });

  it('honours a stricter per-tool limit', () => {
    expect(() => assertPageBudget(150, 'OCR PDF', 100)).toThrow(/limited to 100 pages/);
    expect(() => assertPageBudget(3, 'OCR PDF', 100)).not.toThrow();
  });

  it('rejects a page count it could not read', () => {
    expect(() => assertPageBudget(Number.NaN, 'Compress PDF')).toThrow(/could not read/);
  });

  it('rejects oversized canvases before allocating them', () => {
    expect(() => canvasDimensions({ width: 10_000, height: 200 }, 'Export Page Images')).toThrow(/too large|this large/);
    expect(() => canvasDimensions({ width: MAX_CANVAS_EDGE, height: MAX_CANVAS_EDGE }, 'Export Page Images')).toThrow(/this large/);
    expect(() => canvasDimensions({ width: 0, height: 400 }, 'Export Page Images')).toThrow(/this large/);
    expect(() => canvasDimensions({ width: Number.NaN, height: 400 }, 'Export Page Images')).toThrow(/this large/);
  });

  it('accepts ordinary page sizes', () => {
    expect(canvasDimensions({ width: 595.28, height: 841.89 }, 'Compress PDF')).toEqual({ width: 596, height: 842 });
    expect(canvasDimensions({ width: 1190.55, height: 1683.78 }, 'OCR PDF')).toEqual({ width: 1191, height: 1684 });
  });
});
