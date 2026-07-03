import { test, expect } from "@playwright/test";
import { getPrisma } from "@dilaman/shared";

const API = "http://localhost:3000";
const SITES = "http://localhost:8080/sites";
const DB = "postgresql://dilaman:dilaman@localhost:5432/dilaman";

// Requires: FAKE_GEMINI=1 docker compose up -d --build
test("full pipeline: job → generated site → outreach log", async ({ page, request }) => {
  // 1. Trigger pipeline
  const created = await request.post(`${API}/api/v1/jobs`, {
    data: { locality: "bandung-dago" },
  });
  expect(created.status()).toBe(201);
  const { id: jobId } = await created.json();

  // 2. Poll until completed
  await expect
    .poll(
      async () => {
        const res = await request.get(`${API}/api/v1/jobs/${jobId}`);
        const body = await res.json();
        if (body.status === "failed") throw new Error(`job failed: ${body.errorLog}`);
        return body.status;
      },
      { timeout: 60_000, intervals: [1_000] },
    )
    .toBe("completed");

  // 3. Site loads on mobile viewport
  await page.goto(`${SITES}/warung-nasi-bu-imas/`);
  await expect(page.locator("h1")).toContainText("Warung Nasi Bu Imas");
  await expect(page.locator('a[href^="tel:"]')).toBeVisible();
  await expect(page.locator('a[href^="https://wa.me/"]')).toBeVisible();

  // 4. LCP < 2500 ms (PRD G2)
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

  // 5. Outreach row exists
  const prisma = getPrisma(DB);
  try {
    const site = await prisma.generatedSite.findUniqueOrThrow({
      where: { slug: "warung-nasi-bu-imas" },
    });
    const outreach = await prisma.salesOutreach.findMany({ where: { siteId: site.id } });
    expect(outreach.length).toBeGreaterThanOrEqual(1);
  } finally {
    await prisma.$disconnect();
  }
});

test("unknown job id returns 404", async ({ request }) => {
  const res = await request.get(`${API}/api/v1/jobs/00000000-0000-0000-0000-000000000000`);
  expect(res.status()).toBe(404);
});
