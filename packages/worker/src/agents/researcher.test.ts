import { describe, it, expect, vi } from "vitest";
import { runResearcher, buildResearcherPrompt, ResearcherParseError } from "./researcher.js";
import { FakeLlmClient } from "../llm/fake.js";
import { LLM_TAG_RESEARCHER } from "../llm/types.js";
import type { LlmClient } from "../llm/types.js";
import type { BusinessLead } from "@dilaman/shared";

const LEAD: BusinessLead = {
  name: "Bengkel Jaya Motor", placeId: "p3", gmbUrl: "https://maps.google.com/?cid=3",
  phone: "+6285600011122", category: "automotive", hasWebsite: false, locality: "bandung-dago",
};

describe("buildResearcherPrompt", () => {
  it("tags the prompt, includes the lead, and adds a broader hint when asked", () => {
    expect(buildResearcherPrompt(LEAD).startsWith(LLM_TAG_RESEARCHER)).toBe(true);
    expect(buildResearcherPrompt(LEAD)).toContain("Bengkel Jaya Motor");
    expect(buildResearcherPrompt(LEAD, { broader: true })).toContain("broader");
  });
});

describe("runResearcher", () => {
  it("parses the LLM output into a BusinessProfile", async () => {
    const profile = await runResearcher(LEAD, { llm: new FakeLlmClient(), modelPro: "test-pro" });
    expect(profile.language).toBe("id");
    expect(Array.isArray(profile.inferredServices)).toBe(true);
    expect(["friendly_local", "professional", "casual"]).toContain(profile.tone);
  });

  it("calls the LLM with the configured pro model/temperature", async () => {
    const llm: LlmClient = { generate: vi.fn(async () => JSON.stringify({
      descriptionDraft: "d", inferredServices: [], socialLinks: {}, tone: "professional", language: "id",
    })) };
    await runResearcher(LEAD, { llm, modelPro: "test-pro" });
    expect(llm.generate).toHaveBeenCalledWith(
      expect.any(String),
      { model: "test-pro", temperature: 0.5 },
    );
  });

  it("throws on malformed LLM output", async () => {
    const llm = { generate: vi.fn(async () => "{not json") };
    await expect(runResearcher(LEAD, { llm, modelPro: "test-pro" })).rejects.toThrow();
  });

  it("throws a ResearcherParseError (not a raw SyntaxError) on malformed LLM output", async () => {
    const llm = { generate: vi.fn(async () => "not json at all") };
    await expect(runResearcher(LEAD, { llm, modelPro: "test-pro" })).rejects.toBeInstanceOf(ResearcherParseError);
  });
});
