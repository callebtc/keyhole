import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { electrumBridgePlugin } from './server/electrumBridge.ts';

export default defineConfig({
  plugins: [react(), electrumBridgePlugin()],
  server: { port: 5199, strictPort: true },
  preview: { port: 5199, strictPort: true },
  // noble/scure crypto is most of the bundle; it's one-time and cached
  build: { chunkSizeWarningLimit: 900 },
});
