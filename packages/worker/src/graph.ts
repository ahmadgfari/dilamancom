import { StateGraph, StateSchema, START, END } from "@langchain/langgraph";
import type { BaseCheckpointSaver } from "@langchain/langgraph";
import { z } from "zod";
import {
  BusinessBundleSchema, BusinessLeadSchema, BusinessProfileSchema,
  DesignTokenSchema, ScrapedDataSchema, type JobStatus,
} from "@dilaman/shared";
import type { AgentDeps, PipelineStateShape } from "./agents/deps.js";
import { qaValidatorStub, salesAgentStub } from "./agents/stubs.js";
import { runResearcher } from "./agents/researcher.js";
import { runScraper } from "./agents/scraper.js";
import { runOrchestrator } from "./agents/orchestrator.js";
import { runDesignBuilder } from "./agents/designBuilder.js";

const PipelineState = new StateSchema({
  jobId: z.string(),
  businessId: z.string(),
  placeId: z.string(),
  lead: BusinessLeadSchema.nullable().default(null),
  profile: BusinessProfileSchema.nullable().default(null),
  scraped: ScrapedDataSchema.nullable().default(null),
  bundle: BusinessBundleSchema.nullable().default(null),
  decision: z.enum(["proceed", "human_review"]).nullable().default(null),
  designToken: DesignTokenSchema.nullable().default(null),
  designTokens: z.number().default(0),
  siteId: z.string().nullable().default(null),
  buildPath: z.string().nullable().default(null),
  qaPassed: z.boolean().default(false),
  outreachLogged: z.boolean().default(false),
});

export const AGENT_STATUS: Record<string, JobStatus> = {
  researcher: "researching",
  scraper: "scraping",
  orchestrator: "scraping", // orchestrator validates scraped data pre-design
  designBuilder: "designing",
  webBuilder: "building",
  qaValidator: "qa_review",
  salesAgent: "sales_outreach",
};

type AgentFn = (state: PipelineStateShape, deps: AgentDeps) => Promise<Partial<PipelineStateShape>>;

const researcherNode: AgentFn = async (state, deps) => {
  if (!state.lead) throw new Error("researcher requires lead in state");
  return { profile: await runResearcher(state.lead, { llm: deps.llm, modelPro: deps.modelPro }) };
};

const scraperNode: AgentFn = async (state, deps) => {
  return { scraped: await runScraper(state.placeId, { places: deps.places }) };
};

const orchestratorNode: AgentFn = async (state, deps) => {
  if (!state.lead || !state.profile || !state.scraped) {
    throw new Error("orchestrator requires lead, profile and scraped in state");
  }
  const lead = state.lead;
  const { bundle, decision } = await runOrchestrator(
    { lead, profile: state.profile, scraped: state.scraped },
    {
      llm: deps.llm,
      slugExists: (slug) => deps.repo.slugExists(slug),
      reResearch: () => runResearcher(lead, { llm: deps.llm, modelPro: deps.modelPro }, { broader: true }),
      modelPro: deps.modelPro,
    },
  );
  if (decision === "human_review" || !bundle) return { decision: "human_review", bundle: null };
  const businessId = await deps.repo.upsertBusiness(bundle);
  return { decision, bundle, businessId };
};

const designBuilderNode: AgentFn = async (state, deps) => {
  if (!state.bundle) throw new Error("designBuilder requires bundle in state");
  const { token, tokens } = await runDesignBuilder(state.bundle, {
    llm: deps.llm,
    imageSource: deps.imageSource,
    paletteExtractor: deps.paletteExtractor,
    modelPro: deps.modelPro,
  });
  return { designToken: token, designTokens: tokens };
};

const webBuilderNode: AgentFn = async (state, deps) => {
  if (!state.bundle || !state.designToken || !state.businessId) {
    throw new Error("webBuilder requires bundle, designToken and businessId in state");
  }
  const outDir = await deps.siteWriter.dirFor(state.bundle.slug);
  const { html, imageCount, totalImageKb, tokens } = await deps.webBuilder.generate(
    state.bundle, state.designToken, { outDir },
  );
  const buildPath = await deps.siteWriter.write(state.bundle.slug, html);
  const siteId = await deps.repo.saveSite({
    businessId: state.businessId,
    jobId: state.jobId,
    slug: state.bundle.slug,
    buildPath,
    designToken: state.designToken,
    imageCount,
    totalImageKb,
    llmTokens: state.designTokens + tokens,
  });
  return { siteId, buildPath };
};

function routeAfterOrchestrator(state: PipelineStateShape): "proceed" | "stop" {
  return state.decision === "proceed" ? "proceed" : "stop";
}

export function buildGraph(deps: AgentDeps, checkpointer?: BaseCheckpointSaver) {
  const nodes: Array<[string, AgentFn]> = [
    ["researcher", researcherNode],
    ["scraper", scraperNode],
    ["orchestrator", orchestratorNode],
    ["designBuilder", designBuilderNode],
    ["webBuilder", webBuilderNode],
    ["qaValidator", qaValidatorStub],
    ["salesAgent", salesAgentStub],
  ];

  const builder = new StateGraph(PipelineState);
  for (const [name, fn] of nodes) {
    builder.addNode(name, async (state: PipelineStateShape) => {
      await deps.onStep?.(name, AGENT_STATUS[name]);
      return fn(state, deps);
    });
  }

  builder.addEdge(START, "researcher" as never);
  builder.addEdge("researcher" as never, "scraper" as never);
  builder.addEdge("scraper" as never, "orchestrator" as never);
  builder.addConditionalEdges("orchestrator" as never, routeAfterOrchestrator, {
    proceed: "designBuilder",
    stop: END,
  } as never);
  builder.addEdge("designBuilder" as never, "webBuilder" as never);
  builder.addEdge("webBuilder" as never, "qaValidator" as never);
  builder.addEdge("qaValidator" as never, "salesAgent" as never);
  builder.addEdge("salesAgent" as never, END);

  return builder.compile(checkpointer ? { checkpointer } : undefined);
}
