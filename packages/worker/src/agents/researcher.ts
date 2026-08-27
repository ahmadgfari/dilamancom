import { BusinessProfileSchema, type BusinessLead, type BusinessProfile } from "@dilaman/shared";
import type { LlmClient } from "../llm/types.js";
import { LLM_TAG_RESEARCHER } from "../llm/types.js";

const RESEARCHER_ROLE = `You are a Business Context Analyst specializing in Indonesian MSMEs (UMKM).
Enrich the listing: write a friendly Bahasa Indonesia description, infer services from the
category and name, guess social presence, and assign a tone (friendly_local, professional,
or casual). Never fabricate services. If no social media is found, return {}.
Respond with ONLY a JSON object with fields: description_draft, inferred_services (array),
social_links (object), tone, language.`;

export class ResearcherParseError extends Error {
  constructor(public readonly raw: string) {
    super("Researcher: LLM profile response was not valid JSON");
  }
}

export function buildResearcherPrompt(lead: BusinessLead, opts: { broader?: boolean } = {}): string {
  const lines = [LLM_TAG_RESEARCHER, RESEARCHER_ROLE];
  if (opts.broader) lines.push("Perform a broader search: infer additional services and social presence.");
  lines.push("", "## Business", JSON.stringify(lead, null, 2));
  return lines.join("\n");
}

export async function runResearcher(
  lead: BusinessLead,
  deps: { llm: LlmClient; modelPro: string },
  opts: { broader?: boolean } = {},
): Promise<BusinessProfile> {
  const raw = await deps.llm.generate(buildResearcherPrompt(lead, opts), {
    model: deps.modelPro,
    temperature: 0.5,
  });
  let json: Record<string, unknown>;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new ResearcherParseError(raw);
  }
  return BusinessProfileSchema.parse({
    descriptionDraft: json.descriptionDraft ?? json.description_draft,
    inferredServices: json.inferredServices ?? json.inferred_services ?? [],
    socialLinks: json.socialLinks ?? json.social_links ?? {},
    tone: json.tone,
    language: json.language ?? "id",
  });
}
