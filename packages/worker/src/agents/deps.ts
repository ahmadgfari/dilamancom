import type { BusinessBundle, DesignToken, JobStatus } from "@dilaman/shared";

export interface WebBuilder {
  generate(bundle: BusinessBundle, token: DesignToken): Promise<string>;
}

export interface SiteWriter {
  write(slug: string, html: string): Promise<string>;
}

export interface PipelineRepo {
  upsertBusiness(bundle: BusinessBundle): Promise<string>;
  saveSite(input: {
    businessId: string;
    jobId: string;
    slug: string;
    buildPath: string;
    designToken: DesignToken;
  }): Promise<string>;
  logOutreach(input: {
    businessId: string;
    siteId: string;
    waNumber: string;
    message: string;
  }): Promise<void>;
}

export interface AgentDeps {
  webBuilder: WebBuilder;
  siteWriter: SiteWriter;
  repo: PipelineRepo;
  onStep?: (agent: string, status: JobStatus) => Promise<void>;
}

export interface PipelineStateShape {
  jobId: string;
  locality: string;
  bundle: BusinessBundle | null;
  designToken: DesignToken | null;
  businessId: string | null;
  siteId: string | null;
  buildPath: string | null;
  qaPassed: boolean;
  outreachLogged: boolean;
}
