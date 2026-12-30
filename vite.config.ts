import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { rmSync } from 'node:fs'
import { resolve } from 'node:path'

const SELF_UNREGISTER_SW_SCRIPT = `
self.addEventListener('install', () => {
  self.skipWaiting();
});
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      try {
        const keys = await caches.keys();
        await Promise.all(keys.map((key) => caches.delete(key)));
      } catch (e) {}
      try {
        await self.registration.unregister();
      } catch (e) {}
      try {
        const clientsList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        for (const client of clientsList) {
          client.navigate(client.url);
        }
      } catch (e) {}
    })()
  );
});
`;

const STALE_ASSET_RECOVERY_SCRIPT = `
(async () => {
  try {
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister()));
    }
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
  } catch (e) {}
  import('/src/main.tsx').catch(() => {
    window.location.reload();
  });
})();
`;

function createNetlifyDevMiddleware() {
  return (req: any, res: any, next: any) => {
        const rawUrl = req.url || '';
        const url = rawUrl.split('?')[0];

        // 1. Prevent stale Service Workers or cached dist/index.html asset requests from blanking the dev preview
        if (url === '/sw.js' || url === '/registerSW.js' || url.startsWith('/workbox-')) {
          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
          res.end(SELF_UNREGISTER_SW_SCRIPT);
          return;
        }

        if (url.startsWith('/assets/') && url.endsWith('.js')) {
          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
          if (url.includes('/assets/index-')) {
            res.end(STALE_ASSET_RECOVERY_SCRIPT);
          } else {
            res.end('export default {};');
          }
          return;
        }

        if (url.startsWith('/assets/') && url.endsWith('.css')) {
          res.statusCode = 200;
          res.setHeader('Content-Type', 'text/css; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
          res.end('/* dev fallback */');
          return;
        }

        // 2. Local fallback for Netlify functions & API endpoints in Vite dev server
        if (
          (url.startsWith('/.netlify/functions/') || url.startsWith('/api/')) &&
          !url.startsWith('/api/_lib/') &&
          !url.endsWith('.js') &&
          !url.endsWith('.ts')
        ) {
          res.setHeader('Content-Type', 'application/json');
          if (url.includes('class-schedules')) {
            res.statusCode = 200;
            res.end(JSON.stringify({ schedules: [], fallback: true }));
            return;
          }
          if (url.includes('student-examinations')) {
            res.statusCode = 200;
            res.end(JSON.stringify({ exams: [], fallback: true }));
            return;
          }
          if (url.includes('academic-assignments')) {
            res.statusCode = 200;
            res.end(JSON.stringify({ assignments: [], fallback: true }));
            return;
          }
          if (url.includes('academic-students')) {
            res.statusCode = 200;
            res.end(JSON.stringify({ students: [], fallback: true }));
            return;
          }
          if (url.includes('academic-schools')) {
            res.statusCode = 200;
            res.end(JSON.stringify({ schools: [], fallback: true }));
            return;
          }
          if (url.includes('academic-milestones')) {
            res.statusCode = 200;
            res.end(JSON.stringify({ milestones: [], fallback: true }));
            return;
          }
          if (url.includes('academic-assessments') || url.includes('academic-attendance')) {
            res.statusCode = 200;
            res.end(JSON.stringify({ records: [], fallback: true }));
            return;
          }
          if (url.includes('portal-access-login') && req.method === 'POST') {
            const chunks: Buffer[] = [];
            req.on('data', (chunk: Buffer) => chunks.push(chunk));
            req.on('end', async () => {
              const rawBody = Buffer.concat(chunks).toString('utf8');
              const controller = new AbortController();
              const timer = setTimeout(() => controller.abort(), 4500);
              try {
                const upstream = await fetch(
                  'https://jaystarblissstudios.com/.netlify/functions/portal-access-login',
                  {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: rawBody,
                    signal: controller.signal,
                  }
                );
                clearTimeout(timer);
                const text = await upstream.text();
                res.statusCode = upstream.status;
                res.setHeader('Content-Type', 'application/json');
                res.end(text || JSON.stringify({ fallback: true, error: 'Direct resolver active' }));
              } catch {
                clearTimeout(timer);
                res.statusCode = 200;
                res.setHeader('Content-Type', 'application/json');
                res.end(JSON.stringify({ fallback: true, error: 'Direct resolver active' }));
              }
            });
            return;
          }
          if (url.includes('examination-passcode') || url.includes('examination-attempt')) {
            res.statusCode = 200;
            res.end(JSON.stringify({ fallback: true }));
            return;
          }
          res.statusCode = 200;
          res.end(JSON.stringify({ ok: true, fallback: true }));
          return;
        }
        next();
      };
}

function netlifyDevFunctionsPlugin() {
  const middleware = createNetlifyDevMiddleware();
  return {
    name: 'netlify-dev-functions-fallback',
    configureServer(server: any) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server: any) {
      server.middlewares.use(middleware);
    },
  };
}

function pruneUnreferencedDistArtifactsPlugin() {
  return {
    name: 'prune-unreferenced-dist-artifacts',
    apply: 'build' as const,
    closeBundle() {
      const distRoot = resolve(process.cwd(), 'dist');
      for (const relPath of [
        'assets/aistudio',
        'err_script.js',
        'easy_stars_early_years_academy_credentials.csv',
      ]) {
        try {
          rmSync(resolve(distRoot, relPath), { recursive: true, force: true });
        } catch {
          // Ignore if already absent
        }
      }
    },
  };
}

// https://vite.dev/config/
export default defineConfig({
  base: '/',
  plugins: [
    react(),
    netlifyDevFunctionsPlugin(),
    pruneUnreferencedDistArtifactsPlugin(),
  ],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    rolldownOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/firebase/')) return 'firebase'
          if (id.includes('node_modules/three/') || id.includes('node_modules/@react-three/')) return 'three'
          if (id.includes('node_modules/blockly/')) return 'blockly'
          if (id.includes('node_modules/framer-motion/') || id.includes('node_modules/motion/')) return 'motion'
          if (id.includes('node_modules/recharts/')) return 'charts'
          if (id.includes('node_modules/monaco-editor/')) return 'monaco'
          if (id.includes('node_modules/@codemirror/') || id.includes('node_modules/@lezer/')) return 'codemirror'
          if (
            id.includes('node_modules/react-quill/') ||
            id.includes('node_modules/react-quill-new/') ||
            id.includes('node_modules/react-markdown/')
          ) return 'editor'
          if (id.includes('node_modules/jspdf/')) return 'pdf'
          return undefined
        }
      }
    }
  },
  optimizeDeps: {
    entries: ['index.html'],
    exclude: ['monaco-editor'],
  },
  server: {
    port: 3000,
    host: '0.0.0.0',
    allowedHosts: true,
    hmr: false,
    watch: {
      ignored: [
        '**/public/coding-lab-editor/**',
        '**/public/assets/**',
        '**/tests/**',
        '**/scripts/**',
        '**/netlify/**',
        '**/dist/**',
        '**/.aistudio/**',
      ],
    },
  },
  preview: {
    port: 3000,
    host: '0.0.0.0',
    allowedHosts: true
  }
})
