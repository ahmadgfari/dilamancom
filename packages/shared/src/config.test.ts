import { describe, it, expect } from "vitest";
import { loadConfig } from "./config.js";

const base = {
  DATABASE_URL: "postgresql://u:p@h:5432/db",
  REDIS_URL: "redis://localhost:6379",
  GEMINI_API_KEY: "k",
};

describe("loadConfig", () => {
  it("loads required vars and applies defaults", () => {
    const c = loadConfig(base);
    expect(c.databaseUrl).toBe(base.DATABASE_URL);
    expect(c.fakeGemini).toBe(false);
    expect(c.sitesDir).toBe("./sites");
    expect(c.port).toBe(3000);
  });

  it("parses FAKE_GEMINI=1 as true", () => {
    expect(loadConfig({ ...base, FAKE_GEMINI: "1" }).fakeGemini).toBe(true);
  });

  it("throws on missing DATABASE_URL", () => {
    const { DATABASE_URL, ...rest } = base;
    expect(() => loadConfig(rest)).toThrow(/DATABASE_URL/);
  });
});
