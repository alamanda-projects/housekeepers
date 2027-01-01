import { fileURLToPath } from "node:url";

/**
 * Plain object instead of `defineConfig` from "vitest/config" so Vite can load
 * this file via its temporary file inside node_modules.
 */
const config = {
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  oxc: { jsx: { runtime: "automatic" as const } },
  test: {
    include: ["src/**/*.{test,spec}.{ts,tsx}"],
    passWithNoTests: false,
    testTimeout: 20_000,
  },
};

export default config;
