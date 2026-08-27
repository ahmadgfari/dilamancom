import { describe, it, expect, vi } from "vitest";
import type { Config } from "@dilaman/shared";
import { FakeLlmClient } from "./llm/fake.js";
import { DashScopeClient } from "./llm/dashscope.js";

// Stub out @google/genai so makeLlm's `new GoogleGenAI(...)` never hits the network.
// generateContent hangs forever, so the only way `generate()` resolves/rejects is via
// GeminiClient's internal timeout — this makes the wiring of `timeoutMs` observable.
vi.mock("@google/genai", () => ({
  GoogleGenAI: class {
    models = { generateContent: vi.fn(() => new Promise(() => {})) };
  },
}));

const { makeLlm, makeImageSource } = await import("./index.js");
const { FakeImageSource } = await import("./images/fake.js");
const { GooglePlacePhotoSource } = await import("./images/google.js");

function config(overrides: Partial<Config> = {}): Config {
  return {
    databaseUrl: "unused", redisUrl: "unused", geminiApiKey: "x",
    llmProvider: "gemini", placesProvider: "fake", imageSource: "fake", scouterMaxResults: 10,
    dashscopeApiKey: "", dashscopeBaseUrl: "unused", modelFast: "test-fast", modelPro: "test-pro",
    sitesDir: "unused", port: 3000,
    ...overrides,
  };
}

describe("makeLlm", () => {
  it("wires opts.timeoutMs into the GeminiClient it constructs", async () => {
    const llm = makeLlm(config(), { timeoutMs: 50 });
    await expect(
      llm.generate("prompt", { model: "gemini-2.5-pro", temperature: 0.2 }),
    ).rejects.toThrow(/timed out after 50ms/i);
  });

  it("ignores timeoutMs for the fake provider (returns a FakeLlmClient)", () => {
    const llm = makeLlm(config({ llmProvider: "fake" }), { timeoutMs: 50 });
    expect(llm).toBeInstanceOf(FakeLlmClient);
  });

  it("returns a DashScopeClient when the provider is dashscope", () => {
    const llm = makeLlm(config({ llmProvider: "dashscope" }));
    expect(llm).toBeInstanceOf(DashScopeClient);
  });

  it("throws on an unknown provider instead of silently returning undefined", () => {
    const unknown = "openai" as unknown as Config["llmProvider"];
    expect(() => makeLlm(config({ llmProvider: unknown }))).toThrow(/unknown llm provider/i);
  });

  it("wires opts.timeoutMs into the DashScopeClient it constructs", async () => {
    const fetchStub = vi.fn(() => new Promise(() => {}));
    vi.stubGlobal("fetch", fetchStub);
    try {
      const llm = makeLlm(config({ llmProvider: "dashscope" }), { timeoutMs: 50 });
      await expect(
        llm.generate("prompt", { model: "qwen-flash", temperature: 0.1 }),
      ).rejects.toThrow(/timed out after 50ms/i);
      expect(fetchStub).toHaveBeenCalled(); // proves the dashscope branch (not Gemini) ran
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("makeImageSource", () => {
  it("returns a FakeImageSource when config.imageSource is fake", () => {
    const source = makeImageSource(config({ imageSource: "fake" }));
    expect(source).toBeInstanceOf(FakeImageSource);
  });

  it("returns a GooglePlacePhotoSource when config.imageSource is google", () => {
    const source = makeImageSource(config({ imageSource: "google", googleMapsApiKey: "maps-key" }));
    expect(source).toBeInstanceOf(GooglePlacePhotoSource);
  });
});
