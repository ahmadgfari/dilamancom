import type { BusinessBundle, DesignToken } from "@dilaman/shared";
import type { WebBuilder } from "../agents/deps.js";
import { buildWebBuilderPrompt } from "./prompt.js";

export interface GenAiLike {
  models: {
    generateContent(req: {
      model: string;
      contents: string;
      config: { temperature: number };
    }): Promise<{ text?: string }>;
  };
}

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
  private readonly timeoutMs: number;

  constructor(
    private readonly ai: GenAiLike,
    opts: { timeoutMs?: number } = {},
  ) {
    this.timeoutMs = opts.timeoutMs ?? 120_000;
  }

  async generate(bundle: BusinessBundle, token: DesignToken): Promise<string> {
    const prompt = buildWebBuilderPrompt(bundle, token);
    let lastError: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response = await this.withTimeout(
          this.ai.models.generateContent({
            model: "gemini-2.5-pro",
            contents: prompt,
            config: { temperature: 0.2 },
          }),
        );
        return extractHtml(response.text ?? "");
      } catch (err) {
        if (err instanceof MalformedOutputError) throw err; // retrying same prompt won't fix taste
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
