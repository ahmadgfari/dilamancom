import { describe, it, expect, vi } from "vitest";
import { MemorySaver } from "@langchain/langgraph";
import { FIXTURE_BUNDLE } from "@dilaman/shared";
import { buildGraph, AGENT_STATUS } from "./graph.js";
import type { AgentDeps } from "./agents/deps.js";

const HTML = "<!DOCTYPE html><html><body><h1>Warung Nasi Bu Imas</h1></body></html>";

function makeDeps(): AgentDeps {
  return {
    webBuilder: { generate: vi.fn(async () => HTML) },
    siteWriter: { write: vi.fn(async (slug: string) => `/sites/${slug}`) },
    repo: {
      upsertBusiness: vi.fn(async () => "biz-1"),
      saveSite: vi.fn(async () => "site-1"),
      logOutreach: vi.fn(async () => undefined),
    },
    onStep: vi.fn(async () => undefined),
  };
}

describe("pipeline graph", () => {
  it("runs end-to-end and accumulates state", async () => {
    const deps = makeDeps();
    const graph = buildGraph(deps, new MemorySaver());
    const result = await graph.invoke(
      { jobId: "job-1", locality: "bandung-dago" },
      { configurable: { thread_id: "job-1" } },
    );

    expect(result.bundle).toEqual(FIXTURE_BUNDLE);
    expect(result.businessId).toBe("biz-1");
    expect(result.siteId).toBe("site-1");
    expect(result.buildPath).toBe("/sites/warung-nasi-bu-imas");
    expect(result.qaPassed).toBe(true);
    expect(result.outreachLogged).toBe(true);

    expect(deps.webBuilder.generate).toHaveBeenCalledOnce();
    expect(deps.siteWriter.write).toHaveBeenCalledWith("warung-nasi-bu-imas", HTML);
    expect(deps.repo.saveSite).toHaveBeenCalledWith(
      expect.objectContaining({ businessId: "biz-1", jobId: "job-1", slug: "warung-nasi-bu-imas" }),
    );
  });

  it("reports every step via onStep in PRD order", async () => {
    const deps = makeDeps();
    const graph = buildGraph(deps, new MemorySaver());
    await graph.invoke(
      { jobId: "job-2", locality: "bandung-dago" },
      { configurable: { thread_id: "job-2" } },
    );
    const calls = (deps.onStep as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0]);
    expect(calls).toEqual([
      "scouter", "researcher", "scraper", "orchestrator",
      "designBuilder", "webBuilder", "qaValidator", "salesAgent",
    ]);
  });

  it("maps agents to PRD job statuses", () => {
    expect(AGENT_STATUS.webBuilder).toBe("building");
    expect(AGENT_STATUS.qaValidator).toBe("qa_review");
    expect(AGENT_STATUS.salesAgent).toBe("sales_outreach");
  });
});
