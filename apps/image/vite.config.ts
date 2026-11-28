import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import pkg from './package.json' with { type: 'json' };

// Cross-origin isolation lets ONNX Runtime use multi-threaded WASM (SharedArrayBuffer)
// for background removal. Production hosting must send the same two headers.
const isolation = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

export default defineConfig({
  plugins: [react()],
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  server: { headers: isolation },
  preview: { headers: isolation },
  worker: { format: 'es' },
});
