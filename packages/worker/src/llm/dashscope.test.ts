import { describe, it, expect, vi } from "vitest";
import { DashScopeClient, type DashScopeTransport } from "./dashscope.js";

const BASE_URL = "https://dashscope.example.test/v1";
const API_KEY = "sk-test";

function jsonResponse(body: unknown, init: { ok?: boolean; status?: number } = {}): Awaited<ReturnType<DashScopeTransport>> {
  return {
    ok: init.ok ?? true,
    status: init.status ?? 200,
    json: async () => body,
  };
}

const COMPLETION = {
  choices: [{ message: { content: "hello" } }],
  usage: { prompt_tokens: 12, completion_tokens: 34, total_tokens: 46 },
};

describe("DashScopeClient", () => {
  it("passes model + temperature through and returns text", async () => {
    const transport = vi.fn(async () => jsonResponse(COMPLETION));
    const out = await new DashScopeClient(API_KEY, BASE_URL, transport).generate("prompt", {
      model: "qwen-flash",
      temperature: 0.1,
    });
    expect(out).toBe("hello");
    expect(transport).toHaveBeenCalledTimes(1);
    const [url, init] = transport.mock.calls[0];
    expect(url).toBe(`${BASE_URL}/chat/completions`);
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({
      Authorization: `Bearer ${API_KEY}`,
      "Content-Type": "application/json",
    });
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(init.body)).toEqual({
      model: "qwen-flash",
      temperature: 0.1,
      messages: [{ role: "user", content: "prompt" }],
    });
  });

  it("retries once on failure then succeeds", async () => {
    const transport = vi.fn()
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce(jsonResponse({ choices: [{ message: { content: "ok" } }] }));
    const client = new DashScopeClient(API_KEY, BASE_URL, transport);
    await expect(client.generate("p", { model: "kimi-k3", temperature: 0.3 })).resolves.toBe("ok");
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it("retries once on a non-2xx response then succeeds", async () => {
    const transport = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ error: { message: "rate limited" } }, { ok: false, status: 429 }))
      .mockResolvedValueOnce(jsonResponse({ choices: [{ message: { content: "ok" } }] }));
    const client = new DashScopeClient(API_KEY, BASE_URL, transport);
    await expect(client.generate("p", { model: "kimi-k3", temperature: 0.3 })).resolves.toBe("ok");
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it("throws after retry is exhausted", async () => {
    const transport = vi.fn().mockRejectedValue(new Error("boom"));
    const client = new DashScopeClient(API_KEY, BASE_URL, transport);
    await expect(client.generate("p", { model: "kimi-k3", temperature: 0.3 })).rejects.toThrow("boom");
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it("throws with the status after retry is exhausted on non-2xx", async () => {
    const transport = vi.fn(async () => jsonResponse({ error: { message: "quota" } }, { ok: false, status: 429 }));
    const client = new DashScopeClient(API_KEY, BASE_URL, transport);
    await expect(client.generate("p", { model: "kimi-k3", temperature: 0.3 })).rejects.toThrow(/429/);
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it("returns empty string when choices is empty", async () => {
    const transport = vi.fn(async () => jsonResponse({ choices: [] }));
    const client = new DashScopeClient(API_KEY, BASE_URL, transport);
    await expect(client.generate("p", { model: "kimi-k3", temperature: 0.2 })).resolves.toBe("");
  });

  it("returns empty string when choices is missing", async () => {
    const transport = vi.fn(async () => jsonResponse({}));
    const client = new DashScopeClient(API_KEY, BASE_URL, transport);
    await expect(client.generate("p", { model: "kimi-k3", temperature: 0.2 })).resolves.toBe("");
  });

  it("rejects when the request never settles before timeoutMs elapses", async () => {
    const transport = vi.fn(() => new Promise<never>(() => {}));
    const client = new DashScopeClient(API_KEY, BASE_URL, transport, { timeoutMs: 50 });
    await expect(client.generate("p", { model: "kimi-k3", temperature: 0.2 })).rejects.toThrow(
      /timed out/i,
    );
  });

  it("logs prompt/output/total token counts from usage", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      const transport = vi.fn(async () => jsonResponse(COMPLETION));
      const client = new DashScopeClient(API_KEY, BASE_URL, transport);
      await client.generate("p", { model: "kimi-k3", temperature: 0.2 });
      expect(logSpy).toHaveBeenCalledWith(
        expect.stringContaining("prompt=12 output=34 total=46"),
      );
    } finally {
      logSpy.mockRestore();
    }
  });
});

describe("DashScopeClient.generateWithUsage", () => {
  it("returns text and the total token count from usage", async () => {
    const transport = vi.fn(async () => jsonResponse({
      choices: [{ message: { content: "hello" } }],
      usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
    }));
    const out = await new DashScopeClient(API_KEY, BASE_URL, transport).generateWithUsage("p", {
      model: "kimi-k3",
      temperature: 0.2,
    });
    expect(out).toEqual({ text: "hello", totalTokens: 15 });
  });

  it("reports 0 tokens when usage is absent", async () => {
    const transport = vi.fn(async () => jsonResponse({ choices: [{ message: { content: "x" } }] }));
    const out = await new DashScopeClient(API_KEY, BASE_URL, transport).generateWithUsage("p", {
      model: "kimi-k3",
      temperature: 0.2,
    });
    expect(out.totalTokens).toBe(0);
  });
});
