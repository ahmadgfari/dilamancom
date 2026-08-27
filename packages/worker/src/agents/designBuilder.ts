import { DesignTokenSchema, type BusinessBundle, type DesignToken } from "@dilaman/shared";
import type { UsageLlmClient } from "../llm/types.js";
import { LLM_TAG_DESIGN_BUILDER } from "../llm/types.js";
import type { ImageSource } from "../images/types.js";
import type { Palette, PaletteExtractor } from "../images/palette.js";

export type TemplateType = "restaurant" | "automotive" | "retail" | "services" | "generic";

export class DesignBuilderParseError extends Error {
  constructor(public readonly raw: string) {
    super("Design Builder: LLM layout/hero response was not valid JSON");
  }
}

const TEMPLATE_KEYWORDS: Array<[TemplateType, RegExp]> = [
  ["restaurant", /restoran|restaurant|warung|cafe|kafe|bakso|mie|makan|kuliner|resto/i],
  ["automotive", /bengkel|cuci motor|sparepart|otomotif|automotive|motor|mobil|ban/i],
  ["retail", /toko|butik|fashion|retail|roti|baju|shop|store/i],
  ["services", /laundry|salon|klinik|jasa|service|services|spa|cuci/i],
];

export function pickTemplate(category: string): TemplateType {
  for (const [type, re] of TEMPLATE_KEYWORDS) if (re.test(category)) return type;
  return "generic";
}

export function fontsFor(t: TemplateType): { fontHeading: string; fontBody: string } {
  switch (t) {
    case "automotive": return { fontHeading: "barlow_condensed", fontBody: "inter" };
    case "restaurant": return { fontHeading: "playfair", fontBody: "inter" };
    default: return { fontHeading: "inter", fontBody: "inter" }; // retail, services, generic
  }
}

// Per-template defaults (used when there is no photo). All text/background pairs are >= 4.5:1.
export const DEFAULT_PALETTES: Record<TemplateType, Palette> = {
  restaurant: { primary: "#8c3b1b", secondary: "#c47a2a", accent: "#e8a84c", background: "#fdf8f0", text: "#2a1a10" },
  automotive: { primary: "#1a1a2e", secondary: "#e94560", accent: "#f5a623", background: "#0f3460", text: "#eaeaea" },
  retail: { primary: "#3a2e4d", secondary: "#7a5c99", accent: "#d4a5e8", background: "#faf7fc", text: "#241a2e" },
  services: { primary: "#12507b", secondary: "#3d8bb5", accent: "#7bc4e0", background: "#f5fafd", text: "#0d2a3d" },
  generic: { primary: "#2a4d69", secondary: "#4b86b4", accent: "#adcbe3", background: "#f7f9fb", text: "#1a1a1a" },
};

const LAYOUTS: Record<TemplateType, string> = {
  restaurant: "hero-top", automotive: "dark-industrial", retail: "product-grid",
  services: "trust-first", generic: "clean-minimal",
};
const HEROES: Record<TemplateType, string> = {
  restaurant: "photo-overlay", automotive: "full-bleed-photo", retail: "lifestyle-photo",
  services: "rating-badge", generic: "solid-band",
};

const ROLE = `You are a Visual Identity Designer specializing in Indonesian MSME landing pages.
The template type, color palette and fonts are already decided by deterministic code.
Choose ONLY the subjective presentation: a layout_variant and a hero_style that suit the template.
Respond with ONLY a JSON object {"layoutVariant": "<string>", "heroStyle": "<string>"}. Never fabricate business facts.`;

export function buildDesignBuilderPrompt(bundle: BusinessBundle, template: TemplateType): string {
  return [
    LLM_TAG_DESIGN_BUILDER, ROLE, "",
    `## Template type\n${template}`,
    `## Business\n${JSON.stringify({ name: bundle.lead.name, category: bundle.lead.category, tone: bundle.profile.tone }, null, 2)}`,
  ].join("\n");
}

export async function runDesignBuilder(
  bundle: BusinessBundle,
  deps: { llm: UsageLlmClient; imageSource: ImageSource; paletteExtractor: PaletteExtractor; modelPro: string },
): Promise<{ token: DesignToken; tokens: number }> {
  const template = pickTemplate(bundle.lead.category);
  const fonts = fontsFor(template);

  let palette: Palette = DEFAULT_PALETTES[template];
  const photoRef = bundle.scraped.photoRef;
  if (photoRef) {
    try {
      const bytes = await deps.imageSource.fetch(photoRef);
      palette = await deps.paletteExtractor.extract(bytes);
    } catch (err) {
      console.warn(`[designBuilder] palette extraction failed for ${bundle.slug}, using ${template} default:`, err);
    }
  }

  const { text, totalTokens } = await deps.llm.generateWithUsage(
    buildDesignBuilderPrompt(bundle, template),
    { model: deps.modelPro, temperature: 0.4 },
  );
  let pick: { layoutVariant?: string; heroStyle?: string };
  try {
    pick = JSON.parse(text);
  } catch {
    throw new DesignBuilderParseError(text);
  }

  const token = DesignTokenSchema.parse({
    templateType: template,
    primaryColor: palette.primary,
    secondaryColor: palette.secondary,
    accentColor: palette.accent,
    backgroundColor: palette.background,
    textColor: palette.text,
    fontHeading: fonts.fontHeading,
    fontBody: fonts.fontBody,
    layoutVariant: pick.layoutVariant || LAYOUTS[template],
    heroStyle: pick.heroStyle || HEROES[template],
  });
  return { token, tokens: totalTokens };
}
