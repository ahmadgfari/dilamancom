import { ScrapedDataSchema, type ScrapedData } from "@dilaman/shared";
import type { PlacesProvider } from "../places/types.js";

export async function runScraper(
  placeId: string,
  deps: { places: PlacesProvider },
): Promise<ScrapedData> {
  const d = await deps.places.details(placeId);
  return ScrapedDataSchema.parse({
    name: d.name,
    phone: d.phone,
    websiteStatus: d.website ? "active" : "none",
    mainPhotoUrl: d.mainPhotoUrl,
    photoRef: d.photoRef,
    hours: d.hours,
    rating: d.rating,
    reviewCount: d.reviewCount,
    lat: d.lat,
    lng: d.lng,
    address: d.address,
  });
}
