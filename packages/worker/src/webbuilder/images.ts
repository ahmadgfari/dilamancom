import { mkdir, stat } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";

const WIDTHS = [400, 800, 1200] as const;

export async function writeHeroImages(
  bytes: Buffer,
  imagesDir: string,
): Promise<{ imageCount: number; totalImageKb: number; served400Bytes: number }> {
  await mkdir(imagesDir, { recursive: true });
  let totalBytes = 0;
  let served400Bytes = 0;
  for (const w of WIDTHS) {
    const file = join(imagesDir, `hero-${w}.webp`);
    await sharp(bytes).resize({ width: w, withoutEnlargement: true }).webp({ quality: 72 }).toFile(file);
    const size = (await stat(file)).size;
    totalBytes += size;
    if (w === 400) served400Bytes = size;
  }
  return { imageCount: WIDTHS.length, totalImageKb: Math.round(totalBytes / 1024), served400Bytes };
}

const SRCSET = WIDTHS.map((w) => `images/hero-${w}.webp ${w}w`).join(", ");

export function rewriteHeroSrcset(html: string): string {
  return html.replace(/<picture\b[\s\S]*?<\/picture>/i, (block) => {
    let out = block.replace(/(<source\b[^>]*?\bsrcset=")[^"]*(")/i, `$1${SRCSET}$2`);
    // If there was no <source>, inject one before the <img>.
    if (!/<source\b/i.test(out)) {
      out = out.replace(/<img\b/i, `<source srcset="${SRCSET}" type="image/webp"><img`);
    }
    out = out.replace(/(<img\b[^>]*?\bsrc=")[^"]*(")/i, `$1images/hero-800.webp$2`);
    return out;
  });
}

export function stripHeroPicture(html: string): string {
  return html.replace(/<picture\b[\s\S]*?<\/picture>/i, "");
}
