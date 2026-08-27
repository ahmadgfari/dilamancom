import { BusinessLeadSchema, type BusinessLead, type PlaceLead } from "@dilaman/shared";
import type { PlacesProvider } from "../places/types.js";
import type { LlmClient } from "../llm/types.js";
import { LLM_TAG_SCOUTER } from "../llm/types.js";

const SCOUTER_ROLE = `You are a Local Business Discovery Specialist for the Indonesian market.
Filter the candidate businesses below. Exclude any that already have an active website
(has_website = true). Prioritise businesses with rating > 3.0 and review_count > 5.
Never fabricate data. Respond with ONLY a JSON object {"keep": ["<place_id>", ...]}
listing the place_id of every business to keep.`;

export class ScouterParseError extends Error {
  constructor(public readonly raw: string) {
    super("Scouter: LLM keep-response was not valid JSON");
  }
}

export function buildScouterPrompt(leads: PlaceLead[]): string {
  return [LLM_TAG_SCOUTER, SCOUTER_ROLE, "", "## Candidates", JSON.stringify(leads, null, 2)].join("\n");
}

export async function runScouter(
  input: { locality: string; category?: string },
  deps: { places: PlacesProvider; llm: LlmClient; maxResults: number; modelFast: string },
): Promise<BusinessLead[]> {
  const candidates = await deps.places.search(input.locality, input.category);
  const raw = await deps.llm.generate(buildScouterPrompt(candidates), {
    model: deps.modelFast,
    temperature: 0.1,
  });
  let parsed: { keep?: string[] };
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new ScouterParseError(raw);
  }
  const keep = new Set<string>(parsed.keep ?? []);

  const survivors: BusinessLead[] = [];
  for (const c of candidates) {
    if (!keep.has(c.placeId)) continue;
    if (!c.phone || c.phone.length < 5) continue; // BusinessLead requires a usable phone
    const parsed = BusinessLeadSchema.safeParse({
      name: c.name,
      placeId: c.placeId,
      gmbUrl: c.gmbUrl,
      phone: c.phone,
      category: c.category,
      hasWebsite: c.hasWebsite,
      locality: c.locality,
    });
    if (parsed.success) survivors.push(parsed.data);
    if (survivors.length >= deps.maxResults) break;
  }
  return survivors;
}
