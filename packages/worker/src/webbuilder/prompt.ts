import type { BusinessBundle, DesignToken } from "@dilaman/shared";
import { LLM_TAG_WEB_BUILDER } from "../llm/types.js";

export const WEB_BUILDER_SYSTEM = `You are a Static Site Code Generator specializing in high-performance landing pages.

Output ONE self-contained index.html document using semantic HTML5 (header, main, section, footer) and Tailwind CSS v4 utility classes.

Design system — use ONLY these SEMANTIC classes for palette + type (they are compiled against a theme):
- Colors: bg-primary, bg-secondary, bg-background, text-text, text-accent, text-primary, border-accent
- Fonts: font-heading (headings), font-body (everything else)

Rules:
- Mobile-first, responsive layout.
- Hero MUST use a <picture> element with a <source srcset> of WebP variants and an <img src="images/hero-800.webp"> with descriptive Bahasa Indonesia alt text.
- All phone numbers are clickable tel: links.
- Include a WhatsApp CTA <a> linking to https://wa.me/<number without +>.
- Include ONE <script type="application/ld+json"> with schema.org LocalBusiness structured data ("@type":"LocalBusiness") built ONLY from the provided data.
- Content in Bahasa Indonesia using the provided description and services. Never fabricate facts.
- Do NOT include a <style> block, <link>, or any external asset besides the local hero images — CSS is compiled and inlined for you.

Respond with ONLY the HTML document inside a \`\`\`html fenced code block.`;

export function buildWebBuilderPrompt(bundle: BusinessBundle, token: DesignToken): string {
  return [
    LLM_TAG_WEB_BUILDER,
    WEB_BUILDER_SYSTEM,
    "",
    "## BusinessBundle",
    JSON.stringify(bundle, null, 2),
    "",
    "## DesignToken",
    JSON.stringify(token, null, 2),
  ].join("\n");
}
