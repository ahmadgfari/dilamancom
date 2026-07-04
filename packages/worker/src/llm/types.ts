export interface LlmClient {
  generate(prompt: string, opts: { model: string; temperature: number }): Promise<string>;
}

export const LLM_TAG_SCOUTER = "[[agent:scouter]]";
export const LLM_TAG_RESEARCHER = "[[agent:researcher]]";
export const LLM_TAG_ORCHESTRATOR = "[[agent:orchestrator]]";
