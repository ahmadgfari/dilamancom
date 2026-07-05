import type { PrismaClient } from "@dilaman/shared";
import { BusinessLeadSchema, type BusinessBundle, type BusinessLead, type DesignToken } from "@dilaman/shared";
import type { PipelineRepo } from "./agents/deps.js";

export class PrismaRepo implements PipelineRepo {
  constructor(private readonly prisma: PrismaClient) {}

  async upsertBusiness(bundle: BusinessBundle): Promise<string> {
    const b = await this.prisma.business.upsert({
      where: { placeId: bundle.lead.placeId },
      create: {
        placeId: bundle.lead.placeId,
        name: bundle.lead.name,
        category: bundle.lead.category,
        locality: bundle.lead.locality,
        phone: bundle.lead.phone,
        gmbUrl: bundle.lead.gmbUrl,
        hasWebsite: bundle.lead.hasWebsite ?? false,
        rating: bundle.scraped.rating,
        reviewCount: bundle.scraped.reviewCount,
        mainPhotoUrl: bundle.scraped.mainPhotoUrl,
        lat: bundle.scraped.lat,
        lng: bundle.scraped.lng,
        address: bundle.scraped.address,
        hours: bundle.scraped.hours ?? undefined,
        qualityScore: bundle.qualityScore,
      },
      update: {
        name: bundle.lead.name,
        category: bundle.lead.category,
        locality: bundle.lead.locality,
        phone: bundle.lead.phone,
        gmbUrl: bundle.lead.gmbUrl,
        hasWebsite: bundle.lead.hasWebsite ?? false,
        rating: bundle.scraped.rating,
        reviewCount: bundle.scraped.reviewCount,
        mainPhotoUrl: bundle.scraped.mainPhotoUrl,
        lat: bundle.scraped.lat,
        lng: bundle.scraped.lng,
        address: bundle.scraped.address,
        hours: bundle.scraped.hours ?? undefined,
        qualityScore: bundle.qualityScore,
      },
    });
    return b.id;
  }

  async slugExists(slug: string): Promise<boolean> {
    const count = await this.prisma.generatedSite.count({ where: { slug } });
    return count > 0;
  }

  async saveSite(input: {
    businessId: string;
    jobId: string;
    slug: string;
    buildPath: string;
    designToken: DesignToken;
    imageCount: number;
    totalImageKb: number;
    llmTokens: number;
  }): Promise<string> {
    const site = await this.prisma.generatedSite.upsert({
      where: { slug: input.slug },
      create: {
        businessId: input.businessId,
        jobId: input.jobId,
        slug: input.slug,
        buildPath: input.buildPath,
        designToken: input.designToken,
        templateType: input.designToken.templateType,
        imageCount: input.imageCount,
        totalImageKb: input.totalImageKb,
        llmTokens: input.llmTokens,
      },
      update: {
        jobId: input.jobId,
        buildPath: input.buildPath,
        imageCount: input.imageCount,
        totalImageKb: input.totalImageKb,
        llmTokens: input.llmTokens,
      },
    });
    return site.id;
  }

  async logOutreach(input: {
    businessId: string;
    siteId: string;
    waNumber: string;
    message: string;
  }): Promise<void> {
    await this.prisma.salesOutreach.create({
      data: {
        businessId: input.businessId,
        siteId: input.siteId,
        waNumber: input.waNumber,
        messageSent: input.message,
        status: "pending",
      },
    });
  }

  async upsertBusinessFromLead(lead: BusinessLead): Promise<string> {
    const b = await this.prisma.business.upsert({
      where: { placeId: lead.placeId },
      create: {
        placeId: lead.placeId,
        name: lead.name,
        category: lead.category,
        locality: lead.locality,
        phone: lead.phone,
        gmbUrl: lead.gmbUrl,
        hasWebsite: lead.hasWebsite ?? false,
      },
      update: { name: lead.name, phone: lead.phone },
    });
    return b.id;
  }

  async createBuildJob(input: { businessId: string; parentJobId: string }): Promise<string> {
    const job = await this.prisma.pipelineJob.create({
      data: {
        jobType: "build",
        status: "queued",
        businessId: input.businessId,
        parentJobId: input.parentJobId,
      },
    });
    return job.id;
  }

  async loadBusinessLead(businessId: string): Promise<{ lead: BusinessLead; placeId: string }> {
    const b = await this.prisma.business.findUniqueOrThrow({ where: { id: businessId } });
    if (!b.phone || b.phone.length < 5) throw new Error(`business ${businessId} has no usable phone`);
    const lead = BusinessLeadSchema.parse({
      name: b.name,
      placeId: b.placeId,
      gmbUrl: b.gmbUrl ?? `https://maps.google.com/?cid=${b.placeId}`,
      phone: b.phone,
      category: b.category,
      hasWebsite: b.hasWebsite,
      locality: b.locality,
    });
    return { lead, placeId: b.placeId };
  }
}
