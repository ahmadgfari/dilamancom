# Dilaman MVP Decomposition — Design

**Date:** 2026-07-03
**Status:** Approved
**Source spec:** `docs/dilaman-prd.md` (PRD v1.0.0)

## Purpose

Decompose the Dilaman PRD into sub-projects sized for individual spec → plan → build cycles with Claude Code. This document is the roadmap; each sub-project (SP) gets its own design spec and implementation plan when its turn comes.

## Decisions Made

| Decision | Choice | Rationale |
|---|---|---|
| Baseline | Restructure, not PRD §16 week-based phases | PRD phases sized for a human team; SPs sized for agent build cycles |
| MVP end state | Pipeline + sales loop; **no CMS dashboard** | Operate via DB/CLI until value proven |
| Prod infra | Single VM + `docker-compose.prod.yml` + deploy script | Matches repo working rules; GKE/Terraform deferred post-MVP |
| Langflow | Skipped for MVP | Code-first LangGraph; LangSmith covers observability |
| WhatsApp provider | OpenWA (self-hosted) | PRD default; free, fast to start; ban risk mitigated by 50 msg/day + jitter + clean number |
| Build strategy | Walking skeleton + early Web Builder spike (A+C hybrid) | Kill integration risk and the biggest LLM unknown first |

## Sub-Projects

### SP0 — Foundation + Walking Skeleton

- Repo scaffold: Node.js 22, TypeScript, single service (worker) to start
- `docker-compose.yml`: PostgreSQL 17, Redis 7.4, app worker, nginx (serves generated sites)
- Prisma 6 schema: `businesses`, `pipeline_jobs`, `generated_sites`, `sales_outreach` (PRD §8)
- BullMQ: one queue per agent step; LangGraph.js DAG wired end-to-end with **stub agents 1–8**
- One hardcoded business flows the full pipeline: stub outputs → dummy static site → served by nginx → fake WA log row in `sales_outreach`
- **Web Builder spike:** replace stub agent 6 with a real Gemini 2.5 Pro call on a hardcoded `BusinessBundle`; proves the LLM can generate an acceptable static site. Also produces a first answer to OQ-5 (LLM cost per site)
- ngrok config for the dev domain
- Playwright e2e harness established: pipeline completes, site loads

**Exit criteria:** `docker compose up` clean start → trigger job → dummy site visible on ngrok URL → spike site acceptable → all Playwright tests pass.

### SP1 — Discovery Agents (Scouter, Researcher, Scraper)

- Google Places API (New) integration with field masks (cost control, PRD §14)
- Scouter: Gemini 2.5 Flash, temp 0.1 — locality keyword → business list
- Researcher: Gemini 2.5 Pro, temp 0.5 — context enrichment → `BusinessProfile`
- Scraper: non-LLM structured pull → `ScrapedData`

**Exit criteria:** locality keyword in → valid `BusinessBundle` rows in DB; ≥85% valid-business hit rate on a sample run (PRD G6); Playwright suite green.

### SP2 — Build Agents (Orchestrator, Design Builder, Web Builder)

- Orchestrator: Gemini 2.5 Pro, temp 0.3 — validates and assembles `BusinessBundle`, triggers builders
- Design Builder: Gemini 2.5 Pro, temp 0.4 — `DesignToken` (palette, font, layout variant, template type)
- Web Builder (full): Gemini 2.5 Pro, temp 0.2 — Vite + TailwindCSS v4 static build; sharp WebP image pipeline

**Exit criteria:** `BusinessBundle` in → complete static site artifacts in storage; builds reproducible; local LCP budget check passes; Playwright suite green.

### SP3 — QA Validator + Publishing

- QA Validator agent: Gemini 2.5 Pro, temp 0.2 — Playwright-driven inspection; LCP < 2.5 s gate (PRD G2); LLM content checked against Scraper ground truth (hallucination guard, PRD §14); fail → fix instructions → Web Builder retry
- Cloudflare API wildcard subdomain provisioning (`[slug].dilaman.com`)
- Publish flow: validated site → nginx doc root → live subdomain

**Exit criteria:** validated site live at its subdomain (in dev: served under the ngrok domain, since wildcard `*.dilaman.com` DNS only exists in prod); failed QA blocks publish; Playwright suite green.

### SP4 — Sales Loop (OpenWA + Sales Agent)

- OpenWA self-hosted container added to compose
- Sales Agent: Gemini 2.5 Flash, temp 0.6 — WA outreach message referencing the live site
- Rate limiting: 50 msg/day cap + jitter delays (ban mitigation, PRD §14)
- `sales_outreach` logging for every send

**Exit criteria:** validated site triggers a real WA message to a test number; log row created; cap+jitter verified; Playwright suite green.

### SP5 — Prod Deploy + Throughput Hardening

- VM provisioning (VPS provider decision = OQ-7, resolved in this SP's spec)
- `docker-compose.prod.yml` + deploy script (per repo working rules: prod deploys only via the script)
- Secrets handling; Cloudflare prod DNS; nginx prod config
- Retry/failure policies across the DAG; LangSmith dashboards; billing alerts (Places API, Gemini)
- Throughput test: 10 sites/day sustained (PRD G1), ≥90% pipeline success (PRD G5)

**Exit criteria:** full pipeline running on the VM; 10 sites/day sustained; ≥90% success rate; deploy script is the only prod path; Playwright suite green.

## Ordering & Dependencies

```
SP0 ──► SP1 ──► SP2 ──► SP3 ──► SP4 ──► SP5
```

Strictly sequential. Each SP replaces skeleton stubs with real agents, so the pipeline stays green end-to-end after every SP — no big-bang integration. SP5 is last because prod deployment is pointless before the pipeline is real.

## Out of MVP Scope

- CMS / operator dashboard (Next.js) — post-MVP
- Langflow — post-MVP, only if visual pipeline design proves needed
- GKE / Terraform — post-MVP scaling
- Payments / monetisation (TBC in PRD)
- HITL queue UI — MVP uses a DB flag + manual SQL
- Multi-language generation (per PRD non-goals)

## Cross-Cutting Rules (apply to every SP)

- **Planning:** Opus writes each SP implementation plan; Sonnet executes with Opus as advisor (repo working rules)
- **Environments:** dev = local docker-compose + ngrok; prod = VM via deploy script + `docker-compose.prod.yml`
- **Testing:** every SP exit gated by the full Playwright e2e suite; SP-specific assertions are added, never removed
- **LLM:** Google Gemini only, per-agent model/temperature matrix (PRD §6.1.1); predefined role prompts (PRD §6.1.2); LangSmith tracing from SP0

## Open Questions Carried Forward

| PRD OQ | Question | Resolved in |
|---|---|---|
| OQ-5 | LLM cost ceiling per site | SP0 (spike measures actual cost) |
| OQ-6 | Site refresh cadence for stale data | Post-MVP |
| OQ-7 | VPS provider selection | SP5 spec |
| OQ-8 | VPS backup strategy | SP5 spec |
| OQ-3 | UU PDP compliance for phone data | Before SP4 ships to real numbers |

## Next Step

Brainstorm + spec **SP0** (Foundation + Walking Skeleton), then Opus writes its implementation plan.
