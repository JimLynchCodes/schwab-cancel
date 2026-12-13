import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { viteProxySecure } from "./server/oauth";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const devPort = Number(env.VITE_DEV_SERVER_PORT || "5173");
  const apiHost = env.HOST?.trim() || "127.0.0.1";
  const apiPort = env.SERVER_PORT?.trim() || "3001";
  const proxyTarget = env.VITE_API_PROXY?.trim() || `http://${apiHost}:${apiPort}`;
  return {
    plugins: [react()],
    server: {
      host: env.VITE_DEV_SERVER_HOST?.trim() || "127.0.0.1",
      port: Number.isInteger(devPort) && devPort > 0 ? devPort : 5173,
      strictPort: true,
      proxy: {
        "/api": {
          target: proxyTarget,
          changeOrigin: true,
          // Node does not use the macOS trust store, so an mkcert cert for 127.0.0.1
          // fails verification. Only loopback HTTPS skips that check.
          secure: viteProxySecure(proxyTarget),
        },
      },
    },
  };
});
