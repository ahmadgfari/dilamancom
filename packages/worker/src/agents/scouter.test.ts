import { describe, it, expect, vi } from "vitest";
import { runScouter, buildScouterPrompt, ScouterParseError } from "./scouter.js";
import { FakePlacesProvider } from "../places/fake.js";
import { FakeLlmClient } from "../llm/fake.js";
import { LLM_TAG_SCOUTER } from "../llm/types.js";
import type { LlmClient } from "../llm/types.js";

describe("buildScouterPrompt", () => {
  it("tags the prompt and embeds lead names", () => {
    const prompt = buildScouterPrompt([
      { name: "Kopi Arjuna", placeId: "p1", gmbUrl: "u", phone: "+628", category: "cafe", hasWebsite: null, rating: 4.4, reviewCount: 88, locality: "bandung-dago" },
    ]);
    expect(prompt.startsWith(LLM_TAG_SCOUTER)).toBe(true);
    expect(prompt).toContain("Kopi Arjuna");
  });
});

describe("runScouter", () => {
  const deps = () => ({ places: new FakePlacesProvider(), llm: new FakeLlmClient(), maxResults: 10, modelFast: "test-fast" });

  it("keeps only LLM-approved leads (drops active-website + low-rating)", async () => {
    const leads = await runScouter({ locality: "bandung-dago" }, deps());
    const ids = leads.map((l) => l.placeId);
    expect(ids).toContain("fixture-place-id-bu-imas");
    expect(ids).not.toContain("fake-place-hotel-grand"); // active website
    expect(ids).not.toContain("fake-place-toko-lama"); // low rating/reviews
    expect(leads).toHaveLength(7); // 6 proceed + 1 human_review survivor
  });

  it("caps results to maxResults", async () => {
    const leads = await runScouter({ locality: "bandung-dago" }, { ...deps(), maxResults: 2 });
    expect(leads).toHaveLength(2);
  });

  it("maps a survivor to a schema-valid BusinessLead", async () => {
    const leads = await runScouter({ locality: "bandung-dago" }, deps());
    const buImas = leads.find((l) => l.placeId === "fixture-place-id-bu-imas")!;
    expect(buImas.phone.length).toBeGreaterThanOrEqual(5);
    expect(buImas.category).toBe("restaurant");
  });

  it("drops leads the LLM keeps but which lack a phone", async () => {
    const places = {
      search: vi.fn(async () => [
        { name: "No Phone Co", placeId: "np1", gmbUrl: "https://maps.google.com/?cid=x", phone: null, category: "retail", hasWebsite: null, rating: 4.0, reviewCount: 20, locality: "bandung-dago" },
      ]),
      details: vi.fn(),
    };
    const llm: LlmClient = { generate: vi.fn(async () => JSON.stringify({ keep: ["np1"] })) };
    const leads = await runScouter({ locality: "bandung-dago" }, { places: places as any, llm, maxResults: 10, modelFast: "test-fast" });
    expect(leads).toHaveLength(0);
    expect(llm.generate).toHaveBeenCalledWith(
      expect.any(String),
      { model: "test-fast", temperature: 0.1 },
    );
  });

  it("throws ScouterParseError on malformed LLM response", async () => {
    const places = new FakePlacesProvider();
    const llm = { generate: vi.fn(async () => "not json at all") };
    await expect(
      runScouter({ locality: "bandung-dago" }, { places, llm, maxResults: 10, modelFast: "test-fast" }),
    ).rejects.toBeInstanceOf(ScouterParseError);
  });
});
