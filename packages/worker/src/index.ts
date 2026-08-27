import { Queue, Worker } from "bullmq";
import { Redis as IORedis } from "ioredis";
import { GoogleGenAI } from "@google/genai";
import { Client } from "@googlemaps/google-maps-services-js";
import type { BaseCheckpointSaver } from "@langchain/langgraph";
import { RedisSaver } from "@langchain/langgraph-checkpoint-redis";
import {
  getPrisma, loadConfig, DISCOVERY_QUEUE, BUILD_QUEUE,
  type Config, type PrismaClient, type DiscoveryJobData, type BuildJobData,
} from "@dilaman/shared";
import { buildGraph } from "./graph.js";
import { PrismaRepo } from "./repo.js";
import { DiskSiteWriter } from "./sites.js";
import { WebBuilder } from "./webbuilder/builder.js";
import { GeminiClient } from "./llm/gemini.js";
import { DashScopeClient } from "./llm/dashscope.js";
import { FakeLlmClient } from "./llm/fake.js";
import type { LlmClient, UsageLlmClient } from "./llm/types.js";
import { FakePlacesProvider } from "./places/fake.js";
import { GooglePlacesProvider } from "./places/google.js";
import type { PlacesProvider } from "./places/types.js";
import { FakeImageSource } from "./images/fake.js";
import { GooglePlacePhotoSource } from "./images/google.js";
import type { ImageSource } from "./images/types.js";
import { VibrantPaletteExtractor } from "./images/palette.js";
import { runScouter } from "./agents/scouter.js";

export function makeLlm(config: Config, opts: { timeoutMs?: number } = {}): UsageLlmClient {
  switch (config.llmProvider) {
    case "fake":
      return new FakeLlmClient();
    case "dashscope":
      return new DashScopeClient(config.dashscopeApiKey, config.dashscopeBaseUrl, undefined, {
        timeoutMs: opts.timeoutMs,
      });
    case "gemini":
      return new GeminiClient(new GoogleGenAI({ apiKey: config.geminiApiKey }), { timeoutMs: opts.timeoutMs });
    default:
      // Config's llmProvider union makes this unreachable today; the guard fails
      // loudly if a provider is added to Config but not wired here.
      throw new Error(`Unknown LLM provider: ${config.llmProvider as string}`);
  }
}

function makePlaces(config: Config): PlacesProvider {
  return config.placesProvider === "fake"
    ? new FakePlacesProvider({ targetPlaceId: config.scouterTargetPlaceId })
    : new GooglePlacesProvider(new Client(), config.googleMapsApiKey ?? "");
}

export function makeImageSource(config: Config): ImageSource {
  return config.imageSource === "fake"
    ? new FakeImageSource()
    : new GooglePlacePhotoSource(new Client(), config.googleMapsApiKey ?? "");
}

export async function runDiscoveryJob(
  jobId: string,
  opts: {
    prisma: PrismaClient;
    config: Config;
    places: PlacesProvider;
    llm: LlmClient;
    enqueueBuild: (data: BuildJobData) => Promise<void>;
  },
): Promise<void> {
  const { prisma, config, places, llm } = opts;
  const job = await prisma.pipelineJob.findUniqueOrThrow({ where: { id: jobId } });
  const category = (job.agentState as { category?: string } | null)?.category;
  const repo = new PrismaRepo(prisma);

  await prisma.pipelineJob.update({
    where: { id: jobId },
    data: { status: "discovering", startedAt: new Date() },
  });

  try {
    const leads = await runScouter(
      { locality: job.locality ?? "unknown", category },
      { places, llm, maxResults: config.scouterMaxResults, modelFast: config.modelFast },
    );
    let childCount = 0;
    for (const lead of leads) {
      const businessId = await repo.upsertBusinessFromLead(lead);
      const childId = await repo.createBuildJob({ businessId, parentJobId: jobId });
      await opts.enqueueBuild({ jobId: childId });
      childCount++;
    }
    await prisma.pipelineJob.update({
      where: { id: jobId },
      data: { status: "completed", completedAt: new Date(), agentState: { childCount } },
    });
  } catch (err) {
    await prisma.pipelineJob.update({
      where: { id: jobId },
      data: { status: "failed", errorLog: String(err) },
    });
    throw err;
  }
}

export async function runBuildJob(
  jobId: string,
  opts: {
    prisma: PrismaClient;
    config: Config;
    places: PlacesProvider;
    llm: UsageLlmClient;
    checkpointer?: BaseCheckpointSaver;
    webBuilderTimeoutMs?: number;
  },
): Promise<void> {
  const { prisma, config, places, llm } = opts;
  const job = await prisma.pipelineJob.findUniqueOrThrow({ where: { id: jobId } });
  const repo = new PrismaRepo(prisma);

  await prisma.pipelineJob.update({ where: { id: jobId }, data: { startedAt: new Date() } });

  try {
    if (!job.businessId) throw new Error(`build job ${jobId} has no businessId`);
    const { lead, placeId } = await repo.loadBusinessLead(job.businessId);

    // The web builder gets its own LLM (fake or Gemini-with-timeout) so opts.webBuilderTimeoutMs
    // can bound its (slower, whole-page) calls independently of the graph's default LLM.
    const webLlm = makeLlm(config, { timeoutMs: opts.webBuilderTimeoutMs });
    const imageSource = makeImageSource(config);
    const webBuilder = new WebBuilder(webLlm, imageSource, { modelPro: config.modelPro });

    const graph = buildGraph(
      {
        webBuilder,
        siteWriter: new DiskSiteWriter(config.sitesDir),
        repo,
        llm,
        places,
        imageSource,
        paletteExtractor: new VibrantPaletteExtractor(),
        modelFast: config.modelFast,
        modelPro: config.modelPro,
        onStep: async (agent, status) => {
          await prisma.pipelineJob.update({ where: { id: jobId }, data: { status, currentAgent: agent } });
        },
      },
      opts.checkpointer,
    );

    const result = await graph.invoke(
      { jobId, businessId: job.businessId, placeId, lead },
      { configurable: { thread_id: jobId } },
    );
    const status = result.decision === "human_review" ? "human_review" : "completed";
    await prisma.pipelineJob.update({ where: { id: jobId }, data: { status, completedAt: new Date() } });
  } catch (err) {
    await prisma.pipelineJob.update({ where: { id: jobId }, data: { status: "failed", errorLog: String(err) } });
    throw err;
  }
}

export async function startWorkers(): Promise<Worker[]> {
  const config = loadConfig();
  const prisma = getPrisma(config.databaseUrl);
  const checkpointer = await RedisSaver.fromUrl(config.redisUrl);
  const connection = new IORedis(config.redisUrl, { maxRetriesPerRequest: null });
  const llm = makeLlm(config);
  const places = makePlaces(config);

  const buildQueue = new Queue<BuildJobData>(BUILD_QUEUE, { connection });
  const enqueueBuild = async (data: BuildJobData) => {
    await buildQueue.add("build", data, { attempts: 2, backoff: { type: "exponential", delay: 5_000 } });
  };

  const discoveryWorker = new Worker<DiscoveryJobData>(
    DISCOVERY_QUEUE,
    async (job) => runDiscoveryJob(job.data.jobId, { prisma, config, places, llm, enqueueBuild }),
    { connection, concurrency: 1 },
  );
  const buildWorker = new Worker<BuildJobData>(
    BUILD_QUEUE,
    async (job) => runBuildJob(job.data.jobId, { prisma, config, places, llm, checkpointer }),
    { connection, concurrency: 1 },
  );

  discoveryWorker.on("failed", (job, err) => console.error(`[discovery] job ${job?.data.jobId} failed:`, err.message));
  buildWorker.on("failed", (job, err) => console.error(`[build] job ${job?.data.jobId} failed:`, err.message));
  console.log("[worker] listening on queues:", DISCOVERY_QUEUE, BUILD_QUEUE);
  return [discoveryWorker, buildWorker];
}

const isMain = process.argv[1]?.endsWith("index.js");
if (isMain) {
  startWorkers().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
