import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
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

  // Guard against a regression where the built output (dist/) is missing
  // fixtures/sample-hero.jpg: tsc (rootDir src, outDir dist) only emits
  // compiled .js/.d.ts and does NOT copy non-.ts assets, so without an
  // explicit copy step dist/fixtures/sample-hero.jpg would be absent and
  // FakeImageSource's `new URL("../fixtures/sample-hero.jpg", import.meta.url)`
  // (which resolves relative to dist/images/fake.js at runtime) would throw
  // ENOENT. `packages/worker/scripts/copy-assets.mjs` runs after `tsc` as
  // part of the package `build` script and copies src/fixtures/*.jpg into
  // dist/fixtures/. This test runs that same copy step directly (rather than
  // shelling out to `pnpm build`, which vitest can't reliably do) and
  // asserts the asset lands where the runtime path resolution expects it.
  it("build's copy-assets step places the fixture where dist runtime resolution expects it", async () => {
    await import("../../scripts/copy-assets.mjs");
    const distSample = fileURLToPath(new URL("../../dist/fixtures/sample-hero.jpg", import.meta.url));
    expect(existsSync(distSample)).toBe(true);
  });

  // Locks the wiring itself: if someone later drops the copy-assets step
  // from the package `build` script, the two tests above would no longer
  // be exercised by a real `pnpm build`, even though they'd still pass in
  // isolation. This catches that specific regression.
  it("package.json build script still runs copy-assets after tsc", async () => {
    const pkg = JSON.parse(
      await (await import("node:fs/promises")).readFile(
        fileURLToPath(new URL("../../package.json", import.meta.url)),
        "utf8",
      ),
    );
    expect(pkg.scripts.build).toContain("copy-assets");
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
