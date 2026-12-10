import { createReadStream, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The dev server serves any file under the project root, and server.fs.deny does not cover
// root files. Refuse the folders that must stay server-side. Production publishes dist/ only.
// Schemas are not secret and the browser may import them, so they stay served.
const PRIVATE_PATHS = /^\/(prompts|reference|tests|scripts|pilot|netlify|calibration|docs|config\/rules)\/|^\/\.env/i;

// Vite also serves files by absolute path under /@fs/, so reduce those to a root-relative path
// before checking. Case-insensitive, as Windows paths are.
export function rootRelative(url, root) {
  let path = decodeURIComponent((url || '').split('?')[0]).replace(/\\/g, '/');
  const fsRoot = `/@fs/${root.replace(/\\/g, '/').replace(/^\/+/, '')}`.toLowerCase();
  if (path.toLowerCase().startsWith(fsRoot)) path = path.slice(fsRoot.length) || '/';
  return path;
}

function keepPrivateFilesOffDevServer() {
  return {
    name: 'cm-keep-private-files-off-dev-server',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = rootRelative(req.url, server.config.root);
        if (PRIVATE_PATHS.test(path)) {
          res.statusCode = 404;
          res.end('Not found');
          return;
        }
        next();
      });
    },
  };
}

// Stand-in for Netlify Forms in dev and the e2e tests (CM-13, spec §9.0): POST "/" with a
// form-name is kept (a value containing FAILFORM gets a 500, to test the failure), and
// GET /__forms lists what was sent. Netlify handles the real form; dist/ has none of this.
const formSubmissions = [];

function netlifyFormsStandIn() {
  return {
    name: 'cm-netlify-forms-stand-in',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = (req.url || '').split('?')[0];
        if (req.method === 'GET' && path === '/__forms') {
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify(formSubmissions));
          return;
        }
        if (req.method !== 'POST' || path !== '/') return next();
        const chunks = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
          const fields = Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString('utf8')));
          const ok = Boolean(fields['form-name']) && !Object.values(fields).some((v) => v.includes('FAILFORM'));
          if (ok) formSubmissions.push(fields);
          res.statusCode = ok ? 200 : 500;
          res.end(ok ? 'OK' : 'Form not accepted');
        });
      });
    },
  };
}

// pdf.js needs its standard fonts, CMaps and wasm decoders to render a chart page (spec D22).
// They are served from /pdfjs/ in dev and copied into dist/pdfjs/ at build; the browser loads
// them only when it renders a PDF.
const PDFJS_DIR = 'node_modules/pdfjs-dist';
const PDFJS_FOLDERS = ['standard_fonts', 'cmaps', 'wasm'];

function pdfjsAssets() {
  return {
    name: 'cm-pdfjs-assets',
    configureServer(server) {
      server.middlewares.use('/pdfjs', (req, res, next) => {
        const rel = decodeURIComponent((req.url || '').split('?')[0]).replace(/^\/+/, '');
        const [folder] = rel.split('/');
        const file = join(PDFJS_DIR, rel);
        if (!PDFJS_FOLDERS.includes(folder) || rel.includes('..') || !existsSync(file) || !statSync(file).isFile()) return next();
        createReadStream(file).pipe(res);
      });
    },
    generateBundle() {
      for (const folder of PDFJS_FOLDERS) {
        for (const name of readdirSync(join(PDFJS_DIR, folder))) {
          if (/^LICENSE/.test(name)) continue;
          this.emitFile({ type: 'asset', fileName: `pdfjs/${folder}/${name}`, source: readFileSync(join(PDFJS_DIR, folder, name)) });
        }
      }
    },
  };
}

export default defineConfig({
  plugins: [keepPrivateFilesOffDevServer(), netlifyFormsStandIn(), pdfjsAssets(), react()],
  build: {
    sourcemap: false,
  },
  test: {
    include: ['tests/unit/**/*.test.{js,jsx,mjs}'],
    environment: 'node',
  },
});
