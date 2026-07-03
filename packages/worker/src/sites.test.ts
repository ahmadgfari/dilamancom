import { describe, it, expect } from "vitest";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
});
