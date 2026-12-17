import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { "@": path.resolve(import.meta.dirname, "src") },
  },
  server: {
    // Localhost by default (PRJ-740); LAN exposure is opt-in: VITE_HOST=0.0.0.0 npm run dev
    host: process.env.VITE_HOST ?? "127.0.0.1",
    port: 5173,
    proxy: {
      "/api": "http://127.0.0.1:8787",
    },
  },
  build: {
    // Keep the shared animated SVGs separate from Radix and the route chunks.
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [{
            name: "animated-icons",
            test: /[\\/]animate-ui[\\/]icons[\\/]/,
            includeDependenciesRecursively: false,
          }],
        },
      },
    },
    outDir: "dist",
    emptyOutDir: true,
  },
});
