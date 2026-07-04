import Fastify, { type FastifyInstance } from "fastify";
import { z } from "zod";
import type { PrismaClient, DiscoveryJobData } from "@dilaman/shared";

const CreateJobBody = z.object({ locality: z.string().min(1), category: z.string().optional() });

export function buildApp(deps: {
  prisma: PrismaClient;
  enqueue: (data: DiscoveryJobData) => Promise<void>;
}): FastifyInstance {
  const app = Fastify({ logger: true });

  app.get("/health", async () => ({ ok: true }));

  app.post("/api/v1/jobs", async (req, reply) => {
    const parsed = CreateJobBody.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "locality is required" });
    }
    const job = await deps.prisma.pipelineJob.create({
      data: {
        status: "queued",
        jobType: "discovery",
        locality: parsed.data.locality,
        agentState: parsed.data.category ? { category: parsed.data.category } : undefined,
      },
    });
    await deps.enqueue({ jobId: job.id });
    return reply.code(201).send({ id: job.id, status: "queued" });
  });

  app.get("/api/v1/jobs/:id", async (req, reply) => {
    const { id } = req.params as { id: string };
    let job;
    try {
      job = await deps.prisma.pipelineJob.findUnique({ where: { id } });
    } catch {
      return reply.code(404).send({ error: "job not found" });
    }
    if (!job) return reply.code(404).send({ error: "job not found" });
    let childJobs: Array<{ id: string; status: string }> = [];
    if (job.jobType === "discovery") {
      const children = await deps.prisma.pipelineJob.findMany({ where: { parentJobId: id } });
      childJobs = children.map((c: { id: string; status: string }) => ({ id: c.id, status: c.status }));
    }
    return {
      id: job.id,
      status: job.status,
      jobType: job.jobType,
      currentAgent: job.currentAgent,
      errorLog: job.errorLog,
      locality: job.locality,
      childJobs,
      createdAt: job.createdAt,
      startedAt: job.startedAt,
      completedAt: job.completedAt,
    };
  });

  return app;
}
