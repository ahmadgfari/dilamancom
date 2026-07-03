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
