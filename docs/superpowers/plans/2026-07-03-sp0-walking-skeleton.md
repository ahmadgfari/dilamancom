# SP0 Walking Skeleton Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A thin end-to-end Dilaman pipeline: one hardcoded business flows through a LangGraph DAG of 8 agents (7 stubs + 1 real Gemini Web Builder), producing a static site served by nginx and a fake outreach log row — all triggered via a minimal Fastify API and gated by Playwright e2e tests.

**Architecture:** pnpm monorepo (`packages/api`, `packages/worker`, `packages/shared`). API enqueues jobs to a single BullMQ `pipeline` queue; the worker runs the LangGraph DAG with a Redis checkpointer; agents receive all side-effect dependencies (repo, site writer, web builder) via injection so stubs and real implementations swap without graph changes. Postgres persists the four PRD §8 tables via Prisma.

**Tech Stack:** Node.js 22, TypeScript (strict, ESM), pnpm workspaces, Fastify 5, BullMQ 5 + ioredis, LangGraph.js 1.4+, `@langchain/langgraph-checkpoint-redis`, Prisma 6, PostgreSQL 17, Redis 8, `@google/genai` (Gemini 2.5 Pro), Vitest, Playwright, Docker Compose, nginx, ngrok.

## Global Constraints

- Node.js `>=22`, pnpm `>=9`, TypeScript `^5.5`, `"type": "module"` + `NodeNext` everywhere
- Dependency versions: `@langchain/langgraph ^1.4.7`, `@langchain/langgraph-checkpoint-redis ^1.0.10`, `@google/genai ^2.10.0`, `bullmq ^5`, `ioredis ^5`, `fastify ^5`, `prisma ^6` + `@prisma/client ^6`, `zod ^4`, `vitest ^3`, `@playwright/test ^1.53`
- Docker images: `postgres:17-alpine`, `redis:8-alpine` (**deviation from PRD's Redis 7.4** — the LangGraph Redis checkpointer requires Redis 8's built-in JSON/search), `nginx:1.27-alpine`, `node:22-alpine`
- Package names: `@dilaman/shared`, `@dilaman/worker`, `@dilaman/api`
- Env vars (all read via `loadConfig()` in shared): `DATABASE_URL`, `REDIS_URL`, `GEMINI_API_KEY`, `FAKE_GEMINI` (`1` = canned Web Builder output, used by e2e), `SITES_DIR` (default `./sites`), `PORT` (api, default 3000), `LANGSMITH_TRACING`, `LANGSMITH_API_KEY`
- Gemini Web Builder: model `gemini-2.5-pro`, temperature `0.2`, 120 s timeout, 1 retry (PRD §6.1.1)
- Agent order (PRD §6.1): scouter → researcher → scraper → orchestrator → designBuilder → webBuilder → qaValidator → salesAgent
- `pipeline_jobs.status` values (PRD §8.2): `queued, scouting, researching, scraping, designing, building, qa_review, sales_outreach, completed, failed, human_review`
- Every task ends with `pnpm -r test` green before commit
- SP0 skips JWT auth (dev-only API behind ngrok); auth arrives with the CMS SP

---

### Task 1: Monorepo scaffold + shared package

**Files:**
- Create: `pnpm-workspace.yaml`, `package.json`, `tsconfig.base.json`, `.gitignore`, `.env.example`
- Create: `packages/shared/package.json`, `packages/shared/tsconfig.json`, `packages/shared/vitest.config.ts`
- Create: `packages/shared/src/config.ts`, `packages/shared/src/index.ts`
- Test: `packages/shared/src/config.test.ts`

**Interfaces:**
- Produces: `loadConfig(env?: NodeJS.ProcessEnv): Config` where `Config = { databaseUrl: string; redisUrl: string; geminiApiKey: string; fakeGemini: boolean; sitesDir: string; port: number }`

- [ ] **Step 1: Root files**

`pnpm-workspace.yaml`:
```yaml
packages:
  - "packages/*"
```

`package.json`:
```json
{
  "name": "dilaman",
  "private": true,
  "type": "module",
  "scripts": {
    "build": "pnpm -r build",
    "test": "pnpm -r test",
    "e2e": "playwright test"
  },
  "engines": { "node": ">=22" }
}
```

`tsconfig.base.json`:
```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "declaration": true,
    "sourceMap": true
  }
}
```

`.gitignore`:
```
node_modules/
dist/
sites/*
!sites/.gitkeep
.env
test-results/
playwright-report/
```

`.env.example`:
```
DATABASE_URL=postgresql://dilaman:dilaman@localhost:5432/dilaman
REDIS_URL=redis://localhost:6379
GEMINI_API_KEY=your-key-here
FAKE_GEMINI=0
SITES_DIR=./sites
PORT=3000
LANGSMITH_TRACING=false
LANGSMITH_API_KEY=
```

- [ ] **Step 2: Shared package scaffold**

`packages/shared/package.json`:
```json
{
  "name": "@dilaman/shared",
  "version": "0.0.1",
  "type": "module",
  "main": "./dist/index.js",
  "types": "./dist/index.d.ts",
  "scripts": {
    "build": "tsc -p tsconfig.json",
    "test": "vitest run"
  },
  "dependencies": {
    "zod": "^4.0.0"
  },
  "devDependencies": {
    "typescript": "^5.5.0",
    "vitest": "^3.0.0"
  }
}
```

`packages/shared/tsconfig.json`:
```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": { "outDir": "dist", "rootDir": "src" },
  "include": ["src"],
  "exclude": ["src/**/*.test.ts"]
}
```

`packages/shared/vitest.config.ts`:
```typescript
import { defineConfig } from "vitest/config";
export default defineConfig({ test: { include: ["src/**/*.test.ts"] } });
```

- [ ] **Step 3: Write the failing test**

`packages/shared/src/config.test.ts`:
```typescript
import { describe, it, expect } from "vitest";
import { loadConfig } from "./config.js";

const base = {
  DATABASE_URL: "postgresql://u:p@h:5432/db",
  REDIS_URL: "redis://localhost:6379",
  GEMINI_API_KEY: "k",
};

describe("loadConfig", () => {
  it("loads required vars and applies defaults", () => {
    const c = loadConfig(base);
    expect(c.databaseUrl).toBe(base.DATABASE_URL);
    expect(c.fakeGemini).toBe(false);
    expect(c.sitesDir).toBe("./sites");
    expect(c.port).toBe(3000);
  });

  it("parses FAKE_GEMINI=1 as true", () => {
    expect(loadConfig({ ...base, FAKE_GEMINI: "1" }).fakeGemini).toBe(true);
  });

  it("throws on missing DATABASE_URL", () => {
    const { DATABASE_URL, ...rest } = base;
    expect(() => loadConfig(rest)).toThrow(/DATABASE_URL/);
  });
});
```

- [ ] **Step 4: Run test to verify it fails**

Run: `pnpm install && pnpm --filter @dilaman/shared test`
Expected: FAIL — `config.js` does not exist

- [ ] **Step 5: Implement config loader**

`packages/shared/src/config.ts`:
```typescript
import { z } from "zod";

const EnvSchema = z.object({
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  GEMINI_API_KEY: z.string().min(1),
  FAKE_GEMINI: z.string().optional().default("0"),
  SITES_DIR: z.string().optional().default("./sites"),
  PORT: z.string().optional().default("3000"),
});

export interface Config {
  databaseUrl: string;
  redisUrl: string;
  geminiApiKey: string;
  fakeGemini: boolean;
  sitesDir: string;
  port: number;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = EnvSchema.parse(env);
  return {
    databaseUrl: parsed.DATABASE_URL,
    redisUrl: parsed.REDIS_URL,
    geminiApiKey: parsed.GEMINI_API_KEY,
    fakeGemini: parsed.FAKE_GEMINI === "1",
    sitesDir: parsed.SITES_DIR,
    port: Number(parsed.PORT),
  };
}
```

`packages/shared/src/index.ts`:
```typescript
export * from "./config.js";
```

- [ ] **Step 6: Run tests + build**

Run: `pnpm --filter @dilaman/shared test && pnpm --filter @dilaman/shared build`
Expected: 3 tests PASS, build emits `dist/`

- [ ] **Step 7: Commit**

```bash
mkdir -p sites && touch sites/.gitkeep
git add -A
git commit -m "feat: scaffold pnpm monorepo with shared config package"
```

---

### Task 2: Docker Compose infrastructure (Postgres + Redis)

**Files:**
- Create: `docker-compose.yml`

**Interfaces:**
- Produces: Postgres on `localhost:5432` (user/pass/db `dilaman`), Redis 8 on `localhost:6379` — used by every integration test after this task

- [ ] **Step 1: Write compose file (infra services only; app services arrive in Task 9)**

`docker-compose.yml`:
```yaml
services:
  postgres:
    image: postgres:17-alpine
    environment:
      POSTGRES_USER: dilaman
      POSTGRES_PASSWORD: dilaman
      POSTGRES_DB: dilaman
    ports: ["5432:5432"]
    volumes: [pgdata:/var/lib/postgresql/data]
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U dilaman"]
      interval: 3s
      timeout: 3s
      retries: 10

  redis:
    image: redis:8-alpine
    ports: ["6379:6379"]
    healthcheck:
      test: ["CMD", "redis-cli", "ping"]
      interval: 3s
      timeout: 3s
      retries: 10

volumes:
  pgdata:
```

- [ ] **Step 2: Verify services healthy**

Run: `docker compose up -d postgres redis && sleep 5 && docker compose ps`
Expected: both services `Up (healthy)`

Run: `docker compose exec redis redis-cli ping`
Expected: `PONG`

- [ ] **Step 3: Commit**

```bash
git add docker-compose.yml
git commit -m "feat: add docker-compose with postgres 17 and redis 8"
```

Note: Redis 8 (not PRD's 7.4) because `@langchain/langgraph-checkpoint-redis` requires the JSON/search capabilities built into Redis 8 core.

---

### Task 3: Prisma schema (PRD §8) + client

**Files:**
- Create: `packages/shared/prisma/schema.prisma`
- Create: `packages/shared/src/db.ts`
- Modify: `packages/shared/package.json` (add prisma deps + scripts)
- Modify: `packages/shared/src/index.ts`
- Test: `packages/shared/src/db.integration.test.ts`

**Interfaces:**
- Produces: `getPrisma(url?: string): PrismaClient` singleton; Prisma models `Business`, `PipelineJob`, `GeneratedSite`, `SalesOutreach` with camelCase fields mapped to PRD snake_case columns

- [ ] **Step 1: Add prisma to shared**

In `packages/shared/package.json` add:
```json
"dependencies": { "zod": "^4.0.0", "@prisma/client": "^6.0.0" },
"devDependencies": { "typescript": "^5.5.0", "vitest": "^3.0.0", "prisma": "^6.0.0" },
"scripts": {
  "build": "tsc -p tsconfig.json",
  "test": "vitest run --exclude '**/*.integration.test.ts'",
  "test:integration": "vitest run src/db.integration.test.ts",
  "db:migrate": "prisma migrate dev",
  "db:deploy": "prisma migrate deploy",
  "db:generate": "prisma generate"
}
```

- [ ] **Step 2: Write schema (all 4 PRD §8 tables, full columns)**

`packages/shared/prisma/schema.prisma`:
```prisma
generator client {
  provider = "prisma-client-js"
}

datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

model Business {
  id            String    @id @default(uuid()) @db.Uuid
  placeId       String    @unique @map("place_id")
  name          String
  category      String
  locality      String
  phone         String?
  gmbUrl        String?   @map("gmb_url")
  hasWebsite    Boolean   @default(false) @map("has_website")
  websiteValid  Boolean?  @map("website_valid")
  rating        Decimal?  @db.Decimal(3, 1)
  reviewCount   Int?      @map("review_count")
  mainPhotoUrl  String?   @map("main_photo_url")
  lat           Decimal?  @db.Decimal(10, 7)
  lng           Decimal?  @db.Decimal(10, 7)
  address       String?
  hours         Json?
  qualityScore  Decimal?  @map("quality_score") @db.Decimal(4, 3)
  optedOut      Boolean   @default(false) @map("opted_out")
  createdAt     DateTime  @default(now()) @map("created_at") @db.Timestamptz
  updatedAt     DateTime  @default(now()) @updatedAt @map("updated_at") @db.Timestamptz

  jobs     PipelineJob[]
  sites    GeneratedSite[]
  outreach SalesOutreach[]

  @@map("businesses")
}

model PipelineJob {
  id           String    @id @default(uuid()) @db.Uuid
  businessId   String?   @map("business_id") @db.Uuid
  status       String
  currentAgent String?   @map("current_agent")
  agentState   Json?     @map("agent_state")
  errorLog     String?   @map("error_log")
  locality     String?
  startedAt    DateTime? @map("started_at") @db.Timestamptz
  completedAt  DateTime? @map("completed_at") @db.Timestamptz
  createdAt    DateTime  @default(now()) @map("created_at") @db.Timestamptz

  business Business?       @relation(fields: [businessId], references: [id])
  sites    GeneratedSite[]

  @@map("pipeline_jobs")
}

model GeneratedSite {
  id                      String    @id @default(uuid()) @db.Uuid
  businessId              String?   @map("business_id") @db.Uuid
  jobId                   String?   @map("job_id") @db.Uuid
  slug                    String    @unique
  subdomainUrl            String?   @map("subdomain_url")
  customDomain            String?   @map("custom_domain")
  designToken             Json?     @map("design_token")
  templateType            String?   @map("template_type")
  buildPath               String?   @map("build_path")
  cdnStatus               String    @default("pending") @map("cdn_status")
  imageCount              Int       @default(0) @map("image_count")
  totalImageKb            Int       @default(0) @map("total_image_kb")
  lcpMs                   Int?      @map("lcp_ms")
  lighthousePerformance   Int?      @map("lighthouse_performance")
  lighthouseAccessibility Int?      @map("lighthouse_accessibility")
  isLive                  Boolean   @default(false) @map("is_live")
  isPaid                  Boolean   @default(false) @map("is_paid")
  publishedAt             DateTime? @map("published_at") @db.Timestamptz
  lastQaCheck             DateTime? @map("last_qa_check") @db.Timestamptz
  createdAt               DateTime  @default(now()) @map("created_at") @db.Timestamptz

  business Business?       @relation(fields: [businessId], references: [id])
  job      PipelineJob?    @relation(fields: [jobId], references: [id])
  outreach SalesOutreach[]

  @@map("generated_sites")
}

model SalesOutreach {
  id            String    @id @default(uuid()) @db.Uuid
  businessId    String?   @map("business_id") @db.Uuid
  siteId        String?   @map("site_id") @db.Uuid
  waNumber      String    @map("wa_number")
  messageSent   String?   @map("message_sent")
  sentAt        DateTime? @map("sent_at") @db.Timestamptz
  repliedAt     DateTime? @map("replied_at") @db.Timestamptz
  replyContent  String?   @map("reply_content")
  status        String    @default("pending")
  followUpCount Int       @default(0) @map("follow_up_count")
  createdAt     DateTime  @default(now()) @map("created_at") @db.Timestamptz

  business Business?      @relation(fields: [businessId], references: [id])
  site     GeneratedSite? @relation(fields: [siteId], references: [id])

  @@map("sales_outreach")
}
```

Note: `PipelineJob.locality` is an SP0 addition (job is created before any business exists); PRD status enum enforced in app code via zod, not DB CHECK — Prisma limitation, revisit if it bites.

- [ ] **Step 3: Write the failing integration test**

`packages/shared/src/db.integration.test.ts`:
```typescript
import { describe, it, expect, afterAll } from "vitest";
import { getPrisma } from "./db.js";

const prisma = getPrisma("postgresql://dilaman:dilaman@localhost:5432/dilaman");

describe("db roundtrip", () => {
  afterAll(async () => prisma.$disconnect());

  it("creates and reads a pipeline job", async () => {
    const job = await prisma.pipelineJob.create({
      data: { status: "queued", locality: "bandung-dago" },
    });
    const found = await prisma.pipelineJob.findUnique({ where: { id: job.id } });
    expect(found?.status).toBe("queued");
    expect(found?.locality).toBe("bandung-dago");
    await prisma.pipelineJob.delete({ where: { id: job.id } });
  });
});
```

- [ ] **Step 4: Run to verify it fails**

Run: `pnpm install && pnpm --filter @dilaman/shared test:integration`
Expected: FAIL — `db.js` does not exist

- [ ] **Step 5: Implement db module + migrate**

`packages/shared/src/db.ts`:
```typescript
import { PrismaClient } from "@prisma/client";

let client: PrismaClient | undefined;

export function getPrisma(url?: string): PrismaClient {
  if (!client) {
    client = new PrismaClient(
      url ? { datasources: { db: { url } } } : undefined,
    );
  }
  return client;
}

export type { PrismaClient };
```

Append to `packages/shared/src/index.ts`:
```typescript
export * from "./db.js";
```

Run migration (compose infra must be up):
```bash
cd packages/shared
DATABASE_URL=postgresql://dilaman:dilaman@localhost:5432/dilaman pnpm prisma migrate dev --name init
cd ../..
```
Expected: migration created under `packages/shared/prisma/migrations/`, client generated

- [ ] **Step 6: Run test to verify it passes**

Run: `pnpm --filter @dilaman/shared test:integration && pnpm --filter @dilaman/shared build`
Expected: PASS

- [ ] **Step 7: Commit**

```bash
git add -A
git commit -m "feat: add prisma schema for PRD data models with db client"
```

---

### Task 4: Domain types (zod) + Bandung fixture

**Files:**
- Create: `packages/shared/src/domain.ts`, `packages/shared/src/fixture.ts`
- Modify: `packages/shared/src/index.ts`
- Test: `packages/shared/src/domain.test.ts`

**Interfaces:**
- Produces (consumed by worker + api):
  - `BusinessLeadSchema` / `BusinessLead` — `{ name, placeId, gmbUrl, phone, category, hasWebsite: boolean | null, locality }`
  - `BusinessProfileSchema` / `BusinessProfile` — `{ descriptionDraft, inferredServices: string[], socialLinks: Record<string,string>, tone: "friendly_local"|"professional"|"casual", language: string }`
  - `ScrapedDataSchema` / `ScrapedData` — `{ name, phone: string|null, websiteStatus: "none"|"invalid"|"active", mainPhotoUrl: string|null, hours: Record<string,string>|null, rating: number|null, reviewCount: number|null, lat: number|null, lng: number|null, address: string|null }`
  - `DesignTokenSchema` / `DesignToken` — `{ templateType: "restaurant"|"automotive"|"retail"|"services"|"generic", primaryColor, secondaryColor, accentColor, backgroundColor, textColor, fontHeading, fontBody, layoutVariant, heroStyle }`
  - `BusinessBundleSchema` / `BusinessBundle` — `{ lead: BusinessLead, profile: BusinessProfile, scraped: ScrapedData, slug: string, qualityScore: number }`
  - `JOB_STATUSES` const array (PRD §8.2 values), `JobStatus` type
  - `FIXTURE_BUNDLE: BusinessBundle`, `FIXTURE_DESIGN_TOKEN: DesignToken` (Warung Nasi Bu Imas, slug `warung-nasi-bu-imas`)

- [ ] **Step 1: Write the failing test**

`packages/shared/src/domain.test.ts`:
```typescript
import { describe, it, expect } from "vitest";
import { BusinessBundleSchema, DesignTokenSchema, JOB_STATUSES } from "./domain.js";
import { FIXTURE_BUNDLE, FIXTURE_DESIGN_TOKEN } from "./fixture.js";

describe("domain schemas", () => {
  it("fixture bundle validates", () => {
    expect(() => BusinessBundleSchema.parse(FIXTURE_BUNDLE)).not.toThrow();
    expect(FIXTURE_BUNDLE.slug).toBe("warung-nasi-bu-imas");
  });

  it("fixture design token validates", () => {
    expect(() => DesignTokenSchema.parse(FIXTURE_DESIGN_TOKEN)).not.toThrow();
  });

  it("rejects bad slug bundle", () => {
    expect(() =>
      BusinessBundleSchema.parse({ ...FIXTURE_BUNDLE, slug: "" }),
    ).toThrow();
  });

  it("job statuses match PRD", () => {
    expect(JOB_STATUSES).toContain("qa_review");
    expect(JOB_STATUSES).toHaveLength(11);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `pnpm --filter @dilaman/shared test`
Expected: FAIL — `domain.js` does not exist

- [ ] **Step 3: Implement domain + fixture**

`packages/shared/src/domain.ts`:
```typescript
import { z } from "zod";

export const JOB_STATUSES = [
  "queued", "scouting", "researching", "scraping", "designing",
  "building", "qa_review", "sales_outreach", "completed", "failed",
  "human_review",
] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

export const BusinessLeadSchema = z.object({
  name: z.string().min(1),
  placeId: z.string().min(1),
  gmbUrl: z.string().url(),
  phone: z.string().min(5),
  category: z.string().min(1),
  hasWebsite: z.boolean().nullable(),
  locality: z.string().min(1),
});
export type BusinessLead = z.infer<typeof BusinessLeadSchema>;

export const BusinessProfileSchema = z.object({
  descriptionDraft: z.string().min(1),
  inferredServices: z.array(z.string()),
  socialLinks: z.record(z.string(), z.string()),
  tone: z.enum(["friendly_local", "professional", "casual"]),
  language: z.string(),
});
export type BusinessProfile = z.infer<typeof BusinessProfileSchema>;

export const ScrapedDataSchema = z.object({
  name: z.string().min(1),
  phone: z.string().nullable(),
  websiteStatus: z.enum(["none", "invalid", "active"]),
  mainPhotoUrl: z.string().nullable(),
  hours: z.record(z.string(), z.string()).nullable(),
  rating: z.number().nullable(),
  reviewCount: z.number().nullable(),
  lat: z.number().nullable(),
  lng: z.number().nullable(),
  address: z.string().nullable(),
});
export type ScrapedData = z.infer<typeof ScrapedDataSchema>;

export const DesignTokenSchema = z.object({
  templateType: z.enum(["restaurant", "automotive", "retail", "services", "generic"]),
  primaryColor: z.string(),
  secondaryColor: z.string(),
  accentColor: z.string(),
  backgroundColor: z.string(),
  textColor: z.string(),
  fontHeading: z.string(),
  fontBody: z.string(),
  layoutVariant: z.string(),
  heroStyle: z.string(),
});
export type DesignToken = z.infer<typeof DesignTokenSchema>;

export const BusinessBundleSchema = z.object({
  lead: BusinessLeadSchema,
  profile: BusinessProfileSchema,
  scraped: ScrapedDataSchema,
  slug: z.string().min(1).max(40),
  qualityScore: z.number().min(0).max(1),
});
export type BusinessBundle = z.infer<typeof BusinessBundleSchema>;
```

`packages/shared/src/fixture.ts`:
```typescript
import type { BusinessBundle, DesignToken } from "./domain.js";

export const FIXTURE_BUNDLE: BusinessBundle = {
  lead: {
    name: "Warung Nasi Bu Imas",
    placeId: "fixture-place-id-bu-imas",
    gmbUrl: "https://maps.google.com/?cid=fixture",
    phone: "+6281234567890",
    category: "restaurant",
    hasWebsite: false,
    locality: "bandung-dago",
  },
  profile: {
    descriptionDraft:
      "Warung Nasi Bu Imas menyajikan masakan Sunda autentik di kawasan Dago, Bandung. Nasi timbel, ayam goreng, dan sambal dadak jadi favorit pelanggan sejak 1995.",
    inferredServices: ["nasi timbel", "ayam goreng", "sambal dadak", "pesan antar"],
    socialLinks: { instagram: "https://instagram.com/warungbuimas" },
    tone: "friendly_local",
    language: "id",
  },
  scraped: {
    name: "Warung Nasi Bu Imas",
    phone: "+6281234567890",
    websiteStatus: "none",
    mainPhotoUrl: null,
    hours: { senin_sabtu: "08.00–21.00", minggu: "09.00–20.00" },
    rating: 4.6,
    reviewCount: 214,
    lat: -6.885,
    lng: 107.613,
    address: "Jl. Ir. H. Juanda No. 123, Dago, Bandung",
  },
  slug: "warung-nasi-bu-imas",
  qualityScore: 0.85,
};

export const FIXTURE_DESIGN_TOKEN: DesignToken = {
  templateType: "restaurant",
  primaryColor: "#8c3b1b",
  secondaryColor: "#c47a2a",
  accentColor: "#e8a84c",
  backgroundColor: "#fdf8f0",
  textColor: "#2a1a10",
  fontHeading: "playfair",
  fontBody: "inter",
  layoutVariant: "hero-top",
  heroStyle: "photo-overlay",
};
```

Append to `packages/shared/src/index.ts`:
```typescript
export * from "./domain.js";
export * from "./fixture.js";
```

- [ ] **Step 4: Run tests**

Run: `pnpm --filter @dilaman/shared test && pnpm --filter @dilaman/shared build`
Expected: all PASS

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat: add domain zod schemas and Bandung business fixture"
```

---

### Task 5: Worker package — agent deps + 8 stub agents

**Files:**
- Create: `packages/worker/package.json`, `packages/worker/tsconfig.json`, `packages/worker/vitest.config.ts`
- Create: `packages/worker/src/agents/deps.ts`, `packages/worker/src/agents/stubs.ts`
- Test: `packages/worker/src/agents/stubs.test.ts`

**Interfaces:**
- Produces:
  - `AgentDeps = { webBuilder: WebBuilder; siteWriter: SiteWriter; repo: PipelineRepo; onStep?: (agent: string, status: JobStatus) => Promise<void> }`
  - `WebBuilder = { generate(bundle: BusinessBundle, token: DesignToken): Promise<string> }` (returns full HTML document)
  - `SiteWriter = { write(slug: string, html: string): Promise<string> }` (returns build path)
  - `PipelineRepo = { upsertBusiness(bundle: BusinessBundle): Promise<string>; saveSite(input: { businessId: string; jobId: string; slug: string; buildPath: string; designToken: DesignToken }): Promise<string>; logOutreach(input: { businessId: string; siteId: string; waNumber: string; message: string }): Promise<void> }`
  - Stub agent functions: `scouterStub`, `researcherStub`, `scraperStub`, `orchestratorStub`, `designBuilderStub`, `qaValidatorStub`, `salesAgentStub` — each `(state: PipelineStateShape, deps: AgentDeps) => Promise<Partial<PipelineStateShape>>`
  - `PipelineStateShape = { jobId: string; locality: string; bundle: BusinessBundle | null; designToken: DesignToken | null; businessId: string | null; siteId: string | null; buildPath: string | null; qaPassed: boolean; outreachLogged: boolean }`

- [ ] **Step 1: Worker package scaffold**

`packages/worker/package.json`:
```json
{
  "name": "@dilaman/worker",
  "version": "0.0.1",
  "type": "module",
  "main": "./dist/index.js",
  "scripts": {
    "build": "tsc -p tsconfig.json",
    "test": "vitest run --exclude '**/*.integration.test.ts'",
    "test:integration": "vitest run --testTimeout 30000 src/**/*.integration.test.ts",
    "start": "node dist/index.js"
  },
  "dependencies": {
    "@dilaman/shared": "workspace:*",
    "@langchain/langgraph": "^1.4.7",
    "@langchain/langgraph-checkpoint-redis": "^1.0.10",
    "@google/genai": "^2.10.0",
    "bullmq": "^5.0.0",
    "ioredis": "^5.4.0",
    "zod": "^4.0.0"
  },
  "devDependencies": {
    "typescript": "^5.5.0",
    "vitest": "^3.0.0"
  }
}
```

`packages/worker/tsconfig.json`:
```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": { "outDir": "dist", "rootDir": "src" },
  "include": ["src"],
  "exclude": ["src/**/*.test.ts"]
}
```

`packages/worker/vitest.config.ts`:
```typescript
import { defineConfig } from "vitest/config";
export default defineConfig({ test: { include: ["src/**/*.test.ts"] } });
```

- [ ] **Step 2: Define deps + state types**

`packages/worker/src/agents/deps.ts`:
```typescript
import type { BusinessBundle, DesignToken, JobStatus } from "@dilaman/shared";

export interface WebBuilder {
  generate(bundle: BusinessBundle, token: DesignToken): Promise<string>;
}

export interface SiteWriter {
  write(slug: string, html: string): Promise<string>;
}

export interface PipelineRepo {
  upsertBusiness(bundle: BusinessBundle): Promise<string>;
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
  onStep?: (agent: string, status: JobStatus) => Promise<void>;
}

export interface PipelineStateShape {
  jobId: string;
  locality: string;
  bundle: BusinessBundle | null;
  designToken: DesignToken | null;
  businessId: string | null;
  siteId: string | null;
  buildPath: string | null;
  qaPassed: boolean;
  outreachLogged: boolean;
}
```

- [ ] **Step 3: Write the failing test**

`packages/worker/src/agents/stubs.test.ts`:
```typescript
import { describe, it, expect, vi } from "vitest";
import { FIXTURE_BUNDLE, FIXTURE_DESIGN_TOKEN } from "@dilaman/shared";
import {
  scouterStub, researcherStub, scraperStub, orchestratorStub,
  designBuilderStub, qaValidatorStub, salesAgentStub,
} from "./stubs.js";
import type { AgentDeps, PipelineStateShape } from "./deps.js";

function makeDeps(): AgentDeps {
  return {
    webBuilder: { generate: vi.fn(async () => "<html></html>") },
    siteWriter: { write: vi.fn(async () => "/sites/x") },
    repo: {
      upsertBusiness: vi.fn(async () => "biz-1"),
      saveSite: vi.fn(async () => "site-1"),
      logOutreach: vi.fn(async () => undefined),
    },
  };
}

function baseState(): PipelineStateShape {
  return {
    jobId: "job-1", locality: "bandung-dago",
    bundle: null, designToken: null, businessId: null,
    siteId: null, buildPath: null, qaPassed: false, outreachLogged: false,
  };
}

describe("stub agents", () => {
  it("scouter/researcher/scraper are pass-through stubs", async () => {
    const deps = makeDeps();
    for (const stub of [scouterStub, researcherStub, scraperStub]) {
      const update = await stub(baseState(), deps);
      expect(update).toEqual({});
    }
  });

  it("orchestrator produces fixture bundle and upserts business", async () => {
    const deps = makeDeps();
    const update = await orchestratorStub(baseState(), deps);
    expect(update.bundle).toEqual(FIXTURE_BUNDLE);
    expect(update.businessId).toBe("biz-1");
    expect(deps.repo.upsertBusiness).toHaveBeenCalledWith(FIXTURE_BUNDLE);
  });

  it("designBuilder produces fixture token", async () => {
    const update = await designBuilderStub(baseState(), makeDeps());
    expect(update.designToken).toEqual(FIXTURE_DESIGN_TOKEN);
  });

  it("qaValidator always passes in SP0", async () => {
    const update = await qaValidatorStub(baseState(), makeDeps());
    expect(update.qaPassed).toBe(true);
  });

  it("salesAgent logs fake outreach", async () => {
    const deps = makeDeps();
    const state = {
      ...baseState(),
      bundle: FIXTURE_BUNDLE, businessId: "biz-1", siteId: "site-1",
    };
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

- [ ] **Step 4: Run to verify it fails**

Run: `pnpm install && pnpm --filter @dilaman/worker test`
Expected: FAIL — `stubs.js` does not exist

- [ ] **Step 5: Implement stubs**

`packages/worker/src/agents/stubs.ts`:
```typescript
import { FIXTURE_BUNDLE, FIXTURE_DESIGN_TOKEN } from "@dilaman/shared";
import type { AgentDeps, PipelineStateShape } from "./deps.js";

type Update = Promise<Partial<PipelineStateShape>>;
type Stub = (state: PipelineStateShape, deps: AgentDeps) => Update;

// SP1 replaces these three with real Places API + Gemini agents.
export const scouterStub: Stub = async () => ({});
export const researcherStub: Stub = async () => ({});
export const scraperStub: Stub = async () => ({});

// SP2 replaces with real Gemini orchestrator. Stub: fixture bundle + persist business.
export const orchestratorStub: Stub = async (_state, deps) => {
  const businessId = await deps.repo.upsertBusiness(FIXTURE_BUNDLE);
  return { bundle: FIXTURE_BUNDLE, businessId };
};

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
    message: `[SP0 stub] Halo ${state.bundle.lead.name}! Website Anda sudah jadi.`,
  });
  return { outreachLogged: true };
};
```

- [ ] **Step 6: Run tests**

Run: `pnpm --filter @dilaman/worker test && pnpm --filter @dilaman/worker build`
Expected: all PASS (build `@dilaman/shared` first if type errors: `pnpm --filter @dilaman/shared build`)

- [ ] **Step 7: Commit**

```bash
git add -A
git commit -m "feat: add worker package with agent deps and stub agents"
```

---

### Task 6: LangGraph DAG

**Files:**
- Create: `packages/worker/src/graph.ts`
- Test: `packages/worker/src/graph.test.ts`

**Interfaces:**
- Consumes: stubs + `AgentDeps` from Task 5, `WebBuilder`/`SiteWriter` interfaces
- Produces: `buildGraph(deps: AgentDeps)` returning a compiled LangGraph; `buildGraph` accepts optional `checkpointer`; graph nodes named exactly: `scouter, researcher, scraper, orchestrator, designBuilder, webBuilder, qaValidator, salesAgent`; `AGENT_STATUS: Record<string, JobStatus>` mapping node → PRD status

- [ ] **Step 1: Write the failing test**

`packages/worker/src/graph.test.ts`:
```typescript
import { describe, it, expect, vi } from "vitest";
import { MemorySaver } from "@langchain/langgraph";
import { FIXTURE_BUNDLE } from "@dilaman/shared";
import { buildGraph, AGENT_STATUS } from "./graph.js";
import type { AgentDeps } from "./agents/deps.js";

const HTML = "<!DOCTYPE html><html><body><h1>Warung Nasi Bu Imas</h1></body></html>";

function makeDeps(): AgentDeps {
  return {
    webBuilder: { generate: vi.fn(async () => HTML) },
    siteWriter: { write: vi.fn(async (slug: string) => `/sites/${slug}`) },
    repo: {
      upsertBusiness: vi.fn(async () => "biz-1"),
      saveSite: vi.fn(async () => "site-1"),
      logOutreach: vi.fn(async () => undefined),
    },
    onStep: vi.fn(async () => undefined),
  };
}

describe("pipeline graph", () => {
  it("runs end-to-end and accumulates state", async () => {
    const deps = makeDeps();
    const graph = buildGraph(deps, new MemorySaver());
    const result = await graph.invoke(
      { jobId: "job-1", locality: "bandung-dago" },
      { configurable: { thread_id: "job-1" } },
    );

    expect(result.bundle).toEqual(FIXTURE_BUNDLE);
    expect(result.businessId).toBe("biz-1");
    expect(result.siteId).toBe("site-1");
    expect(result.buildPath).toBe("/sites/warung-nasi-bu-imas");
    expect(result.qaPassed).toBe(true);
    expect(result.outreachLogged).toBe(true);

    expect(deps.webBuilder.generate).toHaveBeenCalledOnce();
    expect(deps.siteWriter.write).toHaveBeenCalledWith("warung-nasi-bu-imas", HTML);
    expect(deps.repo.saveSite).toHaveBeenCalledWith(
      expect.objectContaining({ businessId: "biz-1", jobId: "job-1", slug: "warung-nasi-bu-imas" }),
    );
  });

  it("reports every step via onStep in PRD order", async () => {
    const deps = makeDeps();
    const graph = buildGraph(deps, new MemorySaver());
    await graph.invoke(
      { jobId: "job-2", locality: "bandung-dago" },
      { configurable: { thread_id: "job-2" } },
    );
    const calls = (deps.onStep as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0]);
    expect(calls).toEqual([
      "scouter", "researcher", "scraper", "orchestrator",
      "designBuilder", "webBuilder", "qaValidator", "salesAgent",
    ]);
  });

  it("maps agents to PRD job statuses", () => {
    expect(AGENT_STATUS.webBuilder).toBe("building");
    expect(AGENT_STATUS.qaValidator).toBe("qa_review");
    expect(AGENT_STATUS.salesAgent).toBe("sales_outreach");
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `pnpm --filter @dilaman/worker test`
Expected: FAIL — `graph.js` does not exist

- [ ] **Step 3: Implement graph**

`packages/worker/src/graph.ts`:
```typescript
import { StateGraph, StateSchema, START, END } from "@langchain/langgraph";
import type { BaseCheckpointSaver } from "@langchain/langgraph";
import { z } from "zod";
import {
  BusinessBundleSchema, DesignTokenSchema, type JobStatus,
} from "@dilaman/shared";
import type { AgentDeps, PipelineStateShape } from "./agents/deps.js";
import {
  scouterStub, researcherStub, scraperStub, orchestratorStub,
  designBuilderStub, qaValidatorStub, salesAgentStub,
} from "./agents/stubs.js";

const PipelineState = new StateSchema({
  jobId: z.string(),
  locality: z.string(),
  bundle: BusinessBundleSchema.nullable().default(null),
  designToken: DesignTokenSchema.nullable().default(null),
  businessId: z.string().nullable().default(null),
  siteId: z.string().nullable().default(null),
  buildPath: z.string().nullable().default(null),
  qaPassed: z.boolean().default(false),
  outreachLogged: z.boolean().default(false),
});

export const AGENT_STATUS: Record<string, JobStatus> = {
  scouter: "scouting",
  researcher: "researching",
  scraper: "scraping",
  orchestrator: "scraping", // orchestrator validates scraped data pre-design
  designBuilder: "designing",
  webBuilder: "building",
  qaValidator: "qa_review",
  salesAgent: "sales_outreach",
};

type AgentFn = (
  state: PipelineStateShape,
  deps: AgentDeps,
) => Promise<Partial<PipelineStateShape>>;

// Real Web Builder node: generate HTML, write to disk, persist site row.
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

export function buildGraph(deps: AgentDeps, checkpointer?: BaseCheckpointSaver) {
  const agents: Array<[string, AgentFn]> = [
    ["scouter", scouterStub],
    ["researcher", researcherStub],
    ["scraper", scraperStub],
    ["orchestrator", orchestratorStub],
    ["designBuilder", designBuilderStub],
    ["webBuilder", webBuilderNode],
    ["qaValidator", qaValidatorStub],
    ["salesAgent", salesAgentStub],
  ];

  const builder = new StateGraph(PipelineState);
  for (const [name, fn] of agents) {
    builder.addNode(name, async (state: PipelineStateShape) => {
      await deps.onStep?.(name, AGENT_STATUS[name]);
      return fn(state, deps);
    });
  }

  builder.addEdge(START, "scouter" as never);
  for (let i = 0; i < agents.length - 1; i++) {
    builder.addEdge(agents[i][0] as never, agents[i + 1][0] as never);
  }
  builder.addEdge(agents[agents.length - 1][0] as never, END);

  return builder.compile(checkpointer ? { checkpointer } : undefined);
}
```

Note: the `as never` casts on edge names are needed because nodes are added in a loop rather than a fluent chain; the graph.test.ts assertions are the real safety net for wiring order.

- [ ] **Step 4: Run tests**

Run: `pnpm --filter @dilaman/worker test`
Expected: all PASS

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat: add LangGraph pipeline DAG wiring 8 agents sequentially"
```

---

### Task 7: Web Builder — real Gemini spike + fake + site writer

**Files:**
- Create: `packages/worker/src/webbuilder/prompt.ts`, `packages/worker/src/webbuilder/gemini.ts`, `packages/worker/src/webbuilder/fake.ts`, `packages/worker/src/sites.ts`
- Test: `packages/worker/src/webbuilder/gemini.test.ts`, `packages/worker/src/sites.test.ts`

**Interfaces:**
- Consumes: `WebBuilder`, `SiteWriter` interfaces (Task 5); `BusinessBundle`, `DesignToken` (Task 4)
- Produces:
  - `GeminiWebBuilder` class implementing `WebBuilder` — constructor `(ai: GenAiLike, opts?: { timeoutMs?: number })` where `GenAiLike = { models: { generateContent(req: { model: string; contents: string; config: { temperature: number } }): Promise<{ text?: string }> } }`
  - `FakeWebBuilder` class implementing `WebBuilder` (deterministic HTML, used when `FAKE_GEMINI=1`)
  - `extractHtml(raw: string): string` — pulls HTML from fenced block or `<!DOCTYPE`/`<html>` boundaries; throws `MalformedOutputError` (carries `.raw`)
  - `DiskSiteWriter` class implementing `SiteWriter` — constructor `(sitesDir: string)`; writes `<sitesDir>/<slug>/index.html`, returns absolute path of the slug dir

- [ ] **Step 1: Write the failing tests**

`packages/worker/src/webbuilder/gemini.test.ts`:
```typescript
import { describe, it, expect, vi } from "vitest";
import { FIXTURE_BUNDLE, FIXTURE_DESIGN_TOKEN } from "@dilaman/shared";
import { GeminiWebBuilder, extractHtml, MalformedOutputError } from "./gemini.js";
import { FakeWebBuilder } from "./fake.js";

const HTML = "<!DOCTYPE html><html><head><title>t</title></head><body>ok</body></html>";

function makeAi(text: string | undefined) {
  return { models: { generateContent: vi.fn(async () => ({ text })) } };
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
  it("calls gemini-2.5-pro at temperature 0.2 and returns HTML", async () => {
    const ai = makeAi("```html\n" + HTML + "\n```");
    const builder = new GeminiWebBuilder(ai);
    const html = await builder.generate(FIXTURE_BUNDLE, FIXTURE_DESIGN_TOKEN);
    expect(html).toBe(HTML);
    expect(ai.models.generateContent).toHaveBeenCalledWith(
      expect.objectContaining({
        model: "gemini-2.5-pro",
        config: expect.objectContaining({ temperature: 0.2 }),
      }),
    );
    const prompt = (ai.models.generateContent as ReturnType<typeof vi.fn>).mock.calls[0][0].contents as string;
    expect(prompt).toContain("Warung Nasi Bu Imas");
    expect(prompt).toContain("Static Site Code Generator");
  });

  it("retries once on failure then succeeds", async () => {
    const gen = vi.fn()
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce({ text: HTML });
    const builder = new GeminiWebBuilder({ models: { generateContent: gen } });
    await expect(builder.generate(FIXTURE_BUNDLE, FIXTURE_DESIGN_TOKEN)).resolves.toBe(HTML);
    expect(gen).toHaveBeenCalledTimes(2);
  });

  it("fails after retry exhausted", async () => {
    const gen = vi.fn().mockRejectedValue(new Error("boom"));
    const builder = new GeminiWebBuilder({ models: { generateContent: gen } });
    await expect(builder.generate(FIXTURE_BUNDLE, FIXTURE_DESIGN_TOKEN)).rejects.toThrow("boom");
    expect(gen).toHaveBeenCalledTimes(2);
  });
});

describe("FakeWebBuilder", () => {
  it("returns valid HTML containing the business name", async () => {
    const html = await new FakeWebBuilder().generate(FIXTURE_BUNDLE, FIXTURE_DESIGN_TOKEN);
    expect(html).toContain("<!DOCTYPE html>");
    expect(html).toContain("Warung Nasi Bu Imas");
    expect(html).toContain("tel:+6281234567890");
  });
});
```

`packages/worker/src/sites.test.ts`:
```typescript
import { describe, it, expect } from "vitest";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DiskSiteWriter } from "./sites.js";

describe("DiskSiteWriter", () => {
  it("writes index.html under slug dir and returns the dir path", async () => {
    const dir = await mkdtemp(join(tmpdir(), "sites-"));
    const writer = new DiskSiteWriter(dir);
    const path = await writer.write("warung-nasi-bu-imas", "<html>x</html>");
    expect(path).toBe(join(dir, "warung-nasi-bu-imas"));
    const content = await readFile(join(path, "index.html"), "utf8");
    expect(content).toBe("<html>x</html>");
  });
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `pnpm --filter @dilaman/worker test`
Expected: FAIL — modules do not exist

- [ ] **Step 3: Implement prompt module**

`packages/worker/src/webbuilder/prompt.ts`:
```typescript
import type { BusinessBundle, DesignToken } from "@dilaman/shared";

// PRD §6.1.2 Agent 6 role, adapted for the SP0 single-file spike
// (no Tailwind build step yet — SP2 adds the Vite+Tailwind toolchain).
export const WEB_BUILDER_SYSTEM = `You are a Static Site Code Generator specializing in high-performance landing pages.

Your role:
- Generate production-ready HTML/CSS from the DesignToken + BusinessBundle provided
- Create responsive, mobile-first layouts
- Inline ALL CSS in a <style> tag in <head> for fast LCP
- Generate structured data (schema.org LocalBusiness JSON-LD)

Rules:
- Output ONE single self-contained index.html document — no external CSS/JS files
- No third-party JavaScript; no external assets except Google Fonts <link>
- All phone numbers are clickable tel: links
- Include a WhatsApp CTA button linking to https://wa.me/<number without +>
- Use semantic HTML5 tags (header, main, section, footer)
- All images must have descriptive alt text
- Content in Bahasa Indonesia, using the provided description and services
- Never fabricate facts — only use data from the BusinessBundle
- Keep total document under 60 KB

Respond with ONLY the HTML document inside a \`\`\`html fenced code block.`;

export function buildWebBuilderPrompt(
  bundle: BusinessBundle,
  token: DesignToken,
): string {
  return [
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

- [ ] **Step 4: Implement GeminiWebBuilder**

`packages/worker/src/webbuilder/gemini.ts`:
```typescript
import type { BusinessBundle, DesignToken } from "@dilaman/shared";
import type { WebBuilder } from "../agents/deps.js";
import { buildWebBuilderPrompt } from "./prompt.js";

export interface GenAiLike {
  models: {
    generateContent(req: {
      model: string;
      contents: string;
      config: { temperature: number };
    }): Promise<{ text?: string }>;
  };
}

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
  private readonly timeoutMs: number;

  constructor(
    private readonly ai: GenAiLike,
    opts: { timeoutMs?: number } = {},
  ) {
    this.timeoutMs = opts.timeoutMs ?? 120_000;
  }

  async generate(bundle: BusinessBundle, token: DesignToken): Promise<string> {
    const prompt = buildWebBuilderPrompt(bundle, token);
    let lastError: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response = await this.withTimeout(
          this.ai.models.generateContent({
            model: "gemini-2.5-pro",
            contents: prompt,
            config: { temperature: 0.2 },
          }),
        );
        return extractHtml(response.text ?? "");
      } catch (err) {
        if (err instanceof MalformedOutputError) throw err; // retrying same prompt won't fix taste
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

- [ ] **Step 5: Implement FakeWebBuilder + DiskSiteWriter**

`packages/worker/src/webbuilder/fake.ts`:
```typescript
import type { BusinessBundle, DesignToken } from "@dilaman/shared";
import type { WebBuilder } from "../agents/deps.js";

// Deterministic builder for e2e and offline dev (FAKE_GEMINI=1).
export class FakeWebBuilder implements WebBuilder {
  async generate(bundle: BusinessBundle, token: DesignToken): Promise<string> {
    const b = bundle.lead;
    const wa = b.phone.replace(/^\+/, "");
    return `<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${b.name} — ${b.locality}</title>
<style>
body{font-family:sans-serif;margin:0;background:${token.backgroundColor};color:${token.textColor}}
header{background:${token.primaryColor};color:#fff;padding:2rem 1rem;text-align:center}
main{max-width:640px;margin:0 auto;padding:1rem}
.cta{display:inline-block;background:${token.accentColor};color:#fff;padding:.75rem 1.5rem;border-radius:8px;text-decoration:none}
</style>
</head>
<body>
<header><h1>${b.name}</h1><p>${b.category} · ${b.locality}</p></header>
<main>
<section><p>${bundle.profile.descriptionDraft}</p></section>
<section><p>Telepon: <a href="tel:${b.phone}">${b.phone}</a></p>
<a class="cta" href="https://wa.me/${wa}">Hubungi via WhatsApp</a></section>
</main>
<footer><p>${bundle.scraped.address ?? ""}</p></footer>
</body>
</html>`;
  }
}
```

`packages/worker/src/sites.ts`:
```typescript
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { SiteWriter } from "./agents/deps.js";

export class DiskSiteWriter implements SiteWriter {
  constructor(private readonly sitesDir: string) {}

  async write(slug: string, html: string): Promise<string> {
    const dir = resolve(join(this.sitesDir, slug));
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "index.html"), html, "utf8");
    return dir;
  }
}
```

- [ ] **Step 6: Run tests**

Run: `pnpm --filter @dilaman/worker test`
Expected: all PASS

- [ ] **Step 7: Commit**

```bash
git add -A
git commit -m "feat: add Gemini web builder spike with fake fallback and site writer"
```

---

### Task 8: Prisma repo + BullMQ worker entry

**Files:**
- Create: `packages/worker/src/repo.ts`, `packages/worker/src/index.ts`
- Test: `packages/worker/src/pipeline.integration.test.ts`

**Interfaces:**
- Consumes: `PipelineRepo` (Task 5), `buildGraph`/`AGENT_STATUS` (Task 6), builders/writer (Task 7), `getPrisma`/`loadConfig` (Tasks 1, 3)
- Produces:
  - `PrismaRepo` class implementing `PipelineRepo`, constructor `(prisma: PrismaClient)`
  - `runPipelineJob(jobId: string, deps2: { prisma: PrismaClient; config: Config; checkpointer?: BaseCheckpointSaver })` — loads job, marks `running` fields, runs graph with `thread_id = jobId`, sets `completed`/`failed`
  - `startWorker()` — BullMQ Worker on queue `pipeline`, job data `{ jobId: string }`
  - Queue name constant: `PIPELINE_QUEUE = "pipeline"` exported from `@dilaman/shared` (add to `packages/shared/src/index.ts` as `export const PIPELINE_QUEUE = "pipeline";` in a new `packages/shared/src/queue.ts`)

- [ ] **Step 1: Add queue constant to shared**

`packages/shared/src/queue.ts`:
```typescript
export const PIPELINE_QUEUE = "pipeline";
export interface PipelineJobData {
  jobId: string;
}
```

Append to `packages/shared/src/index.ts`:
```typescript
export * from "./queue.js";
```

Run: `pnpm --filter @dilaman/shared build`

- [ ] **Step 2: Write the failing integration test** (requires `docker compose up -d postgres redis`)

`packages/worker/src/pipeline.integration.test.ts`:
```typescript
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getPrisma } from "@dilaman/shared";
import { runPipelineJob } from "./index.js";

const DB = "postgresql://dilaman:dilaman@localhost:5432/dilaman";
const prisma = getPrisma(DB);

describe("runPipelineJob (integration, FAKE_GEMINI)", () => {
  let sitesDir: string;

  beforeAll(async () => {
    sitesDir = await mkdtemp(join(tmpdir(), "dilaman-sites-"));
    await prisma.salesOutreach.deleteMany();
    await prisma.generatedSite.deleteMany();
    await prisma.pipelineJob.deleteMany();
    await prisma.business.deleteMany();
  });
  afterAll(async () => prisma.$disconnect());

  it("runs a queued job to completed with all rows written", async () => {
    const job = await prisma.pipelineJob.create({
      data: { status: "queued", locality: "bandung-dago" },
    });

    await runPipelineJob(job.id, {
      prisma,
      config: {
        databaseUrl: DB,
        redisUrl: "redis://localhost:6379",
        geminiApiKey: "unused",
        fakeGemini: true,
        sitesDir,
        port: 3000,
      },
    });

    const done = await prisma.pipelineJob.findUniqueOrThrow({ where: { id: job.id } });
    expect(done.status).toBe("completed");
    expect(done.startedAt).not.toBeNull();
    expect(done.completedAt).not.toBeNull();

    const site = await prisma.generatedSite.findUniqueOrThrow({
      where: { slug: "warung-nasi-bu-imas" },
    });
    expect(site.buildPath).toContain("warung-nasi-bu-imas");

    const outreach = await prisma.salesOutreach.findMany({
      where: { siteId: site.id },
    });
    expect(outreach).toHaveLength(1);
    expect(outreach[0].status).toBe("pending");
  }, 30_000);

  it("marks job failed when an agent throws", async () => {
    const job = await prisma.pipelineJob.create({
      data: { status: "queued", locality: "bandung-dago" },
    });
    await expect(
      runPipelineJob(job.id, {
        prisma,
        config: {
          databaseUrl: DB,
          redisUrl: "redis://localhost:6379",
          geminiApiKey: "unused",
          fakeGemini: false, // real builder with dummy key → Gemini call fails
          sitesDir,
          port: 3000,
        },
        webBuilderTimeoutMs: 2_000,
      }),
    ).rejects.toThrow();

    const failed = await prisma.pipelineJob.findUniqueOrThrow({ where: { id: job.id } });
    expect(failed.status).toBe("failed");
    expect(failed.errorLog).toBeTruthy();
  }, 30_000);
});
```

- [ ] **Step 3: Run to verify it fails**

Run: `pnpm --filter @dilaman/worker test:integration`
Expected: FAIL — `runPipelineJob` not exported

- [ ] **Step 4: Implement repo + worker entry**

`packages/worker/src/repo.ts`:
```typescript
import type { PrismaClient } from "@dilaman/shared";
import type { BusinessBundle, DesignToken } from "@dilaman/shared";
import type { PipelineRepo } from "./agents/deps.js";

export class PrismaRepo implements PipelineRepo {
  constructor(private readonly prisma: PrismaClient) {}

  async upsertBusiness(bundle: BusinessBundle): Promise<string> {
    const b = await this.prisma.business.upsert({
      where: { placeId: bundle.lead.placeId },
      create: {
        placeId: bundle.lead.placeId,
        name: bundle.lead.name,
        category: bundle.lead.category,
        locality: bundle.lead.locality,
        phone: bundle.lead.phone,
        gmbUrl: bundle.lead.gmbUrl,
        hasWebsite: bundle.lead.hasWebsite ?? false,
        rating: bundle.scraped.rating,
        reviewCount: bundle.scraped.reviewCount,
        mainPhotoUrl: bundle.scraped.mainPhotoUrl,
        lat: bundle.scraped.lat,
        lng: bundle.scraped.lng,
        address: bundle.scraped.address,
        hours: bundle.scraped.hours ?? undefined,
        qualityScore: bundle.qualityScore,
      },
      update: { name: bundle.lead.name, qualityScore: bundle.qualityScore },
    });
    return b.id;
  }

  async saveSite(input: {
    businessId: string;
    jobId: string;
    slug: string;
    buildPath: string;
    designToken: DesignToken;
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
      },
      update: { jobId: input.jobId, buildPath: input.buildPath },
    });
    return site.id;
  }

  async logOutreach(input: {
    businessId: string;
    siteId: string;
    waNumber: string;
    message: string;
  }): Promise<void> {
    await this.prisma.salesOutreach.create({
      data: {
        businessId: input.businessId,
        siteId: input.siteId,
        waNumber: input.waNumber,
        messageSent: input.message,
        status: "pending",
      },
    });
  }
}
```

`packages/worker/src/index.ts`:
```typescript
import { Worker } from "bullmq";
import IORedis from "ioredis";
import { GoogleGenAI } from "@google/genai";
import type { BaseCheckpointSaver } from "@langchain/langgraph";
import { RedisSaver } from "@langchain/langgraph-checkpoint-redis";
import {
  getPrisma, loadConfig, PIPELINE_QUEUE,
  type Config, type PrismaClient, type PipelineJobData,
} from "@dilaman/shared";
import { buildGraph } from "./graph.js";
import { PrismaRepo } from "./repo.js";
import { DiskSiteWriter } from "./sites.js";
import { GeminiWebBuilder } from "./webbuilder/gemini.js";
import { FakeWebBuilder } from "./webbuilder/fake.js";

export async function runPipelineJob(
  jobId: string,
  opts: {
    prisma: PrismaClient;
    config: Config;
    checkpointer?: BaseCheckpointSaver;
    webBuilderTimeoutMs?: number;
  },
): Promise<void> {
  const { prisma, config } = opts;
  const job = await prisma.pipelineJob.findUniqueOrThrow({ where: { id: jobId } });

  const webBuilder = config.fakeGemini
    ? new FakeWebBuilder()
    : new GeminiWebBuilder(new GoogleGenAI({ apiKey: config.geminiApiKey }), {
        timeoutMs: opts.webBuilderTimeoutMs,
      });

  const graph = buildGraph(
    {
      webBuilder,
      siteWriter: new DiskSiteWriter(config.sitesDir),
      repo: new PrismaRepo(prisma),
      onStep: async (agent, status) => {
        await prisma.pipelineJob.update({
          where: { id: jobId },
          data: { status, currentAgent: agent },
        });
      },
    },
    opts.checkpointer,
  );

  await prisma.pipelineJob.update({
    where: { id: jobId },
    data: { startedAt: new Date() },
  });

  try {
    await graph.invoke(
      { jobId, locality: job.locality ?? "unknown" },
      { configurable: { thread_id: jobId } },
    );
    await prisma.pipelineJob.update({
      where: { id: jobId },
      data: { status: "completed", completedAt: new Date() },
    });
  } catch (err) {
    await prisma.pipelineJob.update({
      where: { id: jobId },
      data: { status: "failed", errorLog: String(err) },
    });
    throw err;
  }
}

export async function startWorker(): Promise<Worker> {
  const config = loadConfig();
  const prisma = getPrisma(config.databaseUrl);
  const checkpointer = await RedisSaver.fromUrl(config.redisUrl);
  const connection = new IORedis(config.redisUrl, { maxRetriesPerRequest: null });

  const worker = new Worker<PipelineJobData>(
    PIPELINE_QUEUE,
    async (job) => runPipelineJob(job.data.jobId, { prisma, config, checkpointer }),
    { connection, concurrency: 1 },
  );
  worker.on("failed", (job, err) =>
    console.error(`[worker] job ${job?.data.jobId} failed:`, err.message),
  );
  console.log("[worker] listening on queue:", PIPELINE_QUEUE);
  return worker;
}

const isMain = process.argv[1]?.endsWith("index.js");
if (isMain) {
  startWorker().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
```

BullMQ retry policy (2 attempts, exponential backoff) is set at enqueue time in the API (Task 9) — BullMQ job options live with `queue.add`.

- [ ] **Step 5: Run integration tests**

Run: `docker compose up -d postgres redis && pnpm --filter @dilaman/worker test:integration`
Expected: 2 tests PASS

- [ ] **Step 6: Run all unit tests + build**

Run: `pnpm -r test && pnpm -r build`
Expected: all PASS

- [ ] **Step 7: Commit**

```bash
git add -A
git commit -m "feat: add prisma repo and BullMQ worker running pipeline jobs"
```

---

### Task 9: Fastify API

**Files:**
- Create: `packages/api/package.json`, `packages/api/tsconfig.json`, `packages/api/vitest.config.ts`
- Create: `packages/api/src/app.ts`, `packages/api/src/index.ts`
- Test: `packages/api/src/app.test.ts`

**Interfaces:**
- Consumes: `getPrisma`, `loadConfig`, `PIPELINE_QUEUE`, `PipelineJobData` from shared
- Produces:
  - `buildApp(deps: { prisma: PrismaClient; enqueue: (data: PipelineJobData) => Promise<void> })` → Fastify instance
  - `POST /api/v1/jobs` body `{ locality: string }` → `201 { id, status: "queued" }`
  - `GET /api/v1/jobs/:id` → `200 { id, status, currentAgent, errorLog, locality, createdAt, startedAt, completedAt }` or `404`
  - `GET /health` → `200 { ok: true }`

- [ ] **Step 1: API package scaffold**

`packages/api/package.json`:
```json
{
  "name": "@dilaman/api",
  "version": "0.0.1",
  "type": "module",
  "main": "./dist/index.js",
  "scripts": {
    "build": "tsc -p tsconfig.json",
    "test": "vitest run",
    "start": "node dist/index.js"
  },
  "dependencies": {
    "@dilaman/shared": "workspace:*",
    "bullmq": "^5.0.0",
    "ioredis": "^5.4.0",
    "fastify": "^5.0.0",
    "zod": "^4.0.0"
  },
  "devDependencies": {
    "typescript": "^5.5.0",
    "vitest": "^3.0.0"
  }
}
```

`packages/api/tsconfig.json`:
```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": { "outDir": "dist", "rootDir": "src" },
  "include": ["src"],
  "exclude": ["src/**/*.test.ts"]
}
```

`packages/api/vitest.config.ts`:
```typescript
import { defineConfig } from "vitest/config";
export default defineConfig({ test: { include: ["src/**/*.test.ts"] } });
```

- [ ] **Step 2: Write the failing test**

`packages/api/src/app.test.ts`:
```typescript
import { describe, it, expect, vi } from "vitest";
import { buildApp } from "./app.js";

function makeDeps() {
  const jobs = new Map<string, any>();
  const prisma = {
    pipelineJob: {
      create: vi.fn(async ({ data }: any) => {
        const row = { id: "11111111-1111-1111-1111-111111111111", createdAt: new Date(), startedAt: null, completedAt: null, currentAgent: null, errorLog: null, ...data };
        jobs.set(row.id, row);
        return row;
      }),
      findUnique: vi.fn(async ({ where }: any) => jobs.get(where.id) ?? null),
    },
  };
  const enqueue = vi.fn(async () => undefined);
  return { prisma: prisma as any, enqueue, jobs };
}

describe("api", () => {
  it("POST /api/v1/jobs creates job and enqueues", async () => {
    const deps = makeDeps();
    const app = buildApp(deps);
    const res = await app.inject({
      method: "POST", url: "/api/v1/jobs", payload: { locality: "bandung-dago" },
    });
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.status).toBe("queued");
    expect(deps.enqueue).toHaveBeenCalledWith({ jobId: body.id });
  });

  it("POST /api/v1/jobs rejects missing locality", async () => {
    const app = buildApp(makeDeps());
    const res = await app.inject({ method: "POST", url: "/api/v1/jobs", payload: {} });
    expect(res.statusCode).toBe(400);
  });

  it("GET /api/v1/jobs/:id returns job", async () => {
    const deps = makeDeps();
    const app = buildApp(deps);
    const created = await app.inject({
      method: "POST", url: "/api/v1/jobs", payload: { locality: "bandung-dago" },
    });
    const id = created.json().id;
    const res = await app.inject({ method: "GET", url: `/api/v1/jobs/${id}` });
    expect(res.statusCode).toBe(200);
    expect(res.json().locality).toBe("bandung-dago");
  });

  it("GET /api/v1/jobs/:id 404s on unknown id", async () => {
    const app = buildApp(makeDeps());
    const res = await app.inject({ method: "GET", url: "/api/v1/jobs/nope" });
    expect(res.statusCode).toBe(404);
  });

  it("GET /health responds ok", async () => {
    const app = buildApp(makeDeps());
    const res = await app.inject({ method: "GET", url: "/health" });
    expect(res.json()).toEqual({ ok: true });
  });
});
```

- [ ] **Step 3: Run to verify it fails**

Run: `pnpm install && pnpm --filter @dilaman/api test`
Expected: FAIL — `app.js` does not exist

- [ ] **Step 4: Implement app + server entry**

`packages/api/src/app.ts`:
```typescript
import Fastify, { type FastifyInstance } from "fastify";
import { z } from "zod";
import type { PrismaClient, PipelineJobData } from "@dilaman/shared";

const CreateJobBody = z.object({ locality: z.string().min(1) });

export function buildApp(deps: {
  prisma: PrismaClient;
  enqueue: (data: PipelineJobData) => Promise<void>;
}): FastifyInstance {
  const app = Fastify({ logger: true });

  app.get("/health", async () => ({ ok: true }));

  app.post("/api/v1/jobs", async (req, reply) => {
    const parsed = CreateJobBody.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "locality is required" });
    }
    const job = await deps.prisma.pipelineJob.create({
      data: { status: "queued", locality: parsed.data.locality },
    });
    await deps.enqueue({ jobId: job.id });
    return reply.code(201).send({ id: job.id, status: "queued" });
  });

  app.get("/api/v1/jobs/:id", async (req, reply) => {
    const { id } = req.params as { id: string };
    const job = await deps.prisma.pipelineJob.findUnique({ where: { id } });
    if (!job) return reply.code(404).send({ error: "job not found" });
    return {
      id: job.id,
      status: job.status,
      currentAgent: job.currentAgent,
      errorLog: job.errorLog,
      locality: job.locality,
      createdAt: job.createdAt,
      startedAt: job.startedAt,
      completedAt: job.completedAt,
    };
  });

  return app;
}
```

`packages/api/src/index.ts`:
```typescript
import { Queue } from "bullmq";
import IORedis from "ioredis";
import { getPrisma, loadConfig, PIPELINE_QUEUE, type PipelineJobData } from "@dilaman/shared";
import { buildApp } from "./app.js";

const config = loadConfig();
const prisma = getPrisma(config.databaseUrl);
const connection = new IORedis(config.redisUrl, { maxRetriesPerRequest: null });
const queue = new Queue<PipelineJobData>(PIPELINE_QUEUE, { connection });

const app = buildApp({
  prisma,
  enqueue: async (data) => {
    await queue.add("run", data, {
      attempts: 2,
      backoff: { type: "exponential", delay: 5_000 },
    });
  },
});

app.listen({ port: config.port, host: "0.0.0.0" }).catch((err) => {
  app.log.error(err);
  process.exit(1);
});
```

Note: Prisma UUID columns reject non-UUID ids with an error, not a null — the 404 path needs the findUnique to not throw. If `GET /api/v1/jobs/nope` fails the test with a Prisma error, wrap the `findUnique` in try/catch returning 404. The unit test uses a fake prisma so it passes either way; verify against real Postgres in Task 11's e2e.

- [ ] **Step 5: Run tests**

Run: `pnpm --filter @dilaman/api test && pnpm -r build`
Expected: all PASS

- [ ] **Step 6: Commit**

```bash
git add -A
git commit -m "feat: add fastify api with job create and status endpoints"
```

---

### Task 10: Dockerfiles + nginx + full compose

**Files:**
- Create: `docker/api.Dockerfile`, `docker/worker.Dockerfile`, `docker/nginx.conf`
- Modify: `docker-compose.yml`

**Interfaces:**
- Produces: `docker compose up` brings up postgres, redis, api (`:3000`), worker, nginx (`:8080` serving `sites/` at `/sites/<slug>/`); api container runs `prisma migrate deploy` before starting

- [ ] **Step 1: Write Dockerfiles**

`docker/api.Dockerfile`:
```dockerfile
FROM node:22-alpine
WORKDIR /app
RUN corepack enable
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml ./
COPY packages/shared/package.json packages/shared/
COPY packages/api/package.json packages/api/
COPY packages/worker/package.json packages/worker/
RUN pnpm install --frozen-lockfile
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY packages/api packages/api
RUN pnpm --filter @dilaman/shared db:generate \
 && pnpm --filter @dilaman/shared build \
 && pnpm --filter @dilaman/api build
CMD ["sh", "-c", "pnpm --filter @dilaman/shared db:deploy && node packages/api/dist/index.js"]
```

`docker/worker.Dockerfile`:
```dockerfile
FROM node:22-alpine
WORKDIR /app
RUN corepack enable
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml ./
COPY packages/shared/package.json packages/shared/
COPY packages/api/package.json packages/api/
COPY packages/worker/package.json packages/worker/
RUN pnpm install --frozen-lockfile
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY packages/worker packages/worker
RUN pnpm --filter @dilaman/shared db:generate \
 && pnpm --filter @dilaman/shared build \
 && pnpm --filter @dilaman/worker build
CMD ["node", "packages/worker/dist/index.js"]
```

`docker/nginx.conf`:
```nginx
server {
  listen 80;
  server_name _;

  location /sites/ {
    alias /srv/sites/;
    index index.html;
    add_header Cache-Control "public, max-age=60";
  }

  location = / {
    return 200 'dilaman sites server\n';
    add_header Content-Type text/plain;
  }
}
```

- [ ] **Step 2: Extend compose with app services**

Append to `docker-compose.yml` services:
```yaml
  api:
    build: { context: ., dockerfile: docker/api.Dockerfile }
    environment: &appenv
      DATABASE_URL: postgresql://dilaman:dilaman@postgres:5432/dilaman
      REDIS_URL: redis://redis:6379
      GEMINI_API_KEY: ${GEMINI_API_KEY:-dummy}
      FAKE_GEMINI: ${FAKE_GEMINI:-0}
      SITES_DIR: /srv/sites
      PORT: "3000"
    ports: ["3000:3000"]
    depends_on:
      postgres: { condition: service_healthy }
      redis: { condition: service_healthy }

  worker:
    build: { context: ., dockerfile: docker/worker.Dockerfile }
    environment: *appenv
    volumes: ["./sites:/srv/sites"]
    depends_on:
      postgres: { condition: service_healthy }
      redis: { condition: service_healthy }
      api: { condition: service_started }

  nginx:
    image: nginx:1.27-alpine
    ports: ["8080:80"]
    volumes:
      - ./sites:/srv/sites:ro
      - ./docker/nginx.conf:/etc/nginx/conf.d/default.conf:ro
    depends_on: [worker]
```

- [ ] **Step 3: Verify full stack manually**

```bash
FAKE_GEMINI=1 docker compose up -d --build
sleep 10
curl -s http://localhost:3000/health
# expect {"ok":true}
JOB=$(curl -s -X POST http://localhost:3000/api/v1/jobs -H 'content-type: application/json' -d '{"locality":"bandung-dago"}' | node -pe 'JSON.parse(require("fs").readFileSync(0)).id')
sleep 8
curl -s http://localhost:3000/api/v1/jobs/$JOB
# expect "status":"completed"
curl -s http://localhost:8080/sites/warung-nasi-bu-imas/ | head -5
# expect HTML with Warung Nasi Bu Imas
```

- [ ] **Step 4: Commit**

```bash
git add -A
git commit -m "feat: containerize api and worker with nginx site serving"
```

---

### Task 11: Playwright e2e suite

**Files:**
- Create: `playwright.config.ts`, `e2e/pipeline.spec.ts`
- Modify: root `package.json` (add `@playwright/test` devDependency)

**Interfaces:**
- Consumes: running compose stack (Task 10) with `FAKE_GEMINI=1`
- Produces: the SP0 exit gate — `pnpm e2e` green means pipeline works end-to-end

- [ ] **Step 1: Add playwright**

Root `package.json` devDependencies:
```json
"devDependencies": {
  "@playwright/test": "^1.53.0",
  "@dilaman/shared": "workspace:*"
}
```

Run: `pnpm install && pnpm exec playwright install chromium`

`playwright.config.ts`:
```typescript
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  timeout: 120_000,
  use: { viewport: { width: 375, height: 812 } }, // mobile-first per PRD G3
  retries: 0,
});
```

- [ ] **Step 2: Write the e2e test**

`e2e/pipeline.spec.ts`:
```typescript
import { test, expect } from "@playwright/test";
import { getPrisma } from "@dilaman/shared";

const API = "http://localhost:3000";
const SITES = "http://localhost:8080/sites";
const DB = "postgresql://dilaman:dilaman@localhost:5432/dilaman";

// Requires: FAKE_GEMINI=1 docker compose up -d --build
test("full pipeline: job → generated site → outreach log", async ({ page, request }) => {
  // 1. Trigger pipeline
  const created = await request.post(`${API}/api/v1/jobs`, {
    data: { locality: "bandung-dago" },
  });
  expect(created.status()).toBe(201);
  const { id: jobId } = await created.json();

  // 2. Poll until completed
  await expect
    .poll(
      async () => {
        const res = await request.get(`${API}/api/v1/jobs/${jobId}`);
        const body = await res.json();
        if (body.status === "failed") throw new Error(`job failed: ${body.errorLog}`);
        return body.status;
      },
      { timeout: 60_000, intervals: [1_000] },
    )
    .toBe("completed");

  // 3. Site loads on mobile viewport
  await page.goto(`${SITES}/warung-nasi-bu-imas/`);
  await expect(page.locator("h1")).toContainText("Warung Nasi Bu Imas");
  await expect(page.locator('a[href^="tel:"]')).toBeVisible();
  await expect(page.locator('a[href^="https://wa.me/"]')).toBeVisible();

  // 4. LCP < 2500 ms (PRD G2)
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

  // 5. Outreach row exists
  const prisma = getPrisma(DB);
  try {
    const site = await prisma.generatedSite.findUniqueOrThrow({
      where: { slug: "warung-nasi-bu-imas" },
    });
    const outreach = await prisma.salesOutreach.findMany({ where: { siteId: site.id } });
    expect(outreach.length).toBeGreaterThanOrEqual(1);
  } finally {
    await prisma.$disconnect();
  }
});

test("unknown job id returns 404", async ({ request }) => {
  const res = await request.get(`${API}/api/v1/jobs/00000000-0000-0000-0000-000000000000`);
  expect(res.status()).toBe(404);
});
```

- [ ] **Step 3: Run e2e against the stack**

```bash
FAKE_GEMINI=1 docker compose up -d --build
pnpm e2e
```
Expected: 2 tests PASS. (If the 404 test hits a Prisma error instead of null, apply the try/catch noted in Task 9 Step 4 and rebuild.)

- [ ] **Step 4: Commit**

```bash
git add -A
git commit -m "test: add playwright e2e gate for full pipeline"
```

---

### Task 12: ngrok, spike run + eyeball gate, README

**Files:**
- Create: `ngrok.yml`, `scripts/spike.sh`, `README.md`

**Interfaces:**
- Consumes: full stack (Task 10), real `GEMINI_API_KEY` in `.env`
- Produces: SP0 exit — real-Gemini site generated, reviewed and approved by product owner

- [ ] **Step 1: ngrok config**

`ngrok.yml`:
```yaml
version: "3"
agent:
  authtoken: ${NGROK_AUTHTOKEN}
tunnels:
  sites:
    proto: http
    addr: 8080
  api:
    proto: http
    addr: 3000
```

- [ ] **Step 2: Spike script**

`scripts/spike.sh`:
```bash
#!/usr/bin/env bash
set -euo pipefail
# Runs ONE real-Gemini pipeline job and prints the generated site URL.
# Requires: GEMINI_API_KEY in .env, stack up WITHOUT FAKE_GEMINI:
#   docker compose up -d --build

API=http://localhost:3000

JOB=$(curl -s -X POST "$API/api/v1/jobs" \
  -H 'content-type: application/json' \
  -d '{"locality":"bandung-dago"}' | node -pe 'JSON.parse(require("fs").readFileSync(0)).id')
echo "job: $JOB"

for i in $(seq 1 60); do
  STATUS=$(curl -s "$API/api/v1/jobs/$JOB" | node -pe 'JSON.parse(require("fs").readFileSync(0)).status')
  echo "  status: $STATUS"
  [ "$STATUS" = "completed" ] && break
  [ "$STATUS" = "failed" ] && { curl -s "$API/api/v1/jobs/$JOB"; exit 1; }
  sleep 5
done

echo ""
echo "✅  Site: http://localhost:8080/sites/warung-nasi-bu-imas/"
echo ""
echo "Eyeball checklist (product owner):"
echo "  [ ] Visual quality acceptable (layout, colors, typography)"
echo "  [ ] Content matches fixture (name, description, phone, address, hours)"
echo "  [ ] No fabricated facts"
echo "  [ ] WhatsApp CTA + tel: link work"
echo "  [ ] Looks right at 375px width"
```

Run: `chmod +x scripts/spike.sh`

- [ ] **Step 3: README**

`README.md`:
```markdown
# Dilaman

Automatic locality landing page generator for Indonesian MSMEs. See `docs/dilaman-prd.md` (spec) and `docs/superpowers/specs/` (designs).

## Dev quickstart

```bash
cp .env.example .env          # fill GEMINI_API_KEY
pnpm install
docker compose up -d --build  # postgres, redis, api :3000, worker, nginx :8080
```

Trigger a pipeline run:

```bash
curl -X POST localhost:3000/api/v1/jobs -H 'content-type: application/json' -d '{"locality":"bandung-dago"}'
curl localhost:3000/api/v1/jobs/<id>
open http://localhost:8080/sites/warung-nasi-bu-imas/
```

## Tests

```bash
pnpm -r test                                   # unit
docker compose up -d postgres redis
pnpm --filter @dilaman/shared test:integration
pnpm --filter @dilaman/worker test:integration
FAKE_GEMINI=1 docker compose up -d --build && pnpm e2e   # e2e gate
```

## Real-Gemini spike

```bash
docker compose up -d --build   # FAKE_GEMINI unset → real Gemini
./scripts/spike.sh
```

## ngrok

```bash
NGROK_AUTHTOKEN=... ngrok start --config ngrok.yml --all
```
```

- [ ] **Step 4: Run the real spike + eyeball gate**

```bash
docker compose up -d --build
./scripts/spike.sh
```
Expected: job completes; open the printed URL; **product owner reviews against the checklist and approves**. SP0 is NOT done until approved. Record the LangSmith/console token usage as the first OQ-5 data point in the spec's parent doc if available.

- [ ] **Step 5: Final full verification**

```bash
pnpm -r test
FAKE_GEMINI=1 docker compose up -d --build && pnpm e2e
```
Expected: everything green.

- [ ] **Step 6: Commit**

```bash
git add -A
git commit -m "feat: add ngrok config, spike script with eyeball gate, and README"
```

---

## Deviations From Spec (agreed or forced)

1. **Redis 8 instead of 7.4** — checkpoint library requirement (Task 2 note)
2. **`pipeline_jobs.locality` column added** — job exists before any business row (Task 3 note)
3. **Status CHECK constraints enforced in zod, not SQL** — Prisma limitation (Task 3 note)
4. **LangSmith wiring is env-only** (`LANGSMITH_TRACING`/`LANGSMITH_API_KEY` passthrough); explicit trace instrumentation lands when real LLM agents multiply in SP1
