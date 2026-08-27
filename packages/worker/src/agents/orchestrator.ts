import {
  BusinessBundleSchema, type BusinessBundle, type BusinessLead,
  type BusinessProfile, type ScrapedData,
} from "@dilaman/shared";
import type { LlmClient } from "../llm/types.js";
import { LLM_TAG_ORCHESTRATOR } from "../llm/types.js";

export function computeQualityScore(scraped: ScrapedData): number {
  const hasPhoto = scraped.mainPhotoUrl ? 1 : 0;
  const hasPhone = scraped.phone ? 1 : 0;
  const hasAddress = scraped.address ? 1 : 0;
  const hasRating = (scraped.rating ?? 0) > 0 ? 1 : 0;
  const hasReviews = (scraped.reviewCount ?? 0) > 5 ? 1 : 0;
  const score = 0.3 * hasPhoto + 0.2 * hasPhone + 0.2 * hasAddress + 0.15 * hasRating + 0.15 * hasReviews;
  return Math.round(score * 1000) / 1000;
}

export function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9-]/g, "")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
}

export async function generateSlug(
  name: string,
  slugExists: (slug: string) => Promise<boolean>,
  rng: () => number = Math.random,
): Promise<string> {
  const base = slugify(name);
  if (!(await slugExists(base))) return base;
  const suffix = String(Math.floor(rng() * 9000) + 1000);
  return `${base.slice(0, 40 - 1 - suffix.length)}-${suffix}`;
}

const ORCHESTRATOR_ROLE = `You are a Pipeline Quality Controller. Rewrite the business
description into one polished, friendly paragraph in Bahasa Indonesia, using ONLY the facts
in the data below. Never fabricate. Respond with ONLY the paragraph text (no JSON, no quotes).`;

export function buildOrchestratorPrompt(
  lead: BusinessLead,
  profile: BusinessProfile,
  scraped: ScrapedData,
): string {
  return [
    LLM_TAG_ORCHESTRATOR, ORCHESTRATOR_ROLE, "",
    "## Lead", JSON.stringify(lead, null, 2),
    "## Profile", JSON.stringify(profile, null, 2),
    "## Scraped", JSON.stringify(scraped, null, 2),
  ].join("\n");
}

export async function runOrchestrator(
  input: { lead: BusinessLead; profile: BusinessProfile; scraped: ScrapedData },
  deps: {
    llm: LlmClient;
    slugExists: (slug: string) => Promise<boolean>;
    reResearch: () => Promise<BusinessProfile>;
    modelPro: string;
  },
): Promise<{ bundle: BusinessBundle | null; decision: "proceed" | "human_review"; qualityScore: number }> {
  const qualityScore = computeQualityScore(input.scraped);
  let profile = input.profile;

  // 0.4 <= score < 0.7: enrich profile content once (does not move the score), then proceed.
  if (qualityScore >= 0.4 && qualityScore < 0.7) {
    profile = await deps.reResearch();
  }

  if (qualityScore < 0.4) {
    return { bundle: null, decision: "human_review", qualityScore };
  }

  const slug = await generateSlug(input.lead.name, deps.slugExists);
  const description = await deps.llm.generate(
    buildOrchestratorPrompt(input.lead, profile, input.scraped),
    { model: deps.modelPro, temperature: 0.3 },
  );

  const bundle = BusinessBundleSchema.parse({
    lead: input.lead,
    profile: { ...profile, descriptionDraft: description.trim() || profile.descriptionDraft },
    scraped: input.scraped,
    slug,
    qualityScore,
  });
  return { bundle, decision: "proceed", qualityScore };
}
