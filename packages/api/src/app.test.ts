import { describe, it, expect, vi } from "vitest";
import { buildApp } from "./app.js";

function makeDeps() {
  const jobs = new Map<string, any>();
  const prisma = {
    pipelineJob: {
      create: vi.fn(async ({ data }: any) => {
        const row = { id: "11111111-1111-1111-1111-111111111111", createdAt: new Date(), startedAt: null, completedAt: null, currentAgent: null, errorLog: null, ...data };
        jobs.set(row.id, row);
        return row;
      }),
      findUnique: vi.fn(async ({ where }: any) => jobs.get(where.id) ?? null),
      findMany: vi.fn(async ({ where }: any) =>
        [...jobs.values()].filter((j) => j.parentJobId === where.parentJobId).map((j) => ({ id: j.id, status: j.status })),
      ),
    },
  };
  const enqueue = vi.fn(async () => undefined);
  return { prisma: prisma as any, enqueue, jobs };
}

describe("api", () => {
  it("POST /api/v1/jobs creates job and enqueues", async () => {
    const deps = makeDeps();
    const app = buildApp(deps);
    const res = await app.inject({
      method: "POST", url: "/api/v1/jobs", payload: { locality: "bandung-dago" },
    });
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.status).toBe("queued");
    expect(deps.enqueue).toHaveBeenCalledWith({ jobId: body.id });
  });

  it("POST /api/v1/jobs rejects missing locality", async () => {
    const app = buildApp(makeDeps());
    const res = await app.inject({ method: "POST", url: "/api/v1/jobs", payload: {} });
    expect(res.statusCode).toBe(400);
  });

  it("POST /api/v1/jobs rejects empty locality", async () => {
    const app = buildApp(makeDeps());
    const res = await app.inject({ method: "POST", url: "/api/v1/jobs", payload: { locality: "" } });
    expect(res.statusCode).toBe(400);
  });

  it("GET /api/v1/jobs/:id returns job", async () => {
    const deps = makeDeps();
    const app = buildApp(deps);
    const created = await app.inject({
      method: "POST", url: "/api/v1/jobs", payload: { locality: "bandung-dago" },
    });
    const id = created.json().id;
    const res = await app.inject({ method: "GET", url: `/api/v1/jobs/${id}` });
    expect(res.statusCode).toBe(200);
    expect(res.json().locality).toBe("bandung-dago");
    expect(res.json().id).toBe(id);
    expect(res.json().status).toBe("queued");
  });

  it("GET /api/v1/jobs/:id 404s on unknown id", async () => {
    const app = buildApp(makeDeps());
    const res = await app.inject({ method: "GET", url: "/api/v1/jobs/nope" });
    expect(res.statusCode).toBe(404);
  });

  it("GET /api/v1/jobs/:id 404s (not 500) when prisma throws on malformed id", async () => {
    const deps = makeDeps();
    deps.prisma.pipelineJob.findUnique = vi.fn(async () => {
      throw new Error("invalid uuid");
    });
    const app = buildApp(deps);
    const res = await app.inject({ method: "GET", url: "/api/v1/jobs/not-a-uuid" });
    expect(res.statusCode).toBe(404);
  });

  it("POST accepts an optional category and stores it in agentState", async () => {
    const deps = makeDeps();
    const app = buildApp(deps);
    await app.inject({ method: "POST", url: "/api/v1/jobs", payload: { locality: "bandung-dago", category: "restaurant" } });
    const created = deps.prisma.pipelineJob.create.mock.calls[0][0].data;
    expect(created.jobType).toBe("discovery");
    expect(created.agentState).toEqual({ category: "restaurant" });
  });

  it("GET returns jobType and an (empty) childJobs array for a discovery job", async () => {
    const deps = makeDeps();
    const app = buildApp(deps);
    const created = await app.inject({ method: "POST", url: "/api/v1/jobs", payload: { locality: "bandung-dago" } });
    const id = created.json().id;
    const res = await app.inject({ method: "GET", url: `/api/v1/jobs/${id}` });
    expect(res.json().jobType).toBe("discovery");
    expect(res.json().childJobs).toEqual([]);
  });

  it("GET returns child build jobs with correct shape for a discovery job", async () => {
    const deps = makeDeps();
    deps.jobs.set("parent-id", { id: "parent-id", jobType: "discovery", status: "queued" });
    deps.jobs.set("child-1", { id: "child-1", jobType: "build", status: "queued", parentJobId: "parent-id" });
    const app = buildApp(deps);
    const res = await app.inject({ method: "GET", url: "/api/v1/jobs/parent-id" });
    expect(res.json().childJobs).toEqual([{ id: "child-1", status: "queued" }]);
  });

  it("GET /health responds ok", async () => {
    const app = buildApp(makeDeps());
    const res = await app.inject({ method: "GET", url: "/health" });
    expect(res.json()).toEqual({ ok: true });
  });
});
