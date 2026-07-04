import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getPrisma } from "@dilaman/shared";
import { runPipelineJob } from "./index.js";

const DB = "postgresql://dilaman:dilaman@localhost:5432/dilaman";
const prisma = getPrisma(DB);

describe("runPipelineJob (integration, FAKE_GEMINI)", () => {
  let sitesDir: string;

  beforeAll(async () => {
    sitesDir = await mkdtemp(join(tmpdir(), "dilaman-sites-"));
    await prisma.salesOutreach.deleteMany();
    await prisma.generatedSite.deleteMany();
    await prisma.pipelineJob.deleteMany();
    await prisma.business.deleteMany();
  });
  afterAll(async () => prisma.$disconnect());

  it("runs a queued job to completed with all rows written", async () => {
    const job = await prisma.pipelineJob.create({
      data: { status: "queued", locality: "bandung-dago" },
    });

    await runPipelineJob(job.id, {
      prisma,
      config: {
        databaseUrl: DB,
        redisUrl: "redis://localhost:6379",
        geminiApiKey: "unused",
        llmProvider: "fake",
        placesProvider: "fake",
        scouterMaxResults: 10,
        sitesDir,
        port: 3000,
      },
    });

    const done = await prisma.pipelineJob.findUniqueOrThrow({ where: { id: job.id } });
    expect(done.status).toBe("completed");
    expect(done.startedAt).not.toBeNull();
    expect(done.completedAt).not.toBeNull();

    const site = await prisma.generatedSite.findUniqueOrThrow({
      where: { slug: "warung-nasi-bu-imas" },
    });
    expect(site.buildPath).toContain("warung-nasi-bu-imas");

    const outreach = await prisma.salesOutreach.findMany({
      where: { siteId: site.id },
    });
    expect(outreach).toHaveLength(1);
    expect(outreach[0].status).toBe("pending");
  }, 30_000);

  it("marks job failed when an agent throws", async () => {
    const job = await prisma.pipelineJob.create({
      data: { status: "queued", locality: "bandung-dago" },
    });
    await expect(
      runPipelineJob(job.id, {
        prisma,
        config: {
          databaseUrl: DB,
          redisUrl: "redis://localhost:6379",
          geminiApiKey: "unused",
          llmProvider: "gemini", // real builder with dummy key → Gemini call fails
          placesProvider: "fake",
          scouterMaxResults: 10,
          sitesDir,
          port: 3000,
        },
        webBuilderTimeoutMs: 2_000,
      }),
    ).rejects.toThrow();

    const failed = await prisma.pipelineJob.findUniqueOrThrow({ where: { id: job.id } });
    expect(failed.status).toBe("failed");
    expect(failed.errorLog).toBeTruthy();
  }, 30_000);
});
