import type { UsageLlmClient } from "./types.js";
import { LLM_TAG_SCOUTER, LLM_TAG_RESEARCHER, LLM_TAG_ORCHESTRATOR } from "./types.js";
import { FAKE_KEEP_PLACE_IDS, FAKE_PROFILE, FAKE_ORCHESTRATOR_DESCRIPTION } from "../fixtures/bandung.js";

export class FakeLlmClient implements UsageLlmClient {
  async generate(prompt: string): Promise<string> {
    return this.canned(prompt);
  }

  async generateWithUsage(prompt: string): Promise<{ text: string; totalTokens: number }> {
    return { text: this.canned(prompt), totalTokens: 0 };
  }

  protected canned(prompt: string): string {
    if (prompt.includes(LLM_TAG_SCOUTER)) return JSON.stringify({ keep: FAKE_KEEP_PLACE_IDS });
    if (prompt.includes(LLM_TAG_RESEARCHER)) return JSON.stringify(FAKE_PROFILE);
    if (prompt.includes(LLM_TAG_ORCHESTRATOR)) return FAKE_ORCHESTRATOR_DESCRIPTION;
    throw new Error(`FakeLlmClient: no canned response for prompt: ${prompt.slice(0, 80)}`);
  }
}
