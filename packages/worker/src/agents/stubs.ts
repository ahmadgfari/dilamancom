import { FIXTURE_DESIGN_TOKEN } from "@dilaman/shared";
import type { AgentDeps, PipelineStateShape } from "./deps.js";

type Update = Promise<Partial<PipelineStateShape>>;
type Stub = (state: PipelineStateShape, deps: AgentDeps) => Update;

// SP2 replaces with real Gemini design agent.
export const designBuilderStub: Stub = async () => ({
  designToken: FIXTURE_DESIGN_TOKEN,
});

// SP3 replaces with real Playwright QA agent.
export const qaValidatorStub: Stub = async () => ({ qaPassed: true });

// SP4 replaces with real OpenWA sales agent. Stub: log-only, no message sent.
export const salesAgentStub: Stub = async (state, deps) => {
  if (!state.businessId || !state.siteId || !state.bundle) {
    throw new Error("salesAgentStub requires businessId, siteId and bundle in state");
  }
  await deps.repo.logOutreach({
    businessId: state.businessId,
    siteId: state.siteId,
    waNumber: state.bundle.lead.phone,
    message: `[SP1 stub] Halo ${state.bundle.lead.name}! Website Anda sudah jadi.`,
  });
  return { outreachLogged: true };
};
