import { describe, it, expect, vi } from "vitest";
import { GooglePlacesProvider, type PlacesClientLike } from "./google.js";

function makeClient(over: Partial<PlacesClientLike> = {}): PlacesClientLike {
  return {
    textSearch: vi.fn(async () => ({
      data: {
        results: [
          {
            place_id: "ChIJ1",
            name: "Kopi Arjuna",
            formatted_phone_number: "+628111",
            rating: 4.4,
            user_ratings_total: 88,
            website: undefined,
            types: ["cafe"],
          },
        ],
      },
    })),
    placeDetails: vi.fn(async () => ({
      data: {
        result: {
          place_id: "ChIJ1",
          name: "Kopi Arjuna",
          formatted_phone_number: "+628111",
          website: "https://kopiarjuna.id",
          rating: 4.4,
          user_ratings_total: 88,
          geometry: { location: { lat: -6.88, lng: 107.61 } },
          formatted_address: "Jl. Dago",
          opening_hours: { weekday_text: ["Monday: 8AM–9PM"] },
          photos: [{ photo_reference: "PREF" }],
        },
      },
    })),
    ...over,
  };
}

describe("GooglePlacesProvider", () => {
  it("search maps textSearch results to PlaceLeads and passes locality+category as query", async () => {
    const client = makeClient();
    const provider = new GooglePlacesProvider(client, "KEY");
    const leads = await provider.search("bandung-dago", "cafe");
    expect(leads[0]).toMatchObject({ placeId: "ChIJ1", name: "Kopi Arjuna", category: "cafe", rating: 4.4, reviewCount: 88 });
    const call = (client.textSearch as any).mock.calls[0][0];
    expect(call.params.query).toContain("cafe");
    expect(call.params.query).toContain("bandung-dago");
    expect(call.params.key).toBe("KEY");
  });

  it("details requests only the cost-controlled fields and maps to PlaceDetails", async () => {
    const client = makeClient();
    const provider = new GooglePlacesProvider(client, "KEY");
    const d = await provider.details("ChIJ1");
    expect(d).toMatchObject({ placeId: "ChIJ1", website: "https://kopiarjuna.id", lat: -6.88, lng: 107.61, address: "Jl. Dago" });
    const call = (client.placeDetails as any).mock.calls[0][0];
    expect(call.params.fields).toEqual(
      expect.arrayContaining(["name", "formatted_phone_number", "website", "rating", "user_ratings_total", "geometry", "formatted_address", "opening_hours", "photos"]),
    );
    expect(call.params.place_id).toBe("ChIJ1");
  });

  it("retries a failing search once then succeeds", async () => {
    const textSearch = vi.fn()
      .mockRejectedValueOnce(new Error("network"))
      .mockResolvedValueOnce({ data: { results: [] } });
    const provider = new GooglePlacesProvider(makeClient({ textSearch }), "KEY");
    await expect(provider.search("bandung-dago")).resolves.toEqual([]);
    expect(textSearch).toHaveBeenCalledTimes(2);
  });

  it("maps the first photo_reference to photoRef", async () => {
    const client = {
      textSearch: async () => ({ data: { results: [] } }),
      placeDetails: async () => ({
        data: { result: { name: "X", photos: [{ photo_reference: "REF-123" }, { photo_reference: "REF-456" }] } },
      }),
    };
    const d = await new GooglePlacesProvider(client as never, "key").details("p1");
    expect(d.photoRef).toBe("REF-123");
  });

  it("returns null photoRef when there are no photos", async () => {
    const client = {
      textSearch: async () => ({ data: { results: [] } }),
      placeDetails: async () => ({ data: { result: { name: "X" } } }),
    };
    const d = await new GooglePlacesProvider(client as never, "key").details("p1");
    expect(d.photoRef).toBeNull();
  });
});
