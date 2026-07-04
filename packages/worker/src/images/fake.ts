import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { ImageSource } from "./types.js";

const SAMPLE = fileURLToPath(new URL("../fixtures/sample-hero.jpg", import.meta.url));

// Serves the bundled sample JPEG for any photoRef. Zero network, zero key.
export class FakeImageSource implements ImageSource {
  async fetch(_photoRef: string): Promise<Buffer> {
    return readFile(SAMPLE);
  }
}
