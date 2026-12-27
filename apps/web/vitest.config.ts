import { defineConfig } from "vitest/config";
import { compile, sharedCode } from "./vite.config";

export default defineConfig({
  resolve: { alias: sharedCode },
  // The React plugin, which sets this for the app, is not needed to run tests.
  esbuild: { ...compile, jsx: "automatic" },
  test: {
    environment: "jsdom",
    // packages/core's own tests run here too, in Node (each file says so).
    include: ["tests/**/*.test.{ts,tsx}", "../../packages/core/tests/**/*.test.ts"],
    setupFiles: ["tests/setup.ts"],
    restoreMocks: true,
  },
});
