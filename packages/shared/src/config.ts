import { z } from "zod";

const EnvSchema = z.object({
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  GEMINI_API_KEY: z.string().min(1),
  FAKE_GEMINI: z.string().optional().default("0"),
  SITES_DIR: z.string().optional().default("./sites"),
  PORT: z.string().optional().default("3000"),
});

export interface Config {
  databaseUrl: string;
  redisUrl: string;
  geminiApiKey: string;
  fakeGemini: boolean;
  sitesDir: string;
  port: number;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = EnvSchema.parse(env);
  return {
    databaseUrl: parsed.DATABASE_URL,
    redisUrl: parsed.REDIS_URL,
    geminiApiKey: parsed.GEMINI_API_KEY,
    fakeGemini: parsed.FAKE_GEMINI === "1",
    sitesDir: parsed.SITES_DIR,
    port: Number(parsed.PORT),
  };
}
