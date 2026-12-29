import { defineConfig } from "vitest/config";
import { sharedCode } from "./vite.config";

export default defineConfig({ resolve: { alias: sharedCode }, test: { environment: "node", include: ["tests/**/*.test.ts"] } });
