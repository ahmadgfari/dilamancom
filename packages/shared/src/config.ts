import { z } from "zod";

const DASHSCOPE_DEFAULT_BASE_URL =
  "https://ws-kgqwujzzn93j8yaq.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1";

const EnvSchema = z.object({
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  GEMINI_API_KEY: z.string().optional().default(""),
  LLM_PROVIDER: z.enum(["gemini", "fake", "dashscope"]).optional().default("fake"),
  PLACES_PROVIDER: z.enum(["google", "fake"]).optional().default("fake"),
  IMAGE_SOURCE: z.enum(["google", "fake"]).optional().default("fake"),
  DASHSCOPE_API_KEY: z.string().optional().default(""),
  DASHSCOPE_BASE_URL: z.string().optional(),
  MODEL_TIER_FAST: z.string().optional(),
  MODEL_TIER_PRO: z.string().optional(),
  SCOUTER_MAX_RESULTS: z.string().optional().default("10"),
  SCOUTER_TARGET_PLACE_ID: z.string().optional(),
  GOOGLE_MAPS_API_KEY: z.string().optional(),
  SITES_DIR: z.string().optional().default("./sites"),
  PORT: z.string().optional().default("3000"),
}).superRefine((env, ctx) => {
  // Fail fast at boot instead of 401-ing on every retried LLM call:
  // the SELECTED provider must have its key.
  if (env.LLM_PROVIDER === "dashscope" && !env.DASHSCOPE_API_KEY) {
    ctx.addIssue({
      code: "custom",
      path: ["DASHSCOPE_API_KEY"],
      message: "DASHSCOPE_API_KEY must be set when LLM_PROVIDER=dashscope",
    });
  }
  if (env.LLM_PROVIDER === "gemini" && !env.GEMINI_API_KEY) {
    ctx.addIssue({
      code: "custom",
      path: ["GEMINI_API_KEY"],
      message: "GEMINI_API_KEY must be set when LLM_PROVIDER=gemini",
    });
  }
});

export interface Config {
  databaseUrl: string;
  redisUrl: string;
  geminiApiKey: string;
  llmProvider: "gemini" | "fake" | "dashscope";
  dashscopeApiKey: string;
  dashscopeBaseUrl: string;
  modelFast: string;
  modelPro: string;
  placesProvider: "google" | "fake";
  imageSource: "google" | "fake";
  scouterMaxResults: number;
  scouterTargetPlaceId?: string;
  googleMapsApiKey?: string;
  sitesDir: string;
  port: number;
}

// docker-compose passes ${VAR:-} which expands to "" when unset — treat empty as unset.
function nonEmpty(value: string | undefined): string | undefined {
  return value && value.length > 0 ? value : undefined;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = EnvSchema.parse(env);
  const dashscope = parsed.LLM_PROVIDER === "dashscope";
  return {
    databaseUrl: parsed.DATABASE_URL,
    redisUrl: parsed.REDIS_URL,
    geminiApiKey: parsed.GEMINI_API_KEY,
    llmProvider: parsed.LLM_PROVIDER,
    dashscopeApiKey: parsed.DASHSCOPE_API_KEY,
    dashscopeBaseUrl: nonEmpty(parsed.DASHSCOPE_BASE_URL) ?? DASHSCOPE_DEFAULT_BASE_URL,
    modelFast: nonEmpty(parsed.MODEL_TIER_FAST) ?? (dashscope ? "qwen-flash" : "gemini-2.5-flash"),
    modelPro: nonEmpty(parsed.MODEL_TIER_PRO) ?? (dashscope ? "kimi-k3" : "gemini-2.5-pro"),
    placesProvider: parsed.PLACES_PROVIDER,
    imageSource: parsed.IMAGE_SOURCE,
    scouterMaxResults: Number(parsed.SCOUTER_MAX_RESULTS),
    scouterTargetPlaceId: parsed.SCOUTER_TARGET_PLACE_ID,
    googleMapsApiKey: parsed.GOOGLE_MAPS_API_KEY,
    sitesDir: parsed.SITES_DIR,
    port: Number(parsed.PORT),
  };
}
