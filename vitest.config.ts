import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.{ts,tsx}"],
    exclude: ["repos/**", "node_modules/**", "dist/**"],
    maxWorkers: 2,
    // The SQLite integration cases include real backups and filesystem writes.
    // Multi-step sync/replace cases exceed 20s on hosted Windows runners.
    // Hosted macOS runners also need room for contended SQLite and CLI tests.
    testTimeout: process.platform === "win32" ? 60_000 : process.platform === "darwin" && process.env.CI ? 15_000 : 5_000,
  },
});
