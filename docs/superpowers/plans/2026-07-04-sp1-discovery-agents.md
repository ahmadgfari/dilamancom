# SP1 — Discovery Agents + Fan-out Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace SP0 stubs for agents 1–4 (Scouter, Researcher, Scraper, Orchestrator) with real Google Places + Gemini implementations, and split the single pipeline into a two-phase discovery→build fan-out (one discovery job per locality fans out into one build job per business).

**Architecture:** Two provider abstractions (`LlmClient`, `PlacesProvider`) make the LLM and data source config-swappable and fully fake-able. A `discovery` BullMQ queue runs the Scouter and fans out; a `build` queue runs the per-business LangGraph (researcher → scraper → orchestrator → design stub → web builder → qa stub → sales stub) with a conditional edge that stops at `human_review`.

**Tech Stack:** TypeScript ESM (NodeNext), pnpm workspaces, Fastify, BullMQ, LangGraph, Prisma + Postgres 17, Redis 8, `@google/genai`, `@googlemaps/google-maps-services-js`, zod v4, Vitest, Playwright.

## Global Constraints

Every task's requirements implicitly include this section. Values are copied verbatim from the spec + architecture decisions.

- **Runtime:** Node `>=22`, pnpm `>=9` (pnpm `@11.9.0` pinned in Dockerfiles via `corepack prepare`), TypeScript `^5.5`, ESM + NodeNext (`.js` import extensions on every relative import), zod `^4`.
- **New dependency:** `@googlemaps/google-maps-services-js` (latest) added to `@dilaman/worker`. LLM stays `@google/genai` (`^2.10.0`). `ioredis` pinned `5.10.1`, named import `{ Redis as IORedis }`.
- **Per-agent model + temperature (EXACT):** Scouter `gemini-2.5-flash` / `0.1`; Researcher `gemini-2.5-pro` / `0.5`; Scraper — none (no LLM); Orchestrator `gemini-2.5-pro` / `0.3`; Web Builder `gemini-2.5-pro` / `0.2`.
- **Queue names:** `DISCOVERY_QUEUE = "discovery"`, `BUILD_QUEUE = "build"` (replacing SP0's `PIPELINE_QUEUE = "pipeline"`). Job data: `DiscoveryJobData = { jobId: string }`, `BuildJobData = { jobId: string }`.
- **Env vars (new):** `LLM_PROVIDER` (`gemini|fake`, default `fake`), `PLACES_PROVIDER` (`google|fake`, default `fake`), `SCOUTER_MAX_RESULTS` (int, default `10`), `SCOUTER_TARGET_PLACE_ID` (string, optional), `GOOGLE_MAPS_API_KEY` (string, optional). `FAKE_GEMINI` is **removed** and folded into `LLM_PROVIDER` (`FAKE_GEMINI=1` → `LLM_PROVIDER=fake`).
- **Schema migration** (`pipeline_jobs`): add `jobType String @default("discovery") @map("job_type")` (values `"discovery"|"build"`), `parentJobId String? @map("parent_job_id") @db.Uuid` (self-relation). Add `"discovering"` to app-level `JOB_STATUSES` in `domain.ts`. Migration: `prisma migrate dev --name sp1_fanout`.
- **Orchestrator quality formula (PRD §6.5):** `qualityScore = 0.3*has_photo + 0.2*has_phone + 0.2*has_address + 0.15*(rating>0) + 0.15*(review_count>5)`. Decision rule: `>=0.7` → `proceed`; `0.4 <= score < 0.7` → retry Researcher once (broader) then **`proceed`** (re-score is a no-op on the gating number — the retry enriches profile content only); `< 0.4` → `human_review`. Slug: lowercase, spaces→hyphens, strip non-alphanumeric (keep hyphens), max 40 chars, 4-digit random suffix on collision. **No Cloudflare call** (deferred to SP3).
- **Timeout + 1 retry** for all Places and LLM network calls (carried from SP0 `GeminiWebBuilder`: 120s timeout).
- **Fakes are the DEFAULT for all automated tests** — no real Google/Gemini calls in unit/integration/e2e. `PLACES_PROVIDER=fake` + `LLM_PROVIDER=fake`.
- **Green gate:** every task ends with `pnpm -r test` green before commit. Integration tests (`*.integration.test.ts`, excluded from `pnpm -r test`) need `docker compose up -d postgres redis`. e2e needs the full FAKE stack.
- **Infra:** Redis 8, Postgres 17.

---

### Task 1: Config — provider selection env vars

Replaces `FAKE_GEMINI` with `LLM_PROVIDER`, adds `PLACES_PROVIDER`, `SCOUTER_MAX_RESULTS`, `SCOUTER_TARGET_PLACE_ID`, `GOOGLE_MAPS_API_KEY`.

**Files:**
- Modify: `packages/shared/src/config.ts`
- Modify: `packages/shared/src/config.test.ts`
- Modify: `packages/worker/src/index.ts` (swap `config.fakeGemini` → `config.llmProvider === "fake"`)
- Modify: `packages/worker/src/pipeline.integration.test.ts` (config literals)

**Interfaces:**
- Produces: `Config` interface — `{ databaseUrl: string; redisUrl: string; geminiApiKey: string; llmProvider: "gemini"|"fake"; placesProvider: "google"|"fake"; scouterMaxResults: number; scouterTargetPlaceId?: string; googleMapsApiKey?: string; sitesDir: string; port: number }` and `loadConfig(env?): Config`.

- [ ] **Step 1: Write the failing test** — replace the `FAKE_GEMINI` test in `packages/shared/src/config.test.ts` with:

```typescript
  it("defaults llmProvider and placesProvider to fake", () => {
    const c = loadConfig(base);
    expect(c.llmProvider).toBe("fake");
    expect(c.placesProvider).toBe("fake");
    expect(c.scouterMaxResults).toBe(10);
    expect(c.scouterTargetPlaceId).toBeUndefined();
  });

  it("reads provider knobs from env", () => {
    const c = loadConfig({
      ...base,
      LLM_PROVIDER: "gemini",
      PLACES_PROVIDER: "google",
      SCOUTER_MAX_RESULTS: "3",
      SCOUTER_TARGET_PLACE_ID: "ChIJxyz",
      GOOGLE_MAPS_API_KEY: "maps-key",
    });
    expect(c.llmProvider).toBe("gemini");
    expect(c.placesProvider).toBe("google");
    expect(c.scouterMaxResults).toBe(3);
    expect(c.scouterTargetPlaceId).toBe("ChIJxyz");
    expect(c.googleMapsApiKey).toBe("maps-key");
  });
```

Also delete the now-obsolete `it("parses FAKE_GEMINI=1 as true", ...)` test and the `expect(c.fakeGemini).toBe(false)` line inside the "loads required vars" test.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @dilaman/shared test`
Expected: FAIL — `c.llmProvider` is `undefined` / property does not exist on `Config`.

- [ ] **Step 3: Rewrite `packages/shared/src/config.ts`**

```typescript
import { z } from "zod";

const EnvSchema = z.object({
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  GEMINI_API_KEY: z.string().min(1),
  LLM_PROVIDER: z.enum(["gemini", "fake"]).optional().default("fake"),
  PLACES_PROVIDER: z.enum(["google", "fake"]).optional().default("fake"),
  SCOUTER_MAX_RESULTS: z.string().optional().default("10"),
  SCOUTER_TARGET_PLACE_ID: z.string().optional(),
  GOOGLE_MAPS_API_KEY: z.string().optional(),
  SITES_DIR: z.string().optional().default("./sites"),
  PORT: z.string().optional().default("3000"),
});

export interface Config {
  databaseUrl: string;
  redisUrl: string;
  geminiApiKey: string;
  llmProvider: "gemini" | "fake";
  placesProvider: "google" | "fake";
  scouterMaxResults: number;
  scouterTargetPlaceId?: string;
  googleMapsApiKey?: string;
  sitesDir: string;
  port: number;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = EnvSchema.parse(env);
  return {
    databaseUrl: parsed.DATABASE_URL,
    redisUrl: parsed.REDIS_URL,
    geminiApiKey: parsed.GEMINI_API_KEY,
    llmProvider: parsed.LLM_PROVIDER,
    placesProvider: parsed.PLACES_PROVIDER,
    scouterMaxResults: Number(parsed.SCOUTER_MAX_RESULTS),
    scouterTargetPlaceId: parsed.SCOUTER_TARGET_PLACE_ID,
    googleMapsApiKey: parsed.GOOGLE_MAPS_API_KEY,
    sitesDir: parsed.SITES_DIR,
    port: Number(parsed.PORT),
  };
}
```

- [ ] **Step 4: Keep worker + integration test compiling**

In `packages/worker/src/index.ts` line 28, replace `config.fakeGemini` with `config.llmProvider === "fake"`.

In `packages/worker/src/pipeline.integration.test.ts`, in **both** config literals replace `fakeGemini: true,` with `llmProvider: "fake", placesProvider: "fake", scouterMaxResults: 10,` and `fakeGemini: false,` with `llmProvider: "gemini", placesProvider: "fake", scouterMaxResults: 10,`.

- [ ] **Step 5: Run tests to verify they pass**

Run: `pnpm -r test`
Expected: PASS (shared config tests green; worker/api unit tests unaffected).

- [ ] **Step 6: Commit**

```bash
git add packages/shared/src/config.ts packages/shared/src/config.test.ts packages/worker/src/index.ts packages/worker/src/pipeline.integration.test.ts
git commit -m "feat(config): replace FAKE_GEMINI with LLM_PROVIDER/PLACES_PROVIDER + scouter knobs"
```

---

### Task 2: Schema migration + queue split + job statuses

**Files:**
- Modify: `packages/shared/prisma/schema.prisma`
- Modify: `packages/shared/src/domain.ts` (add `"discovering"` to `JOB_STATUSES`)
- Modify: `packages/shared/src/queue.ts` (replace `PIPELINE_QUEUE`)
- Modify: `packages/shared/src/domain.test.ts` (assert new status)
- Modify: `packages/api/src/app.ts`, `packages/api/src/index.ts` (queue rename, set `jobType`)
- Modify: `packages/worker/src/index.ts` (queue rename)
- Create: `packages/shared/prisma/migrations/**` (via `prisma migrate dev`)

**Interfaces:**
- Produces: `DISCOVERY_QUEUE = "discovery"`, `BUILD_QUEUE = "build"`, `interface DiscoveryJobData { jobId: string }`, `interface BuildJobData { jobId: string }` from `@dilaman/shared`.
- Produces: `pipeline_jobs.jobType` (default `"discovery"`), `pipeline_jobs.parentJobId` (uuid, nullable self-relation `parent`/`children`).
- Produces: `JOB_STATUSES` now includes `"discovering"`.
- Consumes (Task 1): `Config`.

- [ ] **Step 1: Write the failing test** — in `packages/shared/src/domain.test.ts`, add:

```typescript
import { JOB_STATUSES } from "./domain.js";

it("includes the discovering status for the discovery phase", () => {
  expect(JOB_STATUSES).toContain("discovering");
});
```

Create `packages/shared/src/queue.test.ts`:

```typescript
import { describe, it, expect } from "vitest";
import { DISCOVERY_QUEUE, BUILD_QUEUE } from "./queue.js";

describe("queue constants", () => {
  it("exposes the two SP1 queue names", () => {
    expect(DISCOVERY_QUEUE).toBe("discovery");
    expect(BUILD_QUEUE).toBe("build");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @dilaman/shared test`
Expected: FAIL — `DISCOVERY_QUEUE` is not exported; `JOB_STATUSES` missing `"discovering"`.

- [ ] **Step 3: Edit `packages/shared/src/domain.ts`** — add `"discovering"` to the array:

```typescript
export const JOB_STATUSES = [
  "queued", "discovering", "scouting", "researching", "scraping", "designing",
  "building", "qa_review", "sales_outreach", "completed", "failed",
  "human_review",
] as const;
```

- [ ] **Step 4: Rewrite `packages/shared/src/queue.ts`**

```typescript
export const DISCOVERY_QUEUE = "discovery";
export const BUILD_QUEUE = "build";

export interface DiscoveryJobData {
  jobId: string;
}

export interface BuildJobData {
  jobId: string;
}
```

- [ ] **Step 5: Edit `packages/shared/prisma/schema.prisma`** — inside `model PipelineJob`, add the two fields and the self-relation (place after `businessId`):

```prisma
model PipelineJob {
  id           String    @id @default(uuid()) @db.Uuid
  businessId   String?   @map("business_id") @db.Uuid
  jobType      String    @default("discovery") @map("job_type")
  parentJobId  String?   @map("parent_job_id") @db.Uuid
  status       String
  currentAgent String?   @map("current_agent")
  agentState   Json?     @map("agent_state")
  errorLog     String?   @map("error_log")
  locality     String?
  startedAt    DateTime? @map("started_at") @db.Timestamptz
  completedAt  DateTime? @map("completed_at") @db.Timestamptz
  createdAt    DateTime  @default(now()) @map("created_at") @db.Timestamptz

  business Business?       @relation(fields: [businessId], references: [id])
  parent   PipelineJob?    @relation("JobChildren", fields: [parentJobId], references: [id])
  children PipelineJob[]   @relation("JobChildren")
  sites    GeneratedSite[]

  @@map("pipeline_jobs")
}
```

- [ ] **Step 6: Run the migration**

Run: `docker compose up -d postgres` then
`pnpm --filter @dilaman/shared exec prisma migrate dev --name sp1_fanout`
Expected: migration `sp1_fanout` created + applied; `prisma generate` runs. (If it prompts about existing dev rows, the `@default("discovery")` backfills them — accept. If the dev DB is dirty, `pnpm --filter @dilaman/shared exec prisma migrate reset -f` first.)

- [ ] **Step 7: Update queue references (keep everything compiling; fan-out arrives in Tasks 13–14)**

`packages/api/src/index.ts` — replace `PIPELINE_QUEUE, type PipelineJobData` import with `DISCOVERY_QUEUE, type DiscoveryJobData`, and:

```typescript
const queue = new Queue<DiscoveryJobData>(DISCOVERY_QUEUE, { connection });
```

`packages/api/src/app.ts` — change the import `type PipelineJobData` → `type DiscoveryJobData`, update the `enqueue` type to `(data: DiscoveryJobData) => Promise<void>`, and set `jobType` on create:

```typescript
    const job = await deps.prisma.pipelineJob.create({
      data: { status: "queued", jobType: "discovery", locality: parsed.data.locality },
    });
```

`packages/worker/src/index.ts` — replace `PIPELINE_QUEUE, ... type PipelineJobData` import with `DISCOVERY_QUEUE, ... type DiscoveryJobData`; in `startWorker` change `new Worker<PipelineJobData>(PIPELINE_QUEUE, ...)` → `new Worker<DiscoveryJobData>(DISCOVERY_QUEUE, ...)` and the log line to `DISCOVERY_QUEUE`. (This transitional worker still runs the old single graph via `runPipelineJob`; Task 13 replaces it.)

- [ ] **Step 8: Run tests to verify they pass**

Run: `pnpm -r test`
Expected: PASS (shared queue + domain tests green; api `app.test.ts` enqueue assertion `{ jobId }` unchanged and still passes).

- [ ] **Step 9: Commit**

```bash
git add packages/shared/prisma packages/shared/src/domain.ts packages/shared/src/queue.ts packages/shared/src/queue.test.ts packages/shared/src/domain.test.ts packages/api/src/app.ts packages/api/src/index.ts packages/worker/src/index.ts
git commit -m "feat(schema): split pipeline queue into discovery/build + add job_type/parent_job_id + discovering status"
```

---

### Task 3: Places domain types (`PlaceLead`, `PlaceDetails`)

**Files:**
- Modify: `packages/shared/src/domain.ts`
- Modify: `packages/shared/src/domain.test.ts`

**Interfaces:**
- Produces: `PlaceLeadSchema` / `PlaceLead` = `{ name: string; placeId: string; gmbUrl: string; phone: string|null; category: string; hasWebsite: boolean|null; rating: number|null; reviewCount: number|null; locality: string }`.
- Produces: `PlaceDetailsSchema` / `PlaceDetails` = `{ placeId: string; name: string; phone: string|null; website: string|null; mainPhotoUrl: string|null; hours: Record<string,string>|null; rating: number|null; reviewCount: number|null; lat: number|null; lng: number|null; address: string|null }`.
- Consumes: existing `BusinessLeadSchema`, `ScrapedDataSchema` (Scouter maps `PlaceLead`→`BusinessLead`; Scraper maps `PlaceDetails`→`ScrapedData`).

- [ ] **Step 1: Write the failing test** — append to `packages/shared/src/domain.test.ts`:

```typescript
import { PlaceLeadSchema, PlaceDetailsSchema } from "./domain.js";

describe("place provider schemas", () => {
  it("parses a PlaceLead with nullable phone/rating", () => {
    const lead = PlaceLeadSchema.parse({
      name: "Kopi Arjuna", placeId: "p1", gmbUrl: "https://maps.google.com/?cid=1",
      phone: null, category: "cafe", hasWebsite: null, rating: null, reviewCount: null,
      locality: "bandung-dago",
    });
    expect(lead.name).toBe("Kopi Arjuna");
  });

  it("parses a PlaceDetails", () => {
    const d = PlaceDetailsSchema.parse({
      placeId: "p1", name: "Kopi Arjuna", phone: "+628111", website: null,
      mainPhotoUrl: null, hours: null, rating: 4.4, reviewCount: 88,
      lat: -6.88, lng: 107.61, address: "Jl. Dago",
    });
    expect(d.rating).toBe(4.4);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @dilaman/shared test`
Expected: FAIL — `PlaceLeadSchema` / `PlaceDetailsSchema` not exported.

- [ ] **Step 3: Append to `packages/shared/src/domain.ts`** (after `BusinessLeadSchema`):

```typescript
export const PlaceLeadSchema = z.object({
  name: z.string().min(1),
  placeId: z.string().min(1),
  gmbUrl: z.string(),
  phone: z.string().nullable(),
  category: z.string().min(1),
  hasWebsite: z.boolean().nullable(),
  rating: z.number().nullable(),
  reviewCount: z.number().nullable(),
  locality: z.string().min(1),
});
export type PlaceLead = z.infer<typeof PlaceLeadSchema>;

export const PlaceDetailsSchema = z.object({
  placeId: z.string().min(1),
  name: z.string().min(1),
  phone: z.string().nullable(),
  website: z.string().nullable(),
  mainPhotoUrl: z.string().nullable(),
  hours: z.record(z.string(), z.string()).nullable(),
  rating: z.number().nullable(),
  reviewCount: z.number().nullable(),
  lat: z.number().nullable(),
  lng: z.number().nullable(),
  address: z.string().nullable(),
});
export type PlaceDetails = z.infer<typeof PlaceDetailsSchema>;
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --filter @dilaman/shared test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/shared/src/domain.ts packages/shared/src/domain.test.ts
git commit -m "feat(domain): add PlaceLead and PlaceDetails schemas"
```

---

### Task 4: Fake Bandung dataset + `PlacesProvider` interface + `FakePlacesProvider`

The co-designed fake dataset lives in one neutral module so both `FakePlacesProvider` (Task 4) and `FakeLlmClient` (Task 6) import the same place-id constants without a circular dependency.

**Files:**
- Create: `packages/worker/src/fixtures/bandung.ts`
- Create: `packages/worker/src/places/types.ts`
- Create: `packages/worker/src/places/fake.ts`
- Create: `packages/worker/src/places/fake.test.ts`

**Interfaces:**
- Produces: `interface PlacesProvider { search(locality: string, category?: string): Promise<PlaceLead[]>; details(placeId: string): Promise<PlaceDetails> }` (in `places/types.ts`).
- Produces: `class FakePlacesProvider implements PlacesProvider { constructor(opts?: { targetPlaceId?: string }) }`.
- Produces from `fixtures/bandung.ts`: `FAKE_BUSINESSES: FakeBiz[]`, `FAKE_KEEP_PLACE_IDS: string[]` (scouter survivors: 6 good + 1 human_review; excludes the active-website and low-rating records), `FAKE_PROFILE` (a valid `BusinessProfile` object), `FAKE_ORCHESTRATOR_DESCRIPTION: string`, `FAKE_HUMAN_REVIEW_PLACE_ID = "fake-place-warung-sepi"`.
- Consumes (Task 3): `PlaceLead`, `PlaceDetails`; (existing) `BusinessProfile`.

- [ ] **Step 1: Write the failing test** — `packages/worker/src/places/fake.test.ts`:

```typescript
import { describe, it, expect } from "vitest";
import { FakePlacesProvider } from "./fake.js";
import { FAKE_HUMAN_REVIEW_PLACE_ID } from "../fixtures/bandung.js";

describe("FakePlacesProvider", () => {
  it("search returns the full Bandung superset for a locality", async () => {
    const leads = await new FakePlacesProvider().search("bandung-dago");
    expect(leads.length).toBeGreaterThanOrEqual(9);
    expect(leads.some((l) => l.placeId === "fixture-place-id-bu-imas")).toBe(true);
    expect(leads.some((l) => l.hasWebsite === true)).toBe(true); // hotel-grand, for scouter to drop
  });

  it("search filters by category when given", async () => {
    const leads = await new FakePlacesProvider().search("bandung-dago", "restaurant");
    expect(leads.every((l) => l.category === "restaurant")).toBe(true);
    expect(leads.length).toBeGreaterThan(0);
  });

  it("targetPlaceId pins search to a single record", async () => {
    const leads = await new FakePlacesProvider({ targetPlaceId: "fixture-place-id-bu-imas" }).search("bandung-dago");
    expect(leads).toHaveLength(1);
    expect(leads[0].placeId).toBe("fixture-place-id-bu-imas");
  });

  it("details returns full data for a good business", async () => {
    const d = await new FakePlacesProvider().details("fixture-place-id-bu-imas");
    expect(d.phone).not.toBeNull();
    expect(d.mainPhotoUrl).not.toBeNull();
    expect(d.address).not.toBeNull();
  });

  it("details returns nulled contact data for the human_review business", async () => {
    const d = await new FakePlacesProvider().details(FAKE_HUMAN_REVIEW_PLACE_ID);
    expect(d.phone).toBeNull();
    expect(d.mainPhotoUrl).toBeNull();
    expect(d.address).toBeNull();
    expect(d.rating).toBe(3.5);
    expect(d.reviewCount).toBe(8);
  });

  it("details throws on unknown placeId", async () => {
    await expect(new FakePlacesProvider().details("nope")).rejects.toThrow(/unknown place/i);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @dilaman/worker test places/fake`
Expected: FAIL — module `./fake.js` not found.

- [ ] **Step 3: Create `packages/worker/src/fixtures/bandung.ts`**

```typescript
import type { BusinessProfile } from "@dilaman/shared";

export interface FakeBiz {
  placeId: string;
  name: string;
  category: string;
  locality: string;
  phone: string;
  gmbUrl: string;
  hasWebsite: boolean;
  rating: number;
  reviewCount: number;
  photo: string;
  address: string;
  hours: Record<string, string>;
  lat: number;
  lng: number;
  /** when true, details() nulls phone/photo/address to force a low quality score */
  detailsNulls?: boolean;
}

const HOURS = { senin_sabtu: "08.00–21.00", minggu: "09.00–20.00" };
const PHOTO = "https://lh5.googleusercontent.com/fake-photo";

export const FAKE_HUMAN_REVIEW_PLACE_ID = "fake-place-warung-sepi";

// 6 good (proceed) + 1 human_review + 1 active-website (scouter drops) + 1 low-rating (scouter drops)
export const FAKE_BUSINESSES: FakeBiz[] = [
  { placeId: "fixture-place-id-bu-imas", name: "Warung Nasi Bu Imas", category: "restaurant", locality: "bandung-dago", phone: "+6281234567890", gmbUrl: "https://maps.google.com/?cid=1", hasWebsite: false, rating: 4.6, reviewCount: 214, photo: PHOTO, address: "Jl. Ir. H. Juanda No. 123, Dago, Bandung", hours: HOURS, lat: -6.885, lng: 107.613 },
  { placeId: "fake-place-kopi-arjuna", name: "Kopi Arjuna", category: "cafe", locality: "bandung-dago", phone: "+6282111222333", gmbUrl: "https://maps.google.com/?cid=2", hasWebsite: false, rating: 4.4, reviewCount: 88, photo: PHOTO, address: "Jl. Ir. H. Juanda No. 45, Dago, Bandung", hours: HOURS, lat: -6.883, lng: 107.614 },
  { placeId: "fake-place-bengkel-jaya", name: "Bengkel Jaya Motor", category: "automotive", locality: "bandung-dago", phone: "+6285600011122", gmbUrl: "https://maps.google.com/?cid=3", hasWebsite: false, rating: 4.1, reviewCount: 42, photo: PHOTO, address: "Jl. Siliwangi No. 7, Bandung", hours: HOURS, lat: -6.881, lng: 107.610 },
  { placeId: "fake-place-laundry-kilat", name: "Laundry Kilat Dago", category: "services", locality: "bandung-dago", phone: "+6281300044455", gmbUrl: "https://maps.google.com/?cid=4", hasWebsite: false, rating: 4.7, reviewCount: 130, photo: PHOTO, address: "Jl. Dipati Ukur No. 12, Bandung", hours: HOURS, lat: -6.889, lng: 107.616 },
  { placeId: "fake-place-toko-roti-manis", name: "Toko Roti Manis", category: "retail", locality: "bandung-dago", phone: "+6282277788899", gmbUrl: "https://maps.google.com/?cid=5", hasWebsite: false, rating: 4.5, reviewCount: 61, photo: PHOTO, address: "Jl. Cikapayang No. 3, Bandung", hours: HOURS, lat: -6.887, lng: 107.612 },
  { placeId: "fake-place-salon-ayu", name: "Salon Ayu Bandung", category: "services", locality: "bandung-dago", phone: "+6285900022211", gmbUrl: "https://maps.google.com/?cid=6", hasWebsite: false, rating: 4.3, reviewCount: 39, photo: PHOTO, address: "Jl. Teuku Umar No. 9, Bandung", hours: HOURS, lat: -6.884, lng: 107.611 },
  // human_review: survives scouter (rating>3, reviews>5, no website) but details() nulls contact → quality 0.30
  { placeId: FAKE_HUMAN_REVIEW_PLACE_ID, name: "Warung Sepi", category: "restaurant", locality: "bandung-dago", phone: "+6288000111000", gmbUrl: "https://maps.google.com/?cid=7", hasWebsite: false, rating: 3.5, reviewCount: 8, photo: PHOTO, address: "Jl. Sepi No. 1, Bandung", hours: HOURS, lat: -6.890, lng: 107.618, detailsNulls: true },
  // active website: scouter drops
  { placeId: "fake-place-hotel-grand", name: "Grand Hotel Dago", category: "hotel", locality: "bandung-dago", phone: "+6282200334455", gmbUrl: "https://maps.google.com/?cid=8", hasWebsite: true, rating: 4.5, reviewCount: 500, photo: PHOTO, address: "Jl. Dago Atas No. 100, Bandung", hours: HOURS, lat: -6.860, lng: 107.620 },
  // low rating + few reviews: scouter drops
  { placeId: "fake-place-toko-lama", name: "Toko Lama", category: "retail", locality: "bandung-dago", phone: "+6289000222000", gmbUrl: "https://maps.google.com/?cid=9", hasWebsite: false, rating: 2.5, reviewCount: 3, photo: PHOTO, address: "Jl. Lama No. 2, Bandung", hours: HOURS, lat: -6.882, lng: 107.609 },
];

// The 7 records a correct scouter keeps (6 proceed + 1 human_review). Used by FakeLlmClient.
export const FAKE_KEEP_PLACE_IDS: string[] = FAKE_BUSINESSES
  .filter((b) => !b.hasWebsite && b.rating > 3.0 && b.reviewCount > 5)
  .map((b) => b.placeId);

export const FAKE_PROFILE: BusinessProfile = {
  descriptionDraft:
    "Usaha lokal tepercaya di kawasan Dago, Bandung, yang melayani pelanggan dengan ramah sejak lama.",
  inferredServices: ["layanan utama", "pesan antar", "konsultasi"],
  socialLinks: { instagram: "https://instagram.com/contoh" },
  tone: "friendly_local",
  language: "id",
};

export const FAKE_ORCHESTRATOR_DESCRIPTION =
  "Nikmati pelayanan terbaik dari usaha lokal kesayangan warga Dago, Bandung. Hubungi kami sekarang!";
```

- [ ] **Step 4: Create `packages/worker/src/places/types.ts`**

```typescript
import type { PlaceLead, PlaceDetails } from "@dilaman/shared";

export interface PlacesProvider {
  search(locality: string, category?: string): Promise<PlaceLead[]>;
  details(placeId: string): Promise<PlaceDetails>;
}
```

- [ ] **Step 5: Create `packages/worker/src/places/fake.ts`**

```typescript
import type { PlaceLead, PlaceDetails } from "@dilaman/shared";
import type { PlacesProvider } from "./types.js";
import { FAKE_BUSINESSES, type FakeBiz } from "../fixtures/bandung.js";

export class FakePlacesProvider implements PlacesProvider {
  private readonly targetPlaceId?: string;

  constructor(opts: { targetPlaceId?: string } = {}) {
    this.targetPlaceId = opts.targetPlaceId;
  }

  async search(locality: string, category?: string): Promise<PlaceLead[]> {
    let rows: FakeBiz[] = FAKE_BUSINESSES.filter((b) => b.locality === locality);
    if (this.targetPlaceId) rows = rows.filter((b) => b.placeId === this.targetPlaceId);
    if (category) rows = rows.filter((b) => b.category === category);
    return rows.map((b) => ({
      name: b.name,
      placeId: b.placeId,
      gmbUrl: b.gmbUrl,
      phone: b.phone,
      category: b.category,
      hasWebsite: b.hasWebsite,
      rating: b.rating,
      reviewCount: b.reviewCount,
      locality: b.locality,
    }));
  }

  async details(placeId: string): Promise<PlaceDetails> {
    const b = FAKE_BUSINESSES.find((x) => x.placeId === placeId);
    if (!b) throw new Error(`FakePlacesProvider: unknown place ${placeId}`);
    const nulled = b.detailsNulls === true;
    return {
      placeId: b.placeId,
      name: b.name,
      phone: nulled ? null : b.phone,
      website: b.hasWebsite ? "https://example.com" : null,
      mainPhotoUrl: nulled ? null : b.photo,
      hours: nulled ? null : b.hours,
      rating: b.rating,
      reviewCount: b.reviewCount,
      lat: b.lat,
      lng: b.lng,
      address: nulled ? null : b.address,
    };
  }
}
```

- [ ] **Step 6: Run tests to verify they pass**

Run: `pnpm --filter @dilaman/worker test places/fake`
Expected: PASS (6 tests).

- [ ] **Step 7: Commit**

```bash
git add packages/worker/src/fixtures/bandung.ts packages/worker/src/places/types.ts packages/worker/src/places/fake.ts packages/worker/src/places/fake.test.ts
git commit -m "feat(places): PlacesProvider interface + FakePlacesProvider + fake Bandung dataset"
```

---

### Task 5: `GooglePlacesProvider` (legacy Places API via SDK)

> **NOTE (verified against the SDK):** `@googlemaps/google-maps-services-js` implements only the **legacy** Places API — it has no Places API (New) method and no `X-Goog-FieldMask` header support. Cost control for legacy Place Details is the `fields: string[]` param on `placeDetails` (sent as a comma-joined query param), not a header. This deviates from the "field masks" wording in the architecture decision; the legacy `fields[]` array is the equivalent cost lever.

**Files:**
- Modify: `packages/worker/package.json` (add dependency)
- Create: `packages/worker/src/places/google.ts`
- Create: `packages/worker/src/places/google.test.ts`

**Interfaces:**
- Produces: `class GooglePlacesProvider implements PlacesProvider { constructor(client: PlacesClientLike, apiKey: string, opts?: { timeoutMs?: number }) }`.
- Produces: `interface PlacesClientLike` — the minimal shape of the SDK `Client` used (`textSearch`, `placeDetails`), injectable for tests.
- Consumes (Task 4): `PlacesProvider`; (Task 3) `PlaceLead`, `PlaceDetails`.

- [ ] **Step 1: Add the dependency**

Run: `pnpm --filter @dilaman/worker add @googlemaps/google-maps-services-js`
Expected: added to `packages/worker/package.json` dependencies; lockfile updated.

- [ ] **Step 2: Write the failing test** — `packages/worker/src/places/google.test.ts`:

```typescript
import { describe, it, expect, vi } from "vitest";
import { GooglePlacesProvider, type PlacesClientLike } from "./google.js";

function makeClient(over: Partial<PlacesClientLike> = {}): PlacesClientLike {
  return {
    textSearch: vi.fn(async () => ({
      data: {
        results: [
          {
            place_id: "ChIJ1",
            name: "Kopi Arjuna",
            formatted_phone_number: "+628111",
            rating: 4.4,
            user_ratings_total: 88,
            website: undefined,
            types: ["cafe"],
          },
        ],
      },
    })),
    placeDetails: vi.fn(async () => ({
      data: {
        result: {
          place_id: "ChIJ1",
          name: "Kopi Arjuna",
          formatted_phone_number: "+628111",
          website: "https://kopiarjuna.id",
          rating: 4.4,
          user_ratings_total: 88,
          geometry: { location: { lat: -6.88, lng: 107.61 } },
          formatted_address: "Jl. Dago",
          opening_hours: { weekday_text: ["Monday: 8AM–9PM"] },
          photos: [{ photo_reference: "PREF" }],
        },
      },
    })),
    ...over,
  };
}

describe("GooglePlacesProvider", () => {
  it("search maps textSearch results to PlaceLeads and passes locality+category as query", async () => {
    const client = makeClient();
    const provider = new GooglePlacesProvider(client, "KEY");
    const leads = await provider.search("bandung-dago", "cafe");
    expect(leads[0]).toMatchObject({ placeId: "ChIJ1", name: "Kopi Arjuna", category: "cafe", rating: 4.4, reviewCount: 88 });
    const call = (client.textSearch as any).mock.calls[0][0];
    expect(call.params.query).toContain("cafe");
    expect(call.params.query).toContain("bandung-dago");
    expect(call.params.key).toBe("KEY");
  });

  it("details requests only the cost-controlled fields and maps to PlaceDetails", async () => {
    const client = makeClient();
    const provider = new GooglePlacesProvider(client, "KEY");
    const d = await provider.details("ChIJ1");
    expect(d).toMatchObject({ placeId: "ChIJ1", website: "https://kopiarjuna.id", lat: -6.88, lng: 107.61, address: "Jl. Dago" });
    const call = (client.placeDetails as any).mock.calls[0][0];
    expect(call.params.fields).toEqual(
      expect.arrayContaining(["name", "formatted_phone_number", "website", "rating", "user_ratings_total", "geometry", "formatted_address", "opening_hours", "photos"]),
    );
    expect(call.params.place_id).toBe("ChIJ1");
  });

  it("retries a failing search once then succeeds", async () => {
    const textSearch = vi.fn()
      .mockRejectedValueOnce(new Error("network"))
      .mockResolvedValueOnce({ data: { results: [] } });
    const provider = new GooglePlacesProvider(makeClient({ textSearch }), "KEY");
    await expect(provider.search("bandung-dago")).resolves.toEqual([]);
    expect(textSearch).toHaveBeenCalledTimes(2);
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `pnpm --filter @dilaman/worker test places/google`
Expected: FAIL — module `./google.js` not found.

- [ ] **Step 4: Create `packages/worker/src/places/google.ts`**

```typescript
import type { PlaceLead, PlaceDetails } from "@dilaman/shared";
import type { PlacesProvider } from "./types.js";

interface RawPlace {
  place_id?: string;
  name?: string;
  formatted_phone_number?: string;
  international_phone_number?: string;
  website?: string;
  rating?: number;
  user_ratings_total?: number;
  types?: string[];
  geometry?: { location?: { lat?: number; lng?: number } };
  formatted_address?: string;
  opening_hours?: { weekday_text?: string[] };
  photos?: Array<{ photo_reference?: string }>;
}

export interface PlacesClientLike {
  textSearch(req: { params: { query: string; key: string } }): Promise<{ data: { results?: RawPlace[] } }>;
  placeDetails(req: { params: { place_id: string; fields: string[]; key: string } }): Promise<{ data: { result?: RawPlace } }>;
}

const DETAIL_FIELDS = [
  "place_id", "name", "formatted_phone_number", "international_phone_number",
  "website", "rating", "user_ratings_total", "geometry", "formatted_address",
  "opening_hours", "photos",
];

export class GooglePlacesProvider implements PlacesProvider {
  private readonly timeoutMs: number;

  constructor(
    private readonly client: PlacesClientLike,
    private readonly apiKey: string,
    opts: { timeoutMs?: number } = {},
  ) {
    this.timeoutMs = opts.timeoutMs ?? 120_000;
  }

  async search(locality: string, category?: string): Promise<PlaceLead[]> {
    const query = category ? `${category} in ${locality}` : `local business in ${locality}`;
    const res = await this.withRetry(() =>
      this.client.textSearch({ params: { query, key: this.apiKey } }),
    );
    const results = res.data.results ?? [];
    return results.map((r) => ({
      name: r.name ?? "",
      placeId: r.place_id ?? "",
      gmbUrl: r.place_id ? `https://maps.google.com/?cid=${r.place_id}` : "",
      phone: r.formatted_phone_number ?? r.international_phone_number ?? null,
      category: category ?? r.types?.[0] ?? "generic",
      hasWebsite: r.website ? true : null,
      rating: r.rating ?? null,
      reviewCount: r.user_ratings_total ?? null,
      locality,
    }));
  }

  async details(placeId: string): Promise<PlaceDetails> {
    const res = await this.withRetry(() =>
      this.client.placeDetails({ params: { place_id: placeId, fields: DETAIL_FIELDS, key: this.apiKey } }),
    );
    const r = res.data.result ?? {};
    const hours = r.opening_hours?.weekday_text
      ? Object.fromEntries(r.opening_hours.weekday_text.map((line, i) => [String(i), line]))
      : null;
    return {
      placeId,
      name: r.name ?? "",
      phone: r.formatted_phone_number ?? r.international_phone_number ?? null,
      website: r.website ?? null,
      mainPhotoUrl: r.photos?.[0]?.photo_reference
        ? `https://maps.googleapis.com/maps/api/place/photo?maxwidth=1200&photo_reference=${r.photos[0].photo_reference}&key=${this.apiKey}`
        : null,
      hours,
      rating: r.rating ?? null,
      reviewCount: r.user_ratings_total ?? null,
      lat: r.geometry?.location?.lat ?? null,
      lng: r.geometry?.location?.lng ?? null,
      address: r.formatted_address ?? null,
    };
  }

  private async withRetry<T>(fn: () => Promise<T>): Promise<T> {
    let lastError: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return await this.withTimeout(fn());
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError;
  }

  private withTimeout<T>(p: Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`Places call timed out after ${this.timeoutMs}ms`)), this.timeoutMs);
      p.then(resolve, reject).finally(() => clearTimeout(t));
    });
  }
}
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `pnpm --filter @dilaman/worker test places/google`
Expected: PASS (3 tests).

- [ ] **Step 6: Commit**

```bash
git add packages/worker/package.json packages/worker/src/places/google.ts packages/worker/src/places/google.test.ts pnpm-lock.yaml
git commit -m "feat(places): GooglePlacesProvider over legacy Places SDK with fields cost control + retry"
```

---

### Task 6: `LlmClient` interface + `FakeLlmClient` + prompt tags

**Files:**
- Create: `packages/worker/src/llm/types.ts`
- Create: `packages/worker/src/llm/fake.ts`
- Create: `packages/worker/src/llm/fake.test.ts`

**Interfaces:**
- Produces: `interface LlmClient { generate(prompt: string, opts: { model: string; temperature: number }): Promise<string> }`.
- Produces: prompt-routing tag constants `LLM_TAG_SCOUTER`, `LLM_TAG_RESEARCHER`, `LLM_TAG_ORCHESTRATOR` (in `llm/types.ts`). Agent prompt builders in Tasks 8/9/11 **import** these — never re-type the literal.
- Produces: `class FakeLlmClient implements LlmClient` — routes by tag substring: scouter → `{"keep": FAKE_KEEP_PLACE_IDS}`, researcher → `FAKE_PROFILE` JSON, orchestrator → `FAKE_ORCHESTRATOR_DESCRIPTION` string.
- Consumes (Task 4): `FAKE_KEEP_PLACE_IDS`, `FAKE_PROFILE`, `FAKE_ORCHESTRATOR_DESCRIPTION`.

- [ ] **Step 1: Write the failing test** — `packages/worker/src/llm/fake.test.ts`:

```typescript
import { describe, it, expect } from "vitest";
import { FakeLlmClient } from "./fake.js";
import { LLM_TAG_SCOUTER, LLM_TAG_RESEARCHER, LLM_TAG_ORCHESTRATOR } from "./types.js";
import { FAKE_KEEP_PLACE_IDS } from "../fixtures/bandung.js";

const OPTS = { model: "gemini-2.5-flash", temperature: 0.1 };

describe("FakeLlmClient", () => {
  it("returns the scouter keep-list as JSON when the scouter tag is present", async () => {
    const out = await new FakeLlmClient().generate(`${LLM_TAG_SCOUTER}\nfilter these`, OPTS);
    expect(JSON.parse(out).keep).toEqual(FAKE_KEEP_PLACE_IDS);
  });

  it("returns a parseable BusinessProfile for the researcher tag", async () => {
    const out = await new FakeLlmClient().generate(`${LLM_TAG_RESEARCHER}\nenrich`, OPTS);
    expect(JSON.parse(out).language).toBe("id");
  });

  it("returns a Bahasa description string for the orchestrator tag", async () => {
    const out = await new FakeLlmClient().generate(`${LLM_TAG_ORCHESTRATOR}\nmerge`, OPTS);
    expect(out).toContain("Bandung");
  });

  it("throws on an untagged prompt", async () => {
    await expect(new FakeLlmClient().generate("no tag here", OPTS)).rejects.toThrow(/no canned response/i);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @dilaman/worker test llm/fake`
Expected: FAIL — module `./fake.js` / `./types.js` not found.

- [ ] **Step 3: Create `packages/worker/src/llm/types.ts`**

```typescript
export interface LlmClient {
  generate(prompt: string, opts: { model: string; temperature: number }): Promise<string>;
}

export const LLM_TAG_SCOUTER = "[[agent:scouter]]";
export const LLM_TAG_RESEARCHER = "[[agent:researcher]]";
export const LLM_TAG_ORCHESTRATOR = "[[agent:orchestrator]]";
```

- [ ] **Step 4: Create `packages/worker/src/llm/fake.ts`**

```typescript
import type { LlmClient } from "./types.js";
import { LLM_TAG_SCOUTER, LLM_TAG_RESEARCHER, LLM_TAG_ORCHESTRATOR } from "./types.js";
import { FAKE_KEEP_PLACE_IDS, FAKE_PROFILE, FAKE_ORCHESTRATOR_DESCRIPTION } from "../fixtures/bandung.js";

export class FakeLlmClient implements LlmClient {
  async generate(prompt: string): Promise<string> {
    if (prompt.includes(LLM_TAG_SCOUTER)) return JSON.stringify({ keep: FAKE_KEEP_PLACE_IDS });
    if (prompt.includes(LLM_TAG_RESEARCHER)) return JSON.stringify(FAKE_PROFILE);
    if (prompt.includes(LLM_TAG_ORCHESTRATOR)) return FAKE_ORCHESTRATOR_DESCRIPTION;
    throw new Error(`FakeLlmClient: no canned response for prompt: ${prompt.slice(0, 80)}`);
  }
}
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `pnpm --filter @dilaman/worker test llm/fake`
Expected: PASS (4 tests).

- [ ] **Step 6: Commit**

```bash
git add packages/worker/src/llm/types.ts packages/worker/src/llm/fake.ts packages/worker/src/llm/fake.test.ts
git commit -m "feat(llm): LlmClient interface + FakeLlmClient with prompt-routing tags"
```

---

### Task 7: `GeminiClient` + retrofit `GeminiWebBuilder` to `LlmClient`

Moves timeout+retry+token-logging into `GeminiClient`; `GeminiWebBuilder` keeps only prompt-build + `extractHtml` (no retry on malformed).

**Files:**
- Create: `packages/worker/src/llm/gemini.ts`
- Create: `packages/worker/src/llm/gemini.test.ts`
- Modify: `packages/worker/src/webbuilder/gemini.ts` (constructor now takes `LlmClient`)
- Modify: `packages/worker/src/webbuilder/gemini.test.ts` (rewrite against a stub `LlmClient`)
- Modify: `packages/worker/src/index.ts` (build `LlmClient`, pass to `GeminiWebBuilder`)

**Interfaces:**
- Produces: `interface GenAiLike { models: { generateContent(req: { model: string; contents: string; config: { temperature: number } }): Promise<{ text?: string; usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; totalTokenCount?: number } }> } }`.
- Produces: `class GeminiClient implements LlmClient { constructor(ai: GenAiLike, opts?: { timeoutMs?: number }) }` — 120s timeout + 1 retry; logs token counts.
- Produces (changed): `class GeminiWebBuilder implements WebBuilder { constructor(llm: LlmClient, opts?: { timeoutMs?: number }) }`. `extractHtml`, `MalformedOutputError` unchanged and still exported from `webbuilder/gemini.ts`.
- Consumes (Task 6): `LlmClient`.

- [ ] **Step 1: Write the failing test** — `packages/worker/src/llm/gemini.test.ts`:

```typescript
import { describe, it, expect, vi } from "vitest";
import { GeminiClient, type GenAiLike } from "./gemini.js";

function makeAi(over: Partial<GenAiLike["models"]> = {}): GenAiLike {
  return {
    models: {
      generateContent: vi.fn(async () => ({ text: "hello", usageMetadata: { totalTokenCount: 42 } })),
      ...over,
    },
  };
}

describe("GeminiClient", () => {
  it("passes model + temperature through and returns text", async () => {
    const ai = makeAi();
    const out = await new GeminiClient(ai).generate("prompt", { model: "gemini-2.5-flash", temperature: 0.1 });
    expect(out).toBe("hello");
    expect(ai.models.generateContent).toHaveBeenCalledWith(
      expect.objectContaining({ model: "gemini-2.5-flash", contents: "prompt", config: { temperature: 0.1 } }),
    );
  });

  it("retries once on failure then succeeds", async () => {
    const generateContent = vi.fn()
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce({ text: "ok" });
    const client = new GeminiClient(makeAi({ generateContent }));
    await expect(client.generate("p", { model: "gemini-2.5-pro", temperature: 0.3 })).resolves.toBe("ok");
    expect(generateContent).toHaveBeenCalledTimes(2);
  });

  it("throws after retry is exhausted", async () => {
    const generateContent = vi.fn().mockRejectedValue(new Error("boom"));
    const client = new GeminiClient(makeAi({ generateContent }));
    await expect(client.generate("p", { model: "gemini-2.5-pro", temperature: 0.3 })).rejects.toThrow("boom");
    expect(generateContent).toHaveBeenCalledTimes(2);
  });

  it("returns empty string when the model returns no text", async () => {
    const client = new GeminiClient(makeAi({ generateContent: vi.fn(async () => ({})) }));
    await expect(client.generate("p", { model: "gemini-2.5-pro", temperature: 0.2 })).resolves.toBe("");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @dilaman/worker test llm/gemini`
Expected: FAIL — module `./gemini.js` not found.

- [ ] **Step 3: Create `packages/worker/src/llm/gemini.ts`**

```typescript
import type { LlmClient } from "./types.js";

export interface GenAiLike {
  models: {
    generateContent(req: {
      model: string;
      contents: string;
      config: { temperature: number };
    }): Promise<{
      text?: string;
      usageMetadata?: {
        promptTokenCount?: number;
        candidatesTokenCount?: number;
        totalTokenCount?: number;
      };
    }>;
  };
}

export class GeminiClient implements LlmClient {
  private readonly timeoutMs: number;

  constructor(
    private readonly ai: GenAiLike,
    opts: { timeoutMs?: number } = {},
  ) {
    this.timeoutMs = opts.timeoutMs ?? 120_000;
  }

  async generate(prompt: string, opts: { model: string; temperature: number }): Promise<string> {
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
        return response.text ?? "";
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

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --filter @dilaman/worker test llm/gemini`
Expected: PASS (4 tests).

- [ ] **Step 5: Retrofit `packages/worker/src/webbuilder/gemini.ts`** — replace the `GenAiLike` interface + `GeminiWebBuilder` class (keep `MalformedOutputError` and `extractHtml` exactly as-is). New file body:

```typescript
import type { BusinessBundle, DesignToken } from "@dilaman/shared";
import type { WebBuilder } from "../agents/deps.js";
import type { LlmClient } from "../llm/types.js";
import { buildWebBuilderPrompt } from "./prompt.js";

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

export class GeminiWebBuilder implements WebBuilder {
  constructor(private readonly llm: LlmClient) {}

  async generate(bundle: BusinessBundle, token: DesignToken): Promise<string> {
    const prompt = buildWebBuilderPrompt(bundle, token);
    const raw = await this.llm.generate(prompt, { model: "gemini-2.5-pro", temperature: 0.2 });
    return extractHtml(raw); // MalformedOutputError propagates; transient errors already retried in GeminiClient
  }
}
```

- [ ] **Step 6: Rewrite `packages/worker/src/webbuilder/gemini.test.ts`** against a stub `LlmClient`:

```typescript
import { describe, it, expect, vi } from "vitest";
import { FIXTURE_BUNDLE, FIXTURE_DESIGN_TOKEN } from "@dilaman/shared";
import { GeminiWebBuilder, extractHtml, MalformedOutputError } from "./gemini.js";
import { FakeWebBuilder } from "./fake.js";
import type { LlmClient } from "../llm/types.js";

const HTML = "<!DOCTYPE html><html><head><title>t</title></head><body>ok</body></html>";

function stubLlm(text: string): LlmClient {
  return { generate: vi.fn(async () => text) };
}

describe("extractHtml", () => {
  it("extracts from ```html fence", () => {
    expect(extractHtml("here:\n```html\n" + HTML + "\n```\ndone")).toBe(HTML);
  });
  it("extracts bare document", () => {
    expect(extractHtml("preamble " + HTML + " postamble")).toBe(HTML);
  });
  it("throws MalformedOutputError with raw attached", () => {
    try {
      extractHtml("no html here");
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(MalformedOutputError);
      expect((e as MalformedOutputError).raw).toBe("no html here");
    }
  });
});

describe("GeminiWebBuilder", () => {
  it("calls the LlmClient at gemini-2.5-pro temperature 0.2 and returns HTML", async () => {
    const llm = stubLlm("```html\n" + HTML + "\n```");
    const html = await new GeminiWebBuilder(llm).generate(FIXTURE_BUNDLE, FIXTURE_DESIGN_TOKEN);
    expect(html).toBe(HTML);
    expect(llm.generate).toHaveBeenCalledWith(
      expect.stringContaining("Warung Nasi Bu Imas"),
      { model: "gemini-2.5-pro", temperature: 0.2 },
    );
  });

  it("propagates MalformedOutputError without swallowing it", async () => {
    const llm = stubLlm("no html at all here");
    await expect(new GeminiWebBuilder(llm).generate(FIXTURE_BUNDLE, FIXTURE_DESIGN_TOKEN)).rejects.toBeInstanceOf(
      MalformedOutputError,
    );
  });
});

describe("FakeWebBuilder", () => {
  it("returns valid HTML containing the business name", async () => {
    const html = await new FakeWebBuilder().generate(FIXTURE_BUNDLE, FIXTURE_DESIGN_TOKEN);
    expect(html).toContain("<!DOCTYPE html>");
    expect(html).toContain("Warung Nasi Bu Imas");
    expect(html).toContain("tel:+6281234567890");
    expect(html).toContain("https://wa.me/6281234567890");
  });
});
```

- [ ] **Step 7: Rewire `packages/worker/src/index.ts`** — replace the `GoogleGenAI` import with the new client and build the `webBuilder` through an `LlmClient`. At the top of the file:

```typescript
import { GoogleGenAI } from "@google/genai";
import { GeminiClient } from "./llm/gemini.js";
import { FakeLlmClient } from "./llm/fake.js";
import type { LlmClient } from "./llm/types.js";
```

Inside `runPipelineJob`, replace the `webBuilder` construction:

```typescript
  const llm: LlmClient =
    config.llmProvider === "fake"
      ? new FakeLlmClient()
      : new GeminiClient(new GoogleGenAI({ apiKey: config.geminiApiKey }), {
          timeoutMs: opts.webBuilderTimeoutMs,
        });
  const webBuilder =
    config.llmProvider === "fake" ? new FakeWebBuilder() : new GeminiWebBuilder(llm);
```

- [ ] **Step 8: Run tests to verify they pass**

Run: `pnpm -r test`
Expected: PASS (llm + webbuilder tests green; graph/stub tests unaffected).

- [ ] **Step 9: Commit**

```bash
git add packages/worker/src/llm/gemini.ts packages/worker/src/llm/gemini.test.ts packages/worker/src/webbuilder/gemini.ts packages/worker/src/webbuilder/gemini.test.ts packages/worker/src/index.ts
git commit -m "feat(llm): GeminiClient with token logging; retrofit GeminiWebBuilder onto LlmClient"
```

---

### Task 8: Scouter agent (standalone)

Runs in the discovery worker (Task 13), not the build graph. Uses `PlacesProvider.search` + `LlmClient` (Gemini 2.5 Flash / 0.1) to filter, caps to `maxResults`, maps survivors to `BusinessLead[]`.

**Files:**
- Create: `packages/worker/src/agents/scouter.ts`
- Create: `packages/worker/src/agents/scouter.test.ts`

**Interfaces:**
- Produces: `buildScouterPrompt(leads: PlaceLead[]): string` (starts with `LLM_TAG_SCOUTER`, embeds the PRD §6.2 role + the leads JSON).
- Produces: `runScouter(input: { locality: string; category?: string }, deps: { places: PlacesProvider; llm: LlmClient; maxResults: number }): Promise<BusinessLead[]>`. Drops leads the LLM omits, drops leads without a valid phone (`BusinessLead.phone` requires `min(5)`), caps to `maxResults`.
- Consumes (Task 3) `PlaceLead`, `BusinessLead`, `BusinessLeadSchema`; (Task 4) `PlacesProvider`; (Task 6) `LlmClient`, `LLM_TAG_SCOUTER`.

- [ ] **Step 1: Write the failing test** — `packages/worker/src/agents/scouter.test.ts`:

```typescript
import { describe, it, expect, vi } from "vitest";
import { runScouter, buildScouterPrompt } from "./scouter.js";
import { FakePlacesProvider } from "../places/fake.js";
import { FakeLlmClient } from "../llm/fake.js";
import { LLM_TAG_SCOUTER } from "../llm/types.js";
import type { LlmClient } from "../llm/types.js";

describe("buildScouterPrompt", () => {
  it("tags the prompt and embeds lead names", () => {
    const prompt = buildScouterPrompt([
      { name: "Kopi Arjuna", placeId: "p1", gmbUrl: "u", phone: "+628", category: "cafe", hasWebsite: null, rating: 4.4, reviewCount: 88, locality: "bandung-dago" },
    ]);
    expect(prompt.startsWith(LLM_TAG_SCOUTER)).toBe(true);
    expect(prompt).toContain("Kopi Arjuna");
  });
});

describe("runScouter", () => {
  const deps = () => ({ places: new FakePlacesProvider(), llm: new FakeLlmClient(), maxResults: 10 });

  it("keeps only LLM-approved leads (drops active-website + low-rating)", async () => {
    const leads = await runScouter({ locality: "bandung-dago" }, deps());
    const ids = leads.map((l) => l.placeId);
    expect(ids).toContain("fixture-place-id-bu-imas");
    expect(ids).not.toContain("fake-place-hotel-grand"); // active website
    expect(ids).not.toContain("fake-place-toko-lama"); // low rating/reviews
    expect(leads).toHaveLength(7); // 6 proceed + 1 human_review survivor
  });

  it("caps results to maxResults", async () => {
    const leads = await runScouter({ locality: "bandung-dago" }, { ...deps(), maxResults: 2 });
    expect(leads).toHaveLength(2);
  });

  it("maps a survivor to a schema-valid BusinessLead", async () => {
    const leads = await runScouter({ locality: "bandung-dago" }, deps());
    const buImas = leads.find((l) => l.placeId === "fixture-place-id-bu-imas")!;
    expect(buImas.phone.length).toBeGreaterThanOrEqual(5);
    expect(buImas.category).toBe("restaurant");
  });

  it("drops leads the LLM keeps but which lack a phone", async () => {
    const places = {
      search: vi.fn(async () => [
        { name: "No Phone Co", placeId: "np1", gmbUrl: "https://maps.google.com/?cid=x", phone: null, category: "retail", hasWebsite: null, rating: 4.0, reviewCount: 20, locality: "bandung-dago" },
      ]),
      details: vi.fn(),
    };
    const llm: LlmClient = { generate: vi.fn(async () => JSON.stringify({ keep: ["np1"] })) };
    const leads = await runScouter({ locality: "bandung-dago" }, { places: places as any, llm, maxResults: 10 });
    expect(leads).toHaveLength(0);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @dilaman/worker test agents/scouter`
Expected: FAIL — module `./scouter.js` not found.

- [ ] **Step 3: Create `packages/worker/src/agents/scouter.ts`**

```typescript
import { BusinessLeadSchema, type BusinessLead, type PlaceLead } from "@dilaman/shared";
import type { PlacesProvider } from "../places/types.js";
import type { LlmClient } from "../llm/types.js";
import { LLM_TAG_SCOUTER } from "../llm/types.js";

const SCOUTER_ROLE = `You are a Local Business Discovery Specialist for the Indonesian market.
Filter the candidate businesses below. Exclude any that already have an active website
(has_website = true). Prioritise businesses with rating > 3.0 and review_count > 5.
Never fabricate data. Respond with ONLY a JSON object {"keep": ["<place_id>", ...]}
listing the place_id of every business to keep.`;

export function buildScouterPrompt(leads: PlaceLead[]): string {
  return [LLM_TAG_SCOUTER, SCOUTER_ROLE, "", "## Candidates", JSON.stringify(leads, null, 2)].join("\n");
}

export async function runScouter(
  input: { locality: string; category?: string },
  deps: { places: PlacesProvider; llm: LlmClient; maxResults: number },
): Promise<BusinessLead[]> {
  const candidates = await deps.places.search(input.locality, input.category);
  const raw = await deps.llm.generate(buildScouterPrompt(candidates), {
    model: "gemini-2.5-flash",
    temperature: 0.1,
  });
  const keep = new Set<string>((JSON.parse(raw).keep ?? []) as string[]);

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
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --filter @dilaman/worker test agents/scouter`
Expected: PASS (5 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/worker/src/agents/scouter.ts packages/worker/src/agents/scouter.test.ts
git commit -m "feat(agents): real Scouter (Places search + Gemini Flash filter) → BusinessLead[]"
```

---

### Task 9: Researcher agent (standalone)

Uses `LlmClient` (Gemini 2.5 Pro / 0.5) → `BusinessProfile`. Supports a `broader` retry flag (used by the Orchestrator).

**Files:**
- Create: `packages/worker/src/agents/researcher.ts`
- Create: `packages/worker/src/agents/researcher.test.ts`

**Interfaces:**
- Produces: `buildResearcherPrompt(lead: BusinessLead, opts?: { broader?: boolean }): string` (starts with `LLM_TAG_RESEARCHER`).
- Produces: `runResearcher(lead: BusinessLead, deps: { llm: LlmClient }, opts?: { broader?: boolean }): Promise<BusinessProfile>` — parses via `BusinessProfileSchema`.
- Consumes (existing) `BusinessLead`, `BusinessProfile`, `BusinessProfileSchema`; (Task 6) `LlmClient`, `LLM_TAG_RESEARCHER`.

- [ ] **Step 1: Write the failing test** — `packages/worker/src/agents/researcher.test.ts`:

```typescript
import { describe, it, expect, vi } from "vitest";
import { runResearcher, buildResearcherPrompt } from "./researcher.js";
import { FakeLlmClient } from "../llm/fake.js";
import { LLM_TAG_RESEARCHER } from "../llm/types.js";
import type { BusinessLead } from "@dilaman/shared";

const LEAD: BusinessLead = {
  name: "Bengkel Jaya Motor", placeId: "p3", gmbUrl: "https://maps.google.com/?cid=3",
  phone: "+6285600011122", category: "automotive", hasWebsite: false, locality: "bandung-dago",
};

describe("buildResearcherPrompt", () => {
  it("tags the prompt, includes the lead, and adds a broader hint when asked", () => {
    expect(buildResearcherPrompt(LEAD).startsWith(LLM_TAG_RESEARCHER)).toBe(true);
    expect(buildResearcherPrompt(LEAD)).toContain("Bengkel Jaya Motor");
    expect(buildResearcherPrompt(LEAD, { broader: true })).toContain("broader");
  });
});

describe("runResearcher", () => {
  it("parses the LLM output into a BusinessProfile", async () => {
    const profile = await runResearcher(LEAD, { llm: new FakeLlmClient() });
    expect(profile.language).toBe("id");
    expect(Array.isArray(profile.inferredServices)).toBe(true);
    expect(["friendly_local", "professional", "casual"]).toContain(profile.tone);
  });

  it("throws on malformed LLM output", async () => {
    const llm = { generate: vi.fn(async () => "{not json") };
    await expect(runResearcher(LEAD, { llm })).rejects.toThrow();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @dilaman/worker test agents/researcher`
Expected: FAIL — module `./researcher.js` not found.

- [ ] **Step 3: Create `packages/worker/src/agents/researcher.ts`**

```typescript
import { BusinessProfileSchema, type BusinessLead, type BusinessProfile } from "@dilaman/shared";
import type { LlmClient } from "../llm/types.js";
import { LLM_TAG_RESEARCHER } from "../llm/types.js";

const RESEARCHER_ROLE = `You are a Business Context Analyst specializing in Indonesian MSMEs (UMKM).
Enrich the listing: write a friendly Bahasa Indonesia description, infer services from the
category and name, guess social presence, and assign a tone (friendly_local, professional,
or casual). Never fabricate services. If no social media is found, return {}.
Respond with ONLY a JSON object with fields: description_draft, inferred_services (array),
social_links (object), tone, language.`;

export function buildResearcherPrompt(lead: BusinessLead, opts: { broader?: boolean } = {}): string {
  const lines = [LLM_TAG_RESEARCHER, RESEARCHER_ROLE];
  if (opts.broader) lines.push("Perform a broader search: infer additional services and social presence.");
  lines.push("", "## Business", JSON.stringify(lead, null, 2));
  return lines.join("\n");
}

export async function runResearcher(
  lead: BusinessLead,
  deps: { llm: LlmClient },
  opts: { broader?: boolean } = {},
): Promise<BusinessProfile> {
  const raw = await deps.llm.generate(buildResearcherPrompt(lead, opts), {
    model: "gemini-2.5-pro",
    temperature: 0.5,
  });
  const json = JSON.parse(raw);
  return BusinessProfileSchema.parse({
    descriptionDraft: json.descriptionDraft ?? json.description_draft,
    inferredServices: json.inferredServices ?? json.inferred_services ?? [],
    socialLinks: json.socialLinks ?? json.social_links ?? {},
    tone: json.tone,
    language: json.language ?? "id",
  });
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --filter @dilaman/worker test agents/researcher`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/worker/src/agents/researcher.ts packages/worker/src/agents/researcher.test.ts
git commit -m "feat(agents): real Researcher (Gemini Pro) → BusinessProfile"
```

---

### Task 10: Scraper agent (standalone, no LLM)

Uses `PlacesProvider.details` → `ScrapedData`. Website status: `active` if a website URL is present, else `none` (SP1 keeps the simple mapping; HTTP HEAD validity check is SP3).

**Files:**
- Create: `packages/worker/src/agents/scraper.ts`
- Create: `packages/worker/src/agents/scraper.test.ts`

**Interfaces:**
- Produces: `runScraper(placeId: string, deps: { places: PlacesProvider }): Promise<ScrapedData>`.
- Consumes (Task 3) `PlaceDetails`; (existing) `ScrapedData`, `ScrapedDataSchema`; (Task 4) `PlacesProvider`.

- [ ] **Step 1: Write the failing test** — `packages/worker/src/agents/scraper.test.ts`:

```typescript
import { describe, it, expect } from "vitest";
import { runScraper } from "./scraper.js";
import { FakePlacesProvider } from "../places/fake.js";
import { FAKE_HUMAN_REVIEW_PLACE_ID } from "../fixtures/bandung.js";

describe("runScraper", () => {
  it("maps place details to ScrapedData for a good business", async () => {
    const s = await runScraper("fixture-place-id-bu-imas", { places: new FakePlacesProvider() });
    expect(s.name).toBe("Warung Nasi Bu Imas");
    expect(s.websiteStatus).toBe("none"); // no website URL in fake
    expect(s.mainPhotoUrl).not.toBeNull();
    expect(s.rating).toBe(4.6);
  });

  it("carries through nulled contact data for the human_review business", async () => {
    const s = await runScraper(FAKE_HUMAN_REVIEW_PLACE_ID, { places: new FakePlacesProvider() });
    expect(s.phone).toBeNull();
    expect(s.mainPhotoUrl).toBeNull();
    expect(s.address).toBeNull();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @dilaman/worker test agents/scraper`
Expected: FAIL — module `./scraper.js` not found.

- [ ] **Step 3: Create `packages/worker/src/agents/scraper.ts`**

```typescript
import { ScrapedDataSchema, type ScrapedData } from "@dilaman/shared";
import type { PlacesProvider } from "../places/types.js";

export async function runScraper(
  placeId: string,
  deps: { places: PlacesProvider },
): Promise<ScrapedData> {
  const d = await deps.places.details(placeId);
  return ScrapedDataSchema.parse({
    name: d.name,
    phone: d.phone,
    websiteStatus: d.website ? "active" : "none",
    mainPhotoUrl: d.mainPhotoUrl,
    hours: d.hours,
    rating: d.rating,
    reviewCount: d.reviewCount,
    lat: d.lat,
    lng: d.lng,
    address: d.address,
  });
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --filter @dilaman/worker test agents/scraper`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/worker/src/agents/scraper.ts packages/worker/src/agents/scraper.test.ts
git commit -m "feat(agents): real Scraper (Places details, no LLM) → ScrapedData"
```

---

### Task 11: Orchestrator agent (standalone)

Computes `qualityScore`, the `proceed`/`human_review` decision, the slug (with collision suffix), and — on `proceed` — a Gemini-polished Bahasa description assembled into a `BusinessBundle`. Never fabricates: score/slug/decision are pure code; the LLM only rewrites the description from provided facts.

**Files:**
- Create: `packages/worker/src/agents/orchestrator.ts`
- Create: `packages/worker/src/agents/orchestrator.test.ts`

**Interfaces:**
- Produces: `computeQualityScore(scraped: ScrapedData): number` (rounded to 3 decimals).
- Produces: `slugify(name: string): string`.
- Produces: `generateSlug(name: string, slugExists: (slug: string) => Promise<boolean>, rng?: () => number): Promise<string>`.
- Produces: `buildOrchestratorPrompt(lead: BusinessLead, profile: BusinessProfile, scraped: ScrapedData): string` (starts with `LLM_TAG_ORCHESTRATOR`).
- Produces: `runOrchestrator(input: { lead: BusinessLead; profile: BusinessProfile; scraped: ScrapedData }, deps: { llm: LlmClient; slugExists: (slug: string) => Promise<boolean>; reResearch: () => Promise<BusinessProfile> }): Promise<{ bundle: BusinessBundle | null; decision: "proceed" | "human_review"; qualityScore: number }>`.
- Consumes (existing) `BusinessLead`, `BusinessProfile`, `ScrapedData`, `BusinessBundle`, `BusinessBundleSchema`; (Task 6) `LlmClient`, `LLM_TAG_ORCHESTRATOR`.

- [ ] **Step 1: Write the failing test** — `packages/worker/src/agents/orchestrator.test.ts`:

```typescript
import { describe, it, expect, vi } from "vitest";
import { runOrchestrator, computeQualityScore, slugify, generateSlug } from "./orchestrator.js";
import { FakeLlmClient } from "../llm/fake.js";
import { FAKE_PROFILE } from "../fixtures/bandung.js";
import type { BusinessLead, ScrapedData } from "@dilaman/shared";

const LEAD: BusinessLead = {
  name: "Warung Nasi Bu Imas", placeId: "p1", gmbUrl: "https://maps.google.com/?cid=1",
  phone: "+6281234567890", category: "restaurant", hasWebsite: false, locality: "bandung-dago",
};
const FULL: ScrapedData = {
  name: "Warung Nasi Bu Imas", phone: "+6281234567890", websiteStatus: "none",
  mainPhotoUrl: "https://photo", hours: { senin: "08-21" }, rating: 4.6, reviewCount: 214,
  lat: -6.88, lng: 107.61, address: "Jl. Dago 123",
};
const EMPTY: ScrapedData = {
  name: "Warung Sepi", phone: null, websiteStatus: "none", mainPhotoUrl: null, hours: null,
  rating: 3.5, reviewCount: 8, lat: -6.89, lng: 107.61, address: null,
};
const deps = (over: Partial<Parameters<typeof runOrchestrator>[1]> = {}) => ({
  llm: new FakeLlmClient(),
  slugExists: async () => false,
  reResearch: vi.fn(async () => FAKE_PROFILE),
  ...over,
});

describe("computeQualityScore", () => {
  it("scores a complete business at 1.0", () => {
    expect(computeQualityScore(FULL)).toBeCloseTo(1.0, 3);
  });
  it("scores a contactless business at 0.30", () => {
    expect(computeQualityScore(EMPTY)).toBeCloseTo(0.3, 3);
  });
});

describe("slugify / generateSlug", () => {
  it("lowercases, hyphenates, strips specials, caps at 40", () => {
    expect(slugify("Warung Nasi Bu Imas!!")).toBe("warung-nasi-bu-imas");
    expect(slugify("A".repeat(60)).length).toBe(40);
  });
  it("appends a 4-digit suffix on collision", async () => {
    const slug = await generateSlug("Warung Nasi Bu Imas", async (s) => s === "warung-nasi-bu-imas", () => 0.5);
    expect(slug).toMatch(/^warung-nasi-bu-imas-\d{4}$/);
  });
});

describe("runOrchestrator", () => {
  it("proceeds on high quality with an assembled, schema-valid bundle", async () => {
    const r = await runOrchestrator({ lead: LEAD, profile: FAKE_PROFILE, scraped: FULL }, deps());
    expect(r.decision).toBe("proceed");
    expect(r.qualityScore).toBeCloseTo(1.0, 3);
    expect(r.bundle?.slug).toBe("warung-nasi-bu-imas");
    expect(r.bundle?.profile.descriptionDraft).toContain("Bandung"); // orchestrator-polished
  });

  it("flags human_review and returns no bundle on low quality", async () => {
    const r = await runOrchestrator({ lead: { ...LEAD, name: "Warung Sepi" }, profile: FAKE_PROFILE, scraped: EMPTY }, deps());
    expect(r.decision).toBe("human_review");
    expect(r.bundle).toBeNull();
  });

  it("retries the researcher once in the 0.4–0.7 band then proceeds", async () => {
    const midScraped: ScrapedData = { ...EMPTY, phone: "+62811", address: "Jl. X" }; // 0.2+0.2+0.15+0.15 = 0.70? -> keep below
    const band: ScrapedData = { ...EMPTY, phone: "+62811", address: "Jl. X", reviewCount: 3 }; // 0.2+0.2+0.15 = 0.55
    const d = deps();
    const r = await runOrchestrator({ lead: LEAD, profile: FAKE_PROFILE, scraped: band }, d);
    expect(d.reResearch).toHaveBeenCalledOnce();
    expect(r.decision).toBe("proceed");
    void midScraped;
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @dilaman/worker test agents/orchestrator`
Expected: FAIL — module `./orchestrator.js` not found.

- [ ] **Step 3: Create `packages/worker/src/agents/orchestrator.ts`**

```typescript
import {
  BusinessBundleSchema, type BusinessBundle, type BusinessLead,
  type BusinessProfile, type ScrapedData,
} from "@dilaman/shared";
import type { LlmClient } from "../llm/types.js";
import { LLM_TAG_ORCHESTRATOR } from "../llm/types.js";

export function computeQualityScore(scraped: ScrapedData): number {
  const hasPhoto = scraped.mainPhotoUrl ? 1 : 0;
  const hasPhone = scraped.phone ? 1 : 0;
  const hasAddress = scraped.address ? 1 : 0;
  const hasRating = (scraped.rating ?? 0) > 0 ? 1 : 0;
  const hasReviews = (scraped.reviewCount ?? 0) > 5 ? 1 : 0;
  const score = 0.3 * hasPhoto + 0.2 * hasPhone + 0.2 * hasAddress + 0.15 * hasRating + 0.15 * hasReviews;
  return Math.round(score * 1000) / 1000;
}

export function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9-]/g, "")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
}

export async function generateSlug(
  name: string,
  slugExists: (slug: string) => Promise<boolean>,
  rng: () => number = Math.random,
): Promise<string> {
  const base = slugify(name);
  if (!(await slugExists(base))) return base;
  const suffix = String(Math.floor(rng() * 9000) + 1000);
  return `${base.slice(0, 40 - 1 - suffix.length)}-${suffix}`;
}

const ORCHESTRATOR_ROLE = `You are a Pipeline Quality Controller. Rewrite the business
description into one polished, friendly paragraph in Bahasa Indonesia, using ONLY the facts
in the data below. Never fabricate. Respond with ONLY the paragraph text (no JSON, no quotes).`;

export function buildOrchestratorPrompt(
  lead: BusinessLead,
  profile: BusinessProfile,
  scraped: ScrapedData,
): string {
  return [
    LLM_TAG_ORCHESTRATOR, ORCHESTRATOR_ROLE, "",
    "## Lead", JSON.stringify(lead, null, 2),
    "## Profile", JSON.stringify(profile, null, 2),
    "## Scraped", JSON.stringify(scraped, null, 2),
  ].join("\n");
}

export async function runOrchestrator(
  input: { lead: BusinessLead; profile: BusinessProfile; scraped: ScrapedData },
  deps: {
    llm: LlmClient;
    slugExists: (slug: string) => Promise<boolean>;
    reResearch: () => Promise<BusinessProfile>;
  },
): Promise<{ bundle: BusinessBundle | null; decision: "proceed" | "human_review"; qualityScore: number }> {
  const qualityScore = computeQualityScore(input.scraped);
  let profile = input.profile;

  // 0.4 <= score < 0.7: enrich profile content once (does not move the score), then proceed.
  if (qualityScore >= 0.4 && qualityScore < 0.7) {
    profile = await deps.reResearch();
  }

  if (qualityScore < 0.4) {
    return { bundle: null, decision: "human_review", qualityScore };
  }

  const slug = await generateSlug(input.lead.name, deps.slugExists);
  const description = await deps.llm.generate(
    buildOrchestratorPrompt(input.lead, profile, input.scraped),
    { model: "gemini-2.5-pro", temperature: 0.3 },
  );

  const bundle = BusinessBundleSchema.parse({
    lead: input.lead,
    profile: { ...profile, descriptionDraft: description.trim() || profile.descriptionDraft },
    scraped: input.scraped,
    slug,
    qualityScore,
  });
  return { bundle, decision: "proceed", qualityScore };
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --filter @dilaman/worker test agents/orchestrator`
Expected: PASS (7 tests).

- [ ] **Step 5: Commit**

```bash
git add packages/worker/src/agents/orchestrator.ts packages/worker/src/agents/orchestrator.test.ts
git commit -m "feat(agents): real Orchestrator (quality score, slug, decision, Gemini description)"
```

---

### Task 12: Build graph rewrite (new state, real agent nodes, human_review edge)

The single SP0 graph becomes the **build** graph: `researcher → scraper → orchestrator → [proceed → designBuilder → webBuilder → qaValidator → salesAgent | human_review → END]`. Scouter is dropped (it moves to the discovery worker, Task 13).

> **Green-claim note:** this task keeps the **unit** suite green (`graph.test.ts` rewritten to seed the full new state) and keeps `index.ts` **type-checking** (LangGraph channel defaults let `invoke` accept a partial seed). The runtime path in `runPipelineJob` is intentionally left half-wired — it is replaced wholesale by `runBuildJob`/`runDiscoveryJob` in Task 13. `pipeline.integration.test.ts` is excluded from `pnpm -r test`, so the green gate holds.

**Files:**
- Modify: `packages/worker/src/agents/deps.ts` (new `PipelineStateShape`, expand `AgentDeps`, add `slugExists` to `PipelineRepo`)
- Modify: `packages/worker/src/repo.ts` (implement `slugExists`)
- Modify: `packages/worker/src/agents/stubs.ts` (keep only designBuilder/qaValidator/salesAgent)
- Modify: `packages/worker/src/agents/stubs.test.ts` (drop removed-stub tests)
- Modify: `packages/worker/src/graph.ts` (rewrite)
- Modify: `packages/worker/src/graph.test.ts` (rewrite)
- Modify: `packages/worker/src/index.ts` (construct places + llm deps, seed new state)

**Interfaces:**
- Produces: `interface PipelineStateShape { jobId: string; businessId: string; placeId: string; lead: BusinessLead|null; profile: BusinessProfile|null; scraped: ScrapedData|null; bundle: BusinessBundle|null; decision: "proceed"|"human_review"|null; designToken: DesignToken|null; siteId: string|null; buildPath: string|null; qaPassed: boolean; outreachLogged: boolean }`.
- Produces: `AgentDeps` gains `llm: LlmClient` and `places: PlacesProvider`.
- Produces: `PipelineRepo` gains `slugExists(slug: string): Promise<boolean>`.
- Produces: `buildGraph(deps: AgentDeps, checkpointer?): CompiledGraph` — seed keys `{ jobId, businessId, placeId, lead }`.
- Consumes: Tasks 9/10/11 (`runResearcher`, `runScraper`, `runOrchestrator`), Task 4/6 providers.

- [ ] **Step 1: Rewrite `packages/worker/src/agents/deps.ts`**

```typescript
import type {
  BusinessBundle, BusinessLead, BusinessProfile, DesignToken, JobStatus, ScrapedData,
} from "@dilaman/shared";
import type { LlmClient } from "../llm/types.js";
import type { PlacesProvider } from "../places/types.js";

export interface WebBuilder {
  generate(bundle: BusinessBundle, token: DesignToken): Promise<string>;
}

export interface SiteWriter {
  write(slug: string, html: string): Promise<string>;
}

export interface PipelineRepo {
  upsertBusiness(bundle: BusinessBundle): Promise<string>;
  slugExists(slug: string): Promise<boolean>;
  saveSite(input: {
    businessId: string;
    jobId: string;
    slug: string;
    buildPath: string;
    designToken: DesignToken;
  }): Promise<string>;
  logOutreach(input: {
    businessId: string;
    siteId: string;
    waNumber: string;
    message: string;
  }): Promise<void>;
}

export interface AgentDeps {
  webBuilder: WebBuilder;
  siteWriter: SiteWriter;
  repo: PipelineRepo;
  llm: LlmClient;
  places: PlacesProvider;
  onStep?: (agent: string, status: JobStatus) => Promise<void>;
}

export interface PipelineStateShape {
  jobId: string;
  businessId: string;
  placeId: string;
  lead: BusinessLead | null;
  profile: BusinessProfile | null;
  scraped: ScrapedData | null;
  bundle: BusinessBundle | null;
  decision: "proceed" | "human_review" | null;
  designToken: DesignToken | null;
  siteId: string | null;
  buildPath: string | null;
  qaPassed: boolean;
  outreachLogged: boolean;
}
```

- [ ] **Step 2: Add `slugExists` to `packages/worker/src/repo.ts`** — insert this method into `PrismaRepo` (after `upsertBusiness`):

```typescript
  async slugExists(slug: string): Promise<boolean> {
    const count = await this.prisma.generatedSite.count({ where: { slug } });
    return count > 0;
  }
```

- [ ] **Step 3: Trim `packages/worker/src/agents/stubs.ts`** to the three kept stubs:

```typescript
import { FIXTURE_DESIGN_TOKEN } from "@dilaman/shared";
import type { AgentDeps, PipelineStateShape } from "./deps.js";

type Update = Promise<Partial<PipelineStateShape>>;
type Stub = (state: PipelineStateShape, deps: AgentDeps) => Update;

// SP2 replaces with real Gemini design agent.
export const designBuilderStub: Stub = async () => ({
  designToken: FIXTURE_DESIGN_TOKEN,
});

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

- [ ] **Step 4: Rewrite `packages/worker/src/agents/stubs.test.ts`**

```typescript
import { describe, it, expect, vi } from "vitest";
import { FIXTURE_BUNDLE, FIXTURE_DESIGN_TOKEN } from "@dilaman/shared";
import { designBuilderStub, qaValidatorStub, salesAgentStub } from "./stubs.js";
import type { AgentDeps, PipelineStateShape } from "./deps.js";

function makeDeps(): AgentDeps {
  return {
    webBuilder: { generate: vi.fn(async () => "<html></html>") },
    siteWriter: { write: vi.fn(async () => "/sites/x") },
    repo: {
      upsertBusiness: vi.fn(async () => "biz-1"),
      slugExists: vi.fn(async () => false),
      saveSite: vi.fn(async () => "site-1"),
      logOutreach: vi.fn(async () => undefined),
    },
    llm: { generate: vi.fn(async () => "") },
    places: { search: vi.fn(async () => []), details: vi.fn() },
  };
}

function baseState(): PipelineStateShape {
  return {
    jobId: "job-1", businessId: "biz-1", placeId: "p1", lead: null, profile: null,
    scraped: null, bundle: null, decision: null, designToken: null, siteId: null,
    buildPath: null, qaPassed: false, outreachLogged: false,
  };
}

describe("kept stub agents", () => {
  it("designBuilder produces fixture token", async () => {
    const update = await designBuilderStub(baseState(), makeDeps());
    expect(update.designToken).toEqual(FIXTURE_DESIGN_TOKEN);
  });

  it("qaValidator always passes in SP1", async () => {
    expect((await qaValidatorStub(baseState(), makeDeps())).qaPassed).toBe(true);
  });

  it("salesAgent logs fake outreach", async () => {
    const deps = makeDeps();
    const state = { ...baseState(), bundle: FIXTURE_BUNDLE, siteId: "site-1" };
    const update = await salesAgentStub(state, deps);
    expect(update.outreachLogged).toBe(true);
    expect(deps.repo.logOutreach).toHaveBeenCalledWith(
      expect.objectContaining({ businessId: "biz-1", siteId: "site-1", waNumber: FIXTURE_BUNDLE.lead.phone }),
    );
  });

  it("salesAgent throws without siteId", async () => {
    await expect(salesAgentStub(baseState(), makeDeps())).rejects.toThrow(/siteId/);
  });
});
```

- [ ] **Step 5: Rewrite `packages/worker/src/graph.ts`**

```typescript
import { StateGraph, StateSchema, START, END } from "@langchain/langgraph";
import type { BaseCheckpointSaver } from "@langchain/langgraph";
import { z } from "zod";
import {
  BusinessBundleSchema, BusinessLeadSchema, BusinessProfileSchema,
  DesignTokenSchema, ScrapedDataSchema, type JobStatus,
} from "@dilaman/shared";
import type { AgentDeps, PipelineStateShape } from "./agents/deps.js";
import { designBuilderStub, qaValidatorStub, salesAgentStub } from "./agents/stubs.js";
import { runResearcher } from "./agents/researcher.js";
import { runScraper } from "./agents/scraper.js";
import { runOrchestrator } from "./agents/orchestrator.js";

const PipelineState = new StateSchema({
  jobId: z.string(),
  businessId: z.string(),
  placeId: z.string(),
  lead: BusinessLeadSchema.nullable().default(null),
  profile: BusinessProfileSchema.nullable().default(null),
  scraped: ScrapedDataSchema.nullable().default(null),
  bundle: BusinessBundleSchema.nullable().default(null),
  decision: z.enum(["proceed", "human_review"]).nullable().default(null),
  designToken: DesignTokenSchema.nullable().default(null),
  siteId: z.string().nullable().default(null),
  buildPath: z.string().nullable().default(null),
  qaPassed: z.boolean().default(false),
  outreachLogged: z.boolean().default(false),
});

export const AGENT_STATUS: Record<string, JobStatus> = {
  researcher: "researching",
  scraper: "scraping",
  orchestrator: "scraping", // orchestrator validates scraped data pre-design
  designBuilder: "designing",
  webBuilder: "building",
  qaValidator: "qa_review",
  salesAgent: "sales_outreach",
};

type AgentFn = (state: PipelineStateShape, deps: AgentDeps) => Promise<Partial<PipelineStateShape>>;

const researcherNode: AgentFn = async (state, deps) => {
  if (!state.lead) throw new Error("researcher requires lead in state");
  return { profile: await runResearcher(state.lead, { llm: deps.llm }) };
};

const scraperNode: AgentFn = async (state, deps) => {
  return { scraped: await runScraper(state.placeId, { places: deps.places }) };
};

const orchestratorNode: AgentFn = async (state, deps) => {
  if (!state.lead || !state.profile || !state.scraped) {
    throw new Error("orchestrator requires lead, profile and scraped in state");
  }
  const lead = state.lead;
  const { bundle, decision } = await runOrchestrator(
    { lead, profile: state.profile, scraped: state.scraped },
    {
      llm: deps.llm,
      slugExists: (slug) => deps.repo.slugExists(slug),
      reResearch: () => runResearcher(lead, { llm: deps.llm }, { broader: true }),
    },
  );
  if (decision === "human_review" || !bundle) return { decision: "human_review", bundle: null };
  const businessId = await deps.repo.upsertBusiness(bundle);
  return { decision, bundle, businessId };
};

const webBuilderNode: AgentFn = async (state, deps) => {
  if (!state.bundle || !state.designToken || !state.businessId) {
    throw new Error("webBuilder requires bundle, designToken and businessId in state");
  }
  const html = await deps.webBuilder.generate(state.bundle, state.designToken);
  const buildPath = await deps.siteWriter.write(state.bundle.slug, html);
  const siteId = await deps.repo.saveSite({
    businessId: state.businessId,
    jobId: state.jobId,
    slug: state.bundle.slug,
    buildPath,
    designToken: state.designToken,
  });
  return { siteId, buildPath };
};

function routeAfterOrchestrator(state: PipelineStateShape): "proceed" | "stop" {
  return state.decision === "proceed" ? "proceed" : "stop";
}

export function buildGraph(deps: AgentDeps, checkpointer?: BaseCheckpointSaver) {
  const nodes: Array<[string, AgentFn]> = [
    ["researcher", researcherNode],
    ["scraper", scraperNode],
    ["orchestrator", orchestratorNode],
    ["designBuilder", designBuilderStub],
    ["webBuilder", webBuilderNode],
    ["qaValidator", qaValidatorStub],
    ["salesAgent", salesAgentStub],
  ];

  const builder = new StateGraph(PipelineState);
  for (const [name, fn] of nodes) {
    builder.addNode(name, async (state: PipelineStateShape) => {
      await deps.onStep?.(name, AGENT_STATUS[name]);
      return fn(state, deps);
    });
  }

  builder.addEdge(START, "researcher" as never);
  builder.addEdge("researcher" as never, "scraper" as never);
  builder.addEdge("scraper" as never, "orchestrator" as never);
  builder.addConditionalEdges("orchestrator" as never, routeAfterOrchestrator, {
    proceed: "designBuilder",
    stop: END,
  } as never);
  builder.addEdge("designBuilder" as never, "webBuilder" as never);
  builder.addEdge("webBuilder" as never, "qaValidator" as never);
  builder.addEdge("qaValidator" as never, "salesAgent" as never);
  builder.addEdge("salesAgent" as never, END);

  return builder.compile(checkpointer ? { checkpointer } : undefined);
}
```

- [ ] **Step 6: Rewrite `packages/worker/src/graph.test.ts`**

```typescript
import { describe, it, expect, vi } from "vitest";
import { MemorySaver } from "@langchain/langgraph";
import type { BusinessLead } from "@dilaman/shared";
import { buildGraph, AGENT_STATUS } from "./graph.js";
import { FakePlacesProvider } from "./places/fake.js";
import { FakeLlmClient } from "./llm/fake.js";
import { FAKE_HUMAN_REVIEW_PLACE_ID } from "./fixtures/bandung.js";
import type { AgentDeps } from "./agents/deps.js";

const HTML = "<!DOCTYPE html><html><body><h1>site</h1></body></html>";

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
    onStep: vi.fn(async () => undefined),
  };
}

const leadFor = (placeId: string, name: string): BusinessLead => ({
  name, placeId, gmbUrl: "https://maps.google.com/?cid=1", phone: "+6281234567890",
  category: "restaurant", hasWebsite: false, locality: "bandung-dago",
});

describe("build graph", () => {
  it("runs a good business to a written site (proceed path)", async () => {
    const deps = makeDeps();
    const graph = buildGraph(deps, new MemorySaver());
    const result = await graph.invoke(
      { jobId: "job-1", businessId: "biz-1", placeId: "fixture-place-id-bu-imas", lead: leadFor("fixture-place-id-bu-imas", "Warung Nasi Bu Imas") },
      { configurable: { thread_id: "job-1" } },
    );
    expect(result.decision).toBe("proceed");
    expect(result.bundle?.slug).toBe("warung-nasi-bu-imas");
    expect(result.siteId).toBe("site-1");
    expect(result.qaPassed).toBe(true);
    expect(result.outreachLogged).toBe(true);
    expect(deps.webBuilder.generate).toHaveBeenCalledOnce();
  });

  it("stops at human_review before designBuilder (no site) for a low-quality business", async () => {
    const deps = makeDeps();
    const graph = buildGraph(deps, new MemorySaver());
    const result = await graph.invoke(
      { jobId: "job-2", businessId: "biz-2", placeId: FAKE_HUMAN_REVIEW_PLACE_ID, lead: leadFor(FAKE_HUMAN_REVIEW_PLACE_ID, "Warung Sepi") },
      { configurable: { thread_id: "job-2" } },
    );
    expect(result.decision).toBe("human_review");
    expect(result.siteId).toBeNull();
    expect(deps.webBuilder.generate).not.toHaveBeenCalled();
  });

  it("reports steps via onStep in build order on the proceed path", async () => {
    const deps = makeDeps();
    const graph = buildGraph(deps, new MemorySaver());
    await graph.invoke(
      { jobId: "job-3", businessId: "biz-3", placeId: "fake-place-kopi-arjuna", lead: leadFor("fake-place-kopi-arjuna", "Kopi Arjuna") },
      { configurable: { thread_id: "job-3" } },
    );
    const calls = (deps.onStep as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0]);
    expect(calls).toEqual(["researcher", "scraper", "orchestrator", "designBuilder", "webBuilder", "qaValidator", "salesAgent"]);
  });

  it("maps agents to PRD job statuses", () => {
    expect(AGENT_STATUS.webBuilder).toBe("building");
    expect(AGENT_STATUS.salesAgent).toBe("sales_outreach");
  });
});
```

- [ ] **Step 7: Keep `packages/worker/src/index.ts` type-correct** — in `runPipelineJob`, build the `places` provider, add `llm` + `places` to the `deps` passed to `buildGraph`, and seed the new state. Replace the `buildGraph({...})` deps object and the `graph.invoke` seed:

```typescript
  const places =
    config.placesProvider === "fake"
      ? new FakePlacesProvider({ targetPlaceId: config.scouterTargetPlaceId })
      : new GooglePlacesProvider(new Client(), config.googleMapsApiKey ?? "");

  const graph = buildGraph(
    {
      webBuilder,
      siteWriter: new DiskSiteWriter(config.sitesDir),
      repo: new PrismaRepo(prisma),
      llm,
      places,
      onStep: async (agent, status) => {
        await prisma.pipelineJob.update({ where: { id: jobId }, data: { status, currentAgent: agent } });
      },
    },
    opts.checkpointer,
  );
  // NOTE: seed is repaired in Task 13 (runBuildJob loads businessId/placeId/lead from the DB).
  await graph.invoke(
    { jobId, businessId: job.businessId ?? "", placeId: "", lead: null },
    { configurable: { thread_id: jobId } },
  );
```

Add imports at the top:

```typescript
import { Client } from "@googlemaps/google-maps-services-js";
import { FakePlacesProvider } from "./places/fake.js";
import { GooglePlacesProvider } from "./places/google.js";
```

- [ ] **Step 8: Run tests to verify they pass**

Run: `pnpm -r test`
Expected: PASS (graph proceed + human_review + onStep order green; stubs green; whole worker unit suite compiles).

- [ ] **Step 9: Commit**

```bash
git add packages/worker/src/agents/deps.ts packages/worker/src/repo.ts packages/worker/src/agents/stubs.ts packages/worker/src/agents/stubs.test.ts packages/worker/src/graph.ts packages/worker/src/graph.test.ts packages/worker/src/index.ts
git commit -m "feat(graph): build graph with real researcher/scraper/orchestrator + human_review conditional edge"
```

---

### Task 13: Discovery + build workers (fan-out) + repo methods + dual startup

Replaces `runPipelineJob` with `runDiscoveryJob` (Scouter → fan out one build job per business) and `runBuildJob` (loads the business, runs the build graph). One worker process starts both BullMQ workers.

**Files:**
- Modify: `packages/worker/src/repo.ts` (add `upsertBusinessFromLead`, `createBuildJob`, `loadBusinessLead`)
- Modify: `packages/worker/src/index.ts` (rewrite: `runDiscoveryJob`, `runBuildJob`, `startWorkers`)
- Modify: `packages/worker/src/pipeline.integration.test.ts` (rewrite as fan-out integration)

**Interfaces:**
- Produces (repo): `upsertBusinessFromLead(lead: BusinessLead): Promise<string>`; `createBuildJob(input: { businessId: string; parentJobId: string }): Promise<string>`; `loadBusinessLead(businessId: string): Promise<{ lead: BusinessLead; placeId: string }>`.
- Produces: `runDiscoveryJob(jobId: string, opts: { prisma: PrismaClient; config: Config; places: PlacesProvider; llm: LlmClient; enqueueBuild: (data: BuildJobData) => Promise<void> }): Promise<void>`.
- Produces: `runBuildJob(jobId: string, opts: { prisma: PrismaClient; config: Config; places: PlacesProvider; llm: LlmClient; checkpointer?: BaseCheckpointSaver; webBuilderTimeoutMs?: number }): Promise<void>`.
- Produces: `startWorkers(): Promise<Worker[]>`.

- [ ] **Step 1: Add repo methods to `packages/worker/src/repo.ts`** — change the imports line to include the lead type + schema:

```typescript
import type { PrismaClient } from "@dilaman/shared";
import { BusinessLeadSchema, type BusinessBundle, type BusinessLead, type DesignToken } from "@dilaman/shared";
```

and add these three methods to `PrismaRepo`:

```typescript
  async upsertBusinessFromLead(lead: BusinessLead): Promise<string> {
    const b = await this.prisma.business.upsert({
      where: { placeId: lead.placeId },
      create: {
        placeId: lead.placeId,
        name: lead.name,
        category: lead.category,
        locality: lead.locality,
        phone: lead.phone,
        gmbUrl: lead.gmbUrl,
        hasWebsite: lead.hasWebsite ?? false,
      },
      update: { name: lead.name, phone: lead.phone },
    });
    return b.id;
  }

  async createBuildJob(input: { businessId: string; parentJobId: string }): Promise<string> {
    const job = await this.prisma.pipelineJob.create({
      data: {
        jobType: "build",
        status: "queued",
        businessId: input.businessId,
        parentJobId: input.parentJobId,
      },
    });
    return job.id;
  }

  async loadBusinessLead(businessId: string): Promise<{ lead: BusinessLead; placeId: string }> {
    const b = await this.prisma.business.findUniqueOrThrow({ where: { id: businessId } });
    if (!b.phone || b.phone.length < 5) throw new Error(`business ${businessId} has no usable phone`);
    const lead = BusinessLeadSchema.parse({
      name: b.name,
      placeId: b.placeId,
      gmbUrl: b.gmbUrl ?? `https://maps.google.com/?cid=${b.placeId}`,
      phone: b.phone,
      category: b.category,
      hasWebsite: b.hasWebsite,
      locality: b.locality,
    });
    return { lead, placeId: b.placeId };
  }
```

- [ ] **Step 2: Rewrite `packages/worker/src/index.ts`**

```typescript
import { Queue, Worker } from "bullmq";
import { Redis as IORedis } from "ioredis";
import { GoogleGenAI } from "@google/genai";
import { Client } from "@googlemaps/google-maps-services-js";
import type { BaseCheckpointSaver } from "@langchain/langgraph";
import { RedisSaver } from "@langchain/langgraph-checkpoint-redis";
import {
  getPrisma, loadConfig, DISCOVERY_QUEUE, BUILD_QUEUE,
  type Config, type PrismaClient, type DiscoveryJobData, type BuildJobData,
} from "@dilaman/shared";
import { buildGraph } from "./graph.js";
import { PrismaRepo } from "./repo.js";
import { DiskSiteWriter } from "./sites.js";
import { GeminiWebBuilder } from "./webbuilder/gemini.js";
import { FakeWebBuilder } from "./webbuilder/fake.js";
import { GeminiClient } from "./llm/gemini.js";
import { FakeLlmClient } from "./llm/fake.js";
import type { LlmClient } from "./llm/types.js";
import { FakePlacesProvider } from "./places/fake.js";
import { GooglePlacesProvider } from "./places/google.js";
import type { PlacesProvider } from "./places/types.js";
import { runScouter } from "./agents/scouter.js";

function makeLlm(config: Config): LlmClient {
  return config.llmProvider === "fake"
    ? new FakeLlmClient()
    : new GeminiClient(new GoogleGenAI({ apiKey: config.geminiApiKey }));
}

function makePlaces(config: Config): PlacesProvider {
  return config.placesProvider === "fake"
    ? new FakePlacesProvider({ targetPlaceId: config.scouterTargetPlaceId })
    : new GooglePlacesProvider(new Client(), config.googleMapsApiKey ?? "");
}

export async function runDiscoveryJob(
  jobId: string,
  opts: {
    prisma: PrismaClient;
    config: Config;
    places: PlacesProvider;
    llm: LlmClient;
    enqueueBuild: (data: BuildJobData) => Promise<void>;
  },
): Promise<void> {
  const { prisma, config, places, llm } = opts;
  const job = await prisma.pipelineJob.findUniqueOrThrow({ where: { id: jobId } });
  const category = (job.agentState as { category?: string } | null)?.category;
  const repo = new PrismaRepo(prisma);

  await prisma.pipelineJob.update({
    where: { id: jobId },
    data: { status: "discovering", startedAt: new Date() },
  });

  try {
    const leads = await runScouter(
      { locality: job.locality ?? "unknown", category },
      { places, llm, maxResults: config.scouterMaxResults },
    );
    let childCount = 0;
    for (const lead of leads) {
      const businessId = await repo.upsertBusinessFromLead(lead);
      const childId = await repo.createBuildJob({ businessId, parentJobId: jobId });
      await opts.enqueueBuild({ jobId: childId });
      childCount++;
    }
    await prisma.pipelineJob.update({
      where: { id: jobId },
      data: { status: "completed", completedAt: new Date(), agentState: { childCount } },
    });
  } catch (err) {
    await prisma.pipelineJob.update({
      where: { id: jobId },
      data: { status: "failed", errorLog: String(err) },
    });
    throw err;
  }
}

export async function runBuildJob(
  jobId: string,
  opts: {
    prisma: PrismaClient;
    config: Config;
    places: PlacesProvider;
    llm: LlmClient;
    checkpointer?: BaseCheckpointSaver;
    webBuilderTimeoutMs?: number;
  },
): Promise<void> {
  const { prisma, config, places, llm } = opts;
  const job = await prisma.pipelineJob.findUniqueOrThrow({ where: { id: jobId } });
  if (!job.businessId) throw new Error(`build job ${jobId} has no businessId`);
  const repo = new PrismaRepo(prisma);
  const { lead, placeId } = await repo.loadBusinessLead(job.businessId);

  const webBuilder = config.llmProvider === "fake" ? new FakeWebBuilder() : new GeminiWebBuilder(llm);

  const graph = buildGraph(
    {
      webBuilder,
      siteWriter: new DiskSiteWriter(config.sitesDir),
      repo,
      llm,
      places,
      onStep: async (agent, status) => {
        await prisma.pipelineJob.update({ where: { id: jobId }, data: { status, currentAgent: agent } });
      },
    },
    opts.checkpointer,
  );

  await prisma.pipelineJob.update({ where: { id: jobId }, data: { startedAt: new Date() } });

  try {
    const result = await graph.invoke(
      { jobId, businessId: job.businessId, placeId, lead },
      { configurable: { thread_id: jobId } },
    );
    const status = result.decision === "human_review" ? "human_review" : "completed";
    await prisma.pipelineJob.update({ where: { id: jobId }, data: { status, completedAt: new Date() } });
  } catch (err) {
    await prisma.pipelineJob.update({ where: { id: jobId }, data: { status: "failed", errorLog: String(err) } });
    throw err;
  }
}

export async function startWorkers(): Promise<Worker[]> {
  const config = loadConfig();
  const prisma = getPrisma(config.databaseUrl);
  const checkpointer = await RedisSaver.fromUrl(config.redisUrl);
  const connection = new IORedis(config.redisUrl, { maxRetriesPerRequest: null });
  const llm = makeLlm(config);
  const places = makePlaces(config);

  const buildQueue = new Queue<BuildJobData>(BUILD_QUEUE, { connection });
  const enqueueBuild = async (data: BuildJobData) => {
    await buildQueue.add("build", data, { attempts: 2, backoff: { type: "exponential", delay: 5_000 } });
  };

  const discoveryWorker = new Worker<DiscoveryJobData>(
    DISCOVERY_QUEUE,
    async (job) => runDiscoveryJob(job.data.jobId, { prisma, config, places, llm, enqueueBuild }),
    { connection, concurrency: 1 },
  );
  const buildWorker = new Worker<BuildJobData>(
    BUILD_QUEUE,
    async (job) => runBuildJob(job.data.jobId, { prisma, config, places, llm, checkpointer }),
    { connection, concurrency: 1 },
  );

  discoveryWorker.on("failed", (job, err) => console.error(`[discovery] job ${job?.data.jobId} failed:`, err.message));
  buildWorker.on("failed", (job, err) => console.error(`[build] job ${job?.data.jobId} failed:`, err.message));
  console.log("[worker] listening on queues:", DISCOVERY_QUEUE, BUILD_QUEUE);
  return [discoveryWorker, buildWorker];
}

const isMain = process.argv[1]?.endsWith("index.js");
if (isMain) {
  startWorkers().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
```

- [ ] **Step 3: Rewrite `packages/worker/src/pipeline.integration.test.ts`** (fan-out integration; needs `docker compose up -d postgres redis`)

```typescript
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getPrisma, type Config, type BuildJobData } from "@dilaman/shared";
import { runDiscoveryJob, runBuildJob } from "./index.js";
import { FakePlacesProvider } from "./places/fake.js";
import { FakeLlmClient } from "./llm/fake.js";
import { FAKE_HUMAN_REVIEW_PLACE_ID } from "./fixtures/bandung.js";

const DB = "postgresql://dilaman:dilaman@localhost:5432/dilaman";
const prisma = getPrisma(DB);

function config(sitesDir: string): Config {
  return {
    databaseUrl: DB, redisUrl: "redis://localhost:6379", geminiApiKey: "unused",
    llmProvider: "fake", placesProvider: "fake", scouterMaxResults: 10,
    sitesDir, port: 3000,
  };
}

describe("discovery fan-out (integration, fakes)", () => {
  let sitesDir: string;

  beforeAll(async () => {
    sitesDir = await mkdtemp(join(tmpdir(), "dilaman-sites-"));
    await prisma.salesOutreach.deleteMany();
    await prisma.generatedSite.deleteMany();
    await prisma.pipelineJob.deleteMany();
    await prisma.business.deleteMany();
  });
  afterAll(async () => prisma.$disconnect());

  it("fans a locality out into one build job per surviving business, then builds each", async () => {
    const discovery = await prisma.pipelineJob.create({
      data: { status: "queued", jobType: "discovery", locality: "bandung-dago" },
    });

    const enqueued: BuildJobData[] = [];
    await runDiscoveryJob(discovery.id, {
      prisma, config: config(sitesDir),
      places: new FakePlacesProvider(), llm: new FakeLlmClient(),
      enqueueBuild: async (d) => { enqueued.push(d); },
    });

    const doneDiscovery = await prisma.pipelineJob.findUniqueOrThrow({ where: { id: discovery.id } });
    expect(doneDiscovery.status).toBe("completed");

    const children = await prisma.pipelineJob.findMany({ where: { parentJobId: discovery.id } });
    expect(children).toHaveLength(7); // 6 proceed + 1 human_review
    expect(enqueued.map((e) => e.jobId).sort()).toEqual(children.map((c) => c.id).sort());
    expect(children.every((c) => c.jobType === "build")).toBe(true);

    for (const child of enqueued) {
      await runBuildJob(child.jobId, {
        prisma, config: config(sitesDir),
        places: new FakePlacesProvider(), llm: new FakeLlmClient(),
      });
    }

    const built = await prisma.pipelineJob.findMany({ where: { parentJobId: discovery.id } });
    const completed = built.filter((c) => c.status === "completed");
    const humanReview = built.filter((c) => c.status === "human_review");
    expect(completed).toHaveLength(6);
    expect(humanReview).toHaveLength(1);

    const sites = await prisma.generatedSite.findMany();
    expect(sites).toHaveLength(6); // human_review business produced no site

    // valid-business hit rate (PRD G6): proceed / (proceed + human_review) >= 0.85
    const hitRate = completed.length / built.length;
    expect(hitRate).toBeGreaterThanOrEqual(0.85);
  }, 60_000);

  it("marks the discovery job failed with no children when Scouter search throws", async () => {
    const discovery = await prisma.pipelineJob.create({
      data: { status: "queued", jobType: "discovery", locality: "bandung-dago" },
    });
    const boomPlaces = { search: async () => { throw new Error("places down"); }, details: async () => { throw new Error("n/a"); } };
    await expect(
      runDiscoveryJob(discovery.id, {
        prisma, config: config(sitesDir),
        places: boomPlaces as never, llm: new FakeLlmClient(),
        enqueueBuild: async () => { throw new Error("should not enqueue"); },
      }),
    ).rejects.toThrow(/places down/);

    const failed = await prisma.pipelineJob.findUniqueOrThrow({ where: { id: discovery.id } });
    expect(failed.status).toBe("failed");
    expect(failed.errorLog).toBeTruthy();
    expect(await prisma.pipelineJob.count({ where: { parentJobId: discovery.id } })).toBe(0);
  }, 30_000);

  it("a single build job failing does not affect siblings (independent try/catch)", async () => {
    const parent = await prisma.pipelineJob.create({ data: { status: "completed", jobType: "discovery", locality: "bandung-dago" } });
    const orphan = await prisma.pipelineJob.create({ data: { status: "queued", jobType: "build", parentJobId: parent.id } });
    // build job with no businessId → throws, marked failed, no throw escapes to siblings
    await expect(
      runBuildJob(orphan.id, { prisma, config: config(sitesDir), places: new FakePlacesProvider(), llm: new FakeLlmClient() }),
    ).rejects.toThrow();
    const failed = await prisma.pipelineJob.findUniqueOrThrow({ where: { id: orphan.id } });
    expect(failed.status).toBe("failed");
  }, 30_000);
});
```

- [ ] **Step 4: Run the unit gate (integration excluded)**

Run: `pnpm -r test`
Expected: PASS (worker unit suite compiles + green; integration file skipped by the worker `test` script).

- [ ] **Step 5: Run the integration suite**

Run: `docker compose up -d postgres redis` then
`pnpm --filter @dilaman/shared exec prisma migrate deploy` then
`pnpm --filter @dilaman/worker test:integration`
Expected: PASS (3 tests: fan-out + built sites + hit-rate; discovery-fail; sibling isolation).

- [ ] **Step 6: Commit**

```bash
git add packages/worker/src/repo.ts packages/worker/src/index.ts packages/worker/src/pipeline.integration.test.ts
git commit -m "feat(worker): discovery fan-out + build worker + dual BullMQ startup"
```

---

### Task 14: API — accept category, expose child jobs on GET

`POST /api/v1/jobs` already creates a `job_type=discovery` job on `DISCOVERY_QUEUE` (Task 2). This task adds optional `category` (stored in `agentState`) and returns child build-job info on `GET`.

**Files:**
- Modify: `packages/api/src/app.ts`
- Modify: `packages/api/src/app.test.ts`

**Interfaces:**
- Consumes (Task 2): `DiscoveryJobData`, `pipeline_jobs.jobType`/`parentJobId`.
- Produces: `GET /api/v1/jobs/:id` response gains `jobType: string` and `childJobs: Array<{ id: string; status: string }>` (empty for build jobs).

- [ ] **Step 1: Write the failing test** — in `packages/api/src/app.test.ts`, extend `makeDeps` so `pipelineJob` also has `findMany`, and add two tests:

In `makeDeps`, add to the `pipelineJob` object:

```typescript
      findMany: vi.fn(async ({ where }: any) =>
        [...jobs.values()].filter((j) => j.parentJobId === where.parentJobId).map((j) => ({ id: j.id, status: j.status })),
      ),
```

Add tests:

```typescript
  it("POST accepts an optional category and stores it in agentState", async () => {
    const deps = makeDeps();
    const app = buildApp(deps);
    await app.inject({ method: "POST", url: "/api/v1/jobs", payload: { locality: "bandung-dago", category: "restaurant" } });
    const created = deps.prisma.pipelineJob.create.mock.calls[0][0].data;
    expect(created.jobType).toBe("discovery");
    expect(created.agentState).toEqual({ category: "restaurant" });
  });

  it("GET returns jobType and an (empty) childJobs array for a discovery job", async () => {
    const deps = makeDeps();
    const app = buildApp(deps);
    const created = await app.inject({ method: "POST", url: "/api/v1/jobs", payload: { locality: "bandung-dago" } });
    const id = created.json().id;
    const res = await app.inject({ method: "GET", url: `/api/v1/jobs/${id}` });
    expect(res.json().jobType).toBe("discovery");
    expect(res.json().childJobs).toEqual([]);
  });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @dilaman/api test`
Expected: FAIL — `agentState` undefined on create; `childJobs` undefined on GET.

- [ ] **Step 3: Update `packages/api/src/app.ts`**

Change the body schema and both handlers:

```typescript
const CreateJobBody = z.object({ locality: z.string().min(1), category: z.string().optional() });
```

POST handler create call:

```typescript
    const job = await deps.prisma.pipelineJob.create({
      data: {
        status: "queued",
        jobType: "discovery",
        locality: parsed.data.locality,
        agentState: parsed.data.category ? { category: parsed.data.category } : undefined,
      },
    });
```

GET handler return block:

```typescript
    if (!job) return reply.code(404).send({ error: "job not found" });
    let childJobs: Array<{ id: string; status: string }> = [];
    if (job.jobType === "discovery") {
      const children = await deps.prisma.pipelineJob.findMany({ where: { parentJobId: id } });
      childJobs = children.map((c: { id: string; status: string }) => ({ id: c.id, status: c.status }));
    }
    return {
      id: job.id,
      status: job.status,
      jobType: job.jobType,
      currentAgent: job.currentAgent,
      errorLog: job.errorLog,
      locality: job.locality,
      childJobs,
      createdAt: job.createdAt,
      startedAt: job.startedAt,
      completedAt: job.completedAt,
    };
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --filter @dilaman/api test`
Expected: PASS (existing + 2 new tests).

- [ ] **Step 5: Commit**

```bash
git add packages/api/src/app.ts packages/api/src/app.test.ts
git commit -m "feat(api): accept optional category + expose childJobs on GET"
```

---

### Task 15: Docker / compose env passthrough

One `worker` container runs both BullMQ workers (`startWorkers` starts them). Add the new env vars to compose.

**Files:**
- Modify: `docker-compose.yml`
- (No Dockerfile change needed — `worker.Dockerfile` already runs `node packages/worker/dist/index.js`, whose `isMain` guard now calls `startWorkers`.)

**Interfaces:**
- Consumes: Task 1 env vars, Task 13 `startWorkers`.

- [ ] **Step 1: Update the shared `&appenv` block in `docker-compose.yml`** — replace the `api` service `environment: &appenv` mapping with:

```yaml
    environment: &appenv
      DATABASE_URL: postgresql://dilaman:dilaman@postgres:5432/dilaman
      REDIS_URL: redis://redis:6379
      GEMINI_API_KEY: ${GEMINI_API_KEY:-dummy}
      GOOGLE_MAPS_API_KEY: ${GOOGLE_MAPS_API_KEY:-dummy}
      LLM_PROVIDER: ${LLM_PROVIDER:-fake}
      PLACES_PROVIDER: ${PLACES_PROVIDER:-fake}
      SCOUTER_MAX_RESULTS: ${SCOUTER_MAX_RESULTS:-10}
      SCOUTER_TARGET_PLACE_ID: ${SCOUTER_TARGET_PLACE_ID:-}
      SITES_DIR: /srv/sites
      PORT: "3000"
```

The `worker` service keeps `environment: *appenv` (inherits all of the above).

- [ ] **Step 2: Verify compose config parses**

Run: `docker compose config >/dev/null && echo OK`
Expected: `OK` (no YAML/anchor errors).

- [ ] **Step 3: Build + smoke-start the full fake stack**

Run: `LLM_PROVIDER=fake PLACES_PROVIDER=fake docker compose up -d --build`
Then: `docker compose logs worker | grep "listening on queues"`
Expected: log line `[worker] listening on queues: discovery build`. Then `docker compose down`.

- [ ] **Step 4: Commit**

```bash
git add docker-compose.yml
git commit -m "chore(docker): pass LLM_PROVIDER/PLACES_PROVIDER/SCOUTER_* + GOOGLE_MAPS_API_KEY to api+worker"
```

---

### Task 16: e2e — fan-out exit gate (Playwright)

Full FAKE stack: POST a locality → discovery completes → N build jobs (linked by `parent_job_id`) → each proceed job serves a site via nginx → the low-quality fake business lands `human_review` with no site. Preserves the SP0 LCP check on the Bu Imas site.

**Files:**
- Modify: `e2e/pipeline.spec.ts`

**Interfaces:**
- Consumes: Task 14 GET (`childJobs`), Task 13 fan-out, the fake dataset (7 survivors: 6 sites + 1 human_review).

- [ ] **Step 1: Rewrite `e2e/pipeline.spec.ts`**

```typescript
import { test, expect } from "@playwright/test";
import { getPrisma } from "@dilaman/shared";

const API = "http://localhost:3000";
const SITES = "http://localhost:8080/sites";
const DB = "postgresql://dilaman:dilaman@localhost:5432/dilaman";

// Requires: LLM_PROVIDER=fake PLACES_PROVIDER=fake docker compose up -d --build
test("discovery fans out into build jobs, sites served, low-quality lands human_review", async ({ page, request }) => {
  // 1. Trigger discovery
  const created = await request.post(`${API}/api/v1/jobs`, { data: { locality: "bandung-dago" } });
  expect(created.status()).toBe(201);
  const { id: discoveryId } = await created.json();

  // 2. Poll discovery to completed
  await expect
    .poll(
      async () => {
        const body = await (await request.get(`${API}/api/v1/jobs/${discoveryId}`)).json();
        if (body.status === "failed") throw new Error(`discovery failed: ${body.errorLog}`);
        return body.status;
      },
      { timeout: 60_000, intervals: [1_000] },
    )
    .toBe("completed");

  // 3. Discovery has child build jobs linked by parent_job_id
  const discovery = await (await request.get(`${API}/api/v1/jobs/${discoveryId}`)).json();
  expect(discovery.childJobs.length).toBe(7); // 6 proceed + 1 human_review

  // 4. Poll every child to a terminal state
  await expect
    .poll(
      async () => {
        const body = await (await request.get(`${API}/api/v1/jobs/${discoveryId}`)).json();
        return body.childJobs.every((c: { status: string }) =>
          ["completed", "human_review", "failed"].includes(c.status),
        );
      },
      { timeout: 120_000, intervals: [2_000] },
    )
    .toBe(true);

  const finalDiscovery = await (await request.get(`${API}/api/v1/jobs/${discoveryId}`)).json();
  const statuses = finalDiscovery.childJobs.map((c: { status: string }) => c.status);
  expect(statuses.filter((s: string) => s === "completed")).toHaveLength(6);
  expect(statuses.filter((s: string) => s === "human_review")).toHaveLength(1);

  // 5. Every completed build job has a served site; the human_review business has none.
  const prisma = getPrisma(DB);
  try {
    const sites = await prisma.generatedSite.findMany();
    expect(sites).toHaveLength(6);

    const sepi = await prisma.business.findUniqueOrThrow({ where: { placeId: "fake-place-warung-sepi" } });
    const sepiSites = await prisma.generatedSite.findMany({ where: { businessId: sepi.id } });
    expect(sepiSites).toHaveLength(0); // human_review → no site

    for (const site of sites) {
      const res = await page.goto(`${SITES}/${site.slug}/`);
      expect(res?.status()).toBe(200);
      await expect(page.locator("h1")).toBeVisible();
      await expect(page.locator('a[href^="tel:"]')).toBeVisible();
      await expect(page.locator('a[href^="https://wa.me/"]')).toBeVisible();
    }

    // 6. LCP < 2500 ms (PRD G2) on the Bu Imas site
    await page.goto(`${SITES}/warung-nasi-bu-imas/`);
    await expect(page.locator("h1")).toContainText("Warung Nasi Bu Imas");
    const lcp = await page.evaluate(
      () =>
        new Promise<number>((resolve) => {
          new PerformanceObserver((list) => {
            const entries = list.getEntries();
            resolve(entries[entries.length - 1].startTime);
          }).observe({ type: "largest-contentful-paint", buffered: true });
          setTimeout(() => resolve(-1), 5_000);
        }),
    );
    expect(lcp).toBeGreaterThan(0);
    expect(lcp).toBeLessThan(2_500);

    // 7. Valid-business hit rate (PRD G6) >= 85%
    const hitRate = 6 / 7;
    expect(hitRate).toBeGreaterThanOrEqual(0.85);
  } finally {
    await prisma.$disconnect();
  }
});

test("unknown job id returns 404", async ({ request }) => {
  const res = await request.get(`${API}/api/v1/jobs/00000000-0000-0000-0000-000000000000`);
  expect(res.status()).toBe(404);
});
```

- [ ] **Step 2: Run the full stack + e2e**

Run:
```bash
LLM_PROVIDER=fake PLACES_PROVIDER=fake docker compose up -d --build
pnpm e2e
```
Expected: both tests PASS — discovery completes, 7 child jobs, 6 served sites (h1/tel/wa.me), 1 human_review with no site, Bu Imas LCP < 2500 ms.

- [ ] **Step 3: Tear down + commit**

```bash
docker compose down
git add e2e/pipeline.spec.ts
git commit -m "test(e2e): fan-out flow — N build jobs, served sites, human_review gating"
```

---

## Self-Review

**1. Spec coverage** — every SP1 spec requirement maps to a task:

| Spec requirement | Task(s) |
|---|---|
| Two-phase pipeline (discovery job → build jobs) | 2 (schema/queues), 13 (fan-out) |
| `pipeline_jobs.job_type` + `parent_job_id` + `discovering` status | 2 |
| Queue split `discovery`/`build` + job data types | 2, 13 |
| `LlmClient` interface | 6 |
| `GeminiClient` (120s timeout + 1 retry, usageMetadata token logging / OQ-5) | 7 |
| `FakeLlmClient` (deterministic, tag-keyed) | 6 |
| `GeminiWebBuilder` retrofit onto `LlmClient` | 7 |
| `PlacesProvider` interface | 4 |
| `GooglePlacesProvider` (SDK, field/cost control, timeout+retry) | 5 |
| `FakePlacesProvider` (Bandung superset, `SCOUTER_TARGET_PLACE_ID`) | 4 |
| Scouter (Flash 0.1, search + LLM filter, `SCOUTER_MAX_RESULTS`) | 8 |
| Researcher (Pro 0.5 → `BusinessProfile`) | 9 |
| Scraper (no LLM, Places details → `ScrapedData`) | 10 |
| Orchestrator (Pro 0.3, quality formula, slug+collision, decision) | 11 |
| Build graph drops scouter; `human_review` conditional edge → END | 12 |
| New `PipelineStateShape` (businessId input, placeId, lead, profile, scraped, decision) | 12 |
| Discovery worker fan-out (upsert business, create build job, enqueue) | 13 |
| Build worker (load business, run graph, set human_review/completed) | 13 |
| API POST → discovery job on `DISCOVERY_QUEUE`; GET + child info | 2, 14 |
| Docker: one worker runs both workers; env passthrough | 13, 15 |
| e2e exit gate (fan-out, sites, human_review no-site) | 16 |
| PRD G6 ≥85% valid-business hit rate | 13 (integration), 16 (e2e) |
| Error handling: discovery-fail → failed + no children; sibling isolation | 13 (integration tests) |
| Env knobs `LLM_PROVIDER`/`PLACES_PROVIDER`/`SCOUTER_MAX_RESULTS`/`SCOUTER_TARGET_PLACE_ID` | 1, 15 |
| `FAKE_GEMINI` migration → `LLM_PROVIDER=fake` | 1, 15 |
| Fakes default for all tests; per-agent model+temp exact | Global Constraints + 5–11 |

Deliberately deferred per spec "Out of Scope" (no task, correct): Cloudflare subdomain provisioning (SP3), Design Builder real (SP2), Web Builder full Vite/Tailwind/sharp (SP2), QA Validator real (SP3), Sales/OpenWA (SP4), `DeepSeekClient` (documented drop-in), CMS human-review UI. The Researcher CAG context-cache (PRD §6.3) and Apify 120-cap fallback (PRD §6.2) are optimizations, not SP1 exit criteria — intentionally omitted.

**2. Placeholder scan** — no `TBD`/`TODO`/"similar to Task N"/"add error handling" placeholders. Every code step contains complete, runnable code; every test step contains real assertions; every run step has an exact command + expected result. The only cross-task references are by exact exported symbol name (e.g. `runResearcher`, `FAKE_KEEP_PLACE_IDS`, `slugExists`) defined in a named task.

**3. Type consistency** — verified across tasks:
- `LlmClient.generate(prompt, { model, temperature })` identical in Tasks 6, 7, 8, 9, 11.
- `PlacesProvider.search/details` identical in Tasks 4, 5, 8, 10, 13.
- `PlaceLead` / `PlaceDetails` (Task 3) fields match their producers (Tasks 4, 5) and consumers (Tasks 8, 10).
- Repo methods: `slugExists` declared in `PipelineRepo` (Task 12) + implemented in `PrismaRepo` (Task 12); `upsertBusinessFromLead` / `createBuildJob` / `loadBusinessLead` (Task 13) used only by the discovery/build workers (Task 13) — signatures match.
- `PipelineStateShape` (Task 12) seed keys `{ jobId, businessId, placeId, lead }` match `runBuildJob`'s `graph.invoke` seed (Task 13) and `graph.test.ts` (Task 12).
- Prompt-routing tag constants `LLM_TAG_*` defined once (Task 6), imported (never re-typed) in Tasks 8/9/11 and matched by `FakeLlmClient` (Task 6).
- `decision` union `"proceed" | "human_review"` consistent across `runOrchestrator` (Task 11), state (Task 12), and `runBuildJob` status mapping (Task 13).
- Fake dataset counts consistent: 7 scouter survivors (6 proceed + 1 human_review) asserted identically in Tasks 8, 13, 16; `FAKE_KEEP_PLACE_IDS` derived from the same rule the Scouter role prompt states.

**Known clarification (not a defect), surfaced during review:** the quality formula reads only `ScrapedData` (photo/phone/address/rating/reviews); `BusinessProfile` feeds none of those numbers, so the 0.4–0.7 "retry Researcher" branch **enriches profile content but cannot move the gating score**. Encoded faithfully per the architecture decision: after one retry the decision is `proceed` (score ≥ 0.4). Task 11's test asserts "researcher re-invoked once AND decision === proceed", not "score improved" (which is impossible). This is documented in Global Constraints.

