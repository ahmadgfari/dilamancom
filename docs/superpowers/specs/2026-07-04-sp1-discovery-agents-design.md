# SP1 — Discovery Agents + Fan-out — Design

**Date:** 2026-07-04
**Status:** Approved
**Parent:** `2026-07-03-mvp-decomposition-design.md` (SP1)
**Builds on:** SP0 walking skeleton (merged). PRD agent specs §6.2–6.5, §6.1.1–6.1.2.

## Goal

Replace the SP0 stubs for agents 1–4 (Scouter, Researcher, Scraper, Orchestrator) with real implementations that discover real Indonesian businesses from Google Places, enrich and validate them, and fan a locality out into one build job per business — each producing a site via the existing (SP0) real Web Builder. Introduces two provider abstractions (`LlmClient`, `PlacesProvider`) so provider and data source are config-swappable and fully fake-able for tests.

## Decisions

| Decision | Choice |
|---|---|
| Scope | Agents 1–4 real; 5 (Design) stub, 6 (Web Builder) real from SP0, 7–8 stub |
| Job model | Two-phase: discovery job (per locality) fans out to build jobs (per business) |
| LLM abstraction | New `LlmClient` interface; `GeminiClient` + `FakeLlmClient` built now; `DeepSeekClient` is a documented drop-in, NOT built in SP1 (YAGNI) |
| Data source | `PlacesProvider` interface; `GooglePlacesProvider` (real, free-tier) + `FakePlacesProvider` (tests/dev default) |
| Cloudflare subdomain provisioning | Deferred to SP3 (Orchestrator produces the slug only; no DNS call) |
| Dev cost control | `SCOUTER_MAX_RESULTS`, `SCOUTER_TARGET_PLACE_ID`, `LLM_PROVIDER`, `PLACES_PROVIDER` env knobs |

## Architecture

### Two-phase pipeline

SP0's single linear graph (agents 1→8) splits into a discovery phase and a per-business build phase:

```
POST /api/v1/jobs { locality, category? }
  → pipeline_jobs row: job_type="discovery", status="queued", locality set, business_id null
  → enqueue on the `discovery` BullMQ queue

DISCOVERY worker (consumes `discovery` queue):
  → Scouter: PlacesProvider.search(locality, category) → leads[]
             + LlmClient filter (drop leads with active websites, low quality)
             → cap to SCOUTER_MAX_RESULTS (dev)
  → for each surviving lead:
        create businesses row (upsert by placeId)
        create pipeline_jobs row: job_type="build", business_id, parent_job_id=<discovery id>, status="queued"
        enqueue on the `build` queue
  → discovery job status → "completed" (records child count)

BUILD worker (consumes `build` queue) runs the per-business LangGraph:
  researcher → scraper → orchestrator → designBuilder(stub)
    → webBuilder(real) → qaValidator(stub) → salesAgent(stub)
```

Rationale: Scouter is per-locality (one search yields many businesses); agents 2–8 are per-business. A single linear graph can't model one-to-many, so discovery is lifted into its own worker that fans out. The build graph is SP0's graph minus the scouter node, plus real researcher/scraper/orchestrator nodes.

### Schema changes (`pipeline_jobs`)

- `jobType String` (`@map("job_type")`) — `"discovery"` | `"build"`
- `parentJobId String?` (`@map("parent_job_id") @db.Uuid`) — self-relation to the discovery job
- New status values added to the app-level `JOB_STATUSES`: `"discovering"` (discovery phase running). Existing values unchanged.
- Queue change: SP0's single `PIPELINE_QUEUE = "pipeline"` is replaced by two constants `DISCOVERY_QUEUE = "discovery"` and `BUILD_QUEUE = "build"` in `@dilaman/shared`. The API enqueues discovery jobs; the discovery worker enqueues build jobs. Two BullMQ workers (may run in one process for dev).
- `businesses` table already has every field discovery populates (place_id, name, category, phone, rating, review_count, main_photo_url, lat, lng, address, hours, has_website, quality_score) — no column additions.

### Provider abstractions

**`LlmClient`** (`packages/worker/src/llm/` — LLM is a worker concern; the API never calls a model):
```
interface LlmClient {
  generate(prompt: string, opts: { model: string; temperature: number }): Promise<string>;
}
```
- `GeminiClient` — wraps `@google/genai`, maps to `generateContent({model, contents, config:{temperature}})`, 120s timeout + 1 retry (carried from GeminiWebBuilder). Logs `usageMetadata` token counts (OQ-5 data, LangSmith now enabled).
- `FakeLlmClient` — deterministic canned responses keyed by a tag in the prompt (so each agent's fake output is stable); used by all unit tests and `LLM_PROVIDER=fake`.
- `GeminiWebBuilder` is retrofitted to take an `LlmClient` instead of a raw `GenAiLike`, so the Web Builder and the new agents share one provider path.
- `DeepSeekClient` — NOT built. Documented: implement `LlmClient` against DeepSeek's OpenAI-compatible endpoint (`openai` SDK, baseURL `https://api.deepseek.com`, model `deepseek-chat`); note it forfeits Gemini explicit CAG context caching.

**`PlacesProvider`** (`packages/worker/src/places/`):
```
interface PlacesProvider {
  search(locality: string, category?: string): Promise<PlaceLead[]>;
  details(placeId: string): Promise<PlaceDetails>;
}
```
- `GooglePlacesProvider` — Google Places API (New) via `@googlemaps/google-maps-services-js`, **field masks** to request only needed fields (cost control, PRD §14). `search` = Text Search; `details` = Place Details.
- `FakePlacesProvider` — returns a fixed set of canned Bandung businesses (superset of the SP0 fixture); `SCOUTER_TARGET_PLACE_ID` returns just that one. Zero cost/key. Default for tests and dev.

### The four real agents (models/temps per PRD §6.1.1)

| Agent | Uses | Model / temp | In → Out |
|---|---|---|---|
| **Scouter** | PlacesProvider.search + LlmClient | Gemini 2.5 Flash / 0.1 | locality → filtered `BusinessLead[]` (drops active-website + low-quality per PRD §6.2) |
| **Researcher** | LlmClient | Gemini 2.5 Pro / 0.5 | lead → `BusinessProfile` (Bahasa description, inferred services, social hints, tone) |
| **Scraper** | PlacesProvider.details | no LLM | placeId → `ScrapedData` (phone, website status, main photo, hours, rating, review_count, coords, address) |
| **Orchestrator** | LlmClient | Gemini 2.5 Pro / 0.3 | merges lead+profile+scraped → validated `BusinessBundle` + slug + quality_score + decision (`proceed`/`human_review`) per PRD §6.5 |

Orchestrator quality formula (PRD §6.5): `0.3*has_photo + 0.2*has_phone + 0.2*has_address + 0.15*(rating>0) + 0.15*(review_count>5)`. `>=0.7` proceed; `0.4–0.7` retry Researcher once with broader search; `<0.4` set job status `human_review` and stop. Slug: lowercase, spaces→hyphens, strip specials, max 40 chars, 4-digit suffix on collision. No Cloudflare call (SP3).

## Data Flow (one locality, dev with fakes)

1. `POST /jobs {locality:"bandung-dago"}` → discovery job `queued`
2. discovery worker → Scouter → FakePlacesProvider returns e.g. 3 leads → LlmClient filter → 3 survive (or capped by `SCOUTER_MAX_RESULTS`)
3. 3 businesses upserted, 3 build jobs created (`parent_job_id` = discovery id), enqueued
4. each build job: Researcher (fake profile) → Scraper (fake details) → Orchestrator (bundle+slug+score, proceed) → Design stub → Web Builder (real/fake) writes `sites/<slug>/` → QA stub → Sales stub logs outreach
5. discovery job `completed` (child_count=3); each build job `completed`; 3 sites served by nginx

## Error Handling

- Discovery failure (Places search errors) → discovery job `failed` + errorLog; no child jobs.
- A single build job failing does NOT fail siblings or the parent (independent jobs, per-job try/catch + rethrow as SP0).
- Orchestrator `human_review` decision → build job status `human_review`, graph stops before Design (no site built); recorded for a future CMS queue.
- Places/LLM calls: timeout + 1 retry (carried pattern); quota/rate-limit errors surfaced in errorLog.
- Researcher retry (quality 0.4–0.7) capped at once to bound cost.

## Testing (Playwright-gated exit)

Unit (fakes, no network/DB):
- Scouter filter logic (drops active-website leads, respects SCOUTER_MAX_RESULTS, SCOUTER_TARGET_PLACE_ID pin)
- Researcher/Orchestrator prompt building + output parsing via FakeLlmClient
- Orchestrator quality_score formula + slug generation + collision suffix + decision thresholds
- GeminiClient/FakeLlmClient contract; GooglePlacesProvider field-mask request shape (mocked HTTP)

Integration (Postgres + Redis, fakes for external APIs):
- discovery job → N build jobs created with correct parent_job_id + business rows
- a build job runs end-to-end to a written site

e2e (full stack, `PLACES_PROVIDER=fake` `LLM_PROVIDER=fake`):
- POST locality → poll discovery to completed → assert child_count build jobs → each build job completes → each site loads via nginx (h1, tel, wa.me) → quality gating: a deliberately-low-quality fake business lands `human_review` (no site)
- ≥85% valid-business hit rate (PRD G6) on the fake sample set

Manual (real, human): run with `PLACES_PROVIDER=google` + real key against a real Bandung locality; eyeball a generated real-business site. Capture OQ-5 token cost.

## Out of Scope (SP1)

Cloudflare subdomain provisioning (SP3), Design Builder real (SP2), Web Builder full Vite+Tailwind+sharp (SP2 — SP1 keeps SP0's single-file spike), QA Validator real (SP3), Sales/OpenWA (SP4), DeepSeekClient impl (drop-in later), CMS human-review queue UI (post-MVP; SP1 just sets the status).

## Open Questions Carried

- OQ-5 (LLM cost/site): now measurable via GeminiClient usageMetadata + LangSmith — record during SP1 real run.
- OQ-6 (refresh cadence for stale data): post-MVP.
- Real Places field-mask SKU tuning to stay in free tier: validate during SP1 real run.

## Next Step

Opus writes the SP1 implementation plan (writing-plans), then subagent-driven build (Sonnet implementers, Opus reviews), Playwright-gated per task.
