import type { LlmClient } from "./types.js";

export interface GenAiLike {
  models: {
    generateContent(req: {
      model: string;
      contents: string;
      config: { temperature: number };
    }): Promise<{
      text?: string;
      usageMetadata?: {
        promptTokenCount?: number;
        candidatesTokenCount?: number;
        totalTokenCount?: number;
      };
    }>;
  };
}

export class GeminiClient implements LlmClient {
  private readonly timeoutMs: number;

  constructor(
    private readonly ai: GenAiLike,
    opts: { timeoutMs?: number } = {},
  ) {
    this.timeoutMs = opts.timeoutMs ?? 120_000;
  }

  async generate(prompt: string, opts: { model: string; temperature: number }): Promise<string> {
    let lastError: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response = await this.withTimeout(
          this.ai.models.generateContent({
            model: opts.model,
            contents: prompt,
            config: { temperature: opts.temperature },
          }),
        );
        const usage = response.usageMetadata;
        if (usage) {
          console.log(
            `[llm] ${opts.model} tokens prompt=${usage.promptTokenCount ?? 0} ` +
              `output=${usage.candidatesTokenCount ?? 0} total=${usage.totalTokenCount ?? 0}`,
          );
        }
        return response.text ?? "";
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError;
  }

  private withTimeout<T>(p: Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const t = setTimeout(
        () => reject(new Error(`Gemini call timed out after ${this.timeoutMs}ms`)),
        this.timeoutMs,
      );
      p.then(resolve, reject).finally(() => clearTimeout(t));
    });
  }
}
