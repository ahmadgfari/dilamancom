import { describe, it, expect, vi } from "vitest";
import { runOrchestrator, computeQualityScore, slugify, generateSlug } from "./orchestrator.js";
import { FakeLlmClient } from "../llm/fake.js";
import { FAKE_PROFILE, FAKE_ORCHESTRATOR_DESCRIPTION } from "../fixtures/bandung.js";
import type { LlmClient } from "../llm/types.js";
import type { BusinessLead, ScrapedData } from "@dilaman/shared";

const LEAD: BusinessLead = {
  name: "Warung Nasi Bu Imas", placeId: "p1", gmbUrl: "https://maps.google.com/?cid=1",
  phone: "+6281234567890", category: "restaurant", hasWebsite: false, locality: "bandung-dago",
};
const FULL: ScrapedData = {
  name: "Warung Nasi Bu Imas", phone: "+6281234567890", websiteStatus: "none",
  mainPhotoUrl: "https://photo", photoRef: "fake-photo", hours: { senin: "08-21" }, rating: 4.6, reviewCount: 214,
  lat: -6.88, lng: 107.61, address: "Jl. Dago 123",
};
const EMPTY: ScrapedData = {
  name: "Warung Sepi", phone: null, websiteStatus: "none", mainPhotoUrl: null, photoRef: null, hours: null,
  rating: 3.5, reviewCount: 8, lat: -6.89, lng: 107.61, address: null,
};
const deps = (over: Partial<Parameters<typeof runOrchestrator>[1]> = {}) => ({
  llm: new FakeLlmClient(),
  slugExists: async () => false,
  reResearch: vi.fn(async () => FAKE_PROFILE),
  modelPro: "test-pro",
  ...over,
});

describe("computeQualityScore", () => {
  it("scores a complete business at 1.0", () => {
    expect(computeQualityScore(FULL)).toBeCloseTo(1.0, 3);
  });
  it("scores a contactless business at 0.30", () => {
    expect(computeQualityScore(EMPTY)).toBeCloseTo(0.3, 3);
  });
});

describe("slugify / generateSlug", () => {
  it("lowercases, hyphenates, strips specials, caps at 40", () => {
    expect(slugify("Warung Nasi Bu Imas!!")).toBe("warung-nasi-bu-imas");
    expect(slugify("A".repeat(60)).length).toBe(40);
  });
  it("appends a 4-digit suffix on collision", async () => {
    const slug = await generateSlug("Warung Nasi Bu Imas", async (s) => s === "warung-nasi-bu-imas", () => 0.5);
    expect(slug).toMatch(/^warung-nasi-bu-imas-\d{4}$/);
  });
});

describe("runOrchestrator", () => {
  it("proceeds on high quality with an assembled, schema-valid bundle", async () => {
    const r = await runOrchestrator({ lead: LEAD, profile: FAKE_PROFILE, scraped: FULL }, deps());
    expect(r.decision).toBe("proceed");
    expect(r.qualityScore).toBeCloseTo(1.0, 3);
    expect(r.bundle?.slug).toBe("warung-nasi-bu-imas");
    expect(r.bundle?.profile.descriptionDraft).toContain("Bandung"); // orchestrator-polished
    // FAKE_PROFILE's own draft also contains "Bandung", so pin the exact polished text too
    // (discriminates "used LLM output" from "fell through to the pre-polish profile draft").
    expect(r.bundle?.profile.descriptionDraft).toBe(FAKE_ORCHESTRATOR_DESCRIPTION);
  });

  it("flags human_review and returns no bundle on low quality", async () => {
    const r = await runOrchestrator({ lead: { ...LEAD, name: "Warung Sepi" }, profile: FAKE_PROFILE, scraped: EMPTY }, deps());
    expect(r.decision).toBe("human_review");
    expect(r.bundle).toBeNull();
  });

  it("retries the researcher once in the 0.4–0.7 band then proceeds", async () => {
    const midScraped: ScrapedData = { ...EMPTY, phone: "+62811", address: "Jl. X" }; // 0.2+0.2+0.15+0.15 = 0.70? -> keep below
    const band: ScrapedData = { ...EMPTY, phone: "+62811", address: "Jl. X", reviewCount: 3 }; // 0.2+0.2+0.15 = 0.55
    const d = deps();
    const r = await runOrchestrator({ lead: LEAD, profile: FAKE_PROFILE, scraped: band }, d);
    expect(d.reResearch).toHaveBeenCalledOnce();
    expect(r.decision).toBe("proceed");
    void midScraped;
  });

  it("does not call reResearch on human_review (score < 0.4)", async () => {
    const d = deps();
    const r = await runOrchestrator({ lead: { ...LEAD, name: "Warung Sepi" }, profile: FAKE_PROFILE, scraped: EMPTY }, d);
    expect(r.decision).toBe("human_review");
    expect(d.reResearch).not.toHaveBeenCalled();
  });

  it("score exactly 0.70 (photo+phone+address, no rating/reviews) proceeds WITHOUT retry", async () => {
    // 0.3 (photo) + 0.2 (phone) + 0.2 (address) = 0.70; rating=0, reviewCount=0 keep the other two terms at 0.
    const boundary07: ScrapedData = {
      ...EMPTY, mainPhotoUrl: "https://photo", phone: "+62811", address: "Jl. X",
      rating: 0, reviewCount: 0,
    };
    expect(computeQualityScore(boundary07)).toBeCloseTo(0.7, 3);
    const d = deps();
    const r = await runOrchestrator({ lead: LEAD, profile: FAKE_PROFILE, scraped: boundary07 }, d);
    expect(r.qualityScore).toBeCloseTo(0.7, 3);
    expect(r.decision).toBe("proceed");
    expect(d.reResearch).not.toHaveBeenCalled();
  });

  it("score exactly 0.40 (phone+address only) retries once then proceeds", async () => {
    // 0.2 (phone) + 0.2 (address) = 0.40; no photo, rating=0, reviewCount=0.
    const boundary04: ScrapedData = {
      ...EMPTY, mainPhotoUrl: null, phone: "+62811", address: "Jl. X",
      rating: 0, reviewCount: 0,
    };
    expect(computeQualityScore(boundary04)).toBeCloseTo(0.4, 3);
    const d = deps();
    const r = await runOrchestrator({ lead: LEAD, profile: FAKE_PROFILE, scraped: boundary04 }, d);
    expect(r.qualityScore).toBeCloseTo(0.4, 3);
    expect(d.reResearch).toHaveBeenCalledOnce();
    expect(r.decision).toBe("proceed");
  });

  it("calls the LLM with the configured pro model/temperature", async () => {
    const llm: LlmClient = { generate: vi.fn(async () => FAKE_ORCHESTRATOR_DESCRIPTION) };
    await runOrchestrator({ lead: LEAD, profile: FAKE_PROFILE, scraped: FULL }, deps({ llm }));
    expect(llm.generate).toHaveBeenCalledWith(
      expect.any(String),
      { model: "test-pro", temperature: 0.3 },
    );
  });
});
