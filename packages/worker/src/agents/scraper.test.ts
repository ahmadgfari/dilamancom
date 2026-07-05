import { describe, it, expect } from "vitest";
import { runScraper } from "./scraper.js";
import { FakePlacesProvider } from "../places/fake.js";
import { FAKE_HUMAN_REVIEW_PLACE_ID } from "../fixtures/bandung.js";

describe("runScraper", () => {
  it("maps place details to ScrapedData for a good business", async () => {
    const s = await runScraper("fixture-place-id-bu-imas", { places: new FakePlacesProvider() });
    expect(s.name).toBe("Warung Nasi Bu Imas");
    expect(s.websiteStatus).toBe("none"); // no website URL in fake
    expect(s.mainPhotoUrl).not.toBeNull();
    expect(s.rating).toBe(4.6);
  });

  it("carries through nulled contact data for the human_review business", async () => {
    const s = await runScraper(FAKE_HUMAN_REVIEW_PLACE_ID, { places: new FakePlacesProvider() });
    expect(s.phone).toBeNull();
    expect(s.mainPhotoUrl).toBeNull();
    expect(s.address).toBeNull();
  });

  it("derives an active websiteStatus when the place has a website", async () => {
    const s = await runScraper("fake-place-hotel-grand", { places: new FakePlacesProvider() });
    expect(s.websiteStatus).toBe("active");
  });

  it("propagates the provider's error for an unknown placeId", async () => {
    await expect(
      runScraper("no-such-place", { places: new FakePlacesProvider() }),
    ).rejects.toThrow(/unknown place/);
  });

  it("surfaces a non-null photoRef for a good business", async () => {
    const s = await runScraper("fixture-place-id-bu-imas", { places: new FakePlacesProvider() });
    expect(s.photoRef).toBe("fake-photo");
  });

  it("has a null photoRef for the human_review business", async () => {
    const s = await runScraper(FAKE_HUMAN_REVIEW_PLACE_ID, { places: new FakePlacesProvider() });
    expect(s.photoRef).toBeNull();
  });
});
