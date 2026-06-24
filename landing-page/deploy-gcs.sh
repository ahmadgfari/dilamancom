#!/usr/bin/env bash
set -euo pipefail

# ─── Dilaman Landing Page → Google Cloud Storage Deployment ───
# 
# Prerequisites:
#   1. Install Google Cloud SDK: https://cloud.google.com/sdk/install
#   2. Authenticate: gcloud auth login
#   3. Set project: gcloud config set project YOUR_PROJECT_ID
#
# Usage:
#   chmod +x deploy-gcs.sh
#   ./deploy-gcs.sh

# ─── Configuration ───
BUCKET_NAME="dilaman-landing"
PROJECT_ID=$(gcloud config get-value project 2>/dev/null || echo "")
REGION="asia-southeast1"  # Jakarta
SOURCE_DIR="$(cd "$(dirname "$0")" && pwd)"

echo "╔══════════════════════════════════════════════════════╗"
echo "║    Dilaman Landing Page — GCS Deployment Script      ║"
echo "╚══════════════════════════════════════════════════════╝"
echo ""

# ─── Pre-flight checks ───
if ! command -v gcloud &>/dev/null; then
  echo "❌  Error: gcloud CLI not found."
  echo "   Install it: https://cloud.google.com/sdk/install"
  exit 1
fi

if [ -z "$PROJECT_ID" ]; then
  echo "❌  Error: No GCP project set."
  echo "   Run: gcloud config set project YOUR_PROJECT_ID"
  exit 1
fi

echo "📋  Project:  $PROJECT_ID"
echo "🪣  Bucket:   gs://$BUCKET_NAME"
echo "🌏  Region:   $REGION"
echo "📁  Source:   $SOURCE_DIR"
echo ""

# ─── Step 1: Create the bucket (if it doesn't exist) ───
if gsutil ls -b "gs://$BUCKET_NAME" &>/dev/null; then
  echo "✅  Bucket gs://$BUCKET_NAME already exists"
else
  echo "🪣  Creating bucket gs://$BUCKET_NAME ..."
  gsutil mb -p "$PROJECT_ID" -l "$REGION" -b on "gs://$BUCKET_NAME"
  echo "✅  Bucket created"
fi

# ─── Step 2: Configure bucket for static website hosting ───
echo "🌐  Configuring static website hosting ..."
gsutil web set -m index.html -e index.html "gs://$BUCKET_NAME"

# ─── Step 3: Make bucket publicly readable ───
echo "🔓  Setting public access ..."
gsutil iam ch allUsers:objectViewer "gs://$BUCKET_NAME"

# ─── Step 4: Upload files with proper content types + caching ───
echo "📤  Uploading files ..."

# Upload HTML with short cache (for updates)
gsutil -h "Content-Type:text/html" \
       -h "Cache-Control:public, max-age=3600" \
       cp "$SOURCE_DIR/index.html" "gs://$BUCKET_NAME/index.html"

# Upload any other static assets if they exist
if [ -d "$SOURCE_DIR/assets" ]; then
  gsutil -m -h "Cache-Control:public, max-age=86400" \
         cp -r "$SOURCE_DIR/assets" "gs://$BUCKET_NAME/"
fi

if [ -d "$SOURCE_DIR/images" ]; then
  gsutil -m -h "Cache-Control:public, max-age=2592000" \
         cp -r "$SOURCE_DIR/images" "gs://$BUCKET_NAME/"
fi

# ─── Step 5: Set CORS (allow fonts, etc.) ───
CORS_FILE=$(mktemp)
cat > "$CORS_FILE" << 'CORS'
[
  {
    "origin": ["*"],
    "method": ["GET"],
    "responseHeader": ["Content-Type"],
    "maxAgeSeconds": 3600
  }
]
CORS
gsutil cors set "$CORS_FILE" "gs://$BUCKET_NAME"
rm "$CORS_FILE"

echo ""
echo "═══════════════════════════════════════════════════════"
echo "✅  Deployment complete!"
echo ""
echo "🌐  Your site is live at:"
echo "    https://storage.googleapis.com/$BUCKET_NAME/index.html"
echo ""
echo "📌  To use a custom domain (dilaman.com):"
echo "    1. Verify domain ownership in Google Search Console"
echo "    2. Create a bucket named 'dilaman.com'"
echo "    3. Set up a CNAME record: dilaman.com → c.storage.googleapis.com"
echo "    4. Or use a Cloud Load Balancer for HTTPS with custom domain"
echo ""
echo "💡  For HTTPS with custom domain, consider:"
echo "    - Cloud CDN + Load Balancer (recommended)"
echo "    - Or Cloudflare in front of GCS"
echo "═══════════════════════════════════════════════════════"
