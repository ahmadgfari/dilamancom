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

if [ -z "$JOB" ] || [ "$JOB" = "undefined" ]; then
  echo "❌  Failed to create job (bad POST response)"
  exit 1
fi

for i in $(seq 1 60); do
  STATUS=$(curl -s "$API/api/v1/jobs/$JOB" | node -pe 'JSON.parse(require("fs").readFileSync(0)).status')
  echo "  status: $STATUS"
  [ "$STATUS" = "completed" ] && break
  [ "$STATUS" = "failed" ] && { curl -s "$API/api/v1/jobs/$JOB"; exit 1; }
  sleep 5
done

if [ "$STATUS" != "completed" ]; then
  echo "❌  Timed out after 5 min; last status: $STATUS"
  exit 1
fi

echo ""
echo "✅  Site: http://localhost:8080/sites/warung-nasi-bu-imas/"
echo ""
echo "Eyeball checklist (product owner):"
echo "  [ ] Visual quality acceptable (layout, colors, typography)"
echo "  [ ] Content matches fixture (name, description, phone, address, hours)"
echo "  [ ] No fabricated facts"
echo "  [ ] WhatsApp CTA + tel: link work"
echo "  [ ] Looks right at 375px width"
