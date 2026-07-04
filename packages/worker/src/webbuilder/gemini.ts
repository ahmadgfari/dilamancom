import type { BusinessBundle, DesignToken } from "@dilaman/shared";
import type { WebBuilder } from "../agents/deps.js";
import type { LlmClient } from "../llm/types.js";
import { buildWebBuilderPrompt } from "./prompt.js";

export class MalformedOutputError extends Error {
  constructor(public readonly raw: string) {
    super("Web Builder returned no parseable HTML document");
  }
}

export function extractHtml(raw: string): string {
  const fence = raw.match(/```html\s*\n([\s\S]*?)```/);
  if (fence) return fence[1].trim();
  const start = raw.search(/<!DOCTYPE html>|<html[\s>]/i);
  const end = raw.lastIndexOf("</html>");
  if (start !== -1 && end !== -1) return raw.slice(start, end + "</html>".length).trim();
  throw new MalformedOutputError(raw);
}

export class GeminiWebBuilder implements WebBuilder {
  constructor(private readonly llm: LlmClient) {}

  async generate(bundle: BusinessBundle, token: DesignToken): Promise<string> {
    const prompt = buildWebBuilderPrompt(bundle, token);
    const raw = await this.llm.generate(prompt, { model: "gemini-2.5-pro", temperature: 0.2 });
    return extractHtml(raw); // MalformedOutputError propagates; transient errors already retried in GeminiClient
  }
}
