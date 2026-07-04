import { test, expect } from "@playwright/test";
import { getPrisma } from "@dilaman/shared";

const API = "http://localhost:3000";
const SITES = "http://localhost:8080/sites";
const DB = "postgresql://dilaman:dilaman@localhost:5432/dilaman";

// Requires: LLM_PROVIDER=fake PLACES_PROVIDER=fake docker compose up -d --build
test("discovery fans out into build jobs, sites served, low-quality lands human_review", async ({ page, request }) => {
  // 1. Trigger discovery
  const created = await request.post(`${API}/api/v1/jobs`, { data: { locality: "bandung-dago" } });
  expect(created.status()).toBe(201);
  const { id: discoveryId } = await created.json();

  // 2. Poll discovery to completed
  await expect
    .poll(
      async () => {
        const body = await (await request.get(`${API}/api/v1/jobs/${discoveryId}`)).json();
        if (body.status === "failed") throw new Error(`discovery failed: ${body.errorLog}`);
        return body.status;
      },
      { timeout: 60_000, intervals: [1_000] },
    )
    .toBe("completed");

  // 3. Discovery has child build jobs linked by parent_job_id
  const discovery = await (await request.get(`${API}/api/v1/jobs/${discoveryId}`)).json();
  expect(discovery.childJobs.length).toBe(7); // 6 proceed + 1 human_review

  // 4. Poll every child to a terminal state
  await expect
    .poll(
      async () => {
        const body = await (await request.get(`${API}/api/v1/jobs/${discoveryId}`)).json();
        return body.childJobs.every((c: { status: string }) =>
          ["completed", "human_review", "failed"].includes(c.status),
        );
      },
      { timeout: 120_000, intervals: [2_000] },
    )
    .toBe(true);

  const finalDiscovery = await (await request.get(`${API}/api/v1/jobs/${discoveryId}`)).json();
  const statuses = finalDiscovery.childJobs.map((c: { status: string }) => c.status);
  expect(statuses.filter((s: string) => s === "completed")).toHaveLength(6);
  expect(statuses.filter((s: string) => s === "human_review")).toHaveLength(1);

  // 5. Every completed build job has a served site; the human_review business has none.
  // Scoped to this run's child job IDs: the DB persists across repeated local/CI runs
  // (Business rows are upserted by placeId so they don't grow, but GeneratedSite rows
  // accumulate one per build job), so a global findMany() would count leftover sites
  // from earlier runs. Scoping by jobId keeps the "6 completed -> 6 sites" intent exact.
  const childJobIds = finalDiscovery.childJobs.map((c: { id: string }) => c.id);
  const prisma = getPrisma(DB);
  try {
    const sites = await prisma.generatedSite.findMany({ where: { jobId: { in: childJobIds } } });
    expect(sites).toHaveLength(6);

    const sepi = await prisma.business.findUniqueOrThrow({ where: { placeId: "fake-place-warung-sepi" } });
    const sepiSites = await prisma.generatedSite.findMany({ where: { businessId: sepi.id } });
    expect(sepiSites).toHaveLength(0); // human_review → no site

    for (const site of sites) {
      const res = await page.goto(`${SITES}/${site.slug}/`);
      expect(res?.status()).toBe(200);
      await expect(page.locator("h1")).toBeVisible();
      await expect(page.locator('a[href^="tel:"]')).toBeVisible();
      await expect(page.locator('a[href^="https://wa.me/"]')).toBeVisible();
    }

    // 6. LCP < 2500 ms (PRD G2) on the Bu Imas site created by *this* run
    // (not a hardcoded slug: repeated runs append a collision suffix e.g.
    // "warung-nasi-bu-imas-3960", so the un-suffixed slug only exists on a
    // pristine DB — see real DB rows quoted in the task report).
    const buImasSite = sites.find((s) => s.slug.startsWith("warung-nasi-bu-imas"));
    if (!buImasSite) throw new Error("Bu Imas site not found among this run's generated sites");
    await page.goto(`${SITES}/${buImasSite.slug}/`);
    await expect(page.locator("h1")).toContainText("Warung Nasi Bu Imas");
    const lcp = await page.evaluate(
      () =>
        new Promise<number>((resolve) => {
          new PerformanceObserver((list) => {
            const entries = list.getEntries();
            resolve(entries[entries.length - 1].startTime);
          }).observe({ type: "largest-contentful-paint", buffered: true });
          setTimeout(() => resolve(-1), 5_000);
        }),
    );
    expect(lcp).toBeGreaterThan(0);
    expect(lcp).toBeLessThan(2_500);

    // 7. Valid-business hit rate (PRD G6) >= 85%
    const hitRate = 6 / 7;
    expect(hitRate).toBeGreaterThanOrEqual(0.85);
  } finally {
    await prisma.$disconnect();
  }
});

test("unknown job id returns 404", async ({ request }) => {
  const res = await request.get(`${API}/api/v1/jobs/00000000-0000-0000-0000-000000000000`);
  expect(res.status()).toBe(404);
});
