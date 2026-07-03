import { describe, it, expect, vi } from "vitest";
import { FIXTURE_BUNDLE, FIXTURE_DESIGN_TOKEN } from "@dilaman/shared";
import {
  scouterStub, researcherStub, scraperStub, orchestratorStub,
  designBuilderStub, qaValidatorStub, salesAgentStub,
} from "./stubs.js";
import type { AgentDeps, PipelineStateShape } from "./deps.js";

function makeDeps(): AgentDeps {
  return {
    webBuilder: { generate: vi.fn(async () => "<html></html>") },
    siteWriter: { write: vi.fn(async () => "/sites/x") },
    repo: {
      upsertBusiness: vi.fn(async () => "biz-1"),
      saveSite: vi.fn(async () => "site-1"),
      logOutreach: vi.fn(async () => undefined),
    },
  };
}

function baseState(): PipelineStateShape {
  return {
    jobId: "job-1", locality: "bandung-dago",
    bundle: null, designToken: null, businessId: null,
    siteId: null, buildPath: null, qaPassed: false, outreachLogged: false,
  };
}

describe("stub agents", () => {
  it("scouter/researcher/scraper are pass-through stubs", async () => {
    const deps = makeDeps();
    for (const stub of [scouterStub, researcherStub, scraperStub]) {
      const update = await stub(baseState(), deps);
      expect(update).toEqual({});
    }
  });

  it("orchestrator produces fixture bundle and upserts business", async () => {
    const deps = makeDeps();
    const update = await orchestratorStub(baseState(), deps);
    expect(update.bundle).toEqual(FIXTURE_BUNDLE);
    expect(update.businessId).toBe("biz-1");
    expect(deps.repo.upsertBusiness).toHaveBeenCalledWith(FIXTURE_BUNDLE);
  });

  it("designBuilder produces fixture token", async () => {
    const update = await designBuilderStub(baseState(), makeDeps());
    expect(update.designToken).toEqual(FIXTURE_DESIGN_TOKEN);
  });

  it("qaValidator always passes in SP0", async () => {
    const update = await qaValidatorStub(baseState(), makeDeps());
    expect(update.qaPassed).toBe(true);
  });

  it("salesAgent logs fake outreach", async () => {
    const deps = makeDeps();
    const state = {
      ...baseState(),
      bundle: FIXTURE_BUNDLE, businessId: "biz-1", siteId: "site-1",
    };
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
