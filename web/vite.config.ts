import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const backendTarget = process.env.VITE_API_TARGET || 'http://127.0.0.1:8080';

/**
 * Emits dist/sw.js stamped with a deterministic content hash BUILD_ID and the exact
 * core initial-entry asset URLs so Service Worker upgrades cleanly on every deployment.
 */
function focusGuideServiceWorkerPlugin(): Plugin {
  return {
    name: 'focusguide-sw-generator',
    apply: 'build',
    generateBundle(_options, bundle) {
      const templatePath = path.resolve(__dirname, 'src/sw-template.js');
      const template = fs.readFileSync(templatePath, 'utf-8');

      const hash = crypto.createHash('sha256');
      hash.update(template);
      const precache = new Set<string>(['/', '/favicon.svg', '/manifest.webmanifest']);

      const fileNames = Object.keys(bundle).sort();
      for (const fileName of fileNames) {
        const item = bundle[fileName];
        hash.update(fileName);
        if (item.type === 'chunk') {
          hash.update(item.code.slice(0, 512));
          if (item.isEntry) {
            precache.add('/' + fileName);
            for (const imp of item.imports) {
              precache.add('/' + imp);
            }
          }
        } else if (item.type === 'asset') {
          if (fileName.startsWith('assets/') && fileName.endsWith('.css')) {
            precache.add('/' + fileName);
          }
        }
      }

      const buildId = hash.digest('hex').slice(0, 12);
      const source = template
        .replace(/__FG_BUILD_ID__/g, buildId)
        .replace('__FG_PRECACHE_URLS__', JSON.stringify(Array.from(precache)));

      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source,
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), focusGuideServiceWorkerPlugin()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (id.includes('react-dom') || id.includes('/react/') || id.includes('\\react\\') || id.includes('scheduler')) {
            return 'vendor-react';
          }
          if (id.includes('@dnd-kit')) {
            return 'vendor-dnd';
          }
          if (id.includes('lucide-react')) {
            return 'vendor-icons';
          }
          if (id.includes('zustand')) {
            return 'vendor-state';
          }
          return undefined;
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: backendTarget,
        changeOrigin: true,
        ws: true,
      },
      '/uploads': {
        target: backendTarget,
        changeOrigin: true,
      },
    },
  },
});
