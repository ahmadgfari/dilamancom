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

const DASHSCOPE_DEFAULT_BASE_URL =
  "https://ws-kgqwujzzn93j8yaq.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1";

describe("loadConfig dashscope provider", () => {
  it("parses LLM_PROVIDER=dashscope", () => {
    const c = loadConfig({ ...base, LLM_PROVIDER: "dashscope", DASHSCOPE_API_KEY: "sk-test" });
    expect(c.llmProvider).toBe("dashscope");
  });

  it("applies dashscope and model-tier defaults when provider is fake/unset", () => {
    const c = loadConfig(base);
    expect(c.dashscopeApiKey).toBe("");
    expect(c.dashscopeBaseUrl).toBe(DASHSCOPE_DEFAULT_BASE_URL);
    expect(c.modelFast).toBe("gemini-2.5-flash");
    expect(c.modelPro).toBe("gemini-2.5-pro");
  });

  it("uses qwen-flash/kimi-k3 tier defaults when provider is dashscope", () => {
    const c = loadConfig({ ...base, LLM_PROVIDER: "dashscope", DASHSCOPE_API_KEY: "sk-test" });
    expect(c.modelFast).toBe("qwen-flash");
    expect(c.modelPro).toBe("kimi-k3");
  });

  it("reads DASHSCOPE_API_KEY and DASHSCOPE_BASE_URL from env", () => {
    const c = loadConfig({
      ...base,
      DASHSCOPE_API_KEY: "sk-test",
      DASHSCOPE_BASE_URL: "https://dashscope.example.test/v1",
    });
    expect(c.dashscopeApiKey).toBe("sk-test");
    expect(c.dashscopeBaseUrl).toBe("https://dashscope.example.test/v1");
  });

  it("lets MODEL_TIER_FAST/MODEL_TIER_PRO override provider defaults", () => {
    const c = loadConfig({
      ...base,
      LLM_PROVIDER: "dashscope",
      DASHSCOPE_API_KEY: "sk-test",
      MODEL_TIER_FAST: "qwen-turbo",
      MODEL_TIER_PRO: "kimi-k2",
    });
    expect(c.modelFast).toBe("qwen-turbo");
    expect(c.modelPro).toBe("kimi-k2");
  });

  it("treats empty-string tier/base-url env values as unset", () => {
    const c = loadConfig({
      ...base,
      LLM_PROVIDER: "dashscope",
      DASHSCOPE_API_KEY: "sk-test",
      MODEL_TIER_FAST: "",
      MODEL_TIER_PRO: "",
      DASHSCOPE_BASE_URL: "",
    });
    expect(c.modelFast).toBe("qwen-flash");
    expect(c.modelPro).toBe("kimi-k3");
    expect(c.dashscopeBaseUrl).toBe(DASHSCOPE_DEFAULT_BASE_URL);
  });

  it("loads fine without GEMINI_API_KEY and defaults geminiApiKey to empty string", () => {
    const { GEMINI_API_KEY, ...rest } = base;
    const c = loadConfig(rest);
    expect(c.geminiApiKey).toBe("");
  });

  it("rejects an invalid LLM_PROVIDER", () => {
    expect(() => loadConfig({ ...base, LLM_PROVIDER: "openai" })).toThrow();
  });

  it("uses gemini-2.5-* tier defaults when provider is gemini", () => {
    const c = loadConfig({ ...base, LLM_PROVIDER: "gemini" });
    expect(c.modelFast).toBe("gemini-2.5-flash");
    expect(c.modelPro).toBe("gemini-2.5-pro");
  });
});

describe("loadConfig provider key validation", () => {
  const { GEMINI_API_KEY, ...noGeminiKey } = base;

  it("throws when LLM_PROVIDER=dashscope but DASHSCOPE_API_KEY is missing or empty", () => {
    expect(() => loadConfig({ ...noGeminiKey, LLM_PROVIDER: "dashscope" })).toThrow(/DASHSCOPE_API_KEY/);
    expect(() =>
      loadConfig({ ...noGeminiKey, LLM_PROVIDER: "dashscope", DASHSCOPE_API_KEY: "" }),
    ).toThrow(/DASHSCOPE_API_KEY/);
  });

  it("throws when LLM_PROVIDER=gemini but GEMINI_API_KEY is missing", () => {
    expect(() => loadConfig({ ...noGeminiKey, LLM_PROVIDER: "gemini" })).toThrow(/GEMINI_API_KEY/);
  });

  it("loads the fake provider with no LLM keys at all", () => {
    const c = loadConfig({ ...noGeminiKey, LLM_PROVIDER: "fake" });
    expect(c.llmProvider).toBe("fake");
    expect(c.geminiApiKey).toBe("");
    expect(c.dashscopeApiKey).toBe("");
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
