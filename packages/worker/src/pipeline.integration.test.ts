import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtemp, readFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getPrisma, type Config, type BuildJobData } from "@dilaman/shared";
import { runDiscoveryJob, runBuildJob } from "./index.js";
import { FakePlacesProvider } from "./places/fake.js";
import { FakeLlmClient } from "./llm/fake.js";
import { FAKE_HUMAN_REVIEW_PLACE_ID } from "./fixtures/bandung.js";

const DB = "postgresql://dilaman:dilaman@localhost:5432/dilaman";
const prisma = getPrisma(DB);

function config(sitesDir: string): Config {
  return {
    databaseUrl: DB, redisUrl: "redis://localhost:6379", geminiApiKey: "unused",
    llmProvider: "fake", placesProvider: "fake", imageSource: "fake", scouterMaxResults: 10,
    sitesDir, port: 3000,
  };
}

describe("discovery fan-out (integration, fakes)", () => {
  let sitesDir: string;

  beforeAll(async () => {
    sitesDir = await mkdtemp(join(tmpdir(), "dilaman-sites-"));
    await prisma.salesOutreach.deleteMany();
    await prisma.generatedSite.deleteMany();
    await prisma.pipelineJob.deleteMany();
    await prisma.business.deleteMany();
  });
  afterAll(async () => prisma.$disconnect());

  it("fans a locality out into one build job per surviving business, then builds each", async () => {
    const discovery = await prisma.pipelineJob.create({
      data: { status: "queued", jobType: "discovery", locality: "bandung-dago" },
    });

    const enqueued: BuildJobData[] = [];
    await runDiscoveryJob(discovery.id, {
      prisma, config: config(sitesDir),
      places: new FakePlacesProvider(), llm: new FakeLlmClient(),
      enqueueBuild: async (d) => { enqueued.push(d); },
    });

    const doneDiscovery = await prisma.pipelineJob.findUniqueOrThrow({ where: { id: discovery.id } });
    expect(doneDiscovery.status).toBe("completed");

    const children = await prisma.pipelineJob.findMany({ where: { parentJobId: discovery.id } });
    expect(children).toHaveLength(7); // 6 proceed + 1 human_review
    expect(enqueued.map((e) => e.jobId).sort()).toEqual(children.map((c) => c.id).sort());
    expect(children.every((c) => c.jobType === "build")).toBe(true);

    for (const child of enqueued) {
      await runBuildJob(child.jobId, {
        prisma, config: config(sitesDir),
        places: new FakePlacesProvider(), llm: new FakeLlmClient(),
      });
    }

    const built = await prisma.pipelineJob.findMany({ where: { parentJobId: discovery.id } });
    const completed = built.filter((c) => c.status === "completed");
    const humanReview = built.filter((c) => c.status === "human_review");
    expect(completed).toHaveLength(6);
    expect(humanReview).toHaveLength(1);

    const sites = await prisma.generatedSite.findMany();
    expect(sites).toHaveLength(6); // human_review business produced no site

    // Task 13: the full WebBuilder (real sharp image pipeline + Tailwind compile) is wired
    // in, not the old SP0 spike — so every persisted site must carry REAL metrics, not the
    // 0-shim, and the site directory must actually contain the compiled HTML + hero webp files.
    for (const site of sites) {
      expect(site.imageCount).toBe(3); // FakeImageSource fixture -> writeHeroImages produces 3 sizes
      expect(site.totalImageKb).toBeGreaterThan(0);
      expect(site.llmTokens).toBe(0); // FakeLlmClient.generateWithUsage reports 0 tokens (fake, zero-cost)

      const html = await readFile(join(site.buildPath, "index.html"), "utf8");
      expect(html).toContain("<style>"); // Tailwind-compiled critical CSS inlined
      expect(html).toContain("application/ld+json");

      const imageFiles = await readdir(join(site.buildPath, "images"));
      expect(imageFiles.sort()).toEqual(["hero-1200.webp", "hero-400.webp", "hero-800.webp"]);
    }

    // valid-business hit rate (PRD G6): proceed / (proceed + human_review) >= 0.85
    const hitRate = completed.length / built.length;
    expect(hitRate).toBeGreaterThanOrEqual(0.85);
  }, 60_000);

  it("marks the discovery job failed with no children when Scouter search throws", async () => {
    const discovery = await prisma.pipelineJob.create({
      data: { status: "queued", jobType: "discovery", locality: "bandung-dago" },
    });
    const boomPlaces = { search: async () => { throw new Error("places down"); }, details: async () => { throw new Error("n/a"); } };
    await expect(
      runDiscoveryJob(discovery.id, {
        prisma, config: config(sitesDir),
        places: boomPlaces as never, llm: new FakeLlmClient(),
        enqueueBuild: async () => { throw new Error("should not enqueue"); },
      }),
    ).rejects.toThrow(/places down/);

    const failed = await prisma.pipelineJob.findUniqueOrThrow({ where: { id: discovery.id } });
    expect(failed.status).toBe("failed");
    expect(failed.errorLog).toBeTruthy();
    expect(await prisma.pipelineJob.count({ where: { parentJobId: discovery.id } })).toBe(0);
  }, 30_000);

  it("build job with missing businessId fails", async () => {
    const parent = await prisma.pipelineJob.create({ data: { status: "completed", jobType: "discovery", locality: "bandung-dago" } });
    const orphan = await prisma.pipelineJob.create({ data: { status: "queued", jobType: "build", parentJobId: parent.id } });
    // build job with no businessId → throws, marked failed, no throw escapes to siblings
    await expect(
      runBuildJob(orphan.id, { prisma, config: config(sitesDir), places: new FakePlacesProvider(), llm: new FakeLlmClient() }),
    ).rejects.toThrow();
    const failed = await prisma.pipelineJob.findUniqueOrThrow({ where: { id: orphan.id } });
    expect(failed.status).toBe("failed");
  }, 30_000);
});
