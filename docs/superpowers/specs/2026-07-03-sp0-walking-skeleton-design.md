# SP0 — Foundation + Walking Skeleton — Design

**Date:** 2026-07-03
**Status:** Approved
**Parent:** `2026-07-03-mvp-decomposition-design.md` (SP0)
**Source spec:** `docs/dilaman-prd.md` (PRD v1.0.0)

## Goal

A thin end-to-end slice of the Dilaman pipeline: one hardcoded business flows discovery → publish → outreach-log with 7 stub agents and 1 real agent (Web Builder spike). Proves the pipeline plumbing (LangGraph state, Redis checkpoints, BullMQ queues, Postgres persistence, nginx serving) and the biggest LLM unknown (can Gemini generate an acceptable site?) before any other investment.

## Decisions

| Decision | Choice |
|---|---|
| Repo layout | pnpm monorepo: `packages/api`, `packages/worker`, `packages/shared` |
| Pipeline trigger | Minimal Fastify API — `POST /api/v1/jobs {locality}`, `GET /api/v1/jobs/:id` |
| Generated site storage | Local disk Docker volume `sites/`, shared worker ↔ nginx |
| Spike acceptance | Playwright auto checks + product owner eyeball review of visual quality |
| Langflow | Not included (per MVP decomposition) |
| CI | None yet — local only; GitHub Actions in a later SP |

## Architecture

```
packages/
  api/      Fastify 5 — job endpoints; enqueues to BullMQ; ngrok-exposed
  worker/   BullMQ consumers + LangGraph.js 1.0 DAG + 8 agents
  shared/   Prisma schema/client; LangGraph state types (BusinessBundle,
            DesignToken, ScrapedData, ...); zod validation; config loader
docker-compose.yml   postgres:17, redis:7.4, api, worker, nginx
sites/               volume — worker writes sites/[slug]/, nginx serves it
.env                 GEMINI_API_KEY, DATABASE_URL, REDIS_URL, LANGSMITH_*
```

ngrok tunnels to nginx (generated sites) and the API.

## Agents in SP0

All 8 agents wired into the LangGraph DAG. 7 are stubs returning canned fixture data (one realistic Bandung business fixture); agent 6 is real:

| # | Agent | SP0 form |
|---|---|---|
| 1 | Scouter | Stub — fixture business list |
| 2 | Researcher | Stub — fixture `BusinessProfile` |
| 3 | Scraper | Stub — fixture `ScrapedData` |
| 4 | Orchestrator | Stub — passes through validated `BusinessBundle` |
| 5 | Design Builder | Stub — fixture `DesignToken` |
| 6 | **Web Builder** | **Real spike** — Gemini 2.5 Pro, temp 0.2, PRD §6.1.2 role prompt; generates static HTML/CSS from `BusinessBundle` + `DesignToken`; writes `sites/[slug]/` |
| 7 | QA Validator | Stub — always passes |
| 8 | Sales Agent | Stub — writes fake `sales_outreach` row |

Stub interfaces are identical to their future real implementations (same state in/out types), so later SPs swap internals only.

## Data Flow

1. `POST /api/v1/jobs {locality}` → row in `pipeline_jobs` (status `queued`) → BullMQ enqueue
2. Worker consumes → LangGraph DAG runs agents 1→8; shared typed state object; Redis is the LangGraph checkpoint store (durable execution)
3. **Queue model (SP0 deviation from PRD §5.1):** a single `pipeline` BullMQ queue runs the whole LangGraph DAG per job. LangGraph already orchestrates steps and resumes from Redis checkpoints, so per-agent queues add no value at skeleton scale. Revisit per-agent queues in SP5 if 10-sites/day throughput needs parallel step workers.
4. Agent 6 writes the generated site to `sites/[slug]/`; nginx serves it immediately
5. Agent 8 stub writes a `sales_outreach` row
6. `pipeline_jobs.status` transitions persisted at every step: `queued → running → completed | failed`

## Database

Prisma 6 schema for all four PRD §8 tables from day 1: `businesses`, `pipeline_jobs`, `generated_sites`, `sales_outreach`. Full schema now, even where SP0 only partially populates — avoids migration churn in SP1–SP4.

## Error Handling

- Agent failure → job `failed` + error message persisted; BullMQ retries 2× with exponential backoff
- LangGraph checkpointing → resume from the failed node, not pipeline restart
- Gemini call: request timeout + 1 retry; malformed output (no parseable HTML) → job fails with raw output captured for debugging
- LangSmith tracing enabled from the first Gemini call; token usage logged per agent — produces the first OQ-5 (LLM cost per site) data point

## Testing

Playwright e2e (gates SP0 exit, per repo working rules):

1. `docker compose up` clean start
2. `POST /api/v1/jobs` → poll `GET /api/v1/jobs/:id` until `completed`
3. Fetch generated site through nginx → assert: page loads, mobile viewport renders, LCP < 2.5 s (local)
4. Assert `sales_outreach` row exists

Plus unit tests: state type validation (zod), job status transitions.

**Spike gate (manual):** product owner reviews the Gemini-generated site for visual quality and content accuracy; approve/reject. SP0 is not done until approved.

## Exit Criteria

- `docker compose up` clean start works
- Full stub pipeline runs green end-to-end
- Spike site approved by product owner
- All Playwright tests pass
- Site reachable via ngrok URL

## Out of Scope (SP0)

Real agents 1–5, 7, 8 (SP1–SP4); Vite/Tailwind build + sharp images (SP2); Cloudflare subdomains (SP3); OpenWA (SP4); prod compose/deploy script (SP5); CI; CMS.
