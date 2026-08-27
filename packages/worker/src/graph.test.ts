import { describe, it, expect, vi } from "vitest";
import { MemorySaver } from "@langchain/langgraph";
import type { BusinessLead } from "@dilaman/shared";
import { buildGraph, AGENT_STATUS } from "./graph.js";
import { FakePlacesProvider } from "./places/fake.js";
import { FakeLlmClient } from "./llm/fake.js";
import { FakeImageSource } from "./images/fake.js";
import { VibrantPaletteExtractor } from "./images/palette.js";
import { FAKE_HUMAN_REVIEW_PLACE_ID } from "./fixtures/bandung.js";
import type { AgentDeps } from "./agents/deps.js";
import type { UsageLlmClient } from "./llm/types.js";

const HTML = "<!DOCTYPE html><html><body><h1>site</h1></body></html>";
const WEB_BUILDER_TOKENS = 900;

function makeDeps(overrides: Partial<AgentDeps> = {}): AgentDeps {
  return {
    webBuilder: {
      generate: vi.fn(async () => ({ html: HTML, imageCount: 3, totalImageKb: 50, tokens: WEB_BUILDER_TOKENS })),
    },
    siteWriter: {
      write: vi.fn(async (slug: string) => `/sites/${slug}`),
      dirFor: vi.fn(async (slug: string) => `/sites/${slug}`),
    },
    repo: {
      upsertBusiness: vi.fn(async () => "biz-1"),
      slugExists: vi.fn(async () => false),
      saveSite: vi.fn(async () => "site-1"),
      logOutreach: vi.fn(async () => undefined),
    },
    llm: new FakeLlmClient(),
    places: new FakePlacesProvider(),
    imageSource: new FakeImageSource(),
    paletteExtractor: new VibrantPaletteExtractor(),
    modelFast: "test-fast",
    modelPro: "test-pro",
    onStep: vi.fn(async () => undefined),
    ...overrides,
  };
}

// researcher/orchestrator still need canned, tag-routed responses from `generate`;
// only designBuilder's `generateWithUsage` needs a KNOWN nonzero token count here.
const DESIGN_BUILDER_TOKENS = 42;
function makeMeteredLlm(): UsageLlmClient {
  const fake = new FakeLlmClient();
  return {
    generate: (prompt, opts) => fake.generate(prompt, opts),
    generateWithUsage: vi.fn(async () => ({
      text: JSON.stringify({ layoutVariant: "hero-top", heroStyle: "photo-overlay" }),
      totalTokens: DESIGN_BUILDER_TOKENS,
    })),
  };
}

const leadFor = (placeId: string, name: string): BusinessLead => ({
  name, placeId, gmbUrl: "https://maps.google.com/?cid=1", phone: "+6281234567890",
  category: "restaurant", hasWebsite: false, locality: "bandung-dago",
});

describe("build graph", () => {
  it("runs a good business to a written site (proceed path)", async () => {
    const deps = makeDeps({ llm: makeMeteredLlm() });
    const graph = buildGraph(deps, new MemorySaver());
    const result = await graph.invoke(
      { jobId: "job-1", businessId: "biz-1", placeId: "fixture-place-id-bu-imas", lead: leadFor("fixture-place-id-bu-imas", "Warung Nasi Bu Imas") },
      { configurable: { thread_id: "job-1" } },
    );
    expect(result.decision).toBe("proceed");
    expect(result.bundle?.slug).toBe("warung-nasi-bu-imas");
    expect(result.siteId).toBe("site-1");
    expect(result.qaPassed).toBe(true);
    expect(result.outreachLogged).toBe(true);
    expect(deps.webBuilder.generate).toHaveBeenCalledOnce();
    // proves designBuilder's metered token count threads through to final graph state
    expect(result.designTokens).toBe(DESIGN_BUILDER_TOKENS);
    // both terms of `state.designTokens + tokens` are nonzero here (42 + 900) — this is the
    // only test that can catch a regression to a bare `tokens` in webBuilderNode's saveSite call,
    // since every other test has one of the two terms at zero.
    expect(deps.repo.saveSite).toHaveBeenCalledWith(
      expect.objectContaining({ llmTokens: DESIGN_BUILDER_TOKENS + WEB_BUILDER_TOKENS }),
    );
  });

  it("stops at human_review before designBuilder (no site) for a low-quality business", async () => {
    const deps = makeDeps();
    const graph = buildGraph(deps, new MemorySaver());
    const result = await graph.invoke(
      { jobId: "job-2", businessId: "biz-2", placeId: FAKE_HUMAN_REVIEW_PLACE_ID, lead: leadFor(FAKE_HUMAN_REVIEW_PLACE_ID, "Warung Sepi") },
      { configurable: { thread_id: "job-2" } },
    );
    expect(result.decision).toBe("human_review");
    expect(result.siteId).toBeNull();
    expect(deps.webBuilder.generate).not.toHaveBeenCalled();
  });

  it("designs a real template-typed token before building (proceed path)", async () => {
    const deps = makeDeps();
    const graph = buildGraph(deps, new MemorySaver());
    const result = await graph.invoke(
      { jobId: "job-d", businessId: "biz-1", placeId: "fixture-place-id-bu-imas", lead: leadFor("fixture-place-id-bu-imas", "Warung Nasi Bu Imas") },
      { configurable: { thread_id: "job-d" } },
    );
    expect(result.designToken?.templateType).toBe("restaurant");
    expect(result.designToken?.fontHeading).toBe("playfair");
  });

  it("reports steps via onStep in build order on the proceed path", async () => {
    const deps = makeDeps();
    const graph = buildGraph(deps, new MemorySaver());
    await graph.invoke(
      { jobId: "job-3", businessId: "biz-3", placeId: "fake-place-kopi-arjuna", lead: leadFor("fake-place-kopi-arjuna", "Kopi Arjuna") },
      { configurable: { thread_id: "job-3" } },
    );
    const calls = (deps.onStep as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0]);
    expect(calls).toEqual(["researcher", "scraper", "orchestrator", "designBuilder", "webBuilder", "qaValidator", "salesAgent"]);
  });

  it("maps agents to PRD job statuses", () => {
    expect(AGENT_STATUS.webBuilder).toBe("building");
    expect(AGENT_STATUS.salesAgent).toBe("sales_outreach");
  });

  it("persists image + token metrics (design + web) via saveSite", async () => {
    const deps = makeDeps();
    const graph = buildGraph(deps, new MemorySaver());
    await graph.invoke(
      { jobId: "job-m", businessId: "biz-1", placeId: "fixture-place-id-bu-imas", lead: leadFor("fixture-place-id-bu-imas", "Warung Nasi Bu Imas") },
      { configurable: { thread_id: "job-m" } },
    );
    expect(deps.repo.saveSite).toHaveBeenCalledWith(
      expect.objectContaining({ imageCount: 3, totalImageKb: 50, llmTokens: 900 }), // designTokens=0 (fake) + 900
    );
  });
});
