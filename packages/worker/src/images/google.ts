import type { ImageSource } from "./types.js";

export interface PhotoClientLike {
  placePhoto(req: {
    params: { photoreference: string; maxwidth: number; key: string };
    responseType: "arraybuffer";
  }): Promise<{ data: ArrayBuffer | Buffer }>;
}

// Official Google Place Photo endpoint (in-ToS). Billable Place Photo SKU (free tier).
export class GooglePlacePhotoSource implements ImageSource {
  private readonly maxwidth: number;

  constructor(
    private readonly client: PhotoClientLike,
    private readonly apiKey: string,
    opts: { maxwidth?: number } = {},
  ) {
    this.maxwidth = opts.maxwidth ?? 1200;
  }

  async fetch(photoRef: string): Promise<Buffer> {
    const res = await this.client.placePhoto({
      params: { photoreference: photoRef, maxwidth: this.maxwidth, key: this.apiKey },
      responseType: "arraybuffer",
    });
    return Buffer.isBuffer(res.data) ? res.data : Buffer.from(res.data);
  }
}
