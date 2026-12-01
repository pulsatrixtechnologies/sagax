import { describe, expect, it } from "vitest";

import {
  formatStdioStartWhy,
  scrubStdioStartText,
  stdioStartLogFragment,
  stdioStartSecrets,
  stdioStderrTail,
} from "./stdio-mcp-start-detail.ts";

const SECRET = "sk-fake-secret-value-123456";

describe("stdio-mcp-start-detail", () => {
  it("formats exit code and a scrubbed stderr tail", () => {
    const why = formatStdioStartWhy(
      { exitCode: 127, stderr: `missing package\ntoken ${SECRET}\ncommand not found: demo-bin\n` },
      [SECRET],
    );
    expect(why).toContain("exit code 127");
    expect(why).toContain("command not found: demo-bin");
    expect(why).toContain("[redacted]");
    expect(why).not.toContain(SECRET);
  });

  it("keeps at most 20 lines and 4 KB of stderr", () => {
    const lines = Array.from({ length: 40 }, (_, i) => `trace line ${i + 1}`);
    const tail = stdioStderrTail(lines.join("\n"));
    expect(tail.split("\n")).toHaveLength(20);
    expect(tail).toContain("trace line 40");
    expect(tail).not.toContain("trace line 1");
    const huge = "x".repeat(8 * 1024);
    expect(Buffer.byteLength(stdioStderrTail(huge), "utf8")).toBeLessThanOrEqual(4 * 1024);
  });

  it("builds secrets from env values and long args", () => {
    expect(stdioStartSecrets({ argv: ["npx", "-y", "pkg", SECRET], env: { TOKEN: SECRET, SHORT: "ab" } })).toEqual(
      expect.arrayContaining([SECRET]),
    );
  });

  it("log fragment is one short line with exit and first stderr", () => {
    expect(stdioStartLogFragment({ exitCode: 127, stderr: `boom ${SECRET}\nmore` }, [SECRET])).toBe(
      "exit 127: boom [redacted]",
    );
    expect(scrubStdioStartText(`hold ${SECRET}`, [SECRET])).not.toContain(SECRET);
  });
});
