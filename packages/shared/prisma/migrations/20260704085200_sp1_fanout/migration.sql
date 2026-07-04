-- AlterTable
ALTER TABLE "pipeline_jobs" ADD COLUMN     "job_type" TEXT NOT NULL DEFAULT 'discovery',
ADD COLUMN     "parent_job_id" UUID;

-- AddForeignKey
ALTER TABLE "pipeline_jobs" ADD CONSTRAINT "pipeline_jobs_parent_job_id_fkey" FOREIGN KEY ("parent_job_id") REFERENCES "pipeline_jobs"("id") ON DELETE SET NULL ON UPDATE CASCADE;
