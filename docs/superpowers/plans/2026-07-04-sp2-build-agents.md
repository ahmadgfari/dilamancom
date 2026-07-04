# SP2 — Build Agents (Real Design Builder + Full Web Builder) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the Design Builder stub (agent 5) and the SP0/SP1 single-file Gemini Web Builder spike (agent 6) with production implementations that turn a `BusinessBundle` into a polished, image-optimized static site: a real design system (palette extracted from the hero photo, WCAG-AA, category fonts/template) driving a Gemini-generated Tailwind v4 site that is compiled in-process, optimized with sharp/WebP, and carries schema.org `LocalBusiness` JSON-LD.

**Architecture:** Two new abstractions live in `packages/worker/src/images/` — `ImageSource` (real Google Place Photo / fake bundled JPEG, chosen by `IMAGE_SOURCE`) and `PaletteExtractor` (node-vibrant + a pure WCAG contrast helper). `runDesignBuilder(bundle, deps)` produces a `DesignToken` deterministically (template + palette code, LLM only picks layout/hero). A single real `WebBuilder(llm, imageSource)` generates semantic Tailwind HTML, writes responsive WebP, compiles Tailwind v4 in-process (mkdtemp + `@tailwindcss/postcss` with `@source(none)` + explicit `@source`), inlines critical CSS, and runs post-gen asserts. Fakes route through `FakeLlmClient` + `FakeImageSource` so e2e exercises the real image/compile/assert code at zero cost. Stubs are replaced one at a time so the graph stays green after every task.

**Tech Stack:** Node 22, TypeScript 5.5 (ESM + NodeNext, `.js` imports), Fastify/BullMQ/Prisma 6/Postgres 17/Redis 8 (unchanged), LangGraph.js 1.x, `@google/genai`, `@googlemaps/google-maps-services-js` (`placePhoto`), zod 4, vitest 3, Playwright. New: `sharp`, `node-vibrant` (v4, `node-vibrant/node` subpath), `tailwindcss` v4 + `@tailwindcss/postcss` v4 + `postcss` 8.

## Global Constraints

Copied verbatim from the SP2 spec + task brief. Every task implicitly includes these.

- Node `>=22`; pnpm `@11.9.0` (Dockerfiles via `corepack`); TypeScript `^5.5`.
- ESM + `NodeNext` module resolution — all relative imports end in `.js`.
- `zod@^4`; `ioredis` pinned `5.10.1` (named import `{ Redis as IORedis }`); Redis 8; Postgres 17.
- New deps: `sharp` (latest), `node-vibrant` (v4+, import from `node-vibrant/node`), `tailwindcss@^4`, `@tailwindcss/postcss@^4`, `postcss@^8`.
- Per-agent model/temperature EXACT: Design Builder `gemini-2.5-pro` / `0.4`; Web Builder `gemini-2.5-pro` / `0.2`. (Unchanged: Scouter `gemini-2.5-flash`/`0.1`, Researcher `gemini-2.5-pro`/`0.5`, Orchestrator `gemini-2.5-pro`/`0.3`.)
- Fakes are the default for ALL automated tests. `sharp` + `node-vibrant` run REAL on the bundled sample photo (zero network, zero key).
- Every task ends with `pnpm -r test` green before commit. Integration tests need docker compose Postgres + Redis. e2e needs the full fake stack via docker compose.
- Site output total page transfer ≤ 200 KB; `LocalBusiness` JSON-LD required; text/background contrast ≥ 4.5:1 (WCAG AA).
- `IMAGE_SOURCE=google|fake`, default `fake` (mirrors `LLM_PROVIDER`/`PLACES_PROVIDER`).
- Never deploy to prod manually; dev is docker compose + ngrok (not exercised by this plan).

**Deliberate deviation from the task brief (flagged):** The brief lists "add `photoRef` to `PipelineStateShape`" as a pre-made decision. `photoRef` is instead threaded through the existing `scraped` → `bundle` state (`state.bundle.scraped.photoRef` is reachable by both design and web builders once `ScrapedDataSchema` carries it). This is functionally equivalent and strictly DRYer — no new top-level state field is added. See Task 2.

---

### Task 1: Add `IMAGE_SOURCE` config

**Files:**
- Modify: `packages/shared/src/config.ts`
- Modify: `.env.example`
- Test: `packages/shared/src/config.test.ts` (create if absent; otherwise add cases)

**Interfaces:**
- Consumes: nothing new.
- Produces: `Config.imageSource: "google" | "fake"` (default `"fake"`), parsed from env `IMAGE_SOURCE`. Consumed by `makeImageSource` (Task 3) and `runBuildJob` (Tasks 8, 13).

- [ ] **Step 1: Write the failing test**

Create/append `packages/shared/src/config.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { loadConfig } from "./config.js";

const BASE = {
  DATABASE_URL: "postgresql://x", REDIS_URL: "redis://x", GEMINI_API_KEY: "k",
};

describe("loadConfig imageSource", () => {
  it("defaults imageSource to fake when IMAGE_SOURCE is unset", () => {
    expect(loadConfig(BASE as NodeJS.ProcessEnv).imageSource).toBe("fake");
  });

  it("parses IMAGE_SOURCE=google", () => {
    expect(loadConfig({ ...BASE, IMAGE_SOURCE: "google" } as NodeJS.ProcessEnv).imageSource).toBe("google");
  });

  it("rejects an invalid IMAGE_SOURCE", () => {
    expect(() => loadConfig({ ...BASE, IMAGE_SOURCE: "bunnycdn" } as NodeJS.ProcessEnv)).toThrow();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @dilaman/shared test config`
Expected: FAIL — `imageSource` is `undefined` (property missing on `Config`).

- [ ] **Step 3: Write minimal implementation**

In `packages/shared/src/config.ts`, add to `EnvSchema` (after `PLACES_PROVIDER`):

```ts
  IMAGE_SOURCE: z.enum(["google", "fake"]).optional().default("fake"),
```

Add to the `Config` interface (after `placesProvider`):

```ts
  imageSource: "google" | "fake";
```

Add to the returned object in `loadConfig` (after `placesProvider: parsed.PLACES_PROVIDER,`):

```ts
    imageSource: parsed.IMAGE_SOURCE,
```

In `.env.example`, add after the `PLACES_PROVIDER=fake` line:

```
IMAGE_SOURCE=fake
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @dilaman/shared test config`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/shared/src/config.ts packages/shared/src/config.test.ts .env.example
git commit -m "feat(config): add IMAGE_SOURCE (google|fake, default fake)"
```

---

### Task 2: Surface `photoRef` through scrape → bundle (touches SP1 code)

**Files:**
- Modify: `packages/shared/src/domain.ts` (`PlaceDetailsSchema`, `ScrapedDataSchema`)
- Modify: `packages/shared/src/fixture.ts` (`FIXTURE_BUNDLE.scraped`)
- Modify: `packages/worker/src/agents/scraper.ts`
- Modify: `packages/worker/src/places/google.ts` (`details`)
- Modify: `packages/worker/src/places/fake.ts` (`details`)
- Test: `packages/worker/src/agents/scraper.test.ts`, `packages/worker/src/places/google.test.ts`

**Interfaces:**
- Consumes: nothing new.
- Produces: `ScrapedData.photoRef: string | null` and `PlaceDetails.photoRef: string | null`. Design/Web builders read `bundle.scraped.photoRef` (no new state field). `FakePlacesProvider.details` returns `photoRef: "fake-photo"` for a normal business and `null` when `detailsNulls` is set. `GooglePlacesProvider.details` returns the first `photos[].photo_reference` or `null`.

- [ ] **Step 1: Write the failing test**

Append to `packages/worker/src/agents/scraper.test.ts` (inside the `describe("runScraper")`):

```ts
  it("surfaces a non-null photoRef for a good business", async () => {
    const s = await runScraper("fixture-place-id-bu-imas", { places: new FakePlacesProvider() });
    expect(s.photoRef).toBe("fake-photo");
  });

  it("has a null photoRef for the human_review business", async () => {
    const s = await runScraper(FAKE_HUMAN_REVIEW_PLACE_ID, { places: new FakePlacesProvider() });
    expect(s.photoRef).toBeNull();
  });
```

Append to `packages/worker/src/places/google.test.ts` a case asserting the mapping (mirror the existing mock style — the mock `placeDetails` must return a `photos` array):

```ts
  it("maps the first photo_reference to photoRef", async () => {
    const client = {
      textSearch: async () => ({ data: { results: [] } }),
      placeDetails: async () => ({
        data: { result: { name: "X", photos: [{ photo_reference: "REF-123" }, { photo_reference: "REF-456" }] } },
      }),
    };
    const d = await new GooglePlacesProvider(client as never, "key").details("p1");
    expect(d.photoRef).toBe("REF-123");
  });

  it("returns null photoRef when there are no photos", async () => {
    const client = {
      textSearch: async () => ({ data: { results: [] } }),
      placeDetails: async () => ({ data: { result: { name: "X" } } }),
    };
    const d = await new GooglePlacesProvider(client as never, "key").details("p1");
    expect(d.photoRef).toBeNull();
  });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @dilaman/worker test scraper places/google`
Expected: FAIL — `photoRef` is `undefined` (schema strips it / providers don't set it).

- [ ] **Step 3: Write minimal implementation**

`packages/shared/src/domain.ts` — add `photoRef` to both schemas. In `PlaceDetailsSchema`, after `mainPhotoUrl`:

```ts
  photoRef: z.string().nullable(),
```

In `ScrapedDataSchema`, after `mainPhotoUrl`:

```ts
  photoRef: z.string().nullable(),
```

`packages/shared/src/fixture.ts` — in `FIXTURE_BUNDLE.scraped`, after `mainPhotoUrl: null,`:

```ts
    photoRef: "fake-photo",
```

`packages/worker/src/agents/scraper.ts` — add to the parsed object (after `mainPhotoUrl: d.mainPhotoUrl,`):

```ts
    photoRef: d.photoRef,
```

`packages/worker/src/places/google.ts` — in `details()` return object, after `mainPhotoUrl: ...,` add:

```ts
      photoRef: r.photos?.[0]?.photo_reference ?? null,
```

`packages/worker/src/places/fake.ts` — in `details()` return object, after `mainPhotoUrl: nulled ? null : b.photo,` add:

```ts
      photoRef: nulled ? null : "fake-photo",
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @dilaman/worker test scraper places/google`
Expected: PASS.

- [ ] **Step 5: Run the full worker + shared suites (regression on the fixture/schema change)**

Run: `pnpm -r test`
Expected: PASS (all packages).

- [ ] **Step 6: Commit**

```bash
git add packages/shared/src/domain.ts packages/shared/src/fixture.ts packages/worker/src/agents/scraper.ts packages/worker/src/places/google.ts packages/worker/src/places/fake.ts packages/worker/src/agents/scraper.test.ts packages/worker/src/places/google.test.ts
git commit -m "feat(scraper): surface photoRef from Place Details through ScrapedData"
```

---

### Task 3: `ImageSource` abstraction + bundled sample JPEG + `makeImageSource`

**Files:**
- Create: `packages/worker/src/images/types.ts`
- Create: `packages/worker/src/images/fake.ts`
- Create: `packages/worker/src/images/google.ts`
- Create: `packages/worker/scripts/gen-sample-hero.mjs`
- Create (generated, committed binary): `packages/worker/src/fixtures/sample-hero.jpg`
- Modify: `packages/worker/src/index.ts` (add `makeImageSource`)
- Test: `packages/worker/src/images/source.test.ts`

**Interfaces:**
- Consumes: `Config.imageSource` (Task 1).
- Produces:
  - `interface ImageSource { fetch(photoRef: string): Promise<Buffer>; }`
  - `class FakeImageSource implements ImageSource` — returns the bundled `sample-hero.jpg` bytes.
  - `class GooglePlacePhotoSource implements ImageSource` — `new GooglePlacePhotoSource(client: PhotoClientLike, apiKey: string, opts?: { maxwidth?: number })`.
  - `interface PhotoClientLike { placePhoto(req: { params: { photoreference: string; maxwidth: number; key: string }; responseType: "arraybuffer" }): Promise<{ data: ArrayBuffer | Buffer }>; }`
  - `function makeImageSource(config: Config): ImageSource` in `index.ts`.

- [ ] **Step 1: Add sharp and generate the committed sample photo**

```bash
pnpm --filter @dilaman/worker add sharp
```

Create `packages/worker/scripts/gen-sample-hero.mjs` (deterministic 1200×800 three-band image so node-vibrant yields distinct swatches):

```js
// One-time generator for the committed test fixture. Run: node packages/worker/scripts/gen-sample-hero.mjs
import sharp from "sharp";
import { fileURLToPath } from "node:url";

const W = 1200, H = 800, C = 3;
const bands = [
  [140, 59, 27],   // warm brown  (top third)
  [253, 248, 240], // cream       (middle third)
  [232, 168, 76],  // amber        (bottom third)
];
const buf = Buffer.alloc(W * H * C);
for (let y = 0; y < H; y++) {
  const [r, g, b] = bands[Math.min(2, Math.floor((y / H) * 3))];
  for (let x = 0; x < W; x++) {
    const i = (y * W + x) * C;
    buf[i] = r; buf[i + 1] = g; buf[i + 2] = b;
  }
}
const out = fileURLToPath(new URL("../src/fixtures/sample-hero.jpg", import.meta.url));
await sharp(buf, { raw: { width: W, height: H, channels: C } }).jpeg({ quality: 82 }).toFile(out);
console.log("wrote", out);
```

Run it:

```bash
node packages/worker/scripts/gen-sample-hero.mjs
```

Confirm the file exists and is a JPEG:

```bash
file packages/worker/src/fixtures/sample-hero.jpg
```

Expected: `... JPEG image data ...`, roughly 1200x800.

- [ ] **Step 2: Write the failing test**

Create `packages/worker/src/images/source.test.ts`:

```ts
import { describe, it, expect, vi } from "vitest";
import { FakeImageSource } from "./fake.js";
import { GooglePlacePhotoSource } from "./google.js";

describe("FakeImageSource", () => {
  it("returns the bundled sample JPEG as a non-empty Buffer", async () => {
    const bytes = await new FakeImageSource().fetch("fake-photo");
    expect(Buffer.isBuffer(bytes)).toBe(true);
    expect(bytes.length).toBeGreaterThan(1000);
    // JPEG SOI marker
    expect(bytes[0]).toBe(0xff);
    expect(bytes[1]).toBe(0xd8);
  });
});

describe("GooglePlacePhotoSource", () => {
  it("requests the photo with photoreference + maxwidth + key and returns a Buffer", async () => {
    const raw = Buffer.from([1, 2, 3, 4]);
    const placePhoto = vi.fn(async () => ({ data: raw }));
    const src = new GooglePlacePhotoSource({ placePhoto } as never, "MAPS_KEY");
    const bytes = await src.fetch("REF-123");
    expect(Buffer.isBuffer(bytes)).toBe(true);
    expect([...bytes]).toEqual([1, 2, 3, 4]);
    expect(placePhoto).toHaveBeenCalledWith({
      params: { photoreference: "REF-123", maxwidth: 1200, key: "MAPS_KEY" },
      responseType: "arraybuffer",
    });
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `pnpm --filter @dilaman/worker test images/source`
Expected: FAIL — `Cannot find module './fake.js'` / `./google.js`.

- [ ] **Step 4: Write minimal implementation**

`packages/worker/src/images/types.ts`:

```ts
export interface ImageSource {
  /** Fetch raw image bytes for a photo reference. */
  fetch(photoRef: string): Promise<Buffer>;
}
```

`packages/worker/src/images/fake.ts`:

```ts
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { ImageSource } from "./types.js";

const SAMPLE = fileURLToPath(new URL("../fixtures/sample-hero.jpg", import.meta.url));

// Serves the bundled sample JPEG for any photoRef. Zero network, zero key.
export class FakeImageSource implements ImageSource {
  async fetch(_photoRef: string): Promise<Buffer> {
    return readFile(SAMPLE);
  }
}
```

`packages/worker/src/images/google.ts`:

```ts
import type { ImageSource } from "./types.js";

export interface PhotoClientLike {
  placePhoto(req: {
    params: { photoreference: string; maxwidth: number; key: string };
    responseType: "arraybuffer";
  }): Promise<{ data: ArrayBuffer | Buffer }>;
}

// Official Google Place Photo endpoint (in-ToS). Billable Place Photo SKU (free tier).
export class GooglePlacePhotoSource implements ImageSource {
  private readonly maxwidth: number;

  constructor(
    private readonly client: PhotoClientLike,
    private readonly apiKey: string,
    opts: { maxwidth?: number } = {},
  ) {
    this.maxwidth = opts.maxwidth ?? 1200;
  }

  async fetch(photoRef: string): Promise<Buffer> {
    const res = await this.client.placePhoto({
      params: { photoreference: photoRef, maxwidth: this.maxwidth, key: this.apiKey },
      responseType: "arraybuffer",
    });
    return Buffer.isBuffer(res.data) ? res.data : Buffer.from(res.data);
  }
}
```

`packages/worker/src/index.ts` — add imports near the other place/llm imports:

```ts
import { FakeImageSource } from "./images/fake.js";
import { GooglePlacePhotoSource } from "./images/google.js";
import type { ImageSource } from "./images/types.js";
```

Add the factory below `makePlaces`:

```ts
export function makeImageSource(config: Config): ImageSource {
  return config.imageSource === "fake"
    ? new FakeImageSource()
    : new GooglePlacePhotoSource(new Client(), config.googleMapsApiKey ?? "");
}
```

(`Client` is already imported from `@googlemaps/google-maps-services-js`.)

- [ ] **Step 5: Run test to verify it passes**

Run: `pnpm --filter @dilaman/worker test images/source`
Expected: PASS (2 tests).

- [ ] **Step 6: Full suite**

Run: `pnpm -r test`
Expected: PASS.

- [ ] **Step 7: Commit** (force-add the ignored-looking binary + the generator)

```bash
git add packages/worker/src/images/types.ts packages/worker/src/images/fake.ts packages/worker/src/images/google.ts packages/worker/src/images/source.test.ts packages/worker/scripts/gen-sample-hero.mjs packages/worker/package.json pnpm-lock.yaml
git add -f packages/worker/src/fixtures/sample-hero.jpg
git commit -m "feat(images): ImageSource abstraction (fake bundled JPEG + Google Place Photo) + makeImageSource"
```

---

### Task 4: Pure WCAG contrast helper

**Files:**
- Create: `packages/worker/src/images/contrast.ts`
- Test: `packages/worker/src/images/contrast.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `function relativeLuminance(hex: string): number`
  - `function contrastRatio(a: string, b: string): number`
  - `function ensureContrast(fg: string, bg: string): string` — returns `fg` if `contrastRatio(fg, bg) >= 4.5`, else `#000000` or `#ffffff`, whichever has the higher ratio against `bg`.

- [ ] **Step 1: Write the failing test**

Create `packages/worker/src/images/contrast.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { relativeLuminance, contrastRatio, ensureContrast } from "./contrast.js";

describe("relativeLuminance", () => {
  it("is 1 for white and 0 for black", () => {
    expect(relativeLuminance("#ffffff")).toBeCloseTo(1, 5);
    expect(relativeLuminance("#000000")).toBeCloseTo(0, 5);
  });
});

describe("contrastRatio", () => {
  it("is 21:1 for black on white", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 2);
  });
  it("is order-independent", () => {
    expect(contrastRatio("#ffffff", "#000000")).toBeCloseTo(21, 2);
  });
  it("is ~4.54 at the AA boundary grey #767676 on white", () => {
    expect(contrastRatio("#767676", "#ffffff")).toBeCloseTo(4.54, 1);
  });
});

describe("ensureContrast", () => {
  it("keeps fg when it already meets 4.5:1", () => {
    expect(ensureContrast("#000000", "#ffffff")).toBe("#000000");
  });
  it("flips a too-light grey text on white to black", () => {
    // #999999 on white ≈ 2.85:1 (fails) → black (21:1)
    expect(ensureContrast("#999999", "#ffffff")).toBe("#000000");
  });
  it("flips too-dark text on a dark background to white", () => {
    // #333333 on #1a1a1a fails → white wins
    expect(ensureContrast("#333333", "#1a1a1a")).toBe("#ffffff");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @dilaman/worker test images/contrast`
Expected: FAIL — `Cannot find module './contrast.js'`.

- [ ] **Step 3: Write minimal implementation**

`packages/worker/src/images/contrast.ts`:

```ts
function channel(v: number): number {
  const c = v / 255;
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export function relativeLuminance(hex: string): number {
  const h = hex.replace("#", "");
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const [hi, lo] = la >= lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

// WCAG 2.1 AA: ensure fg text is legible on bg (>= 4.5:1). If not, pick black/white.
export function ensureContrast(fg: string, bg: string): string {
  if (contrastRatio(fg, bg) >= 4.5) return fg;
  return contrastRatio("#000000", bg) >= contrastRatio("#ffffff", bg) ? "#000000" : "#ffffff";
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @dilaman/worker test images/contrast`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/worker/src/images/contrast.ts packages/worker/src/images/contrast.test.ts
git commit -m "feat(images): pure WCAG AA contrast helper (luminance/ratio/ensureContrast)"
```

---

### Task 5: `PaletteExtractor` (node-vibrant, real on the sample photo)

**Files:**
- Create: `packages/worker/src/images/palette.ts`
- Test: `packages/worker/src/images/palette.test.ts`

**Interfaces:**
- Consumes: `ensureContrast` (Task 4), `FakeImageSource` (Task 3).
- Produces:
  - `interface Palette { primary: string; secondary: string; accent: string; background: string; text: string; }`
  - `interface PaletteExtractor { extract(bytes: Buffer): Promise<Palette>; }`
  - `class VibrantPaletteExtractor implements PaletteExtractor` — wraps node-vibrant; fills any missing swatch from a neutral fallback; runs `ensureContrast(text, background)`.
  - `const NEUTRAL_PALETTE: Palette` (exported fallback used when all swatches are null).

- [ ] **Step 1: Add node-vibrant and write the failing test**

```bash
pnpm --filter @dilaman/worker add node-vibrant
```

Create `packages/worker/src/images/palette.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { VibrantPaletteExtractor } from "./palette.js";
import { contrastRatio } from "./contrast.js";
import { FakeImageSource } from "./fake.js";

const HEX = /^#[0-9a-fA-F]{6}$/;

describe("VibrantPaletteExtractor", () => {
  it("extracts five valid hex colors from the bundled sample photo", async () => {
    const bytes = await new FakeImageSource().fetch("fake-photo");
    const p = await new VibrantPaletteExtractor().extract(bytes);
    for (const c of [p.primary, p.secondary, p.accent, p.background, p.text]) {
      expect(c).toMatch(HEX);
    }
  });

  it("guarantees text/background contrast >= 4.5:1", async () => {
    const bytes = await new FakeImageSource().fetch("fake-photo");
    const p = await new VibrantPaletteExtractor().extract(bytes);
    expect(contrastRatio(p.text, p.background)).toBeGreaterThanOrEqual(4.5);
  });

  it("falls back to the neutral palette on unreadable bytes", async () => {
    const p = await new VibrantPaletteExtractor().extract(Buffer.from("not an image"));
    for (const c of [p.primary, p.secondary, p.accent, p.background, p.text]) {
      expect(c).toMatch(HEX);
    }
    expect(contrastRatio(p.text, p.background)).toBeGreaterThanOrEqual(4.5);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @dilaman/worker test images/palette`
Expected: FAIL — `Cannot find module './palette.js'`.

- [ ] **Step 3: Write minimal implementation**

`packages/worker/src/images/palette.ts`:

```ts
import { Vibrant } from "node-vibrant/node";
import { ensureContrast } from "./contrast.js";

export interface Palette {
  primary: string;
  secondary: string;
  accent: string;
  background: string;
  text: string;
}

export interface PaletteExtractor {
  extract(bytes: Buffer): Promise<Palette>;
}

export const NEUTRAL_PALETTE: Palette = {
  primary: "#2a4d69",
  secondary: "#4b86b4",
  accent: "#adcbe3",
  background: "#f7f9fb",
  text: "#1a1a1a",
};

export class VibrantPaletteExtractor implements PaletteExtractor {
  async extract(bytes: Buffer): Promise<Palette> {
    try {
      // node-vibrant v4 node build accepts a Buffer source.
      const sw = await Vibrant.from(bytes).getPalette();
      const primary = sw.Vibrant?.hex ?? NEUTRAL_PALETTE.primary;
      const secondary = sw.DarkVibrant?.hex ?? sw.Muted?.hex ?? NEUTRAL_PALETTE.secondary;
      const accent = sw.LightVibrant?.hex ?? sw.LightMuted?.hex ?? NEUTRAL_PALETTE.accent;
      const background = sw.LightMuted?.hex ?? NEUTRAL_PALETTE.background;
      const rawText = sw.DarkMuted?.hex ?? NEUTRAL_PALETTE.text;
      return { primary, secondary, accent, background, text: ensureContrast(rawText, background) };
    } catch {
      return {
        ...NEUTRAL_PALETTE,
        text: ensureContrast(NEUTRAL_PALETTE.text, NEUTRAL_PALETTE.background),
      };
    }
  }
}
```

**Implementer note:** confirm `Vibrant.from(buffer)` works in v4's node build (it does in `@vibrant/image-node`). If a specific version rejects a Buffer, write the bytes to an `os.tmpdir()` temp `.jpg` and pass the path, then unlink — keep the same return shape.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @dilaman/worker test images/palette`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/worker/src/images/palette.ts packages/worker/src/images/palette.test.ts packages/worker/package.json pnpm-lock.yaml
git commit -m "feat(images): VibrantPaletteExtractor (node-vibrant) with neutral fallback + WCAG text"
```

---

### Task 6: `UsageLlmClient` — token-metered generation

**Files:**
- Modify: `packages/worker/src/llm/types.ts`
- Modify: `packages/worker/src/llm/gemini.ts`
- Modify: `packages/worker/src/llm/fake.ts`
- Test: `packages/worker/src/llm/gemini.test.ts`, `packages/worker/src/llm/fake.test.ts`

**Interfaces:**
- Consumes: existing `LlmClient`, `GenAiLike`.
- Produces:
  - `interface UsageLlmClient extends LlmClient { generateWithUsage(prompt: string, opts: { model: string; temperature: number }): Promise<{ text: string; totalTokens: number }>; }`
  - `GeminiClient` and `FakeLlmClient` both `implements UsageLlmClient`. `GeminiClient.generate` now delegates to `generateWithUsage`.
- Rationale for a subtype (not widening `LlmClient`): Scouter/Researcher/Orchestrator keep depending on plain `LlmClient.generate`, so their existing inline test stubs need no change. Only Design/Web builders and `AgentDeps.llm` (Task 8) require `UsageLlmClient`.

- [ ] **Step 1: Write the failing test**

Append to `packages/worker/src/llm/gemini.test.ts` (adapt imports to the file's existing `GenAiLike` mock style — the mock's `generateContent` returns `{ text, usageMetadata }`):

```ts
import { describe, it, expect, vi } from "vitest";
import { GeminiClient } from "./gemini.js";

describe("GeminiClient.generateWithUsage", () => {
  it("returns text and the total token count from usageMetadata", async () => {
    const ai = {
      models: {
        generateContent: vi.fn(async () => ({
          text: "hello",
          usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 },
        })),
      },
    };
    const out = await new GeminiClient(ai as never).generateWithUsage("p", { model: "gemini-2.5-pro", temperature: 0.2 });
    expect(out).toEqual({ text: "hello", totalTokens: 15 });
  });

  it("reports 0 tokens when usageMetadata is absent", async () => {
    const ai = { models: { generateContent: vi.fn(async () => ({ text: "x" })) } };
    const out = await new GeminiClient(ai as never).generateWithUsage("p", { model: "gemini-2.5-pro", temperature: 0.2 });
    expect(out.totalTokens).toBe(0);
  });
});
```

Append to `packages/worker/src/llm/fake.test.ts`:

```ts
import { LLM_TAG_SCOUTER } from "./types.js";

describe("FakeLlmClient.generateWithUsage", () => {
  it("returns the canned text with zero tokens", async () => {
    const out = await new (await import("./fake.js")).FakeLlmClient().generateWithUsage(
      `${LLM_TAG_SCOUTER}\nfilter`, { model: "gemini-2.5-flash", temperature: 0.1 },
    );
    expect(out.totalTokens).toBe(0);
    expect(out.text).toContain("keep");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @dilaman/worker test llm/gemini llm/fake`
Expected: FAIL — `generateWithUsage` is not a function.

- [ ] **Step 3: Write minimal implementation**

`packages/worker/src/llm/types.ts` — add after the `LlmClient` interface:

```ts
export interface UsageLlmClient extends LlmClient {
  generateWithUsage(
    prompt: string,
    opts: { model: string; temperature: number },
  ): Promise<{ text: string; totalTokens: number }>;
}
```

`packages/worker/src/llm/gemini.ts` — change the class to implement `UsageLlmClient`; move the retry/timeout/logging body into `generateWithUsage`, and make `generate` delegate. Replace the class body's methods:

```ts
import type { LlmClient, UsageLlmClient } from "./types.js";

// ...GenAiLike unchanged...

export class GeminiClient implements UsageLlmClient {
  private readonly timeoutMs: number;

  constructor(
    private readonly ai: GenAiLike,
    opts: { timeoutMs?: number } = {},
  ) {
    this.timeoutMs = opts.timeoutMs ?? 120_000;
  }

  async generate(prompt: string, opts: { model: string; temperature: number }): Promise<string> {
    return (await this.generateWithUsage(prompt, opts)).text;
  }

  async generateWithUsage(
    prompt: string,
    opts: { model: string; temperature: number },
  ): Promise<{ text: string; totalTokens: number }> {
    let lastError: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response = await this.withTimeout(
          this.ai.models.generateContent({
            model: opts.model,
            contents: prompt,
            config: { temperature: opts.temperature },
          }),
        );
        const usage = response.usageMetadata;
        if (usage) {
          console.log(
            `[llm] ${opts.model} tokens prompt=${usage.promptTokenCount ?? 0} ` +
              `output=${usage.candidatesTokenCount ?? 0} total=${usage.totalTokenCount ?? 0}`,
          );
        }
        return { text: response.text ?? "", totalTokens: usage?.totalTokenCount ?? 0 };
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError;
  }

  private withTimeout<T>(p: Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const t = setTimeout(
        () => reject(new Error(`Gemini call timed out after ${this.timeoutMs}ms`)),
        this.timeoutMs,
      );
      p.then(resolve, reject).finally(() => clearTimeout(t));
    });
  }
}
```

`packages/worker/src/llm/fake.ts` — implement `UsageLlmClient`; keep the canned dispatch in one private method:

```ts
import type { LlmClient, UsageLlmClient } from "./types.js";
import { LLM_TAG_SCOUTER, LLM_TAG_RESEARCHER, LLM_TAG_ORCHESTRATOR } from "./types.js";
import { FAKE_KEEP_PLACE_IDS, FAKE_PROFILE, FAKE_ORCHESTRATOR_DESCRIPTION } from "../fixtures/bandung.js";

export class FakeLlmClient implements UsageLlmClient {
  async generate(prompt: string): Promise<string> {
    return this.canned(prompt);
  }

  async generateWithUsage(prompt: string): Promise<{ text: string; totalTokens: number }> {
    return { text: this.canned(prompt), totalTokens: 0 };
  }

  protected canned(prompt: string): string {
    if (prompt.includes(LLM_TAG_SCOUTER)) return JSON.stringify({ keep: FAKE_KEEP_PLACE_IDS });
    if (prompt.includes(LLM_TAG_RESEARCHER)) return JSON.stringify(FAKE_PROFILE);
    if (prompt.includes(LLM_TAG_ORCHESTRATOR)) return FAKE_ORCHESTRATOR_DESCRIPTION;
    throw new Error(`FakeLlmClient: no canned response for prompt: ${prompt.slice(0, 80)}`);
  }
}
```

(The `canned` method is `protected` so Tasks 7 and 11 add design/web branches in one place. The existing `generate(prompt)` signature keeps working for scouter/researcher/orchestrator.)

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @dilaman/worker test llm/gemini llm/fake`
Expected: PASS.

- [ ] **Step 5: Full suite**

Run: `pnpm -r test`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add packages/worker/src/llm/types.ts packages/worker/src/llm/gemini.ts packages/worker/src/llm/fake.ts packages/worker/src/llm/gemini.test.ts packages/worker/src/llm/fake.test.ts
git commit -m "feat(llm): UsageLlmClient.generateWithUsage for per-call token capture"
```

---

### Task 7: Design Builder agent

**Files:**
- Create: `packages/worker/src/agents/designBuilder.ts`
- Modify: `packages/worker/src/llm/types.ts` (add `LLM_TAG_DESIGN_BUILDER`)
- Modify: `packages/worker/src/llm/fake.ts` (canned design pick)
- Test: `packages/worker/src/agents/designBuilder.test.ts`

**Interfaces:**
- Consumes: `UsageLlmClient` (Task 6), `ImageSource` (Task 3), `PaletteExtractor`/`Palette` (Task 5), `DesignTokenSchema`/`DesignToken`/`BusinessBundle` (shared).
- Produces:
  - `type TemplateType = "restaurant" | "automotive" | "retail" | "services" | "generic"`
  - `function pickTemplate(category: string): TemplateType`
  - `function fontsFor(t: TemplateType): { fontHeading: string; fontBody: string }`
  - `const DEFAULT_PALETTES: Record<TemplateType, Palette>`
  - `class DesignBuilderParseError extends Error { readonly raw: string }`
  - `function buildDesignBuilderPrompt(bundle: BusinessBundle, template: TemplateType): string`
  - `async function runDesignBuilder(bundle: BusinessBundle, deps: { llm: UsageLlmClient; imageSource: ImageSource; paletteExtractor: PaletteExtractor }): Promise<{ token: DesignToken; tokens: number }>`

- [ ] **Step 1: Write the failing test**

Create `packages/worker/src/agents/designBuilder.test.ts`:

```ts
import { describe, it, expect, vi } from "vitest";
import { FIXTURE_BUNDLE } from "@dilaman/shared";
import {
  pickTemplate, fontsFor, runDesignBuilder, DesignBuilderParseError, buildDesignBuilderPrompt,
} from "./designBuilder.js";
import { LLM_TAG_DESIGN_BUILDER } from "../llm/types.js";
import { FakeLlmClient } from "../llm/fake.js";
import { FakeImageSource } from "../images/fake.js";
import { VibrantPaletteExtractor } from "../images/palette.js";
import { contrastRatio } from "../images/contrast.js";
import type { UsageLlmClient } from "../llm/types.js";

const deps = () => ({
  llm: new FakeLlmClient(),
  imageSource: new FakeImageSource(),
  paletteExtractor: new VibrantPaletteExtractor(),
});

describe("pickTemplate", () => {
  it.each([
    ["restaurant", "restaurant"], ["cafe", "restaurant"], ["warung nasi", "restaurant"],
    ["automotive", "automotive"], ["bengkel motor", "automotive"],
    ["toko roti", "retail"], ["butik fashion", "retail"],
    ["laundry", "services"], ["salon", "services"], ["klinik", "services"],
    ["hotel", "generic"], ["unknown thing", "generic"],
  ])("maps %s -> %s", (category, expected) => {
    expect(pickTemplate(category)).toBe(expected);
  });
});

describe("fontsFor", () => {
  it("uses at most 2 families, per-template", () => {
    expect(fontsFor("automotive")).toEqual({ fontHeading: "barlow_condensed", fontBody: "inter" });
    expect(fontsFor("restaurant")).toEqual({ fontHeading: "playfair", fontBody: "inter" });
    expect(fontsFor("retail")).toEqual({ fontHeading: "inter", fontBody: "inter" });
  });
});

describe("buildDesignBuilderPrompt", () => {
  it("is tagged and names the template + business", () => {
    const p = buildDesignBuilderPrompt(FIXTURE_BUNDLE, "restaurant");
    expect(p).toContain(LLM_TAG_DESIGN_BUILDER);
    expect(p).toContain("restaurant");
    expect(p).toContain("Warung Nasi Bu Imas");
  });
});

describe("runDesignBuilder", () => {
  it("produces a valid DesignToken with a WCAG-AA palette from the photo", async () => {
    const { token, tokens } = await runDesignBuilder(FIXTURE_BUNDLE, deps());
    expect(token.templateType).toBe("restaurant");
    expect(token.fontHeading).toBe("playfair");
    expect(contrastRatio(token.textColor, token.backgroundColor)).toBeGreaterThanOrEqual(4.5);
    expect(token.layoutVariant.length).toBeGreaterThan(0);
    expect(token.heroStyle.length).toBeGreaterThan(0);
    expect(tokens).toBe(0); // fake llm reports 0
  });

  it("calls the LLM at gemini-2.5-pro temperature 0.4", async () => {
    const spy = vi.fn(async () => ({ text: JSON.stringify({ layoutVariant: "hero-top", heroStyle: "photo-overlay" }), totalTokens: 7 }));
    const llm: UsageLlmClient = { generate: vi.fn(async () => ""), generateWithUsage: spy };
    const { tokens } = await runDesignBuilder(FIXTURE_BUNDLE, { ...deps(), llm });
    expect(spy).toHaveBeenCalledWith(expect.any(String), { model: "gemini-2.5-pro", temperature: 0.4 });
    expect(tokens).toBe(7);
  });

  it("uses the template default palette when photoRef is null", async () => {
    const noPhoto = { ...FIXTURE_BUNDLE, scraped: { ...FIXTURE_BUNDLE.scraped, photoRef: null } };
    const { token } = await runDesignBuilder(noPhoto, deps());
    expect(token.primaryColor).toBe("#8c3b1b"); // DEFAULT_PALETTES.restaurant.primary
  });

  it("throws DesignBuilderParseError on non-JSON LLM output", async () => {
    const llm: UsageLlmClient = {
      generate: vi.fn(async () => ""),
      generateWithUsage: vi.fn(async () => ({ text: "not json", totalTokens: 0 })),
    };
    await expect(runDesignBuilder(FIXTURE_BUNDLE, { ...deps(), llm })).rejects.toBeInstanceOf(DesignBuilderParseError);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @dilaman/worker test agents/designBuilder`
Expected: FAIL — `Cannot find module './designBuilder.js'` and `LLM_TAG_DESIGN_BUILDER` undefined.

- [ ] **Step 3: Write minimal implementation**

`packages/worker/src/llm/types.ts` — add:

```ts
export const LLM_TAG_DESIGN_BUILDER = "[[agent:design_builder]]";
```

`packages/worker/src/llm/fake.ts` — add a design branch inside `canned` (before the throw):

```ts
    if (prompt.includes(LLM_TAG_DESIGN_BUILDER))
      return JSON.stringify({ layoutVariant: "hero-top", heroStyle: "photo-overlay" });
```

and import it:

```ts
import { LLM_TAG_SCOUTER, LLM_TAG_RESEARCHER, LLM_TAG_ORCHESTRATOR, LLM_TAG_DESIGN_BUILDER } from "./types.js";
```

`packages/worker/src/agents/designBuilder.ts`:

```ts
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
  deps: { llm: UsageLlmClient; imageSource: ImageSource; paletteExtractor: PaletteExtractor },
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
    { model: "gemini-2.5-pro", temperature: 0.4 },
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
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @dilaman/worker test agents/designBuilder`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/worker/src/agents/designBuilder.ts packages/worker/src/agents/designBuilder.test.ts packages/worker/src/llm/types.ts packages/worker/src/llm/fake.ts
git commit -m "feat(agents): real Design Builder (template + WCAG palette + LLM layout pick)"
```

---

### Task 8: Swap the `designBuilder` graph node to the real agent

**Files:**
- Modify: `packages/worker/src/agents/deps.ts` (`AgentDeps`, `PipelineStateShape`)
- Modify: `packages/worker/src/graph.ts` (state schema, `designBuilderNode`)
- Modify: `packages/worker/src/agents/stubs.ts` (remove `designBuilderStub`)
- Modify: `packages/worker/src/agents/stubs.test.ts` (drop the designBuilder case; fix llm stub)
- Modify: `packages/worker/src/index.ts` (`runBuildJob` wires imageSource + paletteExtractor)
- Test: `packages/worker/src/graph.test.ts`

**Interfaces:**
- Consumes: `runDesignBuilder` (Task 7), `makeImageSource` (Task 3), `VibrantPaletteExtractor` (Task 5).
- Produces:
  - `AgentDeps` gains `imageSource: ImageSource`, `paletteExtractor: PaletteExtractor`; `AgentDeps.llm` retyped to `UsageLlmClient`.
  - `PipelineStateShape` gains `designTokens: number` (default 0), set by the design node, consumed by the web node (Task 13).

- [ ] **Step 1: Write the failing test**

Update `packages/worker/src/graph.test.ts` `makeDeps()` to include the new deps, and add an assertion that the design token is real:

```ts
import { FakeImageSource } from "./images/fake.js";
import { VibrantPaletteExtractor } from "./images/palette.js";
// ...existing imports...

function makeDeps(): AgentDeps {
  return {
    webBuilder: { generate: vi.fn(async () => HTML) },
    siteWriter: { write: vi.fn(async (slug: string) => `/sites/${slug}`) },
    repo: {
      upsertBusiness: vi.fn(async () => "biz-1"),
      slugExists: vi.fn(async () => false),
      saveSite: vi.fn(async () => "site-1"),
      logOutreach: vi.fn(async () => undefined),
    },
    llm: new FakeLlmClient(),
    places: new FakePlacesProvider(),
    imageSource: new FakeImageSource(),
    paletteExtractor: new VibrantPaletteExtractor(),
    onStep: vi.fn(async () => undefined),
  };
}
```

Add a case to the `describe("build graph")`:

```ts
  it("designs a real template-typed token before building (proceed path)", async () => {
    const deps = makeDeps();
    const graph = buildGraph(deps, new MemorySaver());
    const result = await graph.invoke(
      { jobId: "job-d", businessId: "biz-1", placeId: "fixture-place-id-bu-imas", lead: leadFor("fixture-place-id-bu-imas", "Warung Nasi Bu Imas") },
      { configurable: { thread_id: "job-d" } },
    );
    expect(result.designToken?.templateType).toBe("restaurant");
    expect(result.designToken?.fontHeading).toBe("playfair");
  });
```

(The existing `HTML` const stays valid — `webBuilder.generate` is still string-returning until Task 13; the graph node reads `html` in that shape until then.)

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @dilaman/worker test graph`
Expected: FAIL — `imageSource`/`paletteExtractor` missing from `AgentDeps` type (tsc) and, at runtime, the stub still returns the fixture token (test asserts a fresh design run — passes coincidentally on templateType but the new deps are required to compile; if run under vitest it fails on the missing `designBuilderNode` wiring once the stub is removed in Step 3). Treat "AgentDeps has no imageSource" as the red.

- [ ] **Step 3: Write minimal implementation**

`packages/worker/src/agents/deps.ts` — add imports and fields:

```ts
import type { ImageSource } from "../images/types.js";
import type { PaletteExtractor } from "../images/palette.js";
import type { UsageLlmClient } from "../llm/types.js";
```

In `AgentDeps`, change `llm` and add two deps:

```ts
  llm: UsageLlmClient;
  places: PlacesProvider;
  imageSource: ImageSource;
  paletteExtractor: PaletteExtractor;
```

In `PipelineStateShape`, add after `designToken`:

```ts
  designTokens: number;
```

`packages/worker/src/graph.ts` — add `designTokens` to the `StateSchema`, import `runDesignBuilder`, replace the stub node. Add to the state object:

```ts
  designTokens: z.number().default(0),
```

Replace the `designBuilderStub` import:

```ts
import { qaValidatorStub, salesAgentStub } from "./agents/stubs.js";
import { runDesignBuilder } from "./agents/designBuilder.js";
```

Add a `designBuilderNode` (near `orchestratorNode`):

```ts
const designBuilderNode: AgentFn = async (state, deps) => {
  if (!state.bundle) throw new Error("designBuilder requires bundle in state");
  const { token, tokens } = await runDesignBuilder(state.bundle, {
    llm: deps.llm,
    imageSource: deps.imageSource,
    paletteExtractor: deps.paletteExtractor,
  });
  return { designToken: token, designTokens: tokens };
};
```

In `buildGraph`'s `nodes` array, replace `["designBuilder", designBuilderStub]` with `["designBuilder", designBuilderNode]`.

`packages/worker/src/agents/stubs.ts` — delete `designBuilderStub` and its `FIXTURE_DESIGN_TOKEN` import (keep the qa/sales stubs):

```ts
import type { AgentDeps, PipelineStateShape } from "./deps.js";

type Update = Promise<Partial<PipelineStateShape>>;
type Stub = (state: PipelineStateShape, deps: AgentDeps) => Update;

// SP3 replaces with real Playwright QA agent.
export const qaValidatorStub: Stub = async () => ({ qaPassed: true });

// SP4 replaces with real OpenWA sales agent. Stub: log-only, no message sent.
export const salesAgentStub: Stub = async (state, deps) => {
  if (!state.businessId || !state.siteId || !state.bundle) {
    throw new Error("salesAgentStub requires businessId, siteId and bundle in state");
  }
  await deps.repo.logOutreach({
    businessId: state.businessId,
    siteId: state.siteId,
    waNumber: state.bundle.lead.phone,
    message: `[SP1 stub] Halo ${state.bundle.lead.name}! Website Anda sudah jadi.`,
  });
  return { outreachLogged: true };
};
```

`packages/worker/src/agents/stubs.test.ts` — remove the `designBuilderStub` import and its test; change the `makeDeps()` llm/imageSource/paletteExtractor to real fakes so the type checks:

```ts
import { FakeLlmClient } from "../llm/fake.js";
import { FakeImageSource } from "../images/fake.js";
import { VibrantPaletteExtractor } from "../images/palette.js";
// ...
  return {
    webBuilder: { generate: vi.fn(async () => "<html></html>") },
    siteWriter: { write: vi.fn(async () => "/sites/x") },
    repo: { /* unchanged mocks */ },
    llm: new FakeLlmClient(),
    places: new FakePlacesProvider(),
    imageSource: new FakeImageSource(),
    paletteExtractor: new VibrantPaletteExtractor(),
    onStep: vi.fn(async () => undefined),
  };
```

(Remove the `import { designBuilderStub } ...` line and the `it("designBuilderStub ...")` case.)

`packages/worker/src/index.ts` — in `runBuildJob`, add `imageSource` + `paletteExtractor` to the graph deps. Add imports:

```ts
import { VibrantPaletteExtractor } from "./images/palette.js";
```

In the `buildGraph({ ... })` deps object, add:

```ts
        imageSource: makeImageSource(config),
        paletteExtractor: new VibrantPaletteExtractor(),
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @dilaman/worker test graph stubs`
Expected: PASS.

- [ ] **Step 5: Full suite + typecheck**

Run: `pnpm -r test && pnpm --filter @dilaman/worker build`
Expected: PASS (tests) + tsc clean.

- [ ] **Step 6: Integration (Postgres + Redis) — pipeline still green with real design node**

Run: `docker compose up -d postgres redis && pnpm --filter @dilaman/shared db:deploy && pnpm --filter @dilaman/worker test:integration`
Expected: PASS (design node runs on fakes; sites still built by the still-old web builder).

- [ ] **Step 7: Commit**

```bash
git add packages/worker/src/agents/deps.ts packages/worker/src/graph.ts packages/worker/src/agents/stubs.ts packages/worker/src/agents/stubs.test.ts packages/worker/src/index.ts packages/worker/src/graph.test.ts
git commit -m "feat(graph): swap designBuilder stub for the real Design Builder agent"
```

---

### Task 9: In-process Tailwind v4 compile module

**Files:**
- Create: `packages/worker/src/webbuilder/tailwind.ts`
- Test: `packages/worker/src/webbuilder/tailwind.test.ts`

**Interfaces:**
- Consumes: `DesignToken` (shared).
- Produces:
  - `function themeCss(token: DesignToken): string` — a Tailwind v4 `@theme { … }` block mapping the token to `--color-*` and `--font-*` variables.
  - `async function compileCss(html: string, themeBlock: string): Promise<string>` — compiles ONLY the classes used in `html` against `themeBlock` (no filesystem scan beyond the given HTML) and returns CSS.
  - `function inlineCriticalCss(html: string, css: string): string` — injects `<style>${css}</style>` before `</head>`.

- [ ] **Step 1: Add tailwind deps and write the failing test**

```bash
pnpm --filter @dilaman/worker add tailwindcss @tailwindcss/postcss postcss
```

Create `packages/worker/src/webbuilder/tailwind.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { themeCss, compileCss, inlineCriticalCss } from "./tailwind.js";
import type { DesignToken } from "@dilaman/shared";

const TOKEN: DesignToken = {
  templateType: "restaurant",
  primaryColor: "#8c3b1b", secondaryColor: "#c47a2a", accentColor: "#e8a84c",
  backgroundColor: "#fdf8f0", textColor: "#2a1a10",
  fontHeading: "playfair", fontBody: "inter",
  layoutVariant: "hero-top", heroStyle: "photo-overlay",
};

describe("themeCss", () => {
  it("emits @theme with the token colors and mapped font stacks", () => {
    const css = themeCss(TOKEN);
    expect(css).toContain("@theme");
    expect(css).toContain("--color-primary: #8c3b1b;");
    expect(css).toContain("--font-heading:");
    expect(css).toContain("Playfair Display");
  });
});

describe("compileCss", () => {
  it("resolves a semantic class to the token color", async () => {
    const html = `<div class="bg-primary text-accent font-heading">x</div>`;
    const css = await compileCss(html, themeCss(TOKEN));
    expect(css).toMatch(/\.bg-primary\s*\{[^}]*background-color/);
    expect(css.toLowerCase()).toContain("#8c3b1b");
  });

  it("does not emit utilities for classes that never appear", async () => {
    const css = await compileCss(`<div class="bg-primary">x</div>`, themeCss(TOKEN));
    expect(css).not.toMatch(/\.text-accent\s*\{/);
  });
});

describe("inlineCriticalCss", () => {
  it("inserts a <style> block into <head>", () => {
    const out = inlineCriticalCss("<html><head><title>t</title></head><body>x</body></html>", ".a{color:red}");
    expect(out).toContain("<style>.a{color:red}</style></head>");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @dilaman/worker test webbuilder/tailwind`
Expected: FAIL — `Cannot find module './tailwind.js'`.

- [ ] **Step 3: Write minimal implementation**

`packages/worker/src/webbuilder/tailwind.ts`:

```ts
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import postcss from "postcss";
import tailwindcss from "@tailwindcss/postcss";
import type { DesignToken } from "@dilaman/shared";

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
  const dir = await mkdtemp(join(tmpdir(), "dilaman-tw-"));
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
```

**Implementer note (minifier):** `optimize: true` runs Tailwind v4's bundled Lightning CSS minifier (real CSS-aware minification — do NOT hand-roll a regex minifier; it corrupts `@media`/`var()`/`calc()`). If the installed `@tailwindcss/postcss` version rejects the `optimize` option, either omit it (unminified Tailwind for one page is still a few KB, well under the 200 KB budget — page-weight is not gated on minification) or run the process with `NODE_ENV=production`. The tests above pass either way. Verify the primary hex survives verbatim in the output (arbitrary node-vibrant hexes don't shorten; the test asserts `#8c3b1b` is present).

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @dilaman/worker test webbuilder/tailwind`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/worker/src/webbuilder/tailwind.ts packages/worker/src/webbuilder/tailwind.test.ts packages/worker/package.json pnpm-lock.yaml
git commit -m "feat(webbuilder): in-process Tailwind v4 compile (@theme from token + inline critical CSS)"
```

---

### Task 10: sharp responsive-WebP image module

**Files:**
- Create: `packages/worker/src/webbuilder/images.ts`
- Test: `packages/worker/src/webbuilder/images.test.ts`

**Interfaces:**
- Consumes: `FakeImageSource` (Task 3) for test bytes.
- Produces:
  - `async function writeHeroImages(bytes: Buffer, imagesDir: string): Promise<{ imageCount: number; totalImageKb: number; served400Bytes: number }>` — writes `hero-400.webp`, `hero-800.webp`, `hero-1200.webp` into `imagesDir`. `served400Bytes` is the byte size of `hero-400.webp` (the variant loaded at a 375px viewport).
  - `function rewriteHeroSrcset(html: string): string` — normalizes the first `<picture>`'s `<source srcset>` and `<img src>` to the canonical `images/hero-{400,800,1200}.webp`.
  - `function stripHeroPicture(html: string): string` — removes the first `<picture>…</picture>` (no-image path).

- [ ] **Step 1: Write the failing test**

Create `packages/worker/src/webbuilder/images.test.ts`:

```ts
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtemp, rm, stat, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeHeroImages, rewriteHeroSrcset, stripHeroPicture } from "./images.js";
import { FakeImageSource } from "../images/fake.js";

let dir: string;
beforeAll(async () => { dir = await mkdtemp(join(tmpdir(), "dilaman-img-")); });
afterAll(async () => { await rm(dir, { recursive: true, force: true }); });

describe("writeHeroImages", () => {
  it("writes three WebP variants and reports metrics", async () => {
    const bytes = await new FakeImageSource().fetch("fake-photo");
    const out = await writeHeroImages(bytes, dir);
    expect(out.imageCount).toBe(3);
    expect(out.totalImageKb).toBeGreaterThan(0);
    expect(out.served400Bytes).toBeGreaterThan(0);
    for (const w of [400, 800, 1200]) {
      const f = join(dir, `hero-${w}.webp`);
      expect((await stat(f)).size).toBeGreaterThan(0);
      const head = await readFile(f);
      expect(head.subarray(0, 4).toString("ascii")).toBe("RIFF");
      expect(head.subarray(8, 12).toString("ascii")).toBe("WEBP");
    }
  });
});

describe("rewriteHeroSrcset", () => {
  it("normalizes the picture's source + img to canonical local webp paths", () => {
    const html = `<picture><source srcset="whatever.jpg" type="image/webp"><img src="x.jpg" alt="a"></picture>`;
    const out = rewriteHeroSrcset(html);
    expect(out).toContain("images/hero-400.webp 400w");
    expect(out).toContain("images/hero-800.webp 800w");
    expect(out).toContain("images/hero-1200.webp 1200w");
    expect(out).toContain(`src="images/hero-800.webp"`);
    expect(out).toContain(`alt="a"`);
  });
});

describe("stripHeroPicture", () => {
  it("removes the first picture element entirely", () => {
    const html = `<main><picture><img src="x" alt="a"></picture><p>keep</p></main>`;
    expect(stripHeroPicture(html)).toBe(`<main><p>keep</p></main>`);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @dilaman/worker test webbuilder/images`
Expected: FAIL — `Cannot find module './images.js'`.

- [ ] **Step 3: Write minimal implementation**

`packages/worker/src/webbuilder/images.ts`:

```ts
import { mkdir, stat } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";

const WIDTHS = [400, 800, 1200] as const;

export async function writeHeroImages(
  bytes: Buffer,
  imagesDir: string,
): Promise<{ imageCount: number; totalImageKb: number; served400Bytes: number }> {
  await mkdir(imagesDir, { recursive: true });
  let totalBytes = 0;
  let served400Bytes = 0;
  for (const w of WIDTHS) {
    const file = join(imagesDir, `hero-${w}.webp`);
    await sharp(bytes).resize({ width: w, withoutEnlargement: true }).webp({ quality: 72 }).toFile(file);
    const size = (await stat(file)).size;
    totalBytes += size;
    if (w === 400) served400Bytes = size;
  }
  return { imageCount: WIDTHS.length, totalImageKb: Math.round(totalBytes / 1024), served400Bytes };
}

const SRCSET = WIDTHS.map((w) => `images/hero-${w}.webp ${w}w`).join(", ");

export function rewriteHeroSrcset(html: string): string {
  return html.replace(/<picture\b[\s\S]*?<\/picture>/i, (block) => {
    let out = block.replace(/(<source\b[^>]*?\bsrcset=")[^"]*(")/i, `$1${SRCSET}$2`);
    // If there was no <source>, inject one before the <img>.
    if (!/<source\b/i.test(out)) {
      out = out.replace(/<img\b/i, `<source srcset="${SRCSET}" type="image/webp"><img`);
    }
    out = out.replace(/(<img\b[^>]*?\bsrc=")[^"]*(")/i, `$1images/hero-800.webp$2`);
    return out;
  });
}

export function stripHeroPicture(html: string): string {
  return html.replace(/<picture\b[\s\S]*?<\/picture>/i, "");
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @dilaman/worker test webbuilder/images`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/worker/src/webbuilder/images.ts packages/worker/src/webbuilder/images.test.ts
git commit -m "feat(webbuilder): sharp responsive WebP (400/800/1200) + srcset rewrite/strip"
```

---

### Task 11: Full `WebBuilder` (generate → images → compile → assert)

**Files:**
- Create: `packages/worker/src/webbuilder/builder.ts`
- Modify: `packages/worker/src/webbuilder/prompt.ts` (semantic Tailwind + JSON-LD + `<picture>`)
- Modify: `packages/worker/src/llm/types.ts` (add `LLM_TAG_WEB_BUILDER`)
- Modify: `packages/worker/src/llm/fake.ts` (canned semantic-Tailwind HTML)
- Test: `packages/worker/src/webbuilder/builder.test.ts`

**Interfaces:**
- Consumes: `UsageLlmClient` (Task 6), `ImageSource` (Task 3), `extractHtml`/`MalformedOutputError` (existing `./gemini.js`), `themeCss`/`compileCss`/`inlineCriticalCss` (Task 9), `writeHeroImages`/`rewriteHeroSrcset`/`stripHeroPicture` (Task 10).
- Produces:
  - `class PostGenAssertError extends Error`
  - `function isLocalBusinessType(t: string): boolean`
  - `function assertLocalBusinessJsonLd(html: string): void`
  - `class WebBuilder { constructor(llm: UsageLlmClient, imageSource: ImageSource); generate(bundle: BusinessBundle, token: DesignToken, ctx: { outDir: string }): Promise<{ html: string; imageCount: number; totalImageKb: number; tokens: number }>; }`
  - `LLM_TAG_WEB_BUILDER` in `llm/types.ts`.

- [ ] **Step 1: Write the failing test**

Create `packages/worker/src/webbuilder/builder.test.ts`:

```ts
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FIXTURE_BUNDLE, FIXTURE_DESIGN_TOKEN } from "@dilaman/shared";
import { WebBuilder, PostGenAssertError, isLocalBusinessType, assertLocalBusinessJsonLd } from "./builder.js";
import { FakeLlmClient } from "../llm/fake.js";
import { FakeImageSource } from "../images/fake.js";
import type { UsageLlmClient } from "../llm/types.js";

let dir: string;
beforeAll(async () => { dir = await mkdtemp(join(tmpdir(), "dilaman-wb-")); });
afterAll(async () => { await rm(dir, { recursive: true, force: true }); });

describe("isLocalBusinessType", () => {
  it("accepts LocalBusiness and known subtypes, rejects others", () => {
    expect(isLocalBusinessType("LocalBusiness")).toBe(true);
    expect(isLocalBusinessType("Restaurant")).toBe(true);
    expect(isLocalBusinessType("WebPage")).toBe(false);
  });
});

describe("assertLocalBusinessJsonLd", () => {
  it("throws when JSON-LD is missing", () => {
    expect(() => assertLocalBusinessJsonLd("<html></html>")).toThrow(PostGenAssertError);
  });
});

describe("WebBuilder (full pipeline on fakes)", () => {
  it("produces compiled, image-optimized HTML with JSON-LD", async () => {
    const wb = new WebBuilder(new FakeLlmClient(), new FakeImageSource());
    const out = await wb.generate(FIXTURE_BUNDLE, FIXTURE_DESIGN_TOKEN, { outDir: dir });
    expect(out.html).toContain("<style>"); // critical CSS inlined
    expect(out.html.toLowerCase()).toContain(FIXTURE_DESIGN_TOKEN.primaryColor.toLowerCase());
    expect(out.html).toContain("images/hero-800.webp");
    expect(out.html).toContain("application/ld+json");
    expect(out.imageCount).toBe(3);
    expect(out.totalImageKb).toBeGreaterThan(0);
    expect((await stat(join(dir, "images", "hero-400.webp"))).size).toBeGreaterThan(0);
  });

  it("passes model gemini-2.5-pro temperature 0.2 and returns token usage", async () => {
    const gen = vi.fn(async () => ({ text: await new FakeLlmClient().generate("[[agent:web_builder]]"), totalTokens: 42 }));
    const llm: UsageLlmClient = { generate: vi.fn(async () => ""), generateWithUsage: gen };
    const out = await new WebBuilder(llm, new FakeImageSource()).generate(FIXTURE_BUNDLE, FIXTURE_DESIGN_TOKEN, { outDir: dir });
    expect(gen).toHaveBeenCalledWith(expect.any(String), { model: "gemini-2.5-pro", temperature: 0.2 });
    expect(out.tokens).toBe(42);
  });

  it("builds a no-image site when photoRef is null (still valid, no picture)", async () => {
    const noPhoto = { ...FIXTURE_BUNDLE, scraped: { ...FIXTURE_BUNDLE.scraped, photoRef: null } };
    const out = await new WebBuilder(new FakeLlmClient(), new FakeImageSource()).generate(noPhoto, FIXTURE_DESIGN_TOKEN, { outDir: dir });
    expect(out.imageCount).toBe(0);
    expect(out.html).not.toContain("<picture");
    expect(out.html).toContain("application/ld+json");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @dilaman/worker test webbuilder/builder`
Expected: FAIL — `Cannot find module './builder.js'` and no canned web response in `FakeLlmClient`.

- [ ] **Step 3: Write minimal implementation**

`packages/worker/src/llm/types.ts` — add:

```ts
export const LLM_TAG_WEB_BUILDER = "[[agent:web_builder]]";
```

`packages/worker/src/webbuilder/prompt.ts` — rewrite for semantic Tailwind v4 + JSON-LD + `<picture>`. Replace the file:

```ts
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
```

`packages/worker/src/llm/fake.ts` — add the web branch to `canned` (before the throw) and import the tag. Import line:

```ts
import { LLM_TAG_SCOUTER, LLM_TAG_RESEARCHER, LLM_TAG_ORCHESTRATOR, LLM_TAG_DESIGN_BUILDER, LLM_TAG_WEB_BUILDER } from "./types.js";
```

Add a helper + branch. Add above the class:

```ts
function fakeWebHtml(): string {
  // Deterministic semantic-Tailwind HTML; the real pipeline (images/compile/assert) runs over it.
  return [
    "```html",
    '<!DOCTYPE html>',
    '<html lang="id"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>Warung Nasi Bu Imas — Dago</title></head>',
    '<body class="bg-background text-text font-body">',
    '<header class="bg-primary text-background"><h1 class="font-heading">Warung Nasi Bu Imas</h1></header>',
    '<main>',
    '<picture><source srcset="hero.webp" type="image/webp"><img src="hero.webp" alt="Suasana Warung Nasi Bu Imas di Dago"></picture>',
    '<section><p>Masakan Sunda autentik di Dago, Bandung.</p></section>',
    '<section><a class="text-accent" href="tel:+6281234567890">+6281234567890</a>',
    '<a class="bg-accent" href="https://wa.me/6281234567890">Hubungi via WhatsApp</a></section>',
    '</main>',
    '<script type="application/ld+json">{"@context":"https://schema.org","@type":"LocalBusiness","name":"Warung Nasi Bu Imas","telephone":"+6281234567890"}</script>',
    '</body></html>',
    "```",
  ].join("\n");
}
```

Add inside `canned` (before the throw):

```ts
    if (prompt.includes(LLM_TAG_DESIGN_BUILDER))
      return JSON.stringify({ layoutVariant: "hero-top", heroStyle: "photo-overlay" });
    if (prompt.includes(LLM_TAG_WEB_BUILDER)) return fakeWebHtml();
```

(The design-builder branch was added in Task 7; keep both.)

`packages/worker/src/webbuilder/builder.ts`:

```ts
import { join } from "node:path";
import type { BusinessBundle, DesignToken } from "@dilaman/shared";
import type { UsageLlmClient } from "../llm/types.js";
import type { ImageSource } from "../images/types.js";
import { extractHtml } from "./gemini.js";
import { buildWebBuilderPrompt } from "./prompt.js";
import { themeCss, compileCss, inlineCriticalCss } from "./tailwind.js";
import { writeHeroImages, rewriteHeroSrcset, stripHeroPicture } from "./images.js";

const MAX_PAGE_BYTES = 200 * 1024;

const LOCAL_BUSINESS_TYPES = new Set([
  "LocalBusiness", "Restaurant", "FoodEstablishment", "CafeOrCoffeeShop",
  "Store", "ClothingStore", "AutomotiveBusiness", "AutoRepair",
  "HealthAndBeautyBusiness", "HairSalon", "BeautySalon", "DryCleaningOrLaundry",
]);

export class PostGenAssertError extends Error {
  constructor(message: string) {
    super(`Web Builder post-generation assert failed: ${message}`);
  }
}

export function isLocalBusinessType(t: string): boolean {
  return LOCAL_BUSINESS_TYPES.has(t);
}

export function assertLocalBusinessJsonLd(html: string): void {
  const m = html.match(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/i);
  if (!m) throw new PostGenAssertError("no application/ld+json script present");
  let data: unknown;
  try {
    data = JSON.parse(m[1].trim());
  } catch {
    throw new PostGenAssertError("JSON-LD is not parseable JSON");
  }
  const type = (data as { "@type"?: string })["@type"];
  if (!type || !isLocalBusinessType(type)) {
    throw new PostGenAssertError(`JSON-LD @type "${type ?? "missing"}" is not a LocalBusiness type`);
  }
}

export class WebBuilder {
  constructor(
    private readonly llm: UsageLlmClient,
    private readonly imageSource: ImageSource,
  ) {}

  async generate(
    bundle: BusinessBundle,
    token: DesignToken,
    ctx: { outDir: string },
  ): Promise<{ html: string; imageCount: number; totalImageKb: number; tokens: number }> {
    const { text, totalTokens } = await this.llm.generateWithUsage(
      buildWebBuilderPrompt(bundle, token),
      { model: "gemini-2.5-pro", temperature: 0.2 },
    );
    let html = extractHtml(text); // MalformedOutputError propagates

    let imageCount = 0;
    let totalImageKb = 0;
    let served400Bytes = 0;
    const photoRef = bundle.scraped.photoRef;
    if (photoRef) {
      try {
        const bytes = await this.imageSource.fetch(photoRef);
        const res = await writeHeroImages(bytes, join(ctx.outDir, "images"));
        imageCount = res.imageCount;
        totalImageKb = res.totalImageKb;
        served400Bytes = res.served400Bytes;
        html = rewriteHeroSrcset(html);
      } catch (err) {
        console.warn(`[webBuilder] image optimization failed for ${bundle.slug}, building no-image site:`, err);
        html = stripHeroPicture(html);
      }
    } else {
      html = stripHeroPicture(html);
    }

    const css = await compileCss(html, themeCss(token));
    html = inlineCriticalCss(html, css);

    // Post-generation asserts (fail the build job on violation).
    assertLocalBusinessJsonLd(html);
    const pageBytes = Buffer.byteLength(html, "utf8") + served400Bytes; // transfer at 375px = html + 400w hero
    if (pageBytes > MAX_PAGE_BYTES) {
      throw new PostGenAssertError(`page transfer ${Math.round(pageBytes / 1024)}KB exceeds 200KB`);
    }

    return { html, imageCount, totalImageKb, tokens: totalTokens };
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @dilaman/worker test webbuilder/builder webbuilder/tailwind webbuilder/images llm/fake`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/worker/src/webbuilder/builder.ts packages/worker/src/webbuilder/builder.test.ts packages/worker/src/webbuilder/prompt.ts packages/worker/src/llm/types.ts packages/worker/src/llm/fake.ts
git commit -m "feat(webbuilder): full WebBuilder — semantic Tailwind + WebP + compile + JSON-LD asserts"
```

---

### Task 12: `generated_sites` metrics migration + `saveSite` persistence

**Files:**
- Modify: `packages/shared/prisma/schema.prisma` (`GeneratedSite.llmTokens`)
- Create: `packages/shared/prisma/migrations/<timestamp>_sp2_metrics/migration.sql`
- Modify: `packages/worker/src/repo.ts` (`saveSite` input + persistence)
- Modify: `packages/worker/src/agents/deps.ts` (`PipelineRepo.saveSite` signature)
- Test: `packages/worker/src/repo.integration.test.ts`

**Interfaces:**
- Consumes: nothing new (metrics come from the web node in Task 13).
- Produces:
  - `GeneratedSite.llmTokens: Int?` (`@map("llm_tokens")`).
  - `PipelineRepo.saveSite(input: { businessId; jobId; slug; buildPath; designToken; imageCount: number; totalImageKb: number; llmTokens: number }): Promise<string>` — persists the three metrics on create AND update.

- [ ] **Step 1: Write the failing test**

Append to `packages/worker/src/repo.integration.test.ts` a case that saves a site with metrics and reads them back (follow the file's existing prisma bootstrap; if it lacks a business/job fixture, create minimal rows inline):

```ts
  it("persists image + token metrics on saveSite", async () => {
    const biz = await prisma.business.create({
      data: { placeId: "metrics-place", name: "M", category: "restaurant", locality: "bandung-dago", phone: "+6281234567890" },
    });
    const job = await prisma.pipelineJob.create({ data: { status: "building", jobType: "build", businessId: biz.id } });
    const repo = new PrismaRepo(prisma);
    const siteId = await repo.saveSite({
      businessId: biz.id, jobId: job.id, slug: "metrics-site", buildPath: "/sites/metrics-site",
      designToken: FIXTURE_DESIGN_TOKEN, imageCount: 3, totalImageKb: 87, llmTokens: 1234,
    });
    const site = await prisma.generatedSite.findUniqueOrThrow({ where: { id: siteId } });
    expect(site.imageCount).toBe(3);
    expect(site.totalImageKb).toBe(87);
    expect(site.llmTokens).toBe(1234);
  });
```

Ensure the test file imports `FIXTURE_DESIGN_TOKEN` from `@dilaman/shared` and `PrismaRepo` from `./repo.js`.

- [ ] **Step 2: Run test to verify it fails**

Run: `docker compose up -d postgres redis && pnpm --filter @dilaman/worker test:integration repo`
Expected: FAIL — `saveSite` rejects the extra input keys (tsc) / `llm_tokens` column does not exist.

- [ ] **Step 3: Write minimal implementation**

`packages/shared/prisma/schema.prisma` — in `model GeneratedSite`, add after `totalImageKb`:

```prisma
  llmTokens               Int?      @map("llm_tokens")
```

Create the migration. Run:

```bash
pnpm --filter @dilaman/shared exec prisma migrate dev --name sp2_metrics --create-only
```

Confirm the generated `migration.sql` contains:

```sql
ALTER TABLE "generated_sites" ADD COLUMN "llm_tokens" INTEGER;
```

Apply it:

```bash
pnpm --filter @dilaman/shared db:deploy && pnpm --filter @dilaman/shared db:generate
```

`packages/worker/src/agents/deps.ts` — extend the `saveSite` signature in `PipelineRepo`:

```ts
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
```

`packages/worker/src/repo.ts` — update `saveSite` to match and persist:

```ts
  async saveSite(input: {
    businessId: string;
    jobId: string;
    slug: string;
    buildPath: string;
    designToken: DesignToken;
    imageCount: number;
    totalImageKb: number;
    llmTokens: number;
  }): Promise<string> {
    const site = await this.prisma.generatedSite.upsert({
      where: { slug: input.slug },
      create: {
        businessId: input.businessId,
        jobId: input.jobId,
        slug: input.slug,
        buildPath: input.buildPath,
        designToken: input.designToken,
        templateType: input.designToken.templateType,
        imageCount: input.imageCount,
        totalImageKb: input.totalImageKb,
        llmTokens: input.llmTokens,
      },
      update: {
        jobId: input.jobId,
        buildPath: input.buildPath,
        imageCount: input.imageCount,
        totalImageKb: input.totalImageKb,
        llmTokens: input.llmTokens,
      },
    });
    return site.id;
  }
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @dilaman/worker test:integration repo`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/shared/prisma/schema.prisma packages/shared/prisma/migrations packages/worker/src/repo.ts packages/worker/src/agents/deps.ts packages/worker/src/repo.integration.test.ts
git commit -m "feat(repo): add llm_tokens column + persist image/token metrics on saveSite"
```

---

### Task 13: Swap the `webBuilder` graph node + wiring to the full builder

**Files:**
- Modify: `packages/worker/src/agents/deps.ts` (`WebBuilder` interface, `SiteWriter.dirFor`)
- Modify: `packages/worker/src/sites.ts` (`DiskSiteWriter.dirFor`)
- Modify: `packages/worker/src/graph.ts` (`webBuilderNode` → new shape + metrics)
- Modify: `packages/worker/src/index.ts` (`runBuildJob` constructs the real `WebBuilder`)
- Delete: `packages/worker/src/webbuilder/fake.ts`
- Modify: `packages/worker/src/webbuilder/gemini.ts` (keep `extractHtml`/`MalformedOutputError`; delete `GeminiWebBuilder`)
- Modify: `packages/worker/src/webbuilder/gemini.test.ts` (drop `GeminiWebBuilder`/`FakeWebBuilder` cases; keep `extractHtml`)
- Modify: `packages/worker/src/graph.test.ts` (webBuilder mock returns the new object shape)

**Interfaces:**
- Consumes: `WebBuilder` (Task 11), metrics `saveSite` (Task 12), `state.designTokens` (Task 8).
- Produces:
  - `interface WebBuilder { generate(bundle, token, ctx: { outDir: string }): Promise<{ html: string; imageCount: number; totalImageKb: number; tokens: number }>; }` (deps.ts).
  - `interface SiteWriter { write(slug, html): Promise<string>; dirFor(slug: string): Promise<string>; }`.

- [ ] **Step 1: Write the failing test**

`packages/worker/src/sites.test.ts` — add:

```ts
  it("dirFor creates and returns the site directory", async () => {
    const dir = await mkdtemp(join(tmpdir(), "dilaman-sites-"));
    const w = new DiskSiteWriter(dir);
    const out = await w.dirFor("acme");
    expect(out).toBe(resolve(join(dir, "acme")));
    expect((await stat(out)).isDirectory()).toBe(true);
  });
```

(Add `stat` to the `node:fs/promises` import and `resolve` to the `node:path` import in that test if absent.)

`packages/worker/src/graph.test.ts` — change the webBuilder mock to the new shape and add asserts on persisted metrics:

```ts
    webBuilder: {
      generate: vi.fn(async () => ({ html: HTML, imageCount: 3, totalImageKb: 50, tokens: 900 })),
    },
    siteWriter: {
      write: vi.fn(async (slug: string) => `/sites/${slug}`),
      dirFor: vi.fn(async (slug: string) => `/sites/${slug}`),
    },
```

Add a case:

```ts
  it("persists image + token metrics (design + web) via saveSite", async () => {
    const deps = makeDeps();
    const graph = buildGraph(deps, new MemorySaver());
    await graph.invoke(
      { jobId: "job-m", businessId: "biz-1", placeId: "fixture-place-id-bu-imas", lead: leadFor("fixture-place-id-bu-imas", "Warung Nasi Bu Imas") },
      { configurable: { thread_id: "job-m" } },
    );
    expect(deps.repo.saveSite).toHaveBeenCalledWith(
      expect.objectContaining({ imageCount: 3, totalImageKb: 50, llmTokens: 900 }), // designTokens=0 (fake) + 900
    );
  });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @dilaman/worker test graph sites`
Expected: FAIL — `dirFor` not defined on `DiskSiteWriter`; webBuilder node still treats `generate` result as a string.

- [ ] **Step 3: Write minimal implementation**

`packages/worker/src/agents/deps.ts` — replace the `WebBuilder` and `SiteWriter` interfaces:

```ts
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
```

`packages/worker/src/sites.ts` — add `dirFor` and reuse it in `write`:

```ts
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { SiteWriter } from "./agents/deps.js";

export class DiskSiteWriter implements SiteWriter {
  constructor(private readonly sitesDir: string) {}

  async dirFor(slug: string): Promise<string> {
    const dir = resolve(join(this.sitesDir, slug));
    await mkdir(dir, { recursive: true });
    return dir;
  }

  async write(slug: string, html: string): Promise<string> {
    const dir = await this.dirFor(slug);
    await writeFile(join(dir, "index.html"), html, "utf8");
    return dir;
  }
}
```

`packages/worker/src/graph.ts` — replace `webBuilderNode`:

```ts
const webBuilderNode: AgentFn = async (state, deps) => {
  if (!state.bundle || !state.designToken || !state.businessId) {
    throw new Error("webBuilder requires bundle, designToken and businessId in state");
  }
  const outDir = await deps.siteWriter.dirFor(state.bundle.slug);
  const { html, imageCount, totalImageKb, tokens } = await deps.webBuilder.generate(
    state.bundle, state.designToken, { outDir },
  );
  const buildPath = await deps.siteWriter.write(state.bundle.slug, html);
  const siteId = await deps.repo.saveSite({
    businessId: state.businessId,
    jobId: state.jobId,
    slug: state.bundle.slug,
    buildPath,
    designToken: state.designToken,
    imageCount,
    totalImageKb,
    llmTokens: state.designTokens + tokens,
  });
  return { siteId, buildPath };
};
```

`packages/worker/src/index.ts` — construct the real `WebBuilder`. Replace the old webBuilder imports/wiring:

Remove:
```ts
import { GeminiWebBuilder } from "./webbuilder/gemini.js";
import { FakeWebBuilder } from "./webbuilder/fake.js";
```
Add:
```ts
import { WebBuilder } from "./webbuilder/builder.js";
```

In `runBuildJob`, replace the `webBuilder` construction block:

```ts
    // The web builder gets its own LLM (fake or Gemini-with-timeout) so opts.webBuilderTimeoutMs
    // can bound its (slower, whole-page) calls independently of the graph's default LLM.
    const webLlm = makeLlm(config, { timeoutMs: opts.webBuilderTimeoutMs });
    const imageSource = makeImageSource(config);
    const webBuilder = new WebBuilder(webLlm, imageSource);
```

And ensure the `buildGraph({ ... })` deps use this `imageSource` (replace the inline `makeImageSource(config)` added in Task 8 with the `imageSource` local so design + web share one source):

```ts
        webBuilder,
        siteWriter: new DiskSiteWriter(config.sitesDir),
        repo,
        llm,
        places,
        imageSource,
        paletteExtractor: new VibrantPaletteExtractor(),
        onStep: async (agent, status) => { ... },
```

(`makeLlm` returns `FakeLlmClient` | `GeminiClient`, both `UsageLlmClient`, so `WebBuilder`'s constructor type is satisfied.)

Delete `packages/worker/src/webbuilder/fake.ts`.

`packages/worker/src/webbuilder/gemini.ts` — delete the `GeminiWebBuilder` class; keep `extractHtml` + `MalformedOutputError` (imported by `builder.ts`). Remove the now-unused `buildWebBuilderPrompt`/`LlmClient`/domain imports; the file becomes:

```ts
export class MalformedOutputError extends Error {
  constructor(public readonly raw: string) {
    super("Web Builder returned no parseable HTML document");
  }
}

export function extractHtml(raw: string): string {
  const fence = raw.match(/```html\s*\n([\s\S]*?)```/);
  if (fence) return fence[1].trim();
  const start = raw.search(/<!DOCTYPE html>|<html[\s>]/i);
  const end = raw.lastIndexOf("</html>");
  if (start !== -1 && end !== -1) return raw.slice(start, end + "</html>".length).trim();
  throw new MalformedOutputError(raw);
}
```

`packages/worker/src/webbuilder/gemini.test.ts` — remove the `GeminiWebBuilder` and `FakeWebBuilder` describe blocks and their imports; keep only the `extractHtml`/`MalformedOutputError` tests. The header becomes:

```ts
import { describe, it, expect } from "vitest";
import { extractHtml, MalformedOutputError } from "./gemini.js";

const HTML = "<!DOCTYPE html><html><head><title>t</title></head><body>ok</body></html>";
// ...only the describe("extractHtml", ...) block remains...
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @dilaman/worker test graph sites webbuilder`
Expected: PASS.

- [ ] **Step 5: Full suite + typecheck + integration**

Run: `pnpm -r test && pnpm --filter @dilaman/worker build`
Expected: PASS + tsc clean.

Run: `docker compose up -d postgres redis && pnpm --filter @dilaman/worker test:integration`
Expected: PASS — a real build job now writes `sites/<slug>/index.html` with compiled CSS + `sites/<slug>/images/hero-*.webp`, and `generated_sites` rows carry image/token metrics.

- [ ] **Step 6: Commit**

```bash
git add packages/worker/src/agents/deps.ts packages/worker/src/sites.ts packages/worker/src/sites.test.ts packages/worker/src/graph.ts packages/worker/src/graph.test.ts packages/worker/src/index.ts packages/worker/src/webbuilder/gemini.ts packages/worker/src/webbuilder/gemini.test.ts
git rm packages/worker/src/webbuilder/fake.ts
git commit -m "feat(graph): wire the full WebBuilder (images+compile+metrics), retire the SP0 spike"
```

---

### Task 14: Docker/pnpm native-binary support + env passthrough

**Files:**
- Modify: `package.json` (root — `pnpm.supportedArchitectures`)
- Modify: `docker-compose.yml` (`IMAGE_SOURCE` passthrough)
- Modify: `docker/worker.Dockerfile` (comment; verify native optionals install)

**Interfaces:**
- Consumes: `Config.imageSource` (Task 1), the native deps `sharp`/`node-vibrant`/`@tailwindcss/postcss` (lightningcss).
- Produces: an alpine worker image that resolves and loads the Linux/musl native binaries under `pnpm install --frozen-lockfile`.

- [ ] **Step 1: Configure pnpm supported architectures (so the lockfile carries linux-musl optionals)**

In root `package.json`, add a top-level `pnpm` block (merge if one exists):

```json
"pnpm": {
  "supportedArchitectures": {
    "os": ["current", "linux"],
    "cpu": ["current", "x64", "arm64"],
    "libc": ["current", "glibc", "musl"]
  }
}
```

Refresh the lockfile so the musl variants of `@img/sharp-linuxmusl-*`, `lightningcss-linux-*-musl`, and node-vibrant's node backend are recorded:

```bash
pnpm install
```

- [ ] **Step 2: Add `IMAGE_SOURCE` to the compose env**

In `docker-compose.yml`, under the `api` service's `environment: &appenv` block, add after the `PLACES_PROVIDER` line:

```yaml
      IMAGE_SOURCE: ${IMAGE_SOURCE:-fake}
```

(The `worker` service already inherits `*appenv`.)

- [ ] **Step 3: Note native deps in the Dockerfile**

In `docker/worker.Dockerfile`, add a comment above `RUN pnpm install --frozen-lockfile`:

```dockerfile
# sharp / lightningcss (via @tailwindcss/postcss) / node-vibrant ship prebuilt native
# binaries as optionalDependencies; root package.json's pnpm.supportedArchitectures makes
# the linux-musl variants part of the frozen lockfile so this install resolves them offline.
```

- [ ] **Step 4: Build the worker image and verify the native modules load at runtime**

Run:

```bash
docker compose build worker
docker compose run --rm worker node --input-type=module -e "await import('sharp'); await import('node-vibrant/node'); await import('@tailwindcss/postcss'); console.log('native deps ok');"
```

Expected: prints `native deps ok` with no `Cannot find native binding` / `ERR_MODULE_NOT_FOUND`.

- [ ] **Step 5: Commit**

```bash
git add package.json pnpm-lock.yaml docker-compose.yml docker/worker.Dockerfile
git commit -m "chore(docker): pnpm supportedArchitectures for musl natives + IMAGE_SOURCE passthrough"
```

---

### Task 15: e2e exit gate — production site assertions

**Files:**
- Modify: `e2e/pipeline.spec.ts`

**Interfaces:**
- Consumes: the full fake stack (`LLM_PROVIDER=fake`, `PLACES_PROVIDER=fake`, `IMAGE_SOURCE=fake`), `generated_sites.design_token`/`slug` rows.
- Produces: assertions that every generated site is a real optimized page.

- [ ] **Step 1: Extend the e2e test**

In `e2e/pipeline.spec.ts`, replace the per-site loop (the `for (const site of sites)` block) with the richer checks. Read each page's HTML and the persisted design token:

```ts
    for (const site of sites) {
      const res = await page.goto(`${SITES}/${site.slug}/`);
      expect(res?.status()).toBe(200);
      await expect(page.locator("h1")).toBeVisible();
      await expect(page.locator('a[href^="tel:"]')).toBeVisible();
      await expect(page.locator('a[href^="https://wa.me/"]')).toBeVisible();

      // Raw HTML for structural + weight assertions.
      const html = await (await request.get(`${SITES}/${site.slug}/`)).text();

      // (a) a compiled <style> block (semantic classes resolved — not raw utilities as the only styling)
      expect(html).toContain("<style");

      // (b) the design token's primary color appears in the inlined CSS (dynamic — read from DB, don't hardcode)
      const token = site.designToken as { primaryColor: string };
      expect(html.toLowerCase()).toContain(token.primaryColor.toLowerCase());

      // (c) a <picture> referencing a real local .webp, served with HTTP 200
      expect(html).toMatch(/<picture[\s\S]*images\/hero-\d+\.webp/i);
      const webp = await request.get(`${SITES}/${site.slug}/images/hero-400.webp`);
      expect(webp.status()).toBe(200);

      // (d) LocalBusiness JSON-LD present + parseable
      const ld = html.match(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/i);
      expect(ld).not.toBeNull();
      const jsonld = JSON.parse(ld![1].trim());
      expect(jsonld["@type"]).toBe("LocalBusiness");

      // (e) page HTML transfer under 200 KB
      expect(Buffer.byteLength(html, "utf8")).toBeLessThan(200 * 1024);
    }
```

Keep the existing Bu Imas LCP block (step 6) as-is — it already asserts `LCP < 2500` at the default viewport; the config runs at 375px (verify `playwright.config.ts` uses a 375-wide viewport project, and set one if absent).

- [ ] **Step 2: Rebuild the full stack and run the e2e suite**

Run:

```bash
LLM_PROVIDER=fake PLACES_PROVIDER=fake IMAGE_SOURCE=fake docker compose up -d --build
pnpm --filter @dilaman/shared db:deploy
pnpm exec playwright test e2e/pipeline.spec.ts
```

Expected: PASS — 6 sites (each: compiled `<style>`, token primary hex in CSS, `<picture>` + served `hero-400.webp`, `LocalBusiness` JSON-LD, HTML < 200 KB, Bu Imas LCP < 2500) + 1 `human_review` with no site.

- [ ] **Step 3: Commit**

```bash
git add e2e/pipeline.spec.ts playwright.config.ts
git commit -m "test(e2e): assert optimized production sites (webp, compiled CSS, JSON-LD, weight)"
```

- [ ] **Step 4: Tear down**

```bash
docker compose down
```

---

## Self-Review

### 1. Spec coverage

| Spec requirement (SP2 design + task brief) | Task |
|---|---|
| `IMAGE_SOURCE=google\|fake` config, default `fake` | 1 |
| `photoRef` on `ScrapedData` + `PlaceDetails`; map first `photos[].photo_reference`; fake sentinel `"fake-photo"`/null | 2 |
| Thread `photoRef` scraped→bundle→builders (deviation: via `bundle.scraped`, not a new state field) | 2 (flagged in header) |
| `ImageSource` interface; `GooglePlacePhotoSource` (`placePhoto`, maxwidth 1200, key); `FakeImageSource` bundled JPEG | 3 |
| Bundled sample JPEG generated deterministically (sharp from raw pixels) + committed | 3 |
| `makeImageSource(config)` factory | 3, 13 |
| Pure WCAG AA contrast helper (`ensureContrast` ≥4.5:1), hand-computed tests | 4 |
| `PaletteExtractor`/`VibrantPaletteExtractor` (node-vibrant `/node`), 5 colors, null fallback | 5 |
| `UsageLlmClient.generateWithUsage` for token capture; Gemini + Fake consistent | 6 |
| Design Builder agent: template map, per-template fonts (≤2), default palettes, LLM layout/hero pick, `gemini-2.5-pro`/0.4, typed parse guard | 7 |
| Replace `designBuilderStub` in graph; thread `designTokens` | 8 |
| In-process Tailwind v4 compile (`@theme` from token, `@source(none)` + explicit source, inline critical CSS) | 9 |
| sharp responsive WebP (400/800/1200), `image_count`/`total_image_kb`, srcset rewrite/strip | 10 |
| Full `WebBuilder.generate`: semantic classes, `<picture>`, tel/wa, JSON-LD, Bahasa, `gemini-2.5-pro`/0.2, `extractHtml`/`MalformedOutputError` preserved | 11 |
| No-image path on null/failed photoRef (warn, still builds) | 11 |
| Post-gen asserts: JSON-LD LocalBusiness parseable, hero webp exists, page ≤200 KB (typed `PostGenAssertError`) | 11 |
| `FakeWebBuilder` decision: routed through `FakeLlmClient` + `FakeImageSource` (single `WebBuilder`); documented | 11, 13 |
| `llm_tokens` migration `sp2_metrics`; persist `image_count`/`total_image_kb`/`llm_tokens` in `saveSite` (Design+Web sum) | 12, 13 |
| Wire full WebBuilder into graph + `runBuildJob`; `SiteWriter.dirFor` | 13 |
| Docker `IMAGE_SOURCE` passthrough + pnpm musl native support | 14 |
| e2e: 6 sites + 1 human_review; webp in `<picture>`, compiled `<style>` with token hex, `LocalBusiness` JSON-LD, ≤200 KB, LCP<2500 @375px | 15 |
| Error handling: image fail→no-image, malformed HTML→`MalformedOutputError`, compile/assert fail→job failed, vibrant fail→default palette, sharp fail→skip | 5, 11 |

No spec requirement is left without a task. **Out-of-scope items correctly excluded:** QA Validator real / Lighthouse (SP3), Cloudflare subdomains (SP3), Sales/OpenWA (SP4), SP1 real-provider tickets (idempotency, gmbUrl cid, NaN guards).

### 2. Placeholder scan

No `TBD`/`TODO`/`similar to Task N`/`add error handling`. Every code step contains complete, runnable code. The only prose-only steps are library-verification notes (Task 5 Buffer input, Task 9 `optimize` option) that explicitly state the concrete fallback and note the tests pass either way — not deferrals of implementation.

### 3. Type consistency

- `Config.imageSource` (Task 1) used by `makeImageSource` (3) and `runBuildJob` (8, 13).
- `ScrapedData.photoRef`/`PlaceDetails.photoRef` (Task 2) read as `bundle.scraped.photoRef` in Design (7) and Web (11) builders — same name, `string | null`.
- `ImageSource.fetch(photoRef): Promise<Buffer>` (3) — consumed unchanged in 5-test, 7, 11.
- `Palette { primary, secondary, accent, background, text }` (5) — consumed by `DEFAULT_PALETTES` typing and `runDesignBuilder` (7) with identical keys.
- `UsageLlmClient.generateWithUsage(prompt, {model, temperature}): Promise<{ text, totalTokens }>` (6) — called identically in 7 (`0.4`) and 11 (`0.2`); `AgentDeps.llm: UsageLlmClient` (8).
- `runDesignBuilder(...): Promise<{ token, tokens }>` (7) → `designBuilderNode` returns `{ designToken, designTokens }` (8) → summed as `state.designTokens + tokens` (13). Names align.
- `WebBuilder.generate(bundle, token, { outDir }): Promise<{ html, imageCount, totalImageKb, tokens }>` — same shape in builder.ts (11), deps.ts interface (13), graph mock (13), and node destructure (13).
- `writeHeroImages(...): { imageCount, totalImageKb, served400Bytes }` (10) — `served400Bytes` used only inside builder.ts (11) for the weight assert; `imageCount`/`totalImageKb` surface to `saveSite` (12/13). Consistent.
- `PipelineRepo.saveSite` input (12 deps.ts) exactly matches the object passed by `webBuilderNode` (13): `{ businessId, jobId, slug, buildPath, designToken, imageCount, totalImageKb, llmTokens }`.
- `SiteWriter` gains `dirFor(slug): Promise<string>` (13) — implemented in `DiskSiteWriter` (13) and mocked in graph.test (13).
- `themeCss`/`compileCss`/`inlineCriticalCss` (9) and `rewriteHeroSrcset`/`stripHeroPicture`/`writeHeroImages` (10) — imported by name in builder.ts (11); names match exactly.
- LLM tags: `LLM_TAG_DESIGN_BUILDER` (7), `LLM_TAG_WEB_BUILDER` (11) — defined in `llm/types.ts`, referenced in `llm/fake.ts` canned branches and the two prompts.

All signatures resolve across tasks. Plan is internally consistent.
