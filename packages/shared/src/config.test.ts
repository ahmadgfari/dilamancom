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
    expect(c.sitesDir).toBe("./sites");
    expect(c.port).toBe(3000);
  });

  it("defaults llmProvider and placesProvider to fake", () => {
    const c = loadConfig(base);
    expect(c.llmProvider).toBe("fake");
    expect(c.placesProvider).toBe("fake");
    expect(c.scouterMaxResults).toBe(10);
    expect(c.scouterTargetPlaceId).toBeUndefined();
  });

  it("reads provider knobs from env", () => {
    const c = loadConfig({
      ...base,
      LLM_PROVIDER: "gemini",
      PLACES_PROVIDER: "google",
      SCOUTER_MAX_RESULTS: "3",
      SCOUTER_TARGET_PLACE_ID: "ChIJxyz",
      GOOGLE_MAPS_API_KEY: "maps-key",
    });
    expect(c.llmProvider).toBe("gemini");
    expect(c.placesProvider).toBe("google");
    expect(c.scouterMaxResults).toBe(3);
    expect(c.scouterTargetPlaceId).toBe("ChIJxyz");
    expect(c.googleMapsApiKey).toBe("maps-key");
  });

  it("throws on missing DATABASE_URL", () => {
    const { DATABASE_URL, ...rest } = base;
    expect(() => loadConfig(rest)).toThrow(/DATABASE_URL/);
  });
});

const BASE = {
  DATABASE_URL: "postgresql://x", REDIS_URL: "redis://x", GEMINI_API_KEY: "k",
};

describe("loadConfig imageSource", () => {
  it("defaults imageSource to fake when IMAGE_SOURCE is unset", () => {
    expect(loadConfig(BASE as NodeJS.ProcessEnv).imageSource).toBe("fake");
  });

  it("parses IMAGE_SOURCE=google", () => {
    expect(loadConfig({ ...BASE, IMAGE_SOURCE: "google" } as NodeJS.ProcessEnv).imageSource).toBe("google");
  });

  it("rejects an invalid IMAGE_SOURCE", () => {
    expect(() => loadConfig({ ...BASE, IMAGE_SOURCE: "bunnycdn" } as NodeJS.ProcessEnv)).toThrow();
  });
});
