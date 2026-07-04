import type {
  BusinessBundle, BusinessLead, BusinessProfile, DesignToken, JobStatus, ScrapedData,
} from "@dilaman/shared";
import type { LlmClient } from "../llm/types.js";
import type { PlacesProvider } from "../places/types.js";

export interface WebBuilder {
  generate(bundle: BusinessBundle, token: DesignToken): Promise<string>;
}

export interface SiteWriter {
  write(slug: string, html: string): Promise<string>;
}

export interface PipelineRepo {
  upsertBusiness(bundle: BusinessBundle): Promise<string>;
  slugExists(slug: string): Promise<boolean>;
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
  llm: LlmClient;
  places: PlacesProvider;
  onStep?: (agent: string, status: JobStatus) => Promise<void>;
}

export interface PipelineStateShape {
  jobId: string;
  businessId: string;
  placeId: string;
  lead: BusinessLead | null;
  profile: BusinessProfile | null;
  scraped: ScrapedData | null;
  bundle: BusinessBundle | null;
  decision: "proceed" | "human_review" | null;
  designToken: DesignToken | null;
  siteId: string | null;
  buildPath: string | null;
  qaPassed: boolean;
  outreachLogged: boolean;
}
