export interface LlmClient {
  generate(prompt: string, opts: { model: string; temperature: number }): Promise<string>;
}

export interface UsageLlmClient extends LlmClient {
  generateWithUsage(
    prompt: string,
    opts: { model: string; temperature: number },
  ): Promise<{ text: string; totalTokens: number }>;
}

export const LLM_TAG_SCOUTER = "[[agent:scouter]]";
export const LLM_TAG_RESEARCHER = "[[agent:researcher]]";
export const LLM_TAG_ORCHESTRATOR = "[[agent:orchestrator]]";
export const LLM_TAG_DESIGN_BUILDER = "[[agent:design_builder]]";
export const LLM_TAG_WEB_BUILDER = "[[agent:web_builder]]";
