// A cold page used to fetch one script per small shared module. The build
// joins shared modules under 10 KB into one chunk the pages already load,
// and leaves a larger shared module in its own chunk.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import viteConfig from "../../vite.config.ts";

const require = createRequire(import.meta.resolve("vite"));
const { rolldown } = require("rolldown") as {
  rolldown: (options: { input: Record<string, string>; cwd: string }) => Promise<{
    generate: (output: Record<string, unknown>) => Promise<{ output: Array<{ type: string; isEntry: boolean; code: string }> }>;
    close: () => Promise<void>;
  }>;
};

function buildOutput(): Record<string, unknown> {
  const output = viteConfig.build?.rollupOptions?.output;
  return output && !Array.isArray(output) ? output : {};
}

function source(marker: string, bytes: number): string {
  const value = JSON.stringify(`${marker}:${"x".repeat(bytes)}`);
  return `const value = ${value};\nconsole.log(value);\n`;
}

describe("shared chunks under 10 KB", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it("joins those modules into one chunk and leaves a larger shared module alone", async () => {
    const root = mkdtempSync(join(tmpdir(), "shared-chunks-"));
    dirs.push(root);
    writeFileSync(join(root, "big-a.js"), source("bigA", 12_000));
    writeFileSync(join(root, "big-b.js"), source("bigB", 12_000));
    writeFileSync(join(root, "big-c.js"), source("bigC", 12_000));
    writeFileSync(join(root, "big-ab.js"), source("bigAB", 12_000));
    writeFileSync(join(root, "ab.js"), source("sharedAB", 400));
    writeFileSync(join(root, "ac.js"), source("sharedAC", 400));
    writeFileSync(join(root, "bc.js"), source("sharedBC", 400));
    writeFileSync(join(root, "page-a.js"), `import "./big-a.js";\nimport "./big-ab.js";\nimport "./ab.js";\nimport "./ac.js";\nconsole.log("page-a");\n`);
    writeFileSync(join(root, "page-b.js"), `import "./big-b.js";\nimport "./big-ab.js";\nimport "./ab.js";\nimport "./bc.js";\nconsole.log("page-b");\n`);
    writeFileSync(join(root, "page-c.js"), `import "./big-c.js";\nimport "./ac.js";\nimport "./bc.js";\nconsole.log("page-c");\n`);

    const bundle = await rolldown({
      input: { a: join(root, "page-a.js"), b: join(root, "page-b.js"), c: join(root, "page-c.js") },
      cwd: root,
    });
    try {
      const result = await bundle.generate({ format: "es", ...buildOutput() });
      const chunks = result.output.filter((item) => item.type === "chunk");
      const smallShared = chunks.filter((item) => !item.isEntry && item.code.length < 10_000);
      const largeShared = chunks.filter((item) => item.code.includes("bigAB:"));
      const pageC = chunks.find((item) => item.code.includes("page-c"));
      expect(smallShared).toHaveLength(1);
      expect(smallShared[0]?.code).toContain("sharedAB:");
      expect(smallShared[0]?.code).toContain("sharedAC:");
      expect(smallShared[0]?.code).toContain("sharedBC:");
      expect(largeShared).toHaveLength(1);
      expect(largeShared[0]?.code.length).toBeGreaterThanOrEqual(10_000);
      expect(largeShared[0]?.code).not.toContain("sharedAC:");
      expect(pageC?.code).not.toContain("bigAB:");
    } finally {
      await bundle.close();
    }
  });
});
