import { describe, it, expect, vi } from "vitest";
import { GeminiClient, type GenAiLike } from "./gemini.js";

function makeAi(over: Partial<GenAiLike["models"]> = {}): GenAiLike {
  return {
    models: {
      generateContent: vi.fn(async () => ({ text: "hello", usageMetadata: { totalTokenCount: 42 } })),
      ...over,
    },
  };
}

describe("GeminiClient", () => {
  it("passes model + temperature through and returns text", async () => {
    const ai = makeAi();
    const out = await new GeminiClient(ai).generate("prompt", { model: "gemini-2.5-flash", temperature: 0.1 });
    expect(out).toBe("hello");
    expect(ai.models.generateContent).toHaveBeenCalledWith(
      expect.objectContaining({ model: "gemini-2.5-flash", contents: "prompt", config: { temperature: 0.1 } }),
    );
  });

  it("retries once on failure then succeeds", async () => {
    const generateContent = vi.fn()
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce({ text: "ok" });
    const client = new GeminiClient(makeAi({ generateContent }));
    await expect(client.generate("p", { model: "gemini-2.5-pro", temperature: 0.3 })).resolves.toBe("ok");
    expect(generateContent).toHaveBeenCalledTimes(2);
  });

  it("throws after retry is exhausted", async () => {
    const generateContent = vi.fn().mockRejectedValue(new Error("boom"));
    const client = new GeminiClient(makeAi({ generateContent }));
    await expect(client.generate("p", { model: "gemini-2.5-pro", temperature: 0.3 })).rejects.toThrow("boom");
    expect(generateContent).toHaveBeenCalledTimes(2);
  });

  it("returns empty string when the model returns no text", async () => {
    const client = new GeminiClient(makeAi({ generateContent: vi.fn(async () => ({})) }));
    await expect(client.generate("p", { model: "gemini-2.5-pro", temperature: 0.2 })).resolves.toBe("");
  });

  it("rejects when generateContent never resolves before timeoutMs elapses", async () => {
    const generateContent = vi.fn(() => new Promise(() => {}));
    const client = new GeminiClient(makeAi({ generateContent }), { timeoutMs: 50 });
    await expect(client.generate("p", { model: "gemini-2.5-pro", temperature: 0.2 })).rejects.toThrow(
      /timed out/i,
    );
  });

  it("logs prompt/output/total token counts from usageMetadata", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      const generateContent = vi.fn(async () => ({
        text: "hi",
        usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 34, totalTokenCount: 46 },
      }));
      const client = new GeminiClient(makeAi({ generateContent }));
      await client.generate("p", { model: "gemini-2.5-pro", temperature: 0.2 });
      expect(logSpy).toHaveBeenCalledWith(
        expect.stringContaining("prompt=12 output=34 total=46"),
      );
    } finally {
      logSpy.mockRestore();
    }
  });
});

describe("GeminiClient.generateWithUsage", () => {
  it("returns text and the total token count from usageMetadata", async () => {
    const ai = {
      models: {
        generateContent: vi.fn(async () => ({
          text: "hello",
          usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 },
        })),
      },
    };
    const out = await new GeminiClient(ai as never).generateWithUsage("p", { model: "gemini-2.5-pro", temperature: 0.2 });
    expect(out).toEqual({ text: "hello", totalTokens: 15 });
  });

  it("reports 0 tokens when usageMetadata is absent", async () => {
    const ai = { models: { generateContent: vi.fn(async () => ({ text: "x" })) } };
    const out = await new GeminiClient(ai as never).generateWithUsage("p", { model: "gemini-2.5-pro", temperature: 0.2 });
    expect(out.totalTokens).toBe(0);
  });
});
