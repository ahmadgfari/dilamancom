# SP2 — Build Agents (Production Sites) — Design

**Date:** 2026-07-04
**Status:** Approved
**Parent:** `2026-07-03-mvp-decomposition-design.md` (SP2)
**Builds on:** SP0 (walking skeleton) + SP1 (discovery + fan-out), both merged. PRD §6.6 (Design Builder), §6.7 (Web Builder), §6.1.1–6.1.2, §8.3.

## Goal

Replace the Design Builder stub (agent 5) and the SP0/SP1 single-file Gemini Web Builder spike (agent 6) with production implementations that turn a `BusinessBundle` into a polished, optimized static site: a real design system (palette extracted from the hero photo, WCAG-AA, category-appropriate fonts/template) driving a Gemini-generated Tailwind v4 site that is compiled in-process, image-optimized with sharp/WebP, and carries schema.org JSON-LD. Closes SP1's deferred gaps (JSON-LD missing, site polish, OQ-5 token capture).

## Decisions

| Decision | Choice |
|---|---|
| Web Builder generation | Gemini emits rich Tailwind v4 HTML (not template-fill, not a full Vite project) |
| Compile mechanism | In-process Tailwind v4 engine (no per-site Vite spawn) — scan classes → CSS → inline critical → minify |
| Token → CSS | DesignToken becomes the Tailwind v4 `@theme` (CSS vars); Gemini emits SEMANTIC classes (`bg-primary`, `text-accent`, `font-heading`); compile resolves them to the real palette |
| Hero image source | `ImageSource` abstraction: real = Google Place Photo API (official, in-ToS); fake = bundled sample `.jpg`. NO GMB/Maps HTML scraping (PRD §14) |
| Image + palette on fakes | sharp (WebP) + node-vibrant (palette) run REAL on whatever bytes `ImageSource` returns → zero-cost tests exercise real image code |
| Scope | Agents 5 + 6 real; 7 (QA) + 8 (Sales) stay stub; Cloudflare deferred to SP3 |

## Architecture

### Build graph (unchanged wiring, stubs→real for 5 and 6)

```
researcher → scraper → orchestrator → [proceed] → designBuilder → webBuilder → qaValidator(stub) → salesAgent(stub)
                                       [human_review] → END
```

Data flow: `BusinessBundle` → **designBuilder** produces `DesignToken` → **webBuilder** consumes `BusinessBundle` + `DesignToken` → optimized `sites/<slug>/`.

### New abstraction: `ImageSource` (`packages/worker/src/images/`)

```
interface ImageSource {
  fetch(photoRef: string): Promise<Buffer>;   // raw image bytes
}
```
- `GooglePlacePhotoSource` — real: calls the Google Place Photo endpoint with the `photoRef` (a photo reference from Place Details `photos[]`) + maxwidth + `GOOGLE_MAPS_API_KEY`. Billable Place Photo SKU (free tier).
- `FakeImageSource` — returns a bundled sample JPEG from `packages/worker/src/fixtures/` (a real small photo committed to the repo). Zero network/key.
- Selected by config `IMAGE_SOURCE=google|fake` (default `fake`), mirroring `LLM_PROVIDER`/`PLACES_PROVIDER`.

The `photoRef` originates in Scraper: `GooglePlacesProvider.details()` must surface the first `photos[].photo_reference` (currently it does not — SP1 maps only `mainPhotoUrl`). **This touches SP1 code**: add a nullable `photoRef` field to `ScrapedData`/`PlaceDetailsSchema` (small migration-free schema addition, both flow through the bundle), map it in `GooglePlacesProvider.details()`, and have `FakePlacesProvider` return a sentinel ref (e.g. `"fake-photo"`) that `FakeImageSource` recognizes and serves the bundled sample for. The build graph state threads `photoRef` from scraped → designBuilder/webBuilder.

### Design Builder (agent 5, real) — Gemini 2.5 Pro / 0.4 (PRD §6.1.1, §6.6)

Standalone `runDesignBuilder(bundle, deps: { llm, imageSource, paletteExtractor })` → `DesignToken` (schema already exists, SP0 `DesignTokenSchema`):
- **Template type** from `bundle.lead.category`: one of `restaurant|automotive|retail|services|generic` (generic = fallback).
- **Palette**: `paletteExtractor.extract(bytes)` runs **node-vibrant** on the hero photo bytes (from `ImageSource`) → 5 colors: primary, secondary, accent, background, text. Then a WCAG pass ensures text/background contrast ≥ 4.5:1 (auto-darken/lighten text if not). If no photo (null ref), fall back to a per-template default palette.
- **Fonts** by template: `barlow_condensed` (automotive/industrial), `inter` (retail/services/clean), `playfair` (restaurant/elegant). Max 2 families (heading + body). `layout_variant` + `hero_style` chosen per template.
- LLM used only for the subjective pick (layout variant / hero style / font pairing rationale) with model/temp exact; palette + template are deterministic code. Typed parse guard if it parses LLM JSON (sibling pattern).

New abstraction `PaletteExtractor` (`packages/worker/src/images/`): `extract(bytes): Promise<{primary,secondary,accent,background,text}>` — real wraps node-vibrant; a deterministic fake is unnecessary since node-vibrant runs on the fake bytes. WCAG contrast helper is pure + unit-tested.

### Web Builder full (agent 6, real) — Gemini 2.5 Pro / 0.2 (PRD §6.7)

Replaces `GeminiWebBuilder`'s single-file output. `WebBuilder.generate(bundle, token)` now:
1. **Generate**: Gemini emits a rich, mobile-first, semantic-HTML5 Tailwind v4 document using SEMANTIC classes (`bg-primary`, `text-accent`, `font-heading`, `font-body`), a `<picture>` hero slot referencing a known asset name, clickable `tel:`, a `wa.me` CTA, descriptive alt text, and a **schema.org LocalBusiness JSON-LD** `<script>`. Content in Bahasa Indonesia from the bundle; never fabricate facts.
2. **Images (sharp)**: fetch hero bytes via `ImageSource` → generate responsive WebP sizes (e.g. 400/800/1200w) → write to `sites/<slug>/` → rewrite the `<picture>`/`<img>` srcset to the local WebP assets. Populate `generated_sites.image_count` + `total_image_kb`.
3. **Compile (Tailwind v4, in-process)**: build a Tailwind `@theme` block from the DesignToken (`--color-primary: <hex>`, `--font-heading: <family>`, …) so semantic classes resolve; run the Tailwind v4 engine over the emitted HTML to produce only the CSS for used classes; **inline critical CSS into `<head>`**; minify. No external CSS file, no CDN.
4. **Post-generation asserts** (fail the build job with a clear error if any fail — closes SP1's JSON-LD gap): valid JSON-LD LocalBusiness present; hero WebP written; total page weight ≤ 200 KB (gzip target per PRD §6.7). These are Web-Builder-owned sanity checks; full QA (Playwright LCP/Lighthouse) remains SP3.

`FakeWebBuilder` is updated to still produce a valid optimized-shaped output (or is routed through the real pipeline with FakeLlmClient + FakeImageSource) so e2e stays fake-default and zero-cost. Simplest consistent choice wins at plan time.

### Metrics / OQ-5

- `generated_sites` already has `image_count`, `total_image_kb`, `lcp_ms`, `lighthouse_*` columns (PRD §8.3) — populate `image_count`/`total_image_kb` here; `lcp_ms`/`lighthouse_*` filled by SP3 QA.
- OQ-5 (LLM cost/site): `GeminiClient` already logs `usageMetadata`. Add a small `llm_tokens INT` column to `generated_sites` (migration) and persist the per-site total (Design + Web Builder) so cost is queryable.

## Error Handling

- `ImageSource.fetch` failure (network/quota/no photo) → Web Builder proceeds with a template-default hero / no-image layout (site still builds); log a warning; don't fail the whole job for a missing image.
- Gemini malformed HTML (no parseable `<html>`) → existing `MalformedOutputError`, not retried.
- Tailwind compile failure or a post-gen assert failure (missing JSON-LD, oversize page) → build job `failed` + errorLog (per SP1 job lifecycle); rethrow.
- node-vibrant failure on odd bytes → fall back to default palette, warn.
- sharp failure on a corrupt image → skip image optimization, warn, continue text site.

## Testing (Playwright-gated exit)

Unit (fakes; sharp + node-vibrant run real on the bundled sample photo):
- Design Builder: template-type mapping per category; palette extraction returns 5 colors; WCAG contrast helper adjusts to ≥4.5:1; font selection per template; model/temp exact; typed parse guard.
- Web Builder: prompt contains semantic-class + JSON-LD + Bahasa instructions; model/temp exact; sharp produces WebP at expected sizes; Tailwind compile turns `bg-primary` into CSS using the token color; critical CSS inlined; post-gen asserts fail on missing JSON-LD / oversize.
- ImageSource: FakeImageSource returns the bundled photo bytes; GooglePlacePhotoSource builds the correct request (mocked HTTP).

Integration (Postgres+Redis, fakes): a build job produces `sites/<slug>/index.html` with compiled CSS + a WebP asset; `generated_sites` rows have image_count/total_image_kb/llm_tokens populated.

e2e (full stack, all fakes, `bandung-dago`): fan-out still yields 6 sites + 1 human_review; each generated site now has — a `<picture>` with a real local `.webp`, compiled `<style>` (no raw utility classes leaking as the only styling), a `LocalBusiness` JSON-LD script, WCAG-AA palette applied, page ≤ 200 KB, LCP < 2.5s (375px). human_review still produces no site.

Manual (human): one real run (`LLM_PROVIDER=gemini` + `IMAGE_SOURCE=google` + `PLACES_PROVIDER=google`, real keys) on a real Bandung business; eyeball the polish upgrade vs the SP1 site; record OQ-5 token cost from `generated_sites.llm_tokens`.

## Out of Scope (SP2)

QA Validator real + Playwright LCP/Lighthouse gating (SP3), Cloudflare subdomain provisioning (SP3), Sales/OpenWA (SP4), the SP1 real-provider tickets (gmbUrl cid, hasWebsite-null, fan-out idempotency — SP2 doesn't touch them; still tracked for before-real-providers), CMS.

## Carried-Forward Tickets (from SP1, not addressed here)

- Discovery fan-out not idempotent (retry duplicates build jobs) — before enabling real providers.
- GooglePlacesProvider gmbUrl `?cid=` + `hasWebsite` null on real Text Search.
- `Number()` NaN guards (SCOUTER_MAX_RESULTS/PORT).
These remain open; SP2 adds `IMAGE_SOURCE` config in the same style.

## Next Step

Opus writes the SP2 implementation plan (writing-plans), then subagent-driven build (Sonnet implementers, Opus reviews), Playwright-gated per task.
