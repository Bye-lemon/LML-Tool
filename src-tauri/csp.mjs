/** Tauri CSP strings — dev (Vite HMR) vs production (packaged app). */

export const CSP_DEV =
  "default-src 'self' data: blob:; base-uri 'self'; frame-ancestors 'none'; " +
  "script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval' 'unsafe-inline' http://localhost:5173 http://127.0.0.1:5173; " +
  "connect-src 'self' data: blob: https: http: ws: wss: http://localhost:5173 http://127.0.0.1:5173 ws://localhost:5173 ws://127.0.0.1:5173; " +
  "style-src 'self' 'unsafe-inline'; font-src 'self' data:; " +
  "img-src 'self' data: blob: https: asset: http://asset.localhost; worker-src 'self' blob:";

/** Production: no Vite localhost; keep wasm for PDF.js; https for page-agent LLM + mirror images. */
export const CSP_PROD =
  "default-src 'self' data: blob:; base-uri 'self'; frame-ancestors 'none'; " +
  "script-src 'self' 'wasm-unsafe-eval'; " +
  "connect-src 'self' data: blob: https: http://ipc.localhost https://ipc.localhost http://asset.localhost https://asset.localhost; " +
  "style-src 'self' 'unsafe-inline'; font-src 'self' data:; " +
  "img-src 'self' data: blob: https: asset: http://asset.localhost https://asset.localhost; worker-src 'self' blob:";
