import { describe, it, expect } from "vitest";
import { extractHtml, MalformedOutputError } from "./gemini.js";

const HTML = "<!DOCTYPE html><html><head><title>t</title></head><body>ok</body></html>";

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
