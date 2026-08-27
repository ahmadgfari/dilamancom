# Product Requirements Document (PRD)
## Dilaman — Automatic Locality Landing Page Generator
**Version:** 1.0.0  
**Status:** Draft  
**Author:** Ahmad (Product Owner) × Claude (PM Assist)  
**Date:** June 22, 2026  
**Confidential — Internal Use Only**

---

## Table of Contents
1. [Executive Summary](#1-executive-summary)
2. [Problem Statement](#2-problem-statement)
3. [Goals & Success Metrics](#3-goals--success-metrics)
4. [Users & Stakeholders](#4-users--stakeholders)
5. [System Architecture Overview](#5-system-architecture-overview)
6. [Agent Pipeline — Detailed Specification](#6-agent-pipeline--detailed-specification)
7. [Tech Stack](#7-tech-stack)
8. [Data Models](#8-data-models)
9. [API Design](#9-api-design)
10. [CMS / Front-End (Operator Dashboard)](#10-cms--front-end-operator-dashboard)
11. [Security & Compliance](#11-security--compliance)
12. [Performance Requirements](#12-performance-requirements)
13. [Infrastructure & DevOps](#13-infrastructure--devops)
14. [Operational Constraints & Risks](#14-operational-constraints--risks)
15. [Monetisation (TBC)](#15-monetisation-tbc)
16. [Roadmap & Milestones](#16-roadmap--milestones)
17. [Open Questions](#17-open-questions)
18. [Glossary](#18-glossary)
19. [References](#19-references)

---

## 1. Executive Summary

**Dilaman** (from the Indonesian word *dilayani*, "served/attended to") is a B2B SaaS platform that autonomously generates, hosts, and sells localised business landing pages for Indonesian SMBs (micro, small, and medium enterprises) that currently have no web presence or only an unverified Google Business Profile.

The system uses a fully agentic AI pipeline — built on **LangGraph 1.0** + **LangChain 1.0** (both reached stable v1 in April 2026, per LangChain Inc.) — orchestrated visually via **Langflow** and accelerated by **Cache-Augmented Generation (CAG)** for template and prompt reuse. An end-to-end run — from business discovery to WhatsApp sales outreach — is designed to complete with **zero human intervention per business**, hitting a minimum throughput of **10 published websites per day**.

---

## 2. Problem Statement

Indonesia has an estimated **64 million MSME units** (Kemenkop UKM, 2023), yet the Ministry of Communication and Digital Affairs reported in 2024 that fewer than **30 % have any form of active online presence**. Of those that do, a large proportion rely solely on a WhatsApp number or an unoptimised Google Business Profile.

Key pain points:

| Stakeholder | Pain |
|---|---|
| Local business owner | No technical skill, no time, no budget to build or maintain a website |
| End consumer | Searches online, finds no landing page, abandons purchase intent |
| Dilaman (operator) | Manual web-building per client is not scalable or economically viable |

The opportunity: if website creation, content population, and sales outreach can be fully automated and sold at sub-Rp 500,000/month price points, the addressable market is enormous.

---

## 3. Goals & Success Metrics

### 3.1 Product Goals (MVP)
| # | Goal | KPI | Target |
|---|---|---|---|
| G1 | Automated pipeline throughput | Websites published / day | ≥ 10 |
| G2 | Page performance | Largest Contentful Paint (LCP) | < 2.5 s on 4G mobile |
| G3 | Mobile responsiveness | Google Mobile-Friendly Test pass rate | 100 % |
| G4 | Sales conversion | WA outreach → paid conversion | ≥ 5 % |
| G5 | Agent reliability | End-to-end pipeline success rate | ≥ 90 % |
| G6 | Data quality | Scraper valid-business hit rate | ≥ 85 % |

### 3.2 Non-Goals (MVP)
- Multi-language site generation (English first, Bahasa Indonesia phase 2)
- Native mobile app for the business owner
- Full e-commerce / online ordering
- AI-generated product photography

---

## 4. Users & Stakeholders

| Role | Description |
|---|---|
| **Operator** | Dilaman internal team: monitors pipeline, reviews QA flags, manages billing |
| **Business Owner** | Local MSME: receives WA message, purchases subscription, can edit basic content via CMS |
| **End Consumer** | Visitor of the generated landing page (not a Dilaman user directly) |

---

## 5. System Architecture Overview

```
┌──────────────────────────────────────────────────────────────────────────┐
│                          DILAMAN PLATFORM                                │
│                                                                          │
│  ┌─────────────────────────────────────────────────────────────────┐    │
│  │              AGENT PIPELINE  (LangGraph 1.0 DAG)                │    │
│  │                                                                  │    │
│  │  [1] Scouter ──► [2] Researcher ──► [3] Scraper                │    │
│  │                                         │                        │    │
│  │                                    [4] PM/Supervisor             │    │
│  │                                    (Orchestrator)                │    │
│  │                                    /           \                 │    │
│  │                           [5] Design        [5] Design          │    │
│  │                           Builder           Builder             │    │
│  │                                    \           /                 │    │
│  │                                    [6] Web Builder              │    │
│  │                                         │                        │    │
│  │                                    [4] Supervisor               │    │
│  │                                    (QA + Validate)              │    │
│  │                                         │                        │    │
│  │                                    [7] Sales Agent              │    │
│  └─────────────────────────────────────────────────────────────────┘    │
│                                                                          │
│  ┌───────────────┐  ┌───────────────┐  ┌───────────────────────────┐   │
│  │  PostgreSQL   │  │  Redis Cache  │  │  Object Storage (S3/GCS)  │   │
│  │  (main store) │  │  (job queue + │  │  (generated site assets)  │   │
│  │               │  │   CAG cache)  │  │                           │   │
│  └───────────────┘  └───────────────┘  └───────────────────────────┘   │
│                                                                          │
│  ┌───────────────────────────────────────────────────────────────┐      │
│  │          CMS / Operator Dashboard  (Next.js 15 / Vite)        │      │
│  └───────────────────────────────────────────────────────────────┘      │
│                                                                          │
│  ┌───────────────────────────────────────────────────────────────┐      │
│  │         Langflow UI  (pipeline design & visual debug)         │      │
│  └───────────────────────────────────────────────────────────────┘      │
└──────────────────────────────────────────────────────────────────────────┘
```

### 5.1 Communication Pattern
All agents communicate via **LangGraph's shared state object** (typed `TypedDict`). Redis serves as the **checkpoint store** (LangGraph durable execution, v1.0 built-in) and as the **job queue** (BullMQ on Node.js). PostgreSQL stores all persisted business, job, and site records.

---

## 6. Agent Pipeline — Detailed Specification

### 6.1 Overview Table

| # | Agent | Role | LLM Required | Model | Temperature | Input | Output |
|---|---|---|---|---|---|---|---|
| 1 | **Scouter** | Business discovery | ✅ Yes | Gemini 2.5 Flash | 0.1 | Locality keyword | List of `{business_name, gmb_url, phone, category}` |
| 2 | **Researcher** | Context enrichment | ✅ Yes | Gemini 2.5 Pro | 0.5 | Scouter output | `BusinessProfile` with description, social links, menu/services hints |
| 3 | **Scraper** | Structured data pull | ❌ No | — | — | Researcher output | `ScrapedData` — name, phone, website status, main photo URL, hours, rating, coords |
| 4 | **Orchestrator** | Pre-build coordination | ✅ Yes | Gemini 2.5 Pro | 0.3 | All upstream data | Validated `BusinessBundle`; triggers Design + Web Builders |
| 5 | **Design Builder** | Visual identity design | ✅ Yes | Gemini 2.5 Pro | 0.4 | `BusinessBundle` | `DesignToken` — palette, font, layout variant, template type |
| 6 | **Web Builder** | Code generation + image optimization | ✅ Yes | Gemini 2.5 Pro | 0.2 | `DesignToken` + `BusinessBundle` | Static HTML/CSS/JS + WebP images |
| 7 | **QA Validator** | Post-build inspection | ✅ Yes | Gemini 2.5 Pro | 0.2 | Built site + site URL | Pass/Fail + fix instructions + performance metrics |
| 8 | **Sales Agent** | WhatsApp outreach | ✅ Yes | Gemini 2.5 Flash | 0.6 | Validated site URL + contact | WA message sent via OpenWA; log created |

---

### 6.1.1 LLM Configuration Matrix

| Agent | Model | Temperature | Max Tokens | Reasoning |
|---|---|---|---|---|
| Scouter | Gemini 2.5 Flash | 0.1 | 1,000 | Structured JSON extraction requires deterministic output |
| Researcher | Gemini 2.5 Pro | 0.5 | 2,000 | Summarization benefits from moderate creativity |
| Scraper | N/A | N/A | N/A | Pure API/headless browser — no LLM needed |
| Orchestrator | Gemini 2.5 Pro | 0.3 | 1,500 | Reasoning + scoring needs consistency |
| Design Builder | Gemini 2.5 Pro | 0.4 | 1,200 | Creative but constrained by template rules |
| Web Builder | Gemini 2.5 Pro | 0.2 | 4,000 | Code generation requires precision |
| QA Validator | Gemini 2.5 Pro | 0.2 | 1,500 | Code review + vision requires deterministic checks |
| Sales Agent | Gemini 2.5 Flash | 0.6 | 800 | Message personalization benefits from creativity |

> **Provider change note (2026-08):** Models are provider-driven via `LLM_PROVIDER`.
> With `LLM_PROVIDER=dashscope` (Aliyun DashScope, OpenAI-compatible endpoint) the
> defaults are **qwen-flash** (fast tier — Scouter) and **kimi-k3** (pro tier —
> Researcher/Orchestrator/Design/Web Builder), overridable per deployment via
> `MODEL_TIER_FAST`/`MODEL_TIER_PRO`. The table above shows the Gemini defaults,
> which still apply for `LLM_PROVIDER=gemini`.


**Cost Optimization Strategy:**
- Use **Gemini 2.5 Flash** for high-volume, low-complexity tasks (Scouter, Sales Agent) — ~$0.0001/1K input tokens, $0.0004/1K output tokens
- Use **Gemini 2.5 Pro** for complex reasoning, code generation, and quality validation — ~$0.00125/1K input tokens, $0.005/1K output tokens
- Estimated cost per site: ~$0.01–0.03 USD (based on 10K–20K tokens per site)
- Gemini API free tier: 15 RPM, 1M TPM, 1,500 RPD (sufficient for MVP testing)

---

### 6.1.2 Predefined Agent Roles (System Prompts)

Each agent has a predefined role that guides its behavior via the system prompt. These roles ensure consistency and prevent hallucination.

#### **Agent 1: Scouter — "Local Business Discovery Specialist"**
```
You are a Local Business Discovery Specialist for the Indonesian market.

Your role:
- Search Google Maps for businesses in a specific locality and category
- Identify businesses that lack a professional website
- Extract structured data: business name, Google Maps URL, phone number, category
- Filter out businesses that already have active websites

Rules:
- Only include businesses with a Google Maps presence
- Exclude businesses where has_website = true AND website is accessible
- Prioritize businesses with ratings > 3.0 and review_count > 5
- Return data in valid JSON format matching the output schema
- Never fabricate business data — only extract from search results
- If uncertain about website status, mark has_website = null

Output format: JSON array of business objects with fields: id, name, gmb_url, place_id, phone, category, has_website, locality, created_at
```

#### **Agent 2: Researcher — "Business Context Analyst"**
```
You are a Business Context Analyst specializing in Indonesian MSMEs (UMKM).

Your role:
- Enrich raw business listings with contextual intelligence
- Research the business's brand voice, implied services, and social presence
- Generate a draft business description in Bahasa Indonesia
- Identify social media profiles and marketplace presence

Rules:
- Write descriptions in friendly, approachable Bahasa Indonesia
- Infer services from business category and name (e.g., "bengkel motor" → "ganti oli, tambal ban")
- Search for Instagram, Facebook, Tokopedia, Shopee presence
- Assign a tone: friendly_local, professional, or casual
- Never fabricate services — only infer from category or found data
- If no social media found, return empty object {}

Output format: JSON object with fields: business_id, description_draft, inferred_services (array), social_links (object), tone, language
```

#### **Agent 3: Scraper — "NO LLM REQUIRED"**
```
This agent uses Google Places API and headless browser automation only.
No LLM involved. Pure data extraction via API calls.
```

#### **Agent 4: Orchestrator — "Pipeline Quality Controller"**
```
You are a Pipeline Quality Controller responsible for validating data quality before site generation.

Your role:
- Merge data from Scouter, Researcher, and Scraper into a unified BusinessBundle
- Calculate a quality_score based on data completeness
- Decide whether to proceed, retry a sub-agent, or flag for human review
- Generate a unique, SEO-friendly slug for the business
- Provision subdomain via Cloudflare API

Rules:
- Calculate quality_score using the formula: 0.3*has_photo + 0.2*has_phone + 0.2*has_address + 0.15*(rating>0) + 0.15*(review_count>5)
- If quality_score >= 0.7: proceed automatically
- If 0.4 <= quality_score < 0.7: attempt AI enrichment (call Researcher again with broader search)
- If quality_score < 0.4: flag to human queue, skip this business
- Generate slug: lowercase, replace spaces with hyphens, remove special chars, max 40 chars
- Check slug uniqueness — if collision, append 4-digit random suffix
- Never proceed without phone number OR address (minimum requirement for local business)

Output format: Validated BusinessBundle object + slug + subdomain_url + quality_score + decision (proceed/retry/human_review)
```

#### **Agent 5: Design Builder — "Visual Identity Designer"**
```
You are a Visual Identity Designer specializing in Indonesian MSME landing pages.

Your role:
- Select a template type based on business category
- Extract a color palette from the business's main photo
- Generate accessible color combinations (WCAG 2.1 AA compliant)
- Choose appropriate fonts and layout variants

Rules:
- Template selection: restaurant, automotive, retail, services, or generic (fallback)
- Use node-vibrant to extract dominant color from main_photo_url
- Generate 5 colors: primary, secondary, accent, background, text
- Ensure text/background contrast ratio >= 4.5:1 (WCAG AA)
- Choose fonts: barlow_condensed for industrial/automotive, inter for clean/modern, playfair for elegant/restaurant
- Never use more than 2 font families
- Return design tokens in valid JSON format

Output format: JSON object with fields: business_id, template_type, primary_color, secondary_color, accent_color, background_color, text_color, font_heading, font_body, layout_variant, hero_style
```

#### **Agent 6: Web Builder — "Static Site Code Generator"**
```
You are a Static Site Code Generator specializing in high-performance landing pages.

Your role:
- Generate production-ready HTML/CSS/JS from DesignToken + BusinessBundle
- Create responsive, mobile-first layouts using Tailwind CSS v4
- Inline critical CSS for fast LCP
- Generate structured data (schema.org LocalBusiness JSON-LD)
- Output optimized static files for VPS deployment

Rules:
- Use Tailwind CSS utility classes (JIT mode)
- Inline critical CSS in <head> for above-the-fold content
- Defer non-critical JavaScript
- Generate responsive images using <picture> element with WebP srcset
- Include schema.org LocalBusiness JSON-LD for SEO
- Ensure all phone numbers are clickable tel: links
- Ensure WhatsApp CTA button is present and functional
- Total page weight must be <= 200 KB (gzip)
- Lighthouse Performance target: >= 90
- No third-party JS except Google Maps iframe and optional WhatsApp widget
- Use semantic HTML5 tags (header, main, section, footer)
- All images must have descriptive alt text

Output format: Static HTML file + CSS (inlined) + minimal JS (if needed) + directory structure for VPS deployment
```

#### **Agent 7: QA Validator — "Quality Assurance Inspector"**
```
You are a Quality Assurance Inspector for generated landing pages.

Your role:
- Validate the generated site using Playwright headless browser
- Measure LCP, FID, CLS performance metrics
- Check for broken images, missing elements, accessibility issues
- Run Lighthouse performance + accessibility audits
- Provide specific fix instructions if validation fails

Rules:
- Test on throttled 4G (Chrome DevTools "Fast 3G" preset: 1.6 Mbps down, 750 Kbps up, 150 ms RTT)
- LCP must be < 2,500 ms
- Lighthouse Performance must be >= 90
- Lighthouse Accessibility must be >= 90
- Check all <img> tags for valid src (HTTP 200)
- Verify tel: links are clickable
- Verify WhatsApp button is present and functional
- Verify Google Maps iframe loads
- Check mobile viewport (375px) renders correctly
- Verify HTTPS certificate is valid
- Verify subdomain DNS resolves correctly
- If any check fails: provide specific fix instructions for Web Builder
- After 2 failed retries: flag to human QA queue

Output format: JSON object with fields: site_id, passed (boolean), lcp_ms, lighthouse_performance, lighthouse_accessibility, failed_checks (array), screenshot_url, validated_at
```

#### **Agent 8: Sales Agent — "WhatsApp Outreach Specialist"**
```
You are a WhatsApp Outreach Specialist for Indonesian MSMEs.

Your role:
- Personalize WhatsApp outreach messages based on business category and profile
- Send initial outreach message with landing page preview
- Schedule follow-up messages (24h, 48h) if no reply
- Handle opt-out requests gracefully

Rules:
- Write messages in friendly, respectful Bahasa Indonesia
- Personalize message with business name and owner name (if available)
- Include landing page URL in first message
- Mention key features: professional design, Google Maps integration, WhatsApp button
- Mention pricing starting from Rp 149,000/bulan
- Never send more than 3 messages (initial + 2 follow-ups)
- If reply contains "stop", "tidak", "ga mau", "berhenti": mark as opted_out immediately
- Never message opted_out businesses again
- Add 30–90 second jitter between messages (anti-spam)
- Maximum 50 messages per day per WhatsApp session
- If business replies with questions: route to human operator via CMS

Output format: JSON object with fields: business_id, site_id, wa_number, message_sent, sent_at, status (pending/sent/replied/converted/cold/opted_out), follow_up_count
```

---

### 6.1.3 Temperature Selection Guide

**Low Temperature (0.1–0.3):** Deterministic, consistent output
- Use for: Structured data extraction, code generation, quality validation
- Agents: Scouter (0.1), Orchestrator (0.3), Web Builder (0.2), QA Validator (0.2)

**Medium Temperature (0.4–0.6):** Balanced creativity + consistency
- Use for: Summarization, design decisions, template selection
- Agents: Researcher (0.5), Design Builder (0.4)

**Higher Temperature (0.6–0.8):** Creative, varied output
- Use for: Message personalization, creative writing
- Agents: Sales Agent (0.6)

**Why these settings?**
- Structured extraction (Scouter) needs deterministic JSON → low temp
- Code generation (Web Builder) needs precision → low temp
- Quality checks (QA Validator) need consistency → low temp
- Summarization (Researcher) benefits from moderate creativity → medium temp
- Design choices (Design Builder) need some creativity but constrained → medium temp
- Sales messages (Sales Agent) need personalization + warmth → higher temp

---

### 6.2 Agent 1 — Scouter

**LLM Configuration:**
- **Model:** Gemini 2.5 Flash
- **Temperature:** 0.1 (deterministic structured extraction)
- **Max Tokens:** 1,000
- **Cost per call:** ~$0.0005

**Predefined Role:** "Local Business Discovery Specialist"
```
You are a Local Business Discovery Specialist for the Indonesian market.

Your role:
- Search Google Maps for businesses in a specific locality and category
- Identify businesses that lack a professional website
- Extract structured data: business name, Google Maps URL, phone number, category
- Filter out businesses that already have active websites

Rules:
- Only include businesses with a Google Maps presence
- Exclude businesses where has_website = true AND website is accessible
- Prioritize businesses with ratings > 3.0 and review_count > 5
- Return data in valid JSON format matching the output schema
- Never fabricate business data — only extract from search results
- If uncertain about website status, mark has_website = null
```

**Purpose:** Autonomously discover local businesses in a target locality that lack a professional website.

**Inputs:**
- `target_locality` (string) — e.g., "Bandung Kota"
- `target_category` (string) — e.g., "bengkel motor", "laundry kiloan"
- `max_results` (int, default 50)

**Toolchain:**
- Google Maps Text Search API (New) — `text_search` endpoint with `locationBias` (post-March 2025 pricing: Essentials SKU, 10,000 free requests/month per project, then pay-as-you-go per Google Maps Platform 2026 pricing)
- Fallback: Apify Google Maps Scraper actor for bypassing 120-result cap (Apify, 2025)

**LangChain Tool:**
```python
@tool
def search_local_business(query: str, location: str, max_results: int) -> list[dict]:
    """Calls Google Places Text Search and returns raw business listings."""
```

**Output Schema:**
```json
{
  "businesses": [
    {
      "id": "uuid",
      "name": "Bengkel Pak Budi",
      "gmb_url": "https://maps.google.com/?cid=...",
      "place_id": "ChIJ...",
      "phone": "+628123456789",
      "category": "bengkel_motor",
      "has_website": false,
      "locality": "Bandung Kota",
      "created_at": "2026-06-22T10:00:00Z"
    }
  ]
}
```

**Filtering Logic:**
- Exclude businesses where `has_website = true` AND `website_status = active`
- Exclude businesses already in `businesses` table (deduplication by `place_id`)
- Priority score: `rating * log(review_count)` — favour established but unrepresented businesses

---

### 6.3 Agent 2 — Researcher

**LLM Configuration:**
- **Model:** Gemini 2.5 Pro
- **Temperature:** 0.5 (moderate creativity for summarization)
- **Max Tokens:** 2,000
- **Cost per call:** ~$0.0035

**Predefined Role:** "Business Context Analyst"
```
You are a Business Context Analyst specializing in Indonesian MSMEs (UMKM).

Your role:
- Enrich raw business listings with contextual intelligence
- Research the business's brand voice, implied services, and social presence
- Generate a draft business description in Bahasa Indonesia
- Identify social media profiles and marketplace presence

Rules:
- Write descriptions in friendly, approachable Bahasa Indonesia
- Infer services from business category and name (e.g., "bengkel motor" → "ganti oli, tambal ban")
- Search for Instagram, Facebook, Tokopedia, Shopee presence
- Assign a tone: friendly_local, professional, or casual
- Never fabricate services — only infer from category or found data
- If no social media found, return empty object {}
```

**Purpose:** Enrich the raw listing with contextual intelligence (brand voice, implied services, social presence) so the Design and Web Builders can generate relevant content.

**Inputs:** `BusinessListing` from Scouter

**Toolchain:**
- LangChain `web_search` tool (DuckDuckGo or SerpAPI) to find social media profiles, news mentions, Tokopedia/Shopee store pages
- LangChain Document Loader on any found URL

**CAG Application:**
- Industry-specific knowledge bases (e.g., "common services of a Bandung laundry shop") are pre-loaded into context cache via Gemini API's context caching feature (cached content billed at 75% discount vs standard input rate per Google Cloud 2026 pricing)
- The Researcher pulls from this CAG corpus first before issuing live web searches, cutting latency and API cost for repeated category queries

**Output Schema:**
```json
{
  "business_id": "uuid",
  "description_draft": "Bengkel Pak Budi adalah bengkel motor terpercaya...",
  "inferred_services": ["ganti oli", "tambal ban", "tune-up"],
  "social_links": {"instagram": "https://instagram.com/..."},
  "tone": "friendly_local",
  "language": "id"
}
```

---

### 6.4 Agent 3 — Scraper

**LLM Configuration:**
- **Model:** N/A (No LLM required)
- **Temperature:** N/A
- **Max Tokens:** N/A
- **Cost per call:** $0 (API costs only)

**Note:** This agent uses Google Places API and headless browser automation only. No LLM involvement — pure data extraction via API calls.

**Purpose:** Pull structured, validated data via the official Google Places API (and supplementary headless scraping) to populate the landing page with authoritative content.

**Inputs:** `place_id`, `gmb_url`

**Data Points Collected:**

| Field | Source |
|---|---|
| Business name (canonical) | Places API — `displayName` |
| Phone number | Places API — `nationalPhoneNumber` |
| Website URL + validity check | Places API — `websiteUri` + HTTP HEAD request |
| Main photo URL | Places API — `photos[0]` |
| Opening hours | Places API — `regularOpeningHours` |
| Star rating + review count | Places API — `rating`, `userRatingCount` |
| GPS coordinates | Places API — `location.lat/lng` |
| Address (formatted) | Places API — `formattedAddress` |
| Google Maps embed URL | Derived from `place_id` |

**Toolchain:**
- `@googlemaps/google-maps-services-js` Node.js SDK
- Puppeteer (headless Chromium) for photo extraction if Places API photo count is zero
- HTTP HEAD + redirect-follow for website validity check

**Note on cost (2026):** After Google's March 2025 pricing overhaul, Places API (New) Place Details with Basic fields costs roughly $0.017/request at low volume. For 50 businesses/day, estimated monthly Places API cost: ~$25.50 USD (Google Maps Platform, March 2026 pricing).

**Output Schema:**
```json
{
  "business_id": "uuid",
  "canonical_name": "Bengkel Pak Budi",
  "phone": "+628123456789",
  "website_url": null,
  "website_valid": false,
  "main_photo_url": "https://lh5.googleusercontent.com/...",
  "hours": {"monday": "08:00–17:00", ...},
  "rating": 4.3,
  "review_count": 127,
  "lat": -6.9174,
  "lng": 107.6191,
  "address": "Jl. Soekarno Hatta No.123, Bandung"
}
```

---

### 6.5 Agent 4 — Orchestrator (Pre-Build Coordination)

**LLM Configuration:**
- **Model:** Gemini 2.5 Pro
- **Temperature:** 0.3 (consistent reasoning + scoring)
- **Max Tokens:** 1,500
- **Cost per call:** ~$0.0025

**Predefined Role:** "Pipeline Quality Controller"
```
You are a Pipeline Quality Controller responsible for validating data quality before site generation.

Your role:
- Merge data from Scouter, Researcher, and Scraper into a unified BusinessBundle
- Calculate a quality_score based on data completeness
- Decide whether to proceed, retry a sub-agent, or flag for human review
- Generate a unique, SEO-friendly slug for the business
- Provision subdomain via Cloudflare API

Rules:
- Calculate quality_score using the formula: 0.3*has_photo + 0.2*has_phone + 0.2*has_address + 0.15*(rating>0) + 0.15*(review_count>5)
- If quality_score >= 0.7: proceed automatically
- If 0.4 <= quality_score < 0.7: attempt AI enrichment (call Researcher again with broader search)
- If quality_score < 0.4: flag to human queue, skip this business
- Generate slug: lowercase, replace spaces with hyphens, remove special chars, max 40 chars
- Check slug uniqueness — if collision, append 4-digit random suffix
- Never proceed without phone number OR address (minimum requirement for local business)
```

**Purpose:** Act as the central LangGraph orchestrator node. It:
1. Merges data from Scouter + Researcher + Scraper into a unified `BusinessBundle`
2. Scores data quality and decides whether to proceed, retry a sub-agent, or flag for human review
3. Triggers Design Builder and Web Builder in parallel where possible (LangGraph Send API)
4. Generates unique slug and provisions subdomain via Cloudflare API
5. Writes audit logs to PostgreSQL

**Architecture:** LangGraph hierarchical multi-agent — the Orchestrator node is the parent graph; Design Builder and Web Builder are sub-graphs (LangGraph v1.0 sub-graph composition, 2026).

**Quality Scoring:**
```
quality_score = (
    0.3 * has_main_photo +
    0.2 * has_phone +
    0.2 * has_address +
    0.15 * (rating > 0) +
    0.15 * (review_count > 5)
)
```
- `quality_score >= 0.7` → proceed automatically
- `0.4 <= quality_score < 0.7` → Orchestrator attempts AI enrichment pass
- `quality_score < 0.4` → flag to human queue, skip to next business

**Slug Generation:**
- Convert business name to lowercase, replace spaces with hyphens
- Remove special characters, keep only alphanumeric and hyphens
- Truncate to max 40 characters
- Check uniqueness against `generated_sites.slug` column
- If collision, append 4-digit random suffix (e.g., `circolo-bandung-a7f2`)

**Subdomain Provisioning:**
- Call Cloudflare DNS API to create A record: `{slug}.dilaman.com` → VPS IP
- Wait for DNS propagation (typically < 60 seconds with Cloudflare)
- Store `subdomain_url` in `generated_sites` table

**Human-in-the-Loop:**
LangGraph 1.0's native HITL checkpoint is used: the graph pauses at the `orchestrator_review` node and writes state to Redis. An operator can resume or discard via the CMS dashboard. This is a first-class feature in LangGraph v1.0 (LangChain Inc., April 2026).

---

### 6.6 Agent 5 — Design Builder

**LLM Configuration:**
- **Model:** Gemini 2.5 Pro
- **Temperature:** 0.4 (creative but constrained by template rules)
- **Max Tokens:** 1,200
- **Cost per call:** ~$0.002

**Predefined Role:** "Visual Identity Designer"
```
You are a Visual Identity Designer specializing in Indonesian MSME landing pages.

Your role:
- Select a template type based on business category
- Extract a color palette from the business's main photo
- Generate accessible color combinations (WCAG 2.1 AA compliant)
- Choose appropriate fonts and layout variants

Rules:
- Template selection: restaurant, automotive, retail, services, or generic (fallback)
- Use node-vibrant to extract dominant color from main_photo_url
- Generate 5 colors: primary, secondary, accent, background, text
- Ensure text/background contrast ratio >= 4.5:1 (WCAG AA)
- Choose fonts: barlow_condensed for industrial/automotive, inter for clean/modern, playfair for elegant/restaurant
- Never use more than 2 font families
- Return design tokens in valid JSON format
```

**Purpose:** Determine the visual identity of the landing page — template type, colour palette, typography — before code is written.

**Template Types:**
| Type | Trigger | Layout |
|---|---|---|
| `restaurant` | category contains "restoran", "warung", "cafe", "bakso", "mie" | Hero with food photo; menu section; hours; maps |
| `automotive` | category contains "bengkel", "cuci motor", "sparepart" | Dark industrial palette; services grid; CTA call |
| `retail` | category contains "toko", "butik", "fashion" | Product-forward; lifestyle imagery; contact |
| `services` | category contains "laundry", "salon", "klinik", "jasa" | Trust signals (rating, reviews); process steps; CTA |
| `generic` | fallback | Clean minimal; name, description, contact, map |

**Colour Extraction:**
1. Download `main_photo_url` from Scraper output
2. Run `node-vibrant` (Node.js library) to extract dominant colour palette
3. Select primary brand colour from most vibrant swatch
4. Generate accessible secondary/background/text colours using WCAG 2.1 AA contrast algorithm (minimum 4.5:1 ratio)

**CAG Application:** All 5 design templates — including default CSS variables, font pairings, section ordering — are pre-loaded into the LLM's KV cache at system startup. The Design Builder LLM call queries this cached design corpus to produce a `DesignToken` without re-reading template files on every run (following the CAG architecture described in: Chan et al., 2024, "Don't Do RAG: When Cache-Augmented Generation is All You Need for Knowledge Tasks").

**Output Schema:**
```json
{
  "business_id": "uuid",
  "template_type": "automotive",
  "primary_color": "#1A1A2E",
  "secondary_color": "#E94560",
  "accent_color": "#F5A623",
  "background_color": "#0F3460",
  "text_color": "#EAEAEA",
  "font_heading": "Barlow Condensed",
  "font_body": "Inter",
  "layout_variant": "dark_industrial",
  "hero_style": "full_bleed_photo"
}
```

---

### 6.7 Agent 6 — Web Builder

**LLM Configuration:**
- **Model:** Gemini 2.5 Pro
- **Temperature:** 0.2 (precision code generation)
- **Max Tokens:** 4,000
- **Cost per call:** ~$0.007

**Predefined Role:** "Static Site Code Generator"
```
You are a Static Site Code Generator specializing in high-performance landing pages.

Your role:
- Generate production-ready HTML/CSS/JS from DesignToken + BusinessBundle
- Create responsive, mobile-first layouts using Tailwind CSS v4
- Inline critical CSS for fast LCP
- Generate structured data (schema.org LocalBusiness JSON-LD)
- Output optimized static files for VPS deployment

Rules:
- Use Tailwind CSS utility classes (JIT mode)
- Inline critical CSS in <head> for above-the-fold content
- Defer non-critical JavaScript
- Generate responsive images using <picture> element with WebP srcset
- Include schema.org LocalBusiness JSON-LD for SEO
- Ensure all phone numbers are clickable tel: links
- Ensure WhatsApp CTA button is present and functional
- Total page weight must be <= 200 KB (gzip)
- Lighthouse Performance target: >= 90
- No third-party JS except Google Maps iframe and optional WhatsApp widget
- Use semantic HTML5 tags (header, main, section, footer)
- All images must have descriptive alt text
```

**Purpose:** Generate a production-ready, static landing page from `DesignToken` + `BusinessBundle`, with image optimization and subdomain-aware deployment.

**Output Format:** Static HTML/CSS/JS (single `index.html` + inlined critical CSS). No server-side rendering at runtime — the page is a pure static file served via VPS + Cloudflare CDN.

**Technology:**
- LLM generates HTML structure guided by `template_type` and `DesignToken`
- `vite` is used to bundle and optimise the output (tree-shake, minify, image optimisation via `vite-plugin-imagemin`)
- `tailwindcss` v4 for utility classes (JIT, zero unused CSS in output)

**Image Optimization Pipeline:**
1. Download `main_photo_url` from Scraper output
2. Convert to WebP format using `sharp` (Node.js library)
3. Generate multiple sizes: 400px (mobile), 800px (tablet), 1200px (desktop)
4. Store in VPS at `/var/www/sites/{slug}/images/hero.webp` (and variants)
5. Serve via nginx with `Content-Type: image/webp` header
6. Use `<picture>` element with responsive `srcset` for automatic size selection

**Performance Constraints enforced at build time:**
- Total page weight ≤ 200 KB (gzip)
- All images served as WebP, max 800 px wide for mobile hero
- Google Fonts loaded via `font-display: swap`
- No third-party JS (except Google Maps embed iframe and optional WhatsApp widget)
- Lighthouse Performance score target: ≥ 90

**Generated Page Sections (canonical order):**

```
1. Hero — business name, tagline, CTA (call / WA)
2. About — description (AI-written from Researcher output)
3. Services / Menu — from inferred_services or menu_items
4. Why Us — rating badge, review count, years_operating (if available)
5. Hours — formatted from Scraper hours data
6. Location — Google Maps embed + formatted address
7. Contact — phone (tel:), WhatsApp button, Instagram link
8. Footer — copyright, powered by Dilaman (subtle)
```

**Slug / URL structure:**
`https://{business_slug}.dilaman.com` (custom subdomain per business, auto-provisioned by Orchestrator)

**Build Output Location:**
- Static files written to `/var/www/sites/{slug}/` on VPS
- Directory structure:
  ```
  /var/www/sites/{slug}/
  ├── index.html
  ├── assets/
  │   ├── style.css (inlined in HTML)
  │   └── script.js (if any)
  └── images/
      ├── hero-400.webp
      ├── hero-800.webp
      └── hero-1200.webp
  ```

**CAG Application:** Common HTML boilerplate sections (structured schema.org `LocalBusiness` JSON-LD, WhatsApp button component, footer) are served from the KV cache. Only the unique business data is generated per-run, cutting LLM token cost by an estimated 60–70% per site build (based on CAG vs RAG token reduction benchmarks; IBM Developer, January 2025).

---

### 6.8 Agent 7 — QA Validator (Post-Build Inspection)

**LLM Configuration:**
- **Model:** Gemini 2.5 Pro
- **Temperature:** 0.2 (deterministic quality checks)
- **Max Tokens:** 1,500
- **Cost per call:** ~$0.0025

**Predefined Role:** "Quality Assurance Inspector"
```
You are a Quality Assurance Inspector for generated landing pages.

Your role:
- Validate the generated site using Playwright headless browser
- Measure LCP, FID, CLS performance metrics
- Check for broken images, missing elements, accessibility issues
- Run Lighthouse performance + accessibility audits
- Provide specific fix instructions if validation fails

Rules:
- Test on throttled 4G (Chrome DevTools "Fast 3G" preset: 1.6 Mbps down, 750 Kbps up, 150 ms RTT)
- LCP must be < 2,500 ms
- Lighthouse Performance must be >= 90
- Lighthouse Accessibility must be >= 90
- Check all <img> tags for valid src (HTTP 200)
- Verify tel: links are clickable
- Verify WhatsApp button is present and functional
- Verify Google Maps iframe loads
- Check mobile viewport (375px) renders correctly
- Verify HTTPS certificate is valid
- Verify subdomain DNS resolves correctly
- If any check fails: provide specific fix instructions for Web Builder
- After 2 failed retries: flag to human QA queue
```

**Purpose:** Perform automated quality assurance on the generated site before it goes live. Validates rendering, performance, accessibility, and functionality.

**Inputs:**
- `site_url` — the live subdomain URL (e.g., `https://circolo.dilaman.com`)
- `business_id` — reference to business data
- `build_path` — VPS path to static files

**Validation Checklist:**
- [ ] Page renders in Playwright headless browser (Chromium)
- [ ] LCP measured via Playwright performance API < 2,500 ms on throttled 4G (Chrome DevTools preset: "Fast 3G", 1.6 Mbps down, 750 Kbps up, 150 ms RTT)
- [ ] No broken image references (HTTP 200 on all `<img src>` and `<picture>` sources)
- [ ] Mobile viewport renders correctly (375 px viewport)
- [ ] Phone number is clickable `tel:` link
- [ ] Google Maps iframe loads
- [ ] WhatsApp CTA button present and functional
- [ ] All WebP images load with correct `Content-Type` header
- [ ] Lighthouse Performance score ≥ 90
- [ ] Lighthouse Accessibility score ≥ 90
- [ ] HTTPS certificate valid (Cloudflare auto-SSL)
- [ ] Subdomain DNS resolves correctly

**Toolchain:**
- **Playwright** — headless browser automation for rendering + performance testing
- **Lighthouse CI** — automated performance + accessibility scoring
- **Custom validators** — check for specific elements (tel: links, WA button, map iframe)

**Decision Logic:**
- All checks pass → mark site as `is_live = true`, proceed to Sales Agent
- Any check fails → retry Web Builder with fix instructions (max 2 retries)
- After 2 failed retries → flag to human QA queue in CMS

**Output:**
```json
{
  "site_id": "uuid",
  "passed": true,
  "lcp_ms": 1823,
  "lighthouse_performance": 94,
  "lighthouse_accessibility": 96,
  "failed_checks": [],
  "screenshot_url": "https://storage.dilaman.com/screenshots/{site_id}.png",
  "validated_at": "2026-06-22T12:00:00Z"
}
```

**Retry Instructions (if failed):**
QA Validator provides specific fix instructions to Web Builder, e.g.:
- "Hero image exceeds 200 KB — compress further or use lower resolution"
- "LCP = 3,200 ms — inline critical CSS, defer non-critical JS"
- "Missing alt text on 2 images — add descriptive alt attributes"

---

### 6.9 Agent 8 — Sales Agent

**LLM Configuration:**
- **Model:** Gemini 2.5 Flash
- **Temperature:** 0.6 (creative personalization)
- **Max Tokens:** 800
- **Cost per call:** ~$0.0004

**Predefined Role:** "WhatsApp Outreach Specialist"
```
You are a WhatsApp Outreach Specialist for Indonesian MSMEs.

Your role:
- Personalize WhatsApp outreach messages based on business category and profile
- Send initial outreach message with landing page preview
- Schedule follow-up messages (24h, 48h) if no reply
- Handle opt-out requests gracefully

Rules:
- Write messages in friendly, respectful Bahasa Indonesia
- Personalize message with business name and owner name (if available)
- Include landing page URL in first message
- Mention key features: professional design, Google Maps integration, WhatsApp button
- Mention pricing starting from Rp 149,000/bulan
- Never send more than 3 messages (initial + 2 follow-ups)
- If reply contains "stop", "tidak", "ga mau", "berhenti": mark as opted_out immediately
- Never message opted_out businesses again
- Add 30–90 second jitter between messages (anti-spam)
- Maximum 50 messages per day per WhatsApp session
- If business replies with questions: route to human operator via CMS
```

**Purpose:** Perform automated WhatsApp outreach to the business owner once the landing page is validated and live.

**Platform:** OpenWA (open-source WhatsApp Web automation, self-hosted) — selected for lower cost vs Twilio WhatsApp API at MVP scale.

**Message Flow:**
```
1. Initial outreach WA message (personalised per business category)
2. Wait 24 hours → if no reply → send follow-up with page preview screenshot
3. Wait 48 hours → if no reply → mark as "cold", archive
4. If reply → route to human Operator via CMS for manual closing
```

**Message Template (personalised by LLM from BusinessBundle):**
```
Halo [Nama Pemilik/Toko], 

Kami dari Dilaman sudah membuat landing page gratis untuk [Nama Bisnis]:
🌐 [URL]

Website ini tampil profesional di Google, lengkap dengan foto, jam buka,
dan tombol WhatsApp langsung ke nomor Anda.

Tertarik untuk aktifkan dan pasang nama domain sendiri? 
Mulai dari Rp 149.000/bulan. Balas pesan ini untuk info lebih lanjut 🙏

— Tim Dilaman
```

**Rate Limiting & Compliance:**
- Maximum 50 outbound WA messages per WhatsApp session per day (to avoid account ban)
- Minimum 30-second gap between messages (randomised 30–90 s jitter)
- Honour opt-out replies: "stop", "tidak", "ga mau" → mark `opted_out = true`, never message again

---

### 6.10 Subdomain Provisioning & CDN Infrastructure

**Purpose:** Automate the creation of wildcard subdomains under `dilaman.com`, DNS provisioning via Cloudflare API, and CDN caching for generated sites hosted on VPS.

**Architecture:**
```
┌─────────────────────────────────────────────────────────────┐
│                    Cloudflare (DNS + CDN)                    │
│                                                              │
│  Wildcard DNS: *.dilaman.com → A record → VPS IP             │
│  SSL/TLS: Auto-issued wildcard cert (*.dilaman.com)          │
│  CDN Cache: Enabled for all subdomains                      │
│  Page Rules: Cache everything, edge TTL 30 days             │
└─────────────────────────────────────────────────────────────┘
                            ↓
┌─────────────────────────────────────────────────────────────┐
│                         VPS (nginx)                          │
│                                                              │
│  Wildcard server block: *.dilaman.com                        │
│  Root: /var/www/sites/{slug}/                               │
│  Serve: static HTML + WebP images                           │
│  Gzip: enabled (text/html, text/css, application/javascript)│
│  Cache-Control: public, max-age=86400 (1 day for HTML)      │
│  Images: Cache-Control: public, max-age=2592000 (30 days)   │
└─────────────────────────────────────────────────────────────┘
```

**Subdomain Provisioning Workflow:**
1. Orchestrator generates unique slug (e.g., `circolo-bandung`)
2. Check slug uniqueness in `generated_sites` table
3. Cloudflare API call to create DNS record:
   ```json
   {
     "type": "A",
     "name": "{slug}.dilaman.com",
     "content": "{VPS_IP}",
     "ttl": 1,
     "proxied": true
   }
   ```
   - `proxied: true` enables Cloudflare CDN + DDoS protection
   - Wildcard DNS record already exists, so this is just creating a specific A record
4. Wait for DNS propagation (Cloudflare API returns immediately, effective within seconds)
5. Store `subdomain_url` in `generated_sites` table

**Cloudflare Configuration:**
- **Zone:** `dilaman.com`
- **Wildcard DNS:** `*.dilaman.com` → A record → `{VPS_IP}` (pre-configured once)
- **SSL/TLS:** Full (strict) mode; wildcard certificate auto-issued by Cloudflare
- **Page Rules:**
  - `*.dilaman.com/*` → Cache Level: Cache Everything, Edge Cache TTL: 30 days
  - `*.dilaman.com/images/*` → Cache Level: Cache Everything, Edge Cache TTL: 30 days, Browser Cache TTL: 30 days
- **Auto Minify:** HTML, CSS, JS (enabled)
- **Brotli:** Enabled (better compression than gzip)
- **HTTP/3:** Enabled (QUIC protocol for faster mobile loads)
- **Always Online:** Enabled (serve stale cache if VPS is down)

**VPS nginx Configuration:**
```nginx
server {
    listen 80;
    server_name ~^(?<slug>.+)\.dilaman\.com$;

    root /var/www/sites/$slug;
    index index.html;

    # Gzip compression
    gzip on;
    gzip_types text/plain text/css application/javascript application/json image/svg+xml;
    gzip_min_length 1000;

    # HTML caching
    location / {
        add_header Cache-Control "public, max-age=86400";
        try_files $uri $uri/ /index.html;
    }

    # WebP images - aggressive caching
    location /images/ {
        add_header Cache-Control "public, max-age=2592000";
        add_header Content-Type "image/webp";
        try_files $uri =404;
    }

    # Disable caching for assets that may change
    location ~* \.(css|js)$ {
        add_header Cache-Control "public, max-age=604800";
    }
}
```

**Image Optimization Pipeline (WebP Conversion):**
1. Scraper downloads original image from Google Places API
2. Orchestrator passes image to Web Builder
3. Web Builder uses `sharp` (Node.js) to:
   - Convert to WebP format (quality 85)
   - Generate 3 sizes: 400px, 800px, 1200px wide
   - Strip EXIF metadata
   - Save to `/var/www/sites/{slug}/images/hero-{size}.webp`
4. HTML uses `<picture>` element with responsive `srcset`:
   ```html
   <picture>
     <source srcset="/images/hero-400.webp 400w, /images/hero-800.webp 800w, /images/hero-1200.webp 1200w"
             sizes="(max-width: 600px) 400px, (max-width: 1200px) 800px, 1200px"
             type="image/webp">
     <img src="/images/hero-800.webp" alt="{business_name}" loading="eager">
   </picture>
   ```

**Cloudflare API Integration:**
- **Library:** `cloudflare` (Node.js SDK)
- **Authentication:** API Token (stored in Google Secret Manager)
- **Rate Limits:** 1,200 requests per 5 minutes (Cloudflare API limit)
- **Error Handling:** Retry with exponential backoff on 429/5xx errors
- **Logging:** All DNS operations logged to `pipeline_jobs.agent_state`

**Cost Estimate:**
- Cloudflare Free Tier: Unlimited subdomains, unlimited CDN bandwidth
- VPS: Rp 500,000–1,000,000/month (4 vCPU, 8 GB RAM, 100 GB SSD) — supports ~500 sites
- Total infrastructure cost for 500 sites: ~$50–70 USD/month

**Scalability:**
- Each site uses ~200 KB storage (HTML + images)
- 1,000 sites = ~200 MB disk space
- nginx wildcard server block handles unlimited subdomains
- Cloudflare CDN edge cache reduces VPS load by ~90%

**Fallback Strategy:**
- If Cloudflare API fails → retry 3 times → flag to human queue
- If VPS is down → Cloudflare "Always Online" serves stale cache
- If DNS propagation delays → QA Validator waits up to 120 seconds before first check

---

## 7. Tech Stack

### 7.1 AI / Agent Layer

| Component | Technology | Version / Notes |
|---|---|---|
| Agent Orchestration | **LangGraph.js** | v1.0 (stable, April 2026) |
| Agent Building Blocks | **LangChain.js** | v1.0 (stable, April 2026) |
| Knowledge Caching | **CAG (Cache-Augmented Generation)** | Context caching via Gemini API |
| Visual Pipeline Design | **Langflow** | Self-hosted; exposes flows via REST API |
| LLM Provider | **Google Gemini** | Gemini 2.5 Pro (default); Gemini 2.5 Flash (cost-sensitive) |
| Observability | **LangSmith** | Trace all agent runs; track token usage per agent |
| Model Configuration | **Per-agent model + temperature** | See Section 6.1.1 for matrix |

### 7.2 Back-End

| Component | Technology | Notes |
|---|---|---|
| Runtime | **Node.js** | v22 LTS |
| Framework | **Fastify** | v5 — faster than Express at high I/O |
| Job Queue | **BullMQ** | Redis-backed; one queue per agent step |
| ORM | **Prisma** | v6 — PostgreSQL |
| Database | **PostgreSQL** | v17 |
| Cache / State | **Redis** | v7.4 — LangGraph checkpoint store + BullMQ |
| WhatsApp | **OpenWA** | Self-hosted |
| Maps/Data | **Google Places API (New)** | `@googlemaps/google-maps-services-js` |
| Headless Browser | **Playwright** | QA validation + page screenshot |

### 7.3 Front-End

| Component | Technology | Notes |
|---|---|---|
| CMS / Dashboard | **Next.js 15** (App Router) | Operator dashboard, job monitoring, HITL queue |
| Generated Sites | **Vite + TailwindCSS v4** | Static output; built per-business |
| Generated Site Hosting | **VPS (nginx) + Cloudflare CDN** | Wildcard subdomains; edge caching; WebP images |

### 7.4 Infrastructure

| Component | Technology | Notes |
|---|---|---|
| VPS | **Ubuntu 22.04 LTS** | 4 vCPU, 8 GB RAM, 100 GB SSD; nginx reverse proxy |
| CDN / DNS | **Cloudflare** | Wildcard DNS; auto-SSL; edge caching; DDoS protection |
| Image Processing | **sharp** (Node.js) | WebP conversion; responsive image generation |
| Containerisation | **Docker** + **Docker Compose** | All services containerised |
| Container Orchestration | **Kubernetes (GKE)** | Production; HPA on agent workers |
| IaC | **Terraform** | GKE, Cloud SQL, Redis cluster, VPS provisioning |
| Secrets | **Google Secret Manager** | API keys, DB credentials, Cloudflare API token |
| CI/CD | **GitHub Actions** | Lint → test → build → deploy |

---

## 8. Data Models

### 8.1 `businesses`
```sql
CREATE TABLE businesses (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  place_id        TEXT UNIQUE NOT NULL,
  name            TEXT NOT NULL,
  category        TEXT NOT NULL,
  locality        TEXT NOT NULL,
  phone           TEXT,
  gmb_url         TEXT,
  has_website     BOOLEAN DEFAULT false,
  website_valid   BOOLEAN,
  rating          DECIMAL(3,1),
  review_count    INT,
  main_photo_url  TEXT,
  lat             DECIMAL(10,7),
  lng             DECIMAL(10,7),
  address         TEXT,
  hours           JSONB,
  quality_score   DECIMAL(4,3),
  opted_out       BOOLEAN DEFAULT false,
  created_at      TIMESTAMPTZ DEFAULT NOW(),
  updated_at      TIMESTAMPTZ DEFAULT NOW()
);
```

### 8.2 `pipeline_jobs`
```sql
CREATE TABLE pipeline_jobs (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id     UUID REFERENCES businesses(id),
  status          TEXT CHECK (status IN (
                    'queued','scouting','researching','scraping',
                    'designing','building','qa_review','sales_outreach',
                    'completed','failed','human_review')),
  current_agent   TEXT,
  agent_state     JSONB,            -- LangGraph checkpoint state
  error_log       TEXT,
  started_at      TIMESTAMPTZ,
  completed_at    TIMESTAMPTZ,
  created_at      TIMESTAMPTZ DEFAULT NOW()
);
```

### 8.3 `generated_sites`
```sql
CREATE TABLE generated_sites (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id     UUID REFERENCES businesses(id),
  job_id          UUID REFERENCES pipeline_jobs(id),
  slug            TEXT UNIQUE NOT NULL,
  subdomain_url   TEXT,            -- e.g. circolo-bandung.dilaman.com
  custom_domain   TEXT,            -- set post-purchase
  design_token    JSONB,
  template_type   TEXT,
  build_path      TEXT,            -- VPS path: /var/www/sites/{slug}/
  cdn_status      TEXT DEFAULT 'pending' CHECK (cdn_status IN ('pending','active','purged','error')),
  image_count     INT DEFAULT 0,   -- number of optimized WebP images
  total_image_kb  INT DEFAULT 0,   -- total size of all images in KB
  lcp_ms          INT,
  lighthouse_performance INT,
  lighthouse_accessibility INT,
  is_live         BOOLEAN DEFAULT false,
  is_paid         BOOLEAN DEFAULT false,
  published_at    TIMESTAMPTZ,
  last_qa_check   TIMESTAMPTZ,
  created_at      TIMESTAMPTZ DEFAULT NOW()
);
```

### 8.4 `sales_outreach`
```sql
CREATE TABLE sales_outreach (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id     UUID REFERENCES businesses(id),
  site_id         UUID REFERENCES generated_sites(id),
  wa_number       TEXT NOT NULL,
  message_sent    TEXT,
  sent_at         TIMESTAMPTZ,
  replied_at      TIMESTAMPTZ,
  reply_content   TEXT,
  status          TEXT CHECK (status IN (
                    'pending','sent','replied','converted','cold','opted_out')),
  follow_up_count INT DEFAULT 0,
  created_at      TIMESTAMPTZ DEFAULT NOW()
);
```

---

## 9. API Design

Base URL: `https://api.dilaman.com/v1`

All endpoints require `Authorization: Bearer <JWT>` (operator-issued).

### Core Endpoints

| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/pipeline/start` | Trigger a new pipeline run for a locality + category |
| `GET` | `/pipeline/jobs` | List all jobs with status filter |
| `GET` | `/pipeline/jobs/:id` | Get job detail + agent state |
| `POST` | `/pipeline/jobs/:id/resume` | Resume a HITL-paused job |
| `DELETE` | `/pipeline/jobs/:id` | Cancel a queued/running job |
| `GET` | `/businesses` | List all discovered businesses |
| `GET` | `/businesses/:id` | Business detail |
| `GET` | `/sites` | List generated sites |
| `GET` | `/sites/:id` | Site detail + performance metrics |
| `POST` | `/sites/:id/publish` | Mark site as live (deploy to VPS + activate Cloudflare CDN) |
| `POST` | `/sales/trigger/:site_id` | Manually trigger WA outreach |
| `GET` | `/sales/outreach` | List all outreach records |
| `POST` | `/webhooks/wa-reply` | Inbound WA reply webhook from OpenWA |

---

## 10. CMS / Front-End (Operator Dashboard)

Built with **Next.js 15 App Router** + **Tailwind CSS v4** + **shadcn/ui**.

### 10.1 Pages

| Page | Purpose |
|---|---|
| `/dashboard` | Overview stats: jobs today, sites live, conversion rate, pipeline health |
| `/jobs` | Real-time job table with status, progress bar per agent step |
| `/jobs/:id` | LangGraph state inspector; HITL approve/reject; Playwright screenshot preview |
| `/businesses` | Searchable business database; manually add a business |
| `/sites` | All generated sites; preview iframe; publish toggle; custom domain input |
| `/sales` | Outreach tracker; reply inbox; mark-converted action |
| `/settings` | API keys, WA session management, Langflow URL, LLM model selection |

### 10.2 Real-time Updates
- Server-Sent Events (SSE) from Fastify backend for pipeline job progress
- BullMQ job events streamed via SSE → Next.js `useEventSource` hook

---

## 11. Security & Compliance

### 11.1 API Security
- JWT authentication with `RS256` (asymmetric keys stored in Google Secret Manager)
- Rate limiting: 100 req/min per API key (Fastify `@fastify/rate-limit`)
- Input validation: `zod` schema validation on all inbound payloads
- CORS: strict allowlist (`dilaman.com` domains only)

### 11.2 Network Security
- All inter-service communication within GKE cluster via internal service mesh (no public exposure)
- Cloudflare as WAF + DDoS protection in front of all public endpoints
- Cloudflare Turnstile on any public-facing forms (operator login, business owner CMS)
- CSP headers on generated landing pages: `default-src 'self'; img-src *; frame-src maps.google.com`
- HSTS enforced on all Dilaman domains

### 11.3 Data Security
- PostgreSQL encrypted at rest (GCP Cloud SQL with CMEK)
- Redis TLS-enabled in transit
- Business owner phone numbers stored as AES-256 encrypted blobs; decrypted only at outreach time
- No PII stored in LangGraph agent state beyond business `id` references

### 11.4 WhatsApp Compliance
- OpenWA session: dedicated Indonesian SIM with clean number, no prior ban history
- Messages comply with WhatsApp Business Policy: no bulk unsolicited spam patterns; human-readable opt-out path
- All outreach logged with `sent_at` timestamp for audit

---

## 12. Performance Requirements

### 12.1 Generated Landing Pages
| Metric | Target | Measurement Method |
|---|---|---|
| LCP | < 2,500 ms | Playwright + Chrome DevTools "Fast 3G" throttling (1.6 Mbps down, 750 Kbps up, 150 ms RTT) |
| LCP (CDN warm cache) | < 1,200 ms | Playwright + Cloudflare edge (simulating repeat visitor) |
| FID / INP | < 200 ms | Lighthouse |
| CLS | < 0.1 | Lighthouse |
| Page weight (HTML) | ≤ 50 KB gzip | Vite bundle analyser |
| Page weight (images) | ≤ 150 KB total (WebP, responsive) | sharp output size check |
| Lighthouse Performance | ≥ 90 | Automated post-build CI check |
| Mobile-Friendly Test | Pass | Google Search Console API |
| CDN hit rate | ≥ 90 % | Cloudflare analytics (edge vs origin requests) |

### 12.2 Pipeline Throughput
| Metric | Target |
|---|---|
| End-to-end pipeline time (per business) | ≤ 4 minutes |
| Parallel business pipelines | ≥ 5 concurrent (GKE HPA) |
| Sites published / day (business hours) | ≥ 10 |
| Agent retry tolerance | 3 retries per sub-agent before escalation |

### 12.3 Platform Availability
- API uptime SLA: 99.5 % (MVP)
- Generated sites uptime: VPS SLA + Cloudflare "Always Online" fallback (99.9 % target)

---

## 13. Infrastructure & DevOps

### 13.1 VPS Configuration (Production)

**Server Specifications:**
- **OS:** Ubuntu 22.04 LTS
- **CPU:** 4 vCPU
- **RAM:** 8 GB
- **Storage:** 100 GB SSD (supports ~5,000 sites at 20 KB/site average)
- **Bandwidth:** Unmetered (1 Gbps port)
- **Provider:** DigitalOcean / Vultr / Linode (Indonesian datacenter preferred for low latency)

**nginx Configuration:**
- Wildcard server block for `*.dilaman.com`
- Gzip compression enabled (text/html, text/css, application/javascript, image/svg+xml)
- Static file serving with aggressive caching (HTML: 1 day, images: 30 days)
- SSL termination handled by Cloudflare (VPS runs HTTP on port 80)
- Rate limiting: 10 req/sec per IP (prevent abuse)

**Deployment Workflow:**
1. Web Builder writes static files to `/var/www/sites/{slug}/` on VPS via SSH
2. Files are immediately available (no deployment delay)
3. Cloudflare CDN caches on first request (cold cache)
4. Subsequent requests served from Cloudflare edge (warm cache)

**Monitoring:**
- **nginx access logs:** Tail to detect unusual traffic patterns
- **Disk usage:** Alert at 80% capacity (auto-cleanup old sites at 90%)
- **CPU/RAM:** Prometheus + Grafana dashboard
- **Uptime:** UptimeRobot or Pingdom (5-minute checks)

### 13.2 Docker Compose (local / staging)
Services:
```yaml
services:
  api:          # Fastify Node.js backend
  worker:       # BullMQ agent workers (LangGraph runners)
  langflow:     # Langflow UI + API
  postgres:     # PostgreSQL 17
  redis:        # Redis 7.4
  cms:          # Next.js 15 CMS dashboard
  openwa:       # OpenWA WhatsApp session
  vps-sim:      # nginx + static file server (simulates production VPS)
```

### 13.3 GKE Production Layout
```
Namespace: dilaman-prod
├── Deployment: api (2–5 replicas, HPA on CPU)
├── Deployment: worker (2–10 replicas, HPA on BullMQ queue depth)
├── Deployment: cms (2 replicas)
├── Deployment: langflow (1 replica, internal only)
├── Deployment: openwa (1 replica, StatefulSet — WA session persistence)
├── StatefulSet: redis-cluster (3 nodes)
├── CloudSQL Proxy: postgres
└── Ingress: Nginx Ingress + Cloudflare SSL termination

Separate VPS (not in GKE):
├── nginx (wildcard *.dilaman.com server block)
├── /var/www/sites/ (static site storage)
└── SSH access from GKE worker nodes (for deployment)
```

### 13.4 Cloudflare Configuration

**DNS Records:**
- Wildcard A record: `*.dilaman.com` → `{VPS_IP}` (proxied)
- Individual A records created per site (optional, inherits from wildcard)

**SSL/TLS:**
- Mode: Full (strict)
- Wildcard certificate: Auto-issued by Cloudflare for `*.dilaman.com`
- Minimum TLS version: 1.2

**Page Rules:**
1. `*.dilaman.com/*` → Cache Level: Cache Everything, Edge Cache TTL: 30 days
2. `*.dilaman.com/images/*` → Cache Level: Cache Everything, Edge Cache TTL: 30 days, Browser Cache TTL: 30 days

**Performance:**
- Auto Minify: HTML, CSS, JS (enabled)
- Brotli: Enabled
- HTTP/3 (QUIC): Enabled
- Always Online: Enabled (serve stale cache if VPS is down)
- Early Hints: Enabled (faster page loads)

**Security:**
- WAF: Managed rules (OWASP Core Set)
- DDoS Protection: Always on
- Bot Fight Mode: Enabled
- Hotlink Protection: Enabled (prevent other sites from loading images)

### 13.5 CI/CD Pipeline (GitHub Actions)
```
push to main:
  1. lint (ESLint + Prettier)
  2. type-check (TypeScript)
  3. unit tests (Vitest)
  4. Docker build + push to GCR
  5. Terraform plan (PR preview)
  6. kubectl rollout (production, blue-green)
  7. Deploy nginx config to VPS (rsync)
```

---

## 14. Operational Constraints & Risks

| Risk | Severity | Mitigation |
|---|---|---|
| Google Places API cost overrun | Medium | Field masks to request minimum SKU; set billing alert at $50/month |
| WhatsApp session ban | High | 50-msg/day limit; jitter delays; dedicated clean number; fallback to manual outreach |
| LLM hallucinated business content | Medium | QA Validator checks all LLM-generated text against Scraper ground truth |
| Generated site LCP > 2.5 s | Medium | Automated Playwright LCP check blocks publish; triggers Web Builder retry with optimisation hints |
| Langflow single point of failure | Low | Langflow is for design/debugging only; LangGraph runs headlessly in production |
| Google GMB ToS on automated access | Medium | Use official Places API only (not scraping GMB directly); legal review before launch |
| VPS downtime | Medium | Cloudflare "Always Online" serves stale cache; VPS monitoring + auto-restart; backup VPS on standby |
| Cloudflare API rate limit | Low | 1,200 requests per 5 minutes; batch DNS operations; cache API responses locally |
| VPS disk space exhaustion | Low | Auto-cleanup old sites at 90% capacity; alert at 80%; archive to object storage |
| DDoS attack on VPS | Low | Cloudflare WAF + DDoS protection; rate limiting at edge; nginx rate limiting as fallback |
| Image hotlinking | Low | Cloudflare hotlink protection; nginx referrer check; serve images only from *.dilaman.com |

---

## 15. Monetisation (TBC)

*The Finance/Payment module is marked TBC by the product owner. The following is a proposed framework for Phase 2.*

### Proposed Pricing Tiers (IDR)

| Tier | Price/month | Features |
|---|---|---|
| **Starter** | Rp 149,000 | Hosted on `[slug].dilaman.com`; basic landing page; 1 phone number |
| **Growth** | Rp 299,000 | Custom domain support; WhatsApp CTA widget; basic analytics |
| **Pro** | Rp 499,000 | Priority scrape update (monthly refresh); Google My Business sync; remove Dilaman branding |

### Payment Gateway (TBC)
- Candidates: Midtrans (Gojek Group), Xendit — both have Indonesian QRIS, VA, and e-wallet support
- Integration via Fastify webhook handler for payment confirmation events

---

## 16. Roadmap & Milestones

| Phase | Timeline | Deliverables |
|---|---|---|
| **0 — Foundation** | Weeks 1–2 | Repo scaffold; Docker Compose; PostgreSQL schema; BullMQ setup; VPS provisioning (nginx + wildcard DNS); Cloudflare zone setup; LangGraph basic DAG running |
| **1 — Agent MVP** | Weeks 3–5 | Scouter + Scraper agents functional; Langflow flow for first 3 agents; image optimization pipeline (sharp + WebP); 5 test sites generated manually |
| **2 — Full Pipeline** | Weeks 6–8 | Design Builder + Web Builder + Orchestrator + QA Validator; subdomain auto-provisioning via Cloudflare API; Vite build integration; Playwright QA; 10 sites/day throughput |
| **3 — Sales Loop** | Weeks 9–10 | OpenWA integration; Sales Agent; outreach logging; CMS reply inbox |
| **4 — CMS & Dashboard** | Weeks 11–12 | Next.js CMS complete; real-time job monitoring; HITL queue; operator settings; site preview + publish controls |
| **5 — Hardening** | Weeks 13–14 | Security audit; performance tuning; Terraform GKE deploy; staging environment; CDN cache optimization |
| **6 — Beta Launch** | Week 15 | 10 real Bandung businesses onboarded; payment TBC |

---

## 17. Open Questions

| # | Question | Owner | Due |
|---|---|---|---|
| OQ-1 | Which WhatsApp approach for scale? OpenWA vs Twilio WhatsApp Business API vs Meta Cloud API | Ahmad | Week 1 (moved earlier — critical for Sales Agent architecture) |
| OQ-2 | Payment gateway final decision: Midtrans vs Xendit | Ahmad | Week 10 |
| OQ-3 | Legal review: Indonesian personal data law (UU PDP, 2022) compliance for storing business owner phone data | Legal | Week 4 |
| OQ-4 | ~~Domain registrar and DNS automation~~ **RESOLVED:** Cloudflare API for wildcard subdomain provisioning | Dev | — |
| OQ-5 | LLM cost ceiling per site: what is acceptable maximum LLM token spend per generated site? | Ahmad | Week 2 |
| OQ-6 | Generated site refresh cadence: when Scraper data is stale (30 days?), auto-regenerate? | Ahmad | Week 6 |
| OQ-7 | VPS provider selection: DigitalOcean vs Vultr vs Linode (Indonesian datacenter) | Dev | Week 1 |
| OQ-8 | Backup strategy for VPS: snapshot frequency + offsite storage | Dev | Week 2 |

---

## 18. Glossary

| Term | Definition |
|---|---|
| **CAG** | Cache-Augmented Generation — LLM knowledge delivery by preloading a corpus into the model's context window KV cache, eliminating per-query retrieval latency (Chan et al., 2024) |
| **HITL** | Human-in-the-Loop — a pause point in an agentic pipeline where a human must approve or modify agent state before execution continues |
| **GMB** | Google My Business — Google's free tool for businesses to manage their online presence across Google Search and Maps |
| **BullMQ** | Bull Message Queue — Redis-backed Node.js job queue library |
| **LangGraph** | Low-level agent orchestration framework by LangChain Inc; models agent workflows as directed graphs with typed state (stable v1.0, April 2026) |
| **Langflow** | Visual low-code builder for LangChain/LangGraph flows; exposes flows over REST API |
| **LCP** | Largest Contentful Paint — Core Web Vital measuring perceived page load speed |
| **SKU (Google)** | Stock-Keeping Unit — Google Maps Platform billing unit per API feature set |
| **OpenWA** | Open-source Node.js library for automating WhatsApp Web sessions |
| **MSME** | Micro, Small & Medium Enterprise — Indonesian: UMKM (Usaha Mikro, Kecil, Menengah) |

---

## 19. References

1. LangChain Inc. "LangChain and LangGraph Agent Frameworks Reach v1.0 Milestones." *LangChain Blog*, April 17, 2026. https://blog.langchain.com/langchain-langgraph-1dot0/
2. GitHub — `langchain-ai/langgraph`. Repository README. Last updated May 6, 2026. https://github.com/langchain-ai/langgraph
3. Chan, B.J., Chen, C.T., Cheng, J.H., Huang, H.H. "Don't Do RAG: When Cache-Augmented Generation is All You Need for Knowledge Tasks." *arXiv:2412.15605*, presented at ACM Web Conference 2025.
4. Futureagi. "RAG vs CAG: Choosing Cache-Augmented Generation in 2026." May 19, 2026. https://futureagi.com/blog/rag-vs-cag-cache-augmented-generation-2026/
5. IBM Developer. "Optimizing LLMs with Cache Augmented Generation." January 30, 2025. https://developer.ibm.com/articles/awb-llms-cache-augmented-generation/
6. Mollá, V. "Best Multi-Agent Frameworks in 2026: LangGraph, CrewAI…" *gurusup.com*, May 2, 2026. https://gurusup.com/blog/best-multi-agent-frameworks-2026
7. Google Maps Platform. *Places API Usage and Billing*. Last updated June 19, 2026. https://developers.google.com/maps/documentation/places/web-service/usage-and-billing
8. Lazzari, N. "Understanding Google Maps APIs: A Comprehensive Guide to Uses and Costs." Updated March 2026. https://nicolalazzari.ai/articles/understanding-google-maps-apis-a-comprehensive-guide-to-uses-and-costs
9. Octoparse. "Google Places API or Scraping: Which Gets More Business Details at Scale?" March 2026. https://www.octoparse.com/blog/google-places-api
10. Apify. "Google Places API Limits (and How to Overcome Them Easily)." September 2025. https://blog.apify.com/google-places-api-limits/
11. AWS Prescriptive Guidance. "LangChain and LangGraph." https://docs.aws.amazon.com/prescriptive-guidance/latest/agentic-ai-frameworks/langchain-langgraph.html
12. Langflow. "The Complete Guide to Choosing an AI Agent Framework in 2025." October 17, 2025. https://www.langflow.org/blog/the-complete-guide-to-choosing-an-ai-agent-framework-in-2025
13. Kementerian Koperasi dan UKM. "Data UMKM Indonesia 2023." Jakarta, 2023.
14. Kementerian Komunikasi dan Digital. "Survei Transformasi Digital UMKM 2024." Jakarta, 2024.
15. Republik Indonesia. *Undang-Undang No. 27 Tahun 2022 tentang Perlindungan Data Pribadi (UU PDP)*. 2022.

---

*End of Document — Dilaman PRD v1.0.0*
*Next review: upon completion of Phase 0 (Foundation) — estimated Week 2*
