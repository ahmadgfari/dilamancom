import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { SiteWriter } from "./agents/deps.js";

export class DiskSiteWriter implements SiteWriter {
  constructor(private readonly sitesDir: string) {}

  async dirFor(slug: string): Promise<string> {
    const dir = resolve(join(this.sitesDir, slug));
    await mkdir(dir, { recursive: true });
    return dir;
  }

  async write(slug: string, html: string): Promise<string> {
    const dir = await this.dirFor(slug);
    await writeFile(join(dir, "index.html"), html, "utf8");
    return dir;
  }
}
