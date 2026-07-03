-- CreateTable
CREATE TABLE "businesses" (
    "id" UUID NOT NULL,
    "place_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "locality" TEXT NOT NULL,
    "phone" TEXT,
    "gmb_url" TEXT,
    "has_website" BOOLEAN NOT NULL DEFAULT false,
    "website_valid" BOOLEAN,
    "rating" DECIMAL(3,1),
    "review_count" INTEGER,
    "main_photo_url" TEXT,
    "lat" DECIMAL(10,7),
    "lng" DECIMAL(10,7),
    "address" TEXT,
    "hours" JSONB,
    "quality_score" DECIMAL(4,3),
    "opted_out" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "businesses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pipeline_jobs" (
    "id" UUID NOT NULL,
    "business_id" UUID,
    "status" TEXT NOT NULL,
    "current_agent" TEXT,
    "agent_state" JSONB,
    "error_log" TEXT,
    "locality" TEXT,
    "started_at" TIMESTAMPTZ,
    "completed_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pipeline_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "generated_sites" (
    "id" UUID NOT NULL,
    "business_id" UUID,
    "job_id" UUID,
    "slug" TEXT NOT NULL,
    "subdomain_url" TEXT,
    "custom_domain" TEXT,
    "design_token" JSONB,
    "template_type" TEXT,
    "build_path" TEXT,
    "cdn_status" TEXT NOT NULL DEFAULT 'pending',
    "image_count" INTEGER NOT NULL DEFAULT 0,
    "total_image_kb" INTEGER NOT NULL DEFAULT 0,
    "lcp_ms" INTEGER,
    "lighthouse_performance" INTEGER,
    "lighthouse_accessibility" INTEGER,
    "is_live" BOOLEAN NOT NULL DEFAULT false,
    "is_paid" BOOLEAN NOT NULL DEFAULT false,
    "published_at" TIMESTAMPTZ,
    "last_qa_check" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "generated_sites_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_outreach" (
    "id" UUID NOT NULL,
    "business_id" UUID,
    "site_id" UUID,
    "wa_number" TEXT NOT NULL,
    "message_sent" TEXT,
    "sent_at" TIMESTAMPTZ,
    "replied_at" TIMESTAMPTZ,
    "reply_content" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "follow_up_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sales_outreach_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "businesses_place_id_key" ON "businesses"("place_id");

-- CreateIndex
CREATE UNIQUE INDEX "generated_sites_slug_key" ON "generated_sites"("slug");

-- AddForeignKey
ALTER TABLE "pipeline_jobs" ADD CONSTRAINT "pipeline_jobs_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "generated_sites" ADD CONSTRAINT "generated_sites_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "generated_sites" ADD CONSTRAINT "generated_sites_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "pipeline_jobs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_outreach" ADD CONSTRAINT "sales_outreach_business_id_fkey" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_outreach" ADD CONSTRAINT "sales_outreach_site_id_fkey" FOREIGN KEY ("site_id") REFERENCES "generated_sites"("id") ON DELETE SET NULL ON UPDATE CASCADE;
