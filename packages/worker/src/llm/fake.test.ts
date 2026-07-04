import { describe, it, expect } from "vitest";
import { FakeLlmClient } from "./fake.js";
import { LLM_TAG_SCOUTER, LLM_TAG_RESEARCHER, LLM_TAG_ORCHESTRATOR } from "./types.js";
import { FAKE_KEEP_PLACE_IDS } from "../fixtures/bandung.js";

const OPTS = { model: "gemini-2.5-flash", temperature: 0.1 };

describe("FakeLlmClient", () => {
  it("returns the scouter keep-list as JSON when the scouter tag is present", async () => {
    const out = await new FakeLlmClient().generate(`${LLM_TAG_SCOUTER}\nfilter these`, OPTS);
    expect(JSON.parse(out).keep).toEqual(FAKE_KEEP_PLACE_IDS);
  });

  it("returns a parseable BusinessProfile for the researcher tag", async () => {
    const out = await new FakeLlmClient().generate(`${LLM_TAG_RESEARCHER}\nenrich`, OPTS);
    expect(JSON.parse(out).language).toBe("id");
  });

  it("returns a Bahasa description string for the orchestrator tag", async () => {
    const out = await new FakeLlmClient().generate(`${LLM_TAG_ORCHESTRATOR}\nmerge`, OPTS);
    expect(out).toContain("Bandung");
  });

  it("throws on an untagged prompt", async () => {
    await expect(new FakeLlmClient().generate("no tag here", OPTS)).rejects.toThrow(/no canned response/i);
  });
});

describe("FakeLlmClient.generateWithUsage", () => {
  it("returns the canned text with zero tokens", async () => {
    const out = await new FakeLlmClient().generateWithUsage(
      `${LLM_TAG_SCOUTER}\nfilter`, { model: "gemini-2.5-flash", temperature: 0.1 },
    );
    expect(out.totalTokens).toBe(0);
    expect(out.text).toContain("keep");
  });
});
