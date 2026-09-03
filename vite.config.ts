import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    target: "es2022",
    sourcemap: false,
    // One vendor-heavy chunk (wagmi + viem) is ~190 kB gzipped; the gate is 800 kB gzipped.
    chunkSizeWarningLimit: 900,
  },
});
