import { describe, it, expect, vi } from "vitest";
import type { Config } from "@dilaman/shared";
import { FakeLlmClient } from "./llm/fake.js";

// Stub out @google/genai so makeLlm's `new GoogleGenAI(...)` never hits the network.
// generateContent hangs forever, so the only way `generate()` resolves/rejects is via
// GeminiClient's internal timeout — this makes the wiring of `timeoutMs` observable.
vi.mock("@google/genai", () => ({
  GoogleGenAI: class {
    models = { generateContent: vi.fn(() => new Promise(() => {})) };
  },
}));

const { makeLlm } = await import("./index.js");

function config(overrides: Partial<Config> = {}): Config {
  return {
    databaseUrl: "unused", redisUrl: "unused", geminiApiKey: "x",
    llmProvider: "gemini", placesProvider: "fake", scouterMaxResults: 10,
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
});
