import { defineConfig } from "vitest/config";
export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    // Integration tests share one Postgres DB and each file's beforeAll does
    // an unscoped deleteMany(); running files in parallel races across files.
    fileParallelism: false,
  },
});
