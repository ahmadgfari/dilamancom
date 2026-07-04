import { describe, it, expect } from "vitest";
import { FakePlacesProvider } from "./fake.js";
import { FAKE_HUMAN_REVIEW_PLACE_ID } from "../fixtures/bandung.js";

describe("FakePlacesProvider", () => {
  it("search returns the full Bandung superset for a locality", async () => {
    const leads = await new FakePlacesProvider().search("bandung-dago");
    expect(leads.length).toBeGreaterThanOrEqual(9);
    expect(leads.some((l) => l.placeId === "fixture-place-id-bu-imas")).toBe(true);
    expect(leads.some((l) => l.hasWebsite === true)).toBe(true); // hotel-grand, for scouter to drop
  });

  it("search filters by category when given", async () => {
    const leads = await new FakePlacesProvider().search("bandung-dago", "restaurant");
    expect(leads.every((l) => l.category === "restaurant")).toBe(true);
    expect(leads.length).toBeGreaterThan(0);
  });

  it("targetPlaceId pins search to a single record", async () => {
    const leads = await new FakePlacesProvider({ targetPlaceId: "fixture-place-id-bu-imas" }).search("bandung-dago");
    expect(leads).toHaveLength(1);
    expect(leads[0].placeId).toBe("fixture-place-id-bu-imas");
  });

  it("details returns full data for a good business", async () => {
    const d = await new FakePlacesProvider().details("fixture-place-id-bu-imas");
    expect(d.phone).not.toBeNull();
    expect(d.mainPhotoUrl).not.toBeNull();
    expect(d.address).not.toBeNull();
  });

  it("details returns nulled contact data for the human_review business", async () => {
    const d = await new FakePlacesProvider().details(FAKE_HUMAN_REVIEW_PLACE_ID);
    expect(d.phone).toBeNull();
    expect(d.mainPhotoUrl).toBeNull();
    expect(d.address).toBeNull();
    expect(d.rating).toBe(3.5);
    expect(d.reviewCount).toBe(8);
  });

  it("details throws on unknown placeId", async () => {
    await expect(new FakePlacesProvider().details("nope")).rejects.toThrow(/unknown place/i);
  });
});
