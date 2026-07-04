import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { getPrisma, FIXTURE_DESIGN_TOKEN, type BusinessBundle } from "@dilaman/shared";
import { PrismaRepo } from "./repo.js";

const DB = "postgresql://dilaman:dilaman@localhost:5432/dilaman";
const prisma = getPrisma(DB);
const repo = new PrismaRepo(prisma);

describe("PrismaRepo.upsertBusiness (integration)", () => {
  beforeAll(async () => {
    await prisma.salesOutreach.deleteMany();
    await prisma.generatedSite.deleteMany();
    await prisma.pipelineJob.deleteMany();
    await prisma.business.deleteMany();
  });
  afterAll(async () => prisma.$disconnect());

  it("persists scraped geo/contact fields on update, not just on create", async () => {
    const placeId = "repo-test-place-scraped-fields";

    // Discovery pre-creates the Business row from lead fields only.
    await repo.upsertBusinessFromLead({
      name: "Toko Awal",
      placeId,
      gmbUrl: "https://maps.google.com/?cid=repo-test",
      phone: "+6281200000000",
      category: "retail",
      hasWebsite: false,
      locality: "bandung-dago",
    });

    const preUpdate = await prisma.business.findUniqueOrThrow({ where: { placeId } });
    expect(preUpdate.rating).toBeNull();
    expect(preUpdate.address).toBeNull();

    // Build graph's orchestrator later calls upsertBusiness with the full bundle
    // (this must hit the UPDATE branch since the row already exists).
    const bundle: BusinessBundle = {
      lead: {
        name: "Toko Awal Updated",
        placeId,
        gmbUrl: "https://maps.google.com/?cid=repo-test",
        phone: "+6281200000000",
        category: "retail",
        hasWebsite: false,
        locality: "bandung-dago",
      },
      profile: {
        descriptionDraft: "Toko kelontong lengkap di Dago.",
        inferredServices: ["sembako", "atk"],
        socialLinks: {},
        tone: "friendly_local",
        language: "id",
      },
      scraped: {
        name: "Toko Awal Updated",
        phone: "+6281200000000",
        websiteStatus: "none",
        mainPhotoUrl: "https://example.com/photo.jpg",
        hours: { senin_sabtu: "08.00–20.00" },
        rating: 4.5,
        reviewCount: 88,
        lat: -6.885,
        lng: 107.613,
        address: "Jl. Ir. H. Juanda No. 99, Dago, Bandung",
      },
      slug: "toko-awal-updated",
      qualityScore: 0.7,
    };

    const businessId = await repo.upsertBusiness(bundle);
    expect(businessId).toBe(preUpdate.id);

    const updated = await prisma.business.findUniqueOrThrow({ where: { placeId } });

    expect(updated.rating).not.toBeNull();
    expect(Number(updated.rating)).toBeCloseTo(4.5, 1);
    expect(updated.reviewCount).toBe(88);
    expect(updated.mainPhotoUrl).toBe("https://example.com/photo.jpg");
    expect(updated.lat).not.toBeNull();
    expect(Number(updated.lat)).toBeCloseTo(-6.885, 3);
    expect(updated.lng).not.toBeNull();
    expect(Number(updated.lng)).toBeCloseTo(107.613, 3);
    expect(updated.address).toBe("Jl. Ir. H. Juanda No. 99, Dago, Bandung");
    expect(updated.hours).toEqual({ senin_sabtu: "08.00–20.00" });
    expect(Number(updated.qualityScore)).toBeCloseTo(0.7, 2);
  });

  it("persists image + token metrics on saveSite", async () => {
    const biz = await prisma.business.create({
      data: { placeId: "metrics-place", name: "M", category: "restaurant", locality: "bandung-dago", phone: "+6281234567890" },
    });
    const job = await prisma.pipelineJob.create({ data: { status: "building", jobType: "build", businessId: biz.id } });
    const repo = new PrismaRepo(prisma);
    const siteId = await repo.saveSite({
      businessId: biz.id, jobId: job.id, slug: "metrics-site", buildPath: "/sites/metrics-site",
      designToken: FIXTURE_DESIGN_TOKEN, imageCount: 3, totalImageKb: 87, llmTokens: 1234,
    });
    const site = await prisma.generatedSite.findUniqueOrThrow({ where: { id: siteId } });
    expect(site.imageCount).toBe(3);
    expect(site.totalImageKb).toBe(87);
    expect(site.llmTokens).toBe(1234);
  });
});
