import { Worker } from "bullmq";
import { Redis as IORedis } from "ioredis";
import { GoogleGenAI } from "@google/genai";
import { Client } from "@googlemaps/google-maps-services-js";
import type { BaseCheckpointSaver } from "@langchain/langgraph";
import { RedisSaver } from "@langchain/langgraph-checkpoint-redis";
import {
  getPrisma, loadConfig, DISCOVERY_QUEUE,
  type Config, type PrismaClient, type DiscoveryJobData,
} from "@dilaman/shared";
import { buildGraph } from "./graph.js";
import { PrismaRepo } from "./repo.js";
import { DiskSiteWriter } from "./sites.js";
import { GeminiWebBuilder } from "./webbuilder/gemini.js";
import { FakeWebBuilder } from "./webbuilder/fake.js";
import { GeminiClient } from "./llm/gemini.js";
import { FakeLlmClient } from "./llm/fake.js";
import type { LlmClient } from "./llm/types.js";
import { FakePlacesProvider } from "./places/fake.js";
import { GooglePlacesProvider } from "./places/google.js";

export async function runPipelineJob(
  jobId: string,
  opts: {
    prisma: PrismaClient;
    config: Config;
    checkpointer?: BaseCheckpointSaver;
    webBuilderTimeoutMs?: number;
  },
): Promise<void> {
  const { prisma, config } = opts;
  const job = await prisma.pipelineJob.findUniqueOrThrow({ where: { id: jobId } });

  const llm: LlmClient =
    config.llmProvider === "fake"
      ? new FakeLlmClient()
      : new GeminiClient(new GoogleGenAI({ apiKey: config.geminiApiKey }), {
          timeoutMs: opts.webBuilderTimeoutMs,
        });
  const webBuilder =
    config.llmProvider === "fake" ? new FakeWebBuilder() : new GeminiWebBuilder(llm);
  const places =
    config.placesProvider === "fake"
      ? new FakePlacesProvider({ targetPlaceId: config.scouterTargetPlaceId })
      : new GooglePlacesProvider(new Client(), config.googleMapsApiKey ?? "");

  const graph = buildGraph(
    {
      webBuilder,
      siteWriter: new DiskSiteWriter(config.sitesDir),
      repo: new PrismaRepo(prisma),
      llm,
      places,
      onStep: async (agent, status) => {
        await prisma.pipelineJob.update({
          where: { id: jobId },
          data: { status, currentAgent: agent },
        });
      },
    },
    opts.checkpointer,
  );

  await prisma.pipelineJob.update({
    where: { id: jobId },
    data: { startedAt: new Date() },
  });

  try {
    // NOTE: seed is repaired in Task 13 (runBuildJob loads businessId/placeId/lead from the DB).
    await graph.invoke(
      { jobId, businessId: job.businessId ?? "", placeId: "", lead: null },
      { configurable: { thread_id: jobId } },
    );
    await prisma.pipelineJob.update({
      where: { id: jobId },
      data: { status: "completed", completedAt: new Date() },
    });
  } catch (err) {
    await prisma.pipelineJob.update({
      where: { id: jobId },
      data: { status: "failed", errorLog: String(err) },
    });
    throw err;
  }
}

export async function startWorker(): Promise<Worker> {
  const config = loadConfig();
  const prisma = getPrisma(config.databaseUrl);
  const checkpointer = await RedisSaver.fromUrl(config.redisUrl);
  const connection = new IORedis(config.redisUrl, { maxRetriesPerRequest: null });

  const worker = new Worker<DiscoveryJobData>(
    DISCOVERY_QUEUE,
    async (job) => runPipelineJob(job.data.jobId, { prisma, config, checkpointer }),
    { connection, concurrency: 1 },
  );
  worker.on("failed", (job, err) =>
    console.error(`[worker] job ${job?.data.jobId} failed:`, err.message),
  );
  console.log("[worker] listening on queue:", DISCOVERY_QUEUE);
  return worker;
}

const isMain = process.argv[1]?.endsWith("index.js");
if (isMain) {
  startWorker().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
