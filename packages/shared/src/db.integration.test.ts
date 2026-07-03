import { describe, it, expect, afterAll } from "vitest";
import { getPrisma } from "./db.js";

const prisma = getPrisma("postgresql://dilaman:dilaman@localhost:5432/dilaman");

describe("db roundtrip", () => {
  afterAll(async () => prisma.$disconnect());

  it("creates and reads a pipeline job", async () => {
    const job = await prisma.pipelineJob.create({
      data: { status: "queued", locality: "bandung-dago" },
    });
    const found = await prisma.pipelineJob.findUnique({ where: { id: job.id } });
    expect(found?.status).toBe("queued");
    expect(found?.locality).toBe("bandung-dago");
    await prisma.pipelineJob.delete({ where: { id: job.id } });
  });
});
