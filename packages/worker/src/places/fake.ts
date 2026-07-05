import type { PlaceLead, PlaceDetails } from "@dilaman/shared";
import type { PlacesProvider } from "./types.js";
import { FAKE_BUSINESSES, type FakeBiz } from "../fixtures/bandung.js";

export class FakePlacesProvider implements PlacesProvider {
  private readonly targetPlaceId?: string;

  constructor(opts: { targetPlaceId?: string } = {}) {
    this.targetPlaceId = opts.targetPlaceId;
  }

  async search(locality: string, category?: string): Promise<PlaceLead[]> {
    let rows: FakeBiz[] = FAKE_BUSINESSES.filter((b) => b.locality === locality);
    if (this.targetPlaceId) rows = rows.filter((b) => b.placeId === this.targetPlaceId);
    if (category) rows = rows.filter((b) => b.category === category);
    return rows.map((b) => ({
      name: b.name,
      placeId: b.placeId,
      gmbUrl: b.gmbUrl,
      phone: b.phone,
      category: b.category,
      hasWebsite: b.hasWebsite,
      rating: b.rating,
      reviewCount: b.reviewCount,
      locality: b.locality,
    }));
  }

  async details(placeId: string): Promise<PlaceDetails> {
    const b = FAKE_BUSINESSES.find((x) => x.placeId === placeId);
    if (!b) throw new Error(`FakePlacesProvider: unknown place ${placeId}`);
    const nulled = b.detailsNulls === true;
    return {
      placeId: b.placeId,
      name: b.name,
      phone: nulled ? null : b.phone,
      website: b.hasWebsite ? "https://example.com" : null,
      mainPhotoUrl: nulled ? null : b.photo,
      photoRef: nulled ? null : "fake-photo",
      hours: nulled ? null : b.hours,
      rating: b.rating,
      reviewCount: b.reviewCount,
      lat: b.lat,
      lng: b.lng,
      address: nulled ? null : b.address,
    };
  }
}
