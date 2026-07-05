// Copies non-.ts fixture assets into dist/ after tsc, since tsc only emits
// compiled .js/.d.ts and does not copy other files (e.g. the bundled sample
// JPEG used by FakeImageSource). Without this, dist/fixtures/sample-hero.jpg
// is missing at runtime even though it exists under src/fixtures/.
import { mkdir, readdir, copyFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const srcDir = fileURLToPath(new URL("../src/fixtures", import.meta.url));
const distDir = fileURLToPath(new URL("../dist/fixtures", import.meta.url));

await mkdir(distDir, { recursive: true });

const entries = await readdir(srcDir);
const assets = entries.filter((name) => /\.(jpe?g|png|gif|webp)$/i.test(name));

for (const name of assets) {
  await copyFile(path.join(srcDir, name), path.join(distDir, name));
  console.log("copied", path.join("dist/fixtures", name));
}
