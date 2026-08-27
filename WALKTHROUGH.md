# Dilaman — Real-Mode Walkthrough

Run the pipeline against a **real LLM provider (Google Gemini or Aliyun DashScope/qwen) + Google Places** (real businesses, real AI-generated sites) instead of the zero-cost fakes.

> **Cost warning.** Real mode spends money: LLM tokens (~4–5 calls per business) + Google Places SKUs (Text Search, Place Details, Place Photo) per business when Places is real. Cap it with `SCOUTER_MAX_RESULTS=1` or pin one business with `SCOUTER_TARGET_PLACE_ID` while testing. See [Costs & caveats](#costs--caveats).

Current pipeline state (SP0–SP2 merged): agents 1–6 real, **QA Validator (7) + Sales (8) are stubs** — sites generate and are served locally, but are **not** QA-gated or published to a public subdomain yet (that's SP3). So this walkthrough gets you a **real generated site served on localhost**, not a live public site.

---

## 1. Prerequisites

- **Docker + Docker Compose** (Desktop on macOS).
- **Node 22 + pnpm 11** only if you want to run tests/e2e outside Docker (`corepack enable`). The stack itself runs fully in Docker.
- A **Google account with billing enabled** (both keys below are billed).

---

## 2. Get a Gemini API key

> **Using DashScope instead?** Skip this section — get a `DASHSCOPE_API_KEY` from the
> Aliyun Model Studio console (**https://bailian.console.aliyun.com/** → API-KEY) and
> jump to the DashScope subsection in [section 4](#4-configure-env-for-real-mode).

1. Go to **https://aistudio.google.com/apikey**.
2. Create an API key (attach it to a Google Cloud project with billing).
3. Copy it — this is `GEMINI_API_KEY`.

Models used (must be available on your key): `gemini-2.5-pro` (Researcher/Orchestrator/Design/Web Builder) and `gemini-2.5-flash` (Scouter). Both are on the standard Gemini API.

---

## 3. Get a Google Maps / Places API key

> **Testing with fake Places/Images?** (e.g. DashScope LLM + `PLACES_PROVIDER=fake` to
> try only the AI generation on the canned Bandung dataset) — skip this section.

The code uses the **legacy Places API** via `@googlemaps/google-maps-services-js` — `textSearch`, `placeDetails`, `placePhoto`. Enable the legacy API, not "Places API (New)".

1. **https://console.cloud.google.com/** → pick/create a project → enable **billing**.
2. **APIs & Services → Library → enable "Places API"** (the one that powers Text Search / Place Details / Place Photo). If you only see "Places API (New)", also enable the legacy **"Places API"** — this project targets legacy.
3. **APIs & Services → Credentials → Create credentials → API key.** Copy it — this is `GOOGLE_MAPS_API_KEY`.
4. Recommended: restrict the key to the Places API + set a billing budget alert (PRD §14: field-mask/quota discipline).

---

## 4. Configure `.env` for real mode

```bash
cp .env.example .env
```

Edit `.env` — flip the three provider knobs to real and paste your keys:

```dotenv
# real keys
GEMINI_API_KEY=AIza...your-gemini-key
GOOGLE_MAPS_API_KEY=AIza...your-maps-key

# real providers (default is "fake" for all three)
LLM_PROVIDER=gemini
PLACES_PROVIDER=google
IMAGE_SOURCE=google

# COST GUARD while testing — process only 1 business per run
SCOUTER_MAX_RESULTS=1
# optional: pin ONE known business by its Place ID, skip discovery entirely
# SCOUTER_TARGET_PLACE_ID=ChIJ...

# leave the rest as-is (DATABASE_URL/REDIS_URL are overridden inside compose)
```

Notes:
- `docker-compose.yml` reads these from your shell/`.env` via `${VAR:-default}`; unset → falls back to `fake`/`dummy`. So a partially-filled `.env` silently runs fake — set all three provider knobs.
- `DATABASE_URL`/`REDIS_URL` in `.env` point at `localhost` (for host-side `pnpm` commands); inside Docker the compose file overrides them to the `postgres`/`redis` service hosts. Don't worry about the mismatch.
- Provider knobs are independent — you can run e.g. real Gemini but fake Places (`LLM_PROVIDER=gemini`, `PLACES_PROVIDER=fake`) to test AI generation on the canned Bandung dataset without spending Places SKUs.

### Alternative LLM provider: DashScope (Aliyun)

Instead of Gemini you can run the five LLM agents (Scouter, Researcher,
Orchestrator, Design Builder, Web Builder) against **Aliyun DashScope's
OpenAI-compatible endpoint**. No `GEMINI_API_KEY` needed in that case;
`PLACES_PROVIDER`/`IMAGE_SOURCE` stay Google (or fake) as above.

```dotenv
LLM_PROVIDER=dashscope
DASHSCOPE_API_KEY=sk-...your-dashscope-key
# optional — defaults shown
# DASHSCOPE_BASE_URL=https://ws-kgqwujzzn93j8yaq.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1
# MODEL_TIER_FAST=qwen-flash    # Scouter
# MODEL_TIER_PRO=kimi-k3        # Researcher / Orchestrator / Design + Web Builder
```

Notes:
- Empty/unset `DASHSCOPE_BASE_URL` and `MODEL_TIER_*` fall back to the built-in
  endpoint and provider defaults (`qwen-flash`/`kimi-k3`); `MODEL_TIER_FAST`/
  `MODEL_TIER_PRO` override them for any model your key can serve.
- **Cheapest real-DashScope test:** `LLM_PROVIDER=dashscope` with
  `PLACES_PROVIDER=fake` + `IMAGE_SOURCE=fake` exercises all five agents on the
  canned Bandung dataset (locality `"bandung-dago"`) and spends only DashScope tokens.
- The cost warning still applies — real tokens cost money. Keep
  `SCOUTER_MAX_RESULTS=1` while testing.
- After editing `.env`: `docker compose up -d --build` to pick it up.

---

## 5. Start the stack

```bash
docker compose up -d --build
```

Brings up postgres 17, redis 8, api (`:3000`), worker (discovery + build), nginx (`:8080`). First build compiles the monorepo + native modules (sharp, Tailwind) for linux/musl — a few minutes.

Confirm healthy:

```bash
docker compose ps
curl -s localhost:3000/health          # {"ok":true}
```

---

## 6. Run one real business through the pipeline

Trigger discovery for a real Indonesian locality + category:

```bash
JOB=$(curl -s -X POST localhost:3000/api/v1/jobs \
  -H 'content-type: application/json' \
  -d '{"locality":"Dago, Bandung","category":"restaurant"}' \
  | python3 -c 'import sys,json; print(json.load(sys.stdin)["id"])')
echo "discovery job: $JOB"
```

> **With `PLACES_PROVIDER=fake`** (e.g. the DashScope-only test path) the only locality
> in the canned dataset is `"bandung-dago"` — use it verbatim instead:
> `-d '{"locality":"bandung-dago"}'`.

Poll until the discovery job completes and see its child build jobs:

```bash
curl -s localhost:3000/api/v1/jobs/$JOB | python3 -m json.tool
# status: "completed", jobType: "discovery", childJobs: [{id,status}, ...]
```

With `SCOUTER_MAX_RESULTS=1` you get **1 child build job**. Poll it too (`GET /api/v1/jobs/<child-id>`) until `completed` (or `human_review` if the business scored < 0.4 quality).

Find + open the generated site:

```bash
ls sites/                                     # real slug, e.g. warung-xyz-1234
open http://localhost:8080/sites/<slug>/
```

Confirm the LLM provider really ran (one `[llm]` line per call, with token counts):

```bash
docker compose logs worker 2>&1 | grep '\[llm\]'
# gemini:    [llm] gemini-2.5-flash tokens prompt=... output=... total=...
# dashscope: [llm] qwen-flash tokens ...   (Scouter)
#            [llm] kimi-k3 tokens ...       (Researcher/Orchestrator/Design/Web Builder)
```

Inspect what came from the real providers:

```bash
# business row: real Places data (rating, address, coords, hero photo ref)
docker compose exec postgres psql -U dilaman -d dilaman \
  -c "SELECT name, rating, address, main_photo_url IS NOT NULL AS has_photo FROM businesses ORDER BY created_at DESC LIMIT 5;"

# generated site: real WebP hero + per-site LLM token cost (OQ-5)
docker compose exec postgres psql -U dilaman -d dilaman \
  -c "SELECT slug, image_count, total_image_kb, llm_tokens FROM generated_sites ORDER BY created_at DESC LIMIT 5;"
```

`llm_tokens` is the real per-site LLM cost (Design + Web Builder) — this is your OQ-5 data point.

---

## 7. Back to zero-cost fake mode

```bash
# edit .env: LLM_PROVIDER=fake, PLACES_PROVIDER=fake, IMAGE_SOURCE=fake
docker compose up -d --build
# then use locality "bandung-dago" (the only locality in the fake dataset)
```

Automated production gate (always fake, zero cost):

```bash
pnpm install && pnpm exec playwright install chromium   # first time
pnpm e2e                                                 # 2/2
```

---

## Costs & caveats

**Per real business processed** (rough): ~4–5 LLM calls (1 fast-tier scout-filter + pro-tier researcher/orchestrator/design/web — Gemini or DashScope tiers, see section 4) + 3 Places SKUs (Text Search, Place Details, Place Photo) when Places is real. Keep `SCOUTER_MAX_RESULTS` low while testing.

**Known real-mode issues** (fine for a one-shot manual test; must fix before running at volume — tracked in `.superpowers/sdd/progress.md`):

- **Fan-out is not idempotent.** The discovery BullMQ queue retries (`attempts: 2`); a mid-loop failure re-runs Scouter and **re-creates duplicate build jobs + sites**. Deterministic fakes never hit this; real API failures make it likely. Fix before batch runs.
- **Double Place Photo fetch.** Design Builder (palette) and Web Builder (hero) each fetch the *same* photo → **2× Place Photo SKU per site**. Image cost isn't captured in `llm_tokens`.
- **`hasWebsite` is null on real Text Search** (legacy Text Search omits the `website` field), so Scouter's "skip businesses that already have a site" filter is degraded on real data — it relies on the LLM's judgment from name/category only.
- **`gmbUrl` uses `?cid=<PlaceId>`** which isn't a resolvable Google Maps CID link (needs the numeric CID). The generated site's "view on Maps" link may not resolve.
- **≤200KB gate is optimistic under real photos** — the `<picture>` has no `sizes` attribute, so a retina phone fetches the 800w/1200w variant; a real page can exceed 200KB while the build-time assert (which counts the 400w) passes.
- **Fonts render as system sans** — the design system picks fonts but no `@font-face`/web font is bundled yet, so 4 of 5 templates look typographically similar. (SP3.)
- **No QA gate / no publishing** — QA Validator (LCP/Lighthouse/hallucination check) and Cloudflare subdomain publishing are SP3. Sites are served on localhost only.

**Security:** never commit `.env`. Keys live only in `.env` (gitignored) and are passed to containers via compose interpolation — they are not baked into images.
