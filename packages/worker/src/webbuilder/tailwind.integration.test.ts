import { describe, it, expect } from "vitest";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const execFileAsync = promisify(execFile);

// Regression guard: compileCss must resolve `@import "tailwindcss"` under plain
// `node` (the worker's actual production runtime), not just under Vitest.
// Vitest/Vite patch bare-specifier module resolution, so a scratch directory
// under the OS tmp root (no `node_modules` ancestor) resolves fine in-test but
// throws `Can't resolve 'tailwindcss'` under `node dist/index.js` in production.
// This test spawns a real `node` subprocess against the compiled source to
// catch that class of regression, which the in-process unit tests cannot.
describe("compileCss (integration, plain node subprocess)", () => {
  it("resolves tailwindcss when invoked outside the Vitest/Vite module loader", async () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const script = `
      import("${join(here, "tailwind.ts").replace(/\\/g, "/")}").then(async (mod) => {
        const css = await mod.compileCss(
          '<div class="bg-primary">x</div>',
          mod.themeCss({
            templateType: "restaurant",
            primaryColor: "#8c3b1b", secondaryColor: "#c47a2a", accentColor: "#e8a84c",
            backgroundColor: "#fdf8f0", textColor: "#2a1a10",
            fontHeading: "playfair", fontBody: "inter",
            layoutVariant: "hero-top", heroStyle: "photo-overlay",
          })
        );
        if (!css.toLowerCase().includes("#8c3b1b")) throw new Error("missing hex in output");
        process.stdout.write("OK");
      }).catch((e) => { console.error(e); process.exit(1); });
    `;
    // Vitest's worker pool injects NODE_PATH pointing into pnpm's hoisted
    // node_modules, which would silently rescue a broken tmpdir-based
    // resolution and defeat this guard. Strip it so the subprocess sees the
    // same bare environment as the worker's actual `node dist/index.js`
    // launch (verified to have no NODE_PATH set).
    const env = { ...process.env };
    delete env.NODE_PATH;
    const { stdout } = await execFileAsync(
      process.execPath,
      ["--experimental-strip-types", "-e", script],
      { cwd: here, env }
    );
    expect(stdout).toContain("OK");
  });
});
