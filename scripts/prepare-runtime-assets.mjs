/**
 * Stage the runtime assets that must be served from this origin into `public/`:
 * the OCR runtime (`public/ocr/`) and pdf.js's optional data files (`public/pdfjs/`).
 *
 * pdf.js works without the data files, but warns on every document ("Ensure that the
 * `standardFontDataUrl` API parameter is provided") and cannot decode JBIG2/JPX scans or
 * CMYK colour profiles. Serving them locally also means pdf.js never fetches from a CDN,
 * which keeps the Content-Security-Policy tight (`connect-src 'self'`).
 *
 * OCR must never call a CDN: by default tesseract.js downloads its worker script, its
 * WASM core and the language data from jsDelivr, which tells a third party when a
 * document is being processed. Copying those exact files (same versions as the pinned
 * npm dependencies) from `node_modules` into the site means OCR runs fully offline.
 *
 * Files are gitignored and generated at build time, so they never bloat the repository:
 *   node scripts/prepare-runtime-assets.mjs
 *
 * Browser support note: the LSTM-only, non-SIMD core is used deliberately. It is the one
 * build that works in every engine, and a fixed choice keeps the CSP whitelist tiny.
 */
import { cp, copyFile, mkdir, readdir, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const require = createRequire(import.meta.url);
const root = resolve(import.meta.dirname, '..');

/** Whole directories copied verbatim (pdf.js data files). */
const DIRECTORIES = [
  { from: resolve(root, 'node_modules/pdfjs-dist/wasm'), to: resolve(root, 'public/pdfjs/wasm') },
  { from: resolve(root, 'node_modules/pdfjs-dist/cmaps'), to: resolve(root, 'public/pdfjs/cmaps') },
  { from: resolve(root, 'node_modules/pdfjs-dist/standard_fonts'), to: resolve(root, 'public/pdfjs/standard_fonts') }
];

/** @type {{ from: string, to: string }[]} */
const ASSETS = [
  {
    from: resolve(root, 'node_modules/tesseract.js/dist/worker.min.js'),
    to: resolve(root, 'public/ocr/tesseract-worker.js')
  },
  {
    // tesseract.js imports the `.wasm.js` glue, which then fetches its sibling `.wasm`
    // binary, so both files must be served from the same directory.
    from: resolve(root, 'node_modules/tesseract.js-core/tesseract-core-lstm.wasm.js'),
    to: resolve(root, 'public/ocr/core/tesseract-core-lstm.wasm.js')
  },
  {
    from: resolve(root, 'node_modules/tesseract.js-core/tesseract-core-lstm.wasm'),
    to: resolve(root, 'public/ocr/core/tesseract-core-lstm.wasm')
  },
  {
    from: resolve(root, 'node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz'),
    to: resolve(root, 'public/ocr/lang/eng.traineddata.gz')
  }
];

/** @returns {Promise<boolean>} true when the file already exists and is non-empty */
async function exists(path) {
  try {
    return (await stat(path)).size > 0;
  } catch {
    return false;
  }
}

export async function prepareRuntimeAssets({ quiet = false } = {}) {
  for (const asset of ASSETS) {
    if (await exists(asset.to)) {
      if (!quiet) console.log(`ocr: cached ${asset.to.slice(root.length + 1)}`);
      continue;
    }
    try {
      await stat(asset.from);
    } catch {
      throw new Error(
        `Missing OCR source file ${asset.from.slice(root.length + 1)}. ` +
        'Run `npm ci` first (tesseract.js, tesseract.js-core and @tesseract.js-data/eng are build-time only).'
      );
    }
    await mkdir(resolve(asset.to, '..'), { recursive: true });
    await copyFile(asset.from, asset.to);
    if (!quiet) console.log(`ocr: staged ${asset.to.slice(root.length + 1)}`);
  }
  for (const directory of DIRECTORIES) {
    const target = directory.to.slice(root.length + 1);
    if (await exists(resolve(directory.to, '.'))) {
      if (!quiet) console.log(`pdfjs: cached ${target}`);
      continue;
    }
    await cp(directory.from, directory.to, { recursive: true });
    if (!quiet) console.log(`pdfjs: staged ${target}`);
  }
  void require;
}

if (import.meta.filename === process.argv[1]) {
  await prepareRuntimeAssets();
}
