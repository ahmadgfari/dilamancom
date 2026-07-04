import { describe, it, expect } from "vitest";
import { BusinessBundleSchema, DesignTokenSchema, JOB_STATUSES } from "./domain.js";
import { FIXTURE_BUNDLE, FIXTURE_DESIGN_TOKEN } from "./fixture.js";

describe("domain schemas", () => {
  it("fixture bundle validates", () => {
    expect(() => BusinessBundleSchema.parse(FIXTURE_BUNDLE)).not.toThrow();
    expect(FIXTURE_BUNDLE.slug).toBe("warung-nasi-bu-imas");
  });

  it("fixture design token validates", () => {
    expect(() => DesignTokenSchema.parse(FIXTURE_DESIGN_TOKEN)).not.toThrow();
  });

  it("rejects bad slug bundle", () => {
    expect(() =>
      BusinessBundleSchema.parse({ ...FIXTURE_BUNDLE, slug: "" }),
    ).toThrow();
  });

  it("job statuses match PRD", () => {
    expect(JOB_STATUSES).toContain("qa_review");
    expect(JOB_STATUSES).toHaveLength(12);
  });

  it("includes the discovering status for the discovery phase", () => {
    expect(JOB_STATUSES).toContain("discovering");
  });
});
