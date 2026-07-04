import type { PrismaClient } from "@dilaman/shared";
import type { BusinessBundle, DesignToken } from "@dilaman/shared";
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
      update: { name: bundle.lead.name, qualityScore: bundle.qualityScore },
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
      },
      update: { jobId: input.jobId, buildPath: input.buildPath },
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
}
