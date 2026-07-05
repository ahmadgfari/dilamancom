import type { PlaceLead, PlaceDetails } from "@dilaman/shared";
import type { PlacesProvider } from "./types.js";

interface RawPlace {
  place_id?: string;
  name?: string;
  formatted_phone_number?: string;
  international_phone_number?: string;
  website?: string;
  rating?: number;
  user_ratings_total?: number;
  types?: string[];
  geometry?: { location?: { lat?: number; lng?: number } };
  formatted_address?: string;
  opening_hours?: { weekday_text?: string[] };
  photos?: Array<{ photo_reference?: string }>;
}

export interface PlacesClientLike {
  textSearch(req: { params: { query: string; key: string } }): Promise<{ data: { results?: RawPlace[] } }>;
  placeDetails(req: { params: { place_id: string; fields: string[]; key: string } }): Promise<{ data: { result?: RawPlace } }>;
}

const DETAIL_FIELDS = [
  "place_id", "name", "formatted_phone_number", "international_phone_number",
  "website", "rating", "user_ratings_total", "geometry", "formatted_address",
  "opening_hours", "photos",
];

export class GooglePlacesProvider implements PlacesProvider {
  private readonly timeoutMs: number;

  constructor(
    private readonly client: PlacesClientLike,
    private readonly apiKey: string,
    opts: { timeoutMs?: number } = {},
  ) {
    this.timeoutMs = opts.timeoutMs ?? 120_000;
  }

  async search(locality: string, category?: string): Promise<PlaceLead[]> {
    const query = category ? `${category} in ${locality}` : `local business in ${locality}`;
    const res = await this.withRetry(() =>
      this.client.textSearch({ params: { query, key: this.apiKey } }),
    );
    const results = res.data.results ?? [];
    return results.map((r) => ({
      name: r.name ?? "",
      placeId: r.place_id ?? "",
      gmbUrl: r.place_id ? `https://maps.google.com/?cid=${r.place_id}` : "",
      phone: r.formatted_phone_number ?? r.international_phone_number ?? null,
      category: category ?? r.types?.[0] ?? "generic",
      hasWebsite: r.website ? true : null,
      rating: r.rating ?? null,
      reviewCount: r.user_ratings_total ?? null,
      locality,
    }));
  }

  async details(placeId: string): Promise<PlaceDetails> {
    const res = await this.withRetry(() =>
      this.client.placeDetails({ params: { place_id: placeId, fields: DETAIL_FIELDS, key: this.apiKey } }),
    );
    const r = res.data.result ?? {};
    const hours = r.opening_hours?.weekday_text
      ? Object.fromEntries(r.opening_hours.weekday_text.map((line, i) => [String(i), line]))
      : null;
    return {
      placeId,
      name: r.name ?? "",
      phone: r.formatted_phone_number ?? r.international_phone_number ?? null,
      website: r.website ?? null,
      mainPhotoUrl: r.photos?.[0]?.photo_reference
        ? `https://maps.googleapis.com/maps/api/place/photo?maxwidth=1200&photo_reference=${r.photos[0].photo_reference}&key=${this.apiKey}`
        : null,
      photoRef: r.photos?.[0]?.photo_reference ?? null,
      hours,
      rating: r.rating ?? null,
      reviewCount: r.user_ratings_total ?? null,
      lat: r.geometry?.location?.lat ?? null,
      lng: r.geometry?.location?.lng ?? null,
      address: r.formatted_address ?? null,
    };
  }

  private async withRetry<T>(fn: () => Promise<T>): Promise<T> {
    let lastError: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return await this.withTimeout(fn());
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError;
  }

  private withTimeout<T>(p: Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`Places call timed out after ${this.timeoutMs}ms`)), this.timeoutMs);
      p.then(resolve, reject).finally(() => clearTimeout(t));
    });
  }
}
