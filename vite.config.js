import { defineConfig } from 'vite';

// Dev server stays on loopback; `tailscale serve` exposes it on the tailnet over HTTPS.
export default defineConfig({
  server: {
    host: '127.0.0.1',
    port: 4191,
    strictPort: true,
    allowedHosts: ['.ts.net'],
    hmr: process.env.HMR_CLIENT_PORT
      ? { protocol: 'wss', clientPort: Number(process.env.HMR_CLIENT_PORT) }
      : undefined,
  },
});
