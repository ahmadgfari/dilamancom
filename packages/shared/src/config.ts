import { z } from "zod";

const EnvSchema = z.object({
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  GEMINI_API_KEY: z.string().min(1),
  LLM_PROVIDER: z.enum(["gemini", "fake"]).optional().default("fake"),
  PLACES_PROVIDER: z.enum(["google", "fake"]).optional().default("fake"),
  IMAGE_SOURCE: z.enum(["google", "fake"]).optional().default("fake"),
  SCOUTER_MAX_RESULTS: z.string().optional().default("10"),
  SCOUTER_TARGET_PLACE_ID: z.string().optional(),
  GOOGLE_MAPS_API_KEY: z.string().optional(),
  SITES_DIR: z.string().optional().default("./sites"),
  PORT: z.string().optional().default("3000"),
});

export interface Config {
  databaseUrl: string;
  redisUrl: string;
  geminiApiKey: string;
  llmProvider: "gemini" | "fake";
  placesProvider: "google" | "fake";
  imageSource: "google" | "fake";
  scouterMaxResults: number;
  scouterTargetPlaceId?: string;
  googleMapsApiKey?: string;
  sitesDir: string;
  port: number;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = EnvSchema.parse(env);
  return {
    databaseUrl: parsed.DATABASE_URL,
    redisUrl: parsed.REDIS_URL,
    geminiApiKey: parsed.GEMINI_API_KEY,
    llmProvider: parsed.LLM_PROVIDER,
    placesProvider: parsed.PLACES_PROVIDER,
    imageSource: parsed.IMAGE_SOURCE,
    scouterMaxResults: Number(parsed.SCOUTER_MAX_RESULTS),
    scouterTargetPlaceId: parsed.SCOUTER_TARGET_PLACE_ID,
    googleMapsApiKey: parsed.GOOGLE_MAPS_API_KEY,
    sitesDir: parsed.SITES_DIR,
    port: Number(parsed.PORT),
  };
}
