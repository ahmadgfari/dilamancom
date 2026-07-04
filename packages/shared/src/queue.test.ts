import { describe, it, expect } from "vitest";
import { DISCOVERY_QUEUE, BUILD_QUEUE } from "./queue.js";

describe("queue constants", () => {
  it("exposes the two SP1 queue names", () => {
    expect(DISCOVERY_QUEUE).toBe("discovery");
    expect(BUILD_QUEUE).toBe("build");
  });
});
