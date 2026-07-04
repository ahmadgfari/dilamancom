import { describe, it, expect, vi } from "vitest";
import { FIXTURE_BUNDLE, FIXTURE_DESIGN_TOKEN } from "@dilaman/shared";
import { designBuilderStub, qaValidatorStub, salesAgentStub } from "./stubs.js";
import type { AgentDeps, PipelineStateShape } from "./deps.js";

function makeDeps(): AgentDeps {
  return {
    webBuilder: { generate: vi.fn(async () => "<html></html>") },
    siteWriter: { write: vi.fn(async () => "/sites/x") },
    repo: {
      upsertBusiness: vi.fn(async () => "biz-1"),
      slugExists: vi.fn(async () => false),
      saveSite: vi.fn(async () => "site-1"),
      logOutreach: vi.fn(async () => undefined),
    },
    llm: { generate: vi.fn(async () => "") },
    places: { search: vi.fn(async () => []), details: vi.fn() },
  };
}

function baseState(): PipelineStateShape {
  return {
    jobId: "job-1", businessId: "biz-1", placeId: "p1", lead: null, profile: null,
    scraped: null, bundle: null, decision: null, designToken: null, siteId: null,
    buildPath: null, qaPassed: false, outreachLogged: false,
  };
}

describe("kept stub agents", () => {
  it("designBuilder produces fixture token", async () => {
    const update = await designBuilderStub(baseState(), makeDeps());
    expect(update.designToken).toEqual(FIXTURE_DESIGN_TOKEN);
  });

  it("qaValidator always passes in SP1", async () => {
    expect((await qaValidatorStub(baseState(), makeDeps())).qaPassed).toBe(true);
  });

  it("salesAgent logs fake outreach", async () => {
    const deps = makeDeps();
    const state = { ...baseState(), bundle: FIXTURE_BUNDLE, siteId: "site-1" };
    const update = await salesAgentStub(state, deps);
    expect(update.outreachLogged).toBe(true);
    expect(deps.repo.logOutreach).toHaveBeenCalledWith(
      expect.objectContaining({ businessId: "biz-1", siteId: "site-1", waNumber: FIXTURE_BUNDLE.lead.phone }),
    );
  });

  it("salesAgent throws without siteId", async () => {
    await expect(salesAgentStub(baseState(), makeDeps())).rejects.toThrow(/siteId/);
  });
});
