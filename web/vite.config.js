import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const BUILD_VERSION = String(Date.now());

function emitVersionJsonPlugin() {
  return {
    name: 'emit-version-json',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'version.json',
        source: JSON.stringify({ version: BUILD_VERSION }),
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), emitVersionJsonPlugin()],
  define: {
    __APP_VERSION__: JSON.stringify(BUILD_VERSION),
  },
});
