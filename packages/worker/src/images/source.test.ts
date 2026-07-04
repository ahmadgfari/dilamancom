import { describe, it, expect, vi } from "vitest";
import { FakeImageSource } from "./fake.js";
import { GooglePlacePhotoSource } from "./google.js";

describe("FakeImageSource", () => {
  it("returns the bundled sample JPEG as a non-empty Buffer", async () => {
    const bytes = await new FakeImageSource().fetch("fake-photo");
    expect(Buffer.isBuffer(bytes)).toBe(true);
    expect(bytes.length).toBeGreaterThan(1000);
    // JPEG SOI marker
    expect(bytes[0]).toBe(0xff);
    expect(bytes[1]).toBe(0xd8);
  });
});

describe("GooglePlacePhotoSource", () => {
  it("requests the photo with photoreference + maxwidth + key and returns a Buffer", async () => {
    const raw = Buffer.from([1, 2, 3, 4]);
    const placePhoto = vi.fn(async () => ({ data: raw }));
    const src = new GooglePlacePhotoSource({ placePhoto } as never, "MAPS_KEY");
    const bytes = await src.fetch("REF-123");
    expect(Buffer.isBuffer(bytes)).toBe(true);
    expect([...bytes]).toEqual([1, 2, 3, 4]);
    expect(placePhoto).toHaveBeenCalledWith({
      params: { photoreference: "REF-123", maxwidth: 1200, key: "MAPS_KEY" },
      responseType: "arraybuffer",
    });
  });
});
