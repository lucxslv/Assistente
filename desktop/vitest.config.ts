import { defineConfig } from "vitest/config";

// Testes do executor do PC (despachante TS). O Rust tem os próprios testes
// (cargo test, workflow Desktop Rust). Plano: docs/plans/2026-12-10-executor-unico.md (E6).
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    setupFiles: ["src/test/setup.ts"],
    restoreMocks: true,
  },
});
