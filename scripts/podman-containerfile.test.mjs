import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (relative) => readFileSync(resolve(root, relative), "utf8");

describe("Podman image build", () => {
  it("copies the prepare hook before pnpm install, as the Docker build does", () => {
    const containerfile = read("deploy/podman/Containerfile");
    const install = containerfile.indexOf("RUN pnpm install");
    const hook = containerfile.indexOf("COPY scripts/install-git-hooks.mjs");
    expect(install).toBeGreaterThan(-1);
    expect(hook).toBeGreaterThan(-1);
    expect(hook).toBeLessThan(install);
  });
});