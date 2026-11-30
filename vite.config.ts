import path from 'node:path';
import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';

/**
 * Serve pdf.js data files from the same origin a worker fetches them from.
 *
 * The app uses a dedicated pdf.js worker, and inside a worker pdf.js fetches CMaps,
 * standard-font programs and the WASM decoders itself. In `vite dev` those files live in
 * `public/` and would be reachable, but the dev server's module graph answers the request
 * for the `.wasm.js` glue file before the raw file is served. Mapping the paths explicitly
 * in both dev (middleware) and build (emitted copy) removes the ambiguity and keeps the
 * files available to the worker.
 *
 * The files themselves are staged by scripts/prepare-runtime-assets.mjs.
 */
function pdfjsRuntimeAssets(): Plugin {
  const runtimeDirs = ['pdfjs/wasm', 'pdfjs/cmaps', 'pdfjs/standard_fonts', 'ocr'];
  return {
    name: 'pdfilove-runtime-assets',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = (req.url || '').split('?')[0];
        if (!runtimeDirs.some((dir) => url.startsWith(`/${dir}`))) return next();
        try {
          const body = readFileSync(path.join(server.config.publicDir, url.slice(1)));
          res.setHeader('Content-Type', url.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream');
          res.end(body);
        } catch {
          res.statusCode = 404;
          res.end('Not found');
        }
      });
    }
  };
}

export default defineConfig((): import('vite').UserConfig => {
  const rootDir = import.meta.dirname;

  return {
    root: rootDir,
    plugins: [pdfjsRuntimeAssets()],
    resolve: {
      alias: {
        '@': rootDir,
      },
    },
    build: {
      rollupOptions: {
        input: {
          main: path.resolve(rootDir, 'index.html'),
          tools: path.resolve(rootDir, 'tools.html'),
          about: path.resolve(rootDir, 'about.html'),
          privacy: path.resolve(rootDir, 'privacy.html'),
          terms: path.resolve(rootDir, 'terms.html'),
          contact: path.resolve(rootDir, 'contact.html'),
          security: path.resolve(rootDir, 'security.html'),
        },
      },
    },
    server: {
      port: 3000,
      host: '0.0.0.0',
      // Dev/preview servers are reached through generated hosts (e.g. *.e2b.app), so
      // never rely on the loopback-only default allowlist.
      allowedHosts: true,
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
    preview: {
      port: 3000,
      host: '0.0.0.0',
      // Dev/preview servers are reached through generated hosts (e.g. *.e2b.app), so
      // never rely on the loopback-only default allowlist.
      allowedHosts: true,
    },
  };
});
