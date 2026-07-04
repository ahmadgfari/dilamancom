import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import postcss from "postcss";
import tailwindcss from "@tailwindcss/postcss";
import type { DesignToken } from "@dilaman/shared";

// `@import "tailwindcss"` (bare specifier) is resolved by Tailwind's
// Node-module-resolution walk starting at the CSS entry file's own directory,
// so it only works if the entry lives under a `node_modules/tailwindcss`
// ancestor. Anchoring the scratch dir at `dirname(dirname(import.meta.url))`
// used to break under the COMPILED module (dist/webbuilder/tailwind.js): two
// dirname() calls land in `dist/`, not the package root, creating a stray
// `dist/node_modules/.cache/...` (and `src/node_modules/.cache/...` under
// Vitest / plain-node runs of the .ts source) on every compile call.
//
// Fix: resolve the tailwindcss CSS entry to an ABSOLUTE path via
// `require.resolve` and `@import` that directly. An absolute-path `@import`
// needs no `node_modules` ancestor to resolve, so the scratch dir can live in
// the OS tmp root — no node_modules is ever created under this package's
// `src/` or `dist/`.
const require = createRequire(import.meta.url);
const TAILWIND_CSS_ENTRY = require.resolve("tailwindcss/index.css");
const SCRATCH_ROOT = join(tmpdir(), "dilaman-tw");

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
    const entry = `@import "${TAILWIND_CSS_ENTRY}" source(none);\n@source "./page.html";\n${themeBlock}\n`;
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
