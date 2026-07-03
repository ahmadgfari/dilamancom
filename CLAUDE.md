# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What This Repo Is

Dilaman — B2B SaaS platform (planned) that autonomously generates, hosts, and sells localized landing pages for Indonesian SMBs. The repo is currently **pre-implementation**: it contains only the PRD and a static marketing landing page. There is no application code, package.json, build system, or test suite yet.

## Repository Contents

- `docs/dilaman-prd.md` — the authoritative product spec (v1.0.0). Read this before implementing anything; it defines the agent pipeline, data models, API design, and tech stack in detail.
- `landing-page/index.html` — self-contained static marketing page (single file, inline CSS/JS, Indonesian language, dark theme with `--c-accent: #e8a84c`).
- `landing-page/deploy-gcs.sh` — deploys the landing page to Google Cloud Storage (bucket `dilaman-landing`, region `asia-southeast1`). Requires authenticated `gcloud`/`gsutil` with a project set.

## Commands

```bash
# Deploy landing page to GCS (requires gcloud auth + project set)
./landing-page/deploy-gcs.sh

# Preview landing page locally — it's a single static file
open landing-page/index.html
```

## Working Rules

### Model Usage for Planning
- **Implementation plans**: always use Opus to write them.
- **Plan execution**: use Sonnet to execute, with Opus as advisor (review decisions, resolve blockers, verify approach).

### Environments
| Env | Where | How |
|---|---|---|
| **development** | Local | `docker-compose.yml`; exposed via ngrok domain |
| **production** | VM | Deployed via deploy script using `docker-compose.prod.yml` |

- Never deploy to prod by running compose manually — always go through the deploy script.

### Testing
- Every change must be confirmed with automated Playwright tests before it is considered done. Run the Playwright suite and report results — no completion claims without passing tests.

## Planned Architecture (from PRD)

When implementation begins, it must follow the PRD's decisions:

- **Agent pipeline** (LangGraph.js 1.0 + LangChain.js 1.0, designed visually in Langflow): Scouter → Researcher → Scraper → Orchestrator → Design Builder → Web Builder → QA Validator → Sales Agent. Agents communicate via LangGraph's shared typed state object.
- **LLM provider is Google Gemini** (deliberately migrated from Anthropic Claude): Gemini 2.5 Pro default, Gemini 2.5 Flash for cost-sensitive agents (Scouter, Sales). Each agent has its own model + temperature config — matrix in PRD §6.1.1, predefined role system prompts in §6.1.2.
- **Backend**: Node.js 22, Fastify 5, BullMQ (one Redis queue per agent step), Prisma 6 + PostgreSQL 17, Redis 7.4 (also LangGraph checkpoint store), OpenWA for WhatsApp outreach, Playwright for QA validation.
- **Frontend**: Next.js 15 App Router for the operator dashboard; generated sites are static Vite + TailwindCSS v4 output hosted on VPS/nginx behind Cloudflare wildcard subdomains.
- **Data models**: `businesses`, `pipeline_jobs`, `generated_sites`, `sales_outreach` (SQL schemas in PRD §8).
