import { describe, it, expect, vi } from "vitest";
import { FIXTURE_BUNDLE, FIXTURE_DESIGN_TOKEN } from "@dilaman/shared";
import { GeminiWebBuilder, extractHtml, MalformedOutputError } from "./gemini.js";
import { FakeWebBuilder } from "./fake.js";
import type { LlmClient } from "../llm/types.js";

const HTML = "<!DOCTYPE html><html><head><title>t</title></head><body>ok</body></html>";

function stubLlm(text: string): LlmClient {
  return { generate: vi.fn(async () => text) };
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
  it("calls the LlmClient at gemini-2.5-pro temperature 0.2 and returns HTML", async () => {
    const llm = stubLlm("```html\n" + HTML + "\n```");
    const html = await new GeminiWebBuilder(llm).generate(FIXTURE_BUNDLE, FIXTURE_DESIGN_TOKEN);
    expect(html).toBe(HTML);
    expect(llm.generate).toHaveBeenCalledWith(
      expect.stringContaining("Warung Nasi Bu Imas"),
      { model: "gemini-2.5-pro", temperature: 0.2 },
    );
  });

  it("propagates MalformedOutputError without swallowing it", async () => {
    const llm = stubLlm("no html at all here");
    await expect(new GeminiWebBuilder(llm).generate(FIXTURE_BUNDLE, FIXTURE_DESIGN_TOKEN)).rejects.toBeInstanceOf(
      MalformedOutputError,
    );
    expect(llm.generate).toHaveBeenCalledTimes(1);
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
