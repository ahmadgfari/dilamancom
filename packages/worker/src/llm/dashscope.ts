import type { UsageLlmClient } from "./types.js";

// Fetch-compatible seam so tests can inject responses without touching global fetch.
export type DashScopeTransport = (
  url: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body: string;
    signal: AbortSignal;
  },
) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

interface DashScopeResponse {
  choices?: { message?: { content?: string } }[];
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
}

export class DashScopeClient implements UsageLlmClient {
  private readonly timeoutMs: number;

  constructor(
    private readonly apiKey: string,
    private readonly baseUrl: string,
    private readonly transport: DashScopeTransport = (url, init) => fetch(url, init),
    opts: { timeoutMs?: number } = {},
  ) {
    this.timeoutMs = opts.timeoutMs ?? 120_000;
  }

  async generate(prompt: string, opts: { model: string; temperature: number }): Promise<string> {
    return (await this.generateWithUsage(prompt, opts)).text;
  }

  async generateWithUsage(
    prompt: string,
    opts: { model: string; temperature: number },
  ): Promise<{ text: string; totalTokens: number }> {
    let lastError: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
      const controller = new AbortController();
      try {
        const response = await this.withTimeout(this.chat(prompt, opts, controller.signal), controller);
        const usage = response.usage;
        if (usage) {
          console.log(
            `[llm] ${opts.model} tokens prompt=${usage.prompt_tokens ?? 0} ` +
              `output=${usage.completion_tokens ?? 0} total=${usage.total_tokens ?? 0}`,
          );
        }
        return { text: response.choices?.[0]?.message?.content ?? "", totalTokens: usage?.total_tokens ?? 0 };
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError;
  }

  private async chat(
    prompt: string,
    opts: { model: string; temperature: number },
    signal: AbortSignal,
  ): Promise<DashScopeResponse> {
    const res = await this.transport(`${this.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: opts.model,
        temperature: opts.temperature,
        messages: [{ role: "user", content: prompt }],
      }),
      signal,
    });
    if (!res.ok) {
      let detail = "";
      try {
        detail = JSON.stringify(await res.json()).slice(0, 200);
      } catch {
        // non-JSON error body — status alone is enough
      }
      throw new Error(`DashScope request failed with status ${res.status}${detail ? `: ${detail}` : ""}`);
    }
    return (await res.json()) as DashScopeResponse;
  }

  private withTimeout<T>(p: Promise<T>, controller: AbortController): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const t = setTimeout(() => {
        controller.abort();
        reject(new Error(`DashScope call timed out after ${this.timeoutMs}ms`));
      }, this.timeoutMs);
      p.then(resolve, reject).finally(() => clearTimeout(t));
    });
  }
}
