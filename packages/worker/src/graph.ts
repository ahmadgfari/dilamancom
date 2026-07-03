import { StateGraph, StateSchema, START, END } from "@langchain/langgraph";
import type { BaseCheckpointSaver } from "@langchain/langgraph";
import { z } from "zod";
import {
  BusinessBundleSchema, DesignTokenSchema, type JobStatus,
} from "@dilaman/shared";
import type { AgentDeps, PipelineStateShape } from "./agents/deps.js";
import {
  scouterStub, researcherStub, scraperStub, orchestratorStub,
  designBuilderStub, qaValidatorStub, salesAgentStub,
} from "./agents/stubs.js";

const PipelineState = new StateSchema({
  jobId: z.string(),
  locality: z.string(),
  bundle: BusinessBundleSchema.nullable().default(null),
  designToken: DesignTokenSchema.nullable().default(null),
  businessId: z.string().nullable().default(null),
  siteId: z.string().nullable().default(null),
  buildPath: z.string().nullable().default(null),
  qaPassed: z.boolean().default(false),
  outreachLogged: z.boolean().default(false),
});

export const AGENT_STATUS: Record<string, JobStatus> = {
  scouter: "scouting",
  researcher: "researching",
  scraper: "scraping",
  orchestrator: "scraping", // orchestrator validates scraped data pre-design
  designBuilder: "designing",
  webBuilder: "building",
  qaValidator: "qa_review",
  salesAgent: "sales_outreach",
};

type AgentFn = (
  state: PipelineStateShape,
  deps: AgentDeps,
) => Promise<Partial<PipelineStateShape>>;

// Real Web Builder node: generate HTML, write to disk, persist site row.
const webBuilderNode: AgentFn = async (state, deps) => {
  if (!state.bundle || !state.designToken || !state.businessId) {
    throw new Error("webBuilder requires bundle, designToken and businessId in state");
  }
  const html = await deps.webBuilder.generate(state.bundle, state.designToken);
  const buildPath = await deps.siteWriter.write(state.bundle.slug, html);
  const siteId = await deps.repo.saveSite({
    businessId: state.businessId,
    jobId: state.jobId,
    slug: state.bundle.slug,
    buildPath,
    designToken: state.designToken,
  });
  return { siteId, buildPath };
};

export function buildGraph(deps: AgentDeps, checkpointer?: BaseCheckpointSaver) {
  const agents: Array<[string, AgentFn]> = [
    ["scouter", scouterStub],
    ["researcher", researcherStub],
    ["scraper", scraperStub],
    ["orchestrator", orchestratorStub],
    ["designBuilder", designBuilderStub],
    ["webBuilder", webBuilderNode],
    ["qaValidator", qaValidatorStub],
    ["salesAgent", salesAgentStub],
  ];

  const builder = new StateGraph(PipelineState);
  for (const [name, fn] of agents) {
    builder.addNode(name, async (state: PipelineStateShape) => {
      await deps.onStep?.(name, AGENT_STATUS[name]);
      return fn(state, deps);
    });
  }

  builder.addEdge(START, "scouter" as never);
  for (let i = 0; i < agents.length - 1; i++) {
    builder.addEdge(agents[i][0] as never, agents[i + 1][0] as never);
  }
  builder.addEdge(agents[agents.length - 1][0] as never, END);

  return builder.compile(checkpointer ? { checkpointer } : undefined);
}
