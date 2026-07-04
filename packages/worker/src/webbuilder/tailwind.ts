import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import postcss from "postcss";
import tailwindcss from "@tailwindcss/postcss";
import type { DesignToken } from "@dilaman/shared";

// `@import "tailwindcss"` is resolved by Tailwind's Node-module-resolution walk
// starting at the CSS entry file's own directory. A directory under the OS tmp
// root (e.g. /tmp) has no `node_modules` ancestor, so that import fails outside
// test runners like Vitest that patch bare-specifier resolution. Anchoring the
// scratch directory inside this package's own `node_modules/.cache` guarantees
// the walk finds `node_modules/tailwindcss` (this package's own dependency) as
// its immediate ancestor, so compilation works under plain `node` too — the
// worker's actual production runtime.
const PACKAGE_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const SCRATCH_ROOT = join(PACKAGE_ROOT, "node_modules", ".cache", "dilaman-tw");

const FONT_STACKS: Record<string, string> = {
  playfair: '"Playfair Display", serif',
  inter: '"Inter", sans-serif',
  barlow_condensed: '"Barlow Condensed", sans-serif',
};

export function themeCss(token: DesignToken): string {
  const heading = FONT_STACKS[token.fontHeading] ?? FONT_STACKS.inter;
  const body = FONT_STACKS[token.fontBody] ?? FONT_STACKS.inter;
  return [
    "@theme {",
    `  --color-primary: ${token.primaryColor};`,
    `  --color-secondary: ${token.secondaryColor};`,
    `  --color-accent: ${token.accentColor};`,
    `  --color-background: ${token.backgroundColor};`,
    `  --color-text: ${token.textColor};`,
    `  --font-heading: ${heading};`,
    `  --font-body: ${body};`,
    "}",
  ].join("\n");
}

// Compile ONLY the classes present in `html`. `source(none)` disables Tailwind's
// automatic content detection so the single explicit `@source` is the only input scanned.
export async function compileCss(html: string, themeBlock: string): Promise<string> {
  await mkdir(SCRATCH_ROOT, { recursive: true });
  const dir = await mkdtemp(join(SCRATCH_ROOT, "run-"));
  try {
    const pagePath = join(dir, "page.html");
    const entryPath = join(dir, "entry.css");
    await writeFile(pagePath, html, "utf8");
    const entry = `@import "tailwindcss" source(none);\n@source "./page.html";\n${themeBlock}\n`;
    await writeFile(entryPath, entry, "utf8");
    const result = await postcss([tailwindcss({ optimize: true })]).process(entry, { from: entryPath });
    return result.css;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export function inlineCriticalCss(html: string, css: string): string {
  const style = `<style>${css}</style>`;
  if (html.includes("</head>")) return html.replace("</head>", `${style}</head>`);
  return html.replace(/<html[^>]*>/i, (m) => `${m}<head>${style}</head>`);
}
