import { describe, it, expect } from "vitest";
import { mkdtemp, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DiskSiteWriter } from "./sites.js";

describe("DiskSiteWriter", () => {
  it("writes index.html under slug dir and returns the dir path", async () => {
    const dir = await mkdtemp(join(tmpdir(), "sites-"));
    const writer = new DiskSiteWriter(dir);
    const path = await writer.write("warung-nasi-bu-imas", "<html>x</html>");
    expect(path).toBe(join(dir, "warung-nasi-bu-imas"));
    const content = await readFile(join(path, "index.html"), "utf8");
    expect(content).toBe("<html>x</html>");
  });

  it("dirFor creates and returns the site directory", async () => {
    const dir = await mkdtemp(join(tmpdir(), "dilaman-sites-"));
    const w = new DiskSiteWriter(dir);
    const out = await w.dirFor("acme");
    expect(out).toBe(resolve(join(dir, "acme")));
    expect((await stat(out)).isDirectory()).toBe(true);
  });
});
