import { describe, it, expect, vi } from "vitest";
import { FIXTURE_BUNDLE, FIXTURE_DESIGN_TOKEN } from "@dilaman/shared";
import { GeminiWebBuilder, extractHtml, MalformedOutputError } from "./gemini.js";
import { FakeWebBuilder } from "./fake.js";

const HTML = "<!DOCTYPE html><html><head><title>t</title></head><body>ok</body></html>";

function makeAi(text: string | undefined) {
  return { models: { generateContent: vi.fn(async () => ({ text })) } };
}

describe("extractHtml", () => {
  it("extracts from ```html fence", () => {
    expect(extractHtml("here:\n```html\n" + HTML + "\n```\ndone")).toBe(HTML);
  });
  it("extracts bare document", () => {
    expect(extractHtml("preamble " + HTML + " postamble")).toBe(HTML);
  });
  it("throws MalformedOutputError with raw attached", () => {
    try {
      extractHtml("no html here");
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(MalformedOutputError);
      expect((e as MalformedOutputError).raw).toBe("no html here");
    }
  });
});

describe("GeminiWebBuilder", () => {
  it("calls gemini-2.5-pro at temperature 0.2 and returns HTML", async () => {
    const ai = makeAi("```html\n" + HTML + "\n```");
    const builder = new GeminiWebBuilder(ai);
    const html = await builder.generate(FIXTURE_BUNDLE, FIXTURE_DESIGN_TOKEN);
    expect(html).toBe(HTML);
    expect(ai.models.generateContent).toHaveBeenCalledWith(
      expect.objectContaining({
        model: "gemini-2.5-pro",
        config: expect.objectContaining({ temperature: 0.2 }),
      }),
    );
    const prompt = (ai.models.generateContent as ReturnType<typeof vi.fn>).mock.calls[0][0].contents as string;
    expect(prompt).toContain("Warung Nasi Bu Imas");
    expect(prompt).toContain("Static Site Code Generator");
  });

  it("retries once on failure then succeeds", async () => {
    const gen = vi.fn()
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce({ text: HTML });
    const builder = new GeminiWebBuilder({ models: { generateContent: gen } });
    await expect(builder.generate(FIXTURE_BUNDLE, FIXTURE_DESIGN_TOKEN)).resolves.toBe(HTML);
    expect(gen).toHaveBeenCalledTimes(2);
  });

  it("fails after retry exhausted", async () => {
    const gen = vi.fn().mockRejectedValue(new Error("boom"));
    const builder = new GeminiWebBuilder({ models: { generateContent: gen } });
    await expect(builder.generate(FIXTURE_BUNDLE, FIXTURE_DESIGN_TOKEN)).rejects.toThrow("boom");
    expect(gen).toHaveBeenCalledTimes(2);
  });

  it("does not retry on malformed output (throws immediately)", async () => {
    const gen = vi.fn(async () => ({ text: "no html at all here" }));
    const builder = new GeminiWebBuilder({ models: { generateContent: gen } });
    await expect(builder.generate(FIXTURE_BUNDLE, FIXTURE_DESIGN_TOKEN)).rejects.toBeInstanceOf(
      MalformedOutputError,
    );
    expect(gen).toHaveBeenCalledTimes(1);
  });
});

describe("FakeWebBuilder", () => {
  it("returns valid HTML containing the business name", async () => {
    const html = await new FakeWebBuilder().generate(FIXTURE_BUNDLE, FIXTURE_DESIGN_TOKEN);
    expect(html).toContain("<!DOCTYPE html>");
    expect(html).toContain("Warung Nasi Bu Imas");
    expect(html).toContain("tel:+6281234567890");
    expect(html).toContain("https://wa.me/6281234567890");
  });
});
