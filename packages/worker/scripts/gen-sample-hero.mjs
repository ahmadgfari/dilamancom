// One-time generator for the committed test fixture. Run: node packages/worker/scripts/gen-sample-hero.mjs
import sharp from "sharp";
import { fileURLToPath } from "node:url";

const W = 1200, H = 800, C = 3;
const bands = [
  [140, 59, 27],   // warm brown  (top third)
  [253, 248, 240], // cream       (middle third)
  [232, 168, 76],  // amber        (bottom third)
];
const buf = Buffer.alloc(W * H * C);
for (let y = 0; y < H; y++) {
  const [r, g, b] = bands[Math.min(2, Math.floor((y / H) * 3))];
  for (let x = 0; x < W; x++) {
    const i = (y * W + x) * C;
    buf[i] = r; buf[i + 1] = g; buf[i + 2] = b;
  }
}
const out = fileURLToPath(new URL("../src/fixtures/sample-hero.jpg", import.meta.url));
await sharp(buf, { raw: { width: W, height: H, channels: C } }).jpeg({ quality: 82 }).toFile(out);
console.log("wrote", out);
