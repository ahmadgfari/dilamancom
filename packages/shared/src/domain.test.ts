import { describe, it, expect } from "vitest";
import { BusinessBundleSchema, DesignTokenSchema, JOB_STATUSES, PlaceLeadSchema, PlaceDetailsSchema } from "./domain.js";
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

describe("place provider schemas", () => {
  it("parses a PlaceLead with nullable phone/rating", () => {
    const lead = PlaceLeadSchema.parse({
      name: "Kopi Arjuna", placeId: "p1", gmbUrl: "https://maps.google.com/?cid=1",
      phone: null, category: "cafe", hasWebsite: null, rating: null, reviewCount: null,
      locality: "bandung-dago",
    });
    expect(lead.name).toBe("Kopi Arjuna");
  });

  it("parses a PlaceDetails", () => {
    const d = PlaceDetailsSchema.parse({
      placeId: "p1", name: "Kopi Arjuna", phone: "+628111", website: null,
      mainPhotoUrl: null, photoRef: null, hours: null, rating: 4.4, reviewCount: 88,
      lat: -6.88, lng: 107.61, address: "Jl. Dago",
    });
    expect(d.rating).toBe(4.4);
  });
});
