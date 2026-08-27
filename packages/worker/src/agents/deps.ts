import type {
  BusinessBundle, BusinessLead, BusinessProfile, DesignToken, JobStatus, ScrapedData,
} from "@dilaman/shared";
import type { UsageLlmClient } from "../llm/types.js";
import type { PlacesProvider } from "../places/types.js";
import type { ImageSource } from "../images/types.js";
import type { PaletteExtractor } from "../images/palette.js";

export interface WebBuilder {
  generate(
    bundle: BusinessBundle,
    token: DesignToken,
    ctx: { outDir: string },
  ): Promise<{ html: string; imageCount: number; totalImageKb: number; tokens: number }>;
}

export interface SiteWriter {
  write(slug: string, html: string): Promise<string>;
  dirFor(slug: string): Promise<string>;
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
    imageCount: number;
    totalImageKb: number;
    llmTokens: number;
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
  llm: UsageLlmClient;
  places: PlacesProvider;
  imageSource: ImageSource;
  paletteExtractor: PaletteExtractor;
  /** Fast-tier model id from config (Scouter). */
  modelFast: string;
  /** Pro-tier model id from config (Researcher/Orchestrator/Design/Web Builder). */
  modelPro: string;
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
  designTokens: number;
  siteId: string | null;
  buildPath: string | null;
  qaPassed: boolean;
  outreachLogged: boolean;
}
