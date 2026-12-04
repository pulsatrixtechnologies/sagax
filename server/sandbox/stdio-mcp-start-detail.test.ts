import { describe, expect, it } from "vitest";

import {
  STDIO_START_STDERR_BYTES,
  STDIO_START_STDERR_LINES,
  createStdioStderrCapture,
  formatStdioStartWhy,
  scrubStdioStartText,
  stdioSignalFromExitCode,
  stdioStartFailureParts,
  stdioStartLogFragment,
  stdioStartSecrets,
  stdioStartStatus,
  stdioStderrTail,
} from "./stdio-mcp-start-detail.ts";

const SECRET = "sk-fake-secret-value-123456";
const ESC = String.fromCharCode(27);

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

  it("masks a configured secret that crosses the byte limit", () => {
    const suffix = "demoSuffix";
    const secret = `credential-prefix-${suffix}`;
    const output = "x".repeat(STDIO_START_STDERR_BYTES - suffix.length);
    const { tail } = stdioStartFailureParts({ exitCode: 1, stderr: `${secret}${output}` }, [secret]);

    expect(tail).toBe(`[redacted]${output}`);
  });

  it("masks a configured secret that crosses the line limit", () => {
    const secret = "credential-prefix\ncredential-suffix";
    const lines = Array.from({ length: STDIO_START_STDERR_LINES - 1 }, (_, i) => `error line ${i + 1}`);
    const { tail } = stdioStartFailureParts({ exitCode: 1, stderr: [secret, ...lines].join("\n") }, [secret]);

    expect(tail).toBe(["[redacted]", ...lines].join("\n"));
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

  it("masks a configured value before cutting the first stderr line for the log", () => {
    const secret = "fixture=private-example";
    const prefix = "x".repeat(195);
    expect(stdioStartLogFragment({ exitCode: 127, stderr: prefix + secret }, [secret])).toBe(`exit 127: ${prefix}[reda`);
  });

  it("strips ANSI escapes and C0/C1 controls, keeps the line break", () => {
    const probe =
      `${ESC}[31mred${ESC}[0m\n` +
      `${ESC}]0;evil title${String.fromCharCode(7)}` +
      `bell${String.fromCharCode(7)}back${String.fromCharCode(8)}` +
      `nul${String.fromCharCode(0)}ok\n` +
      `second line`;
    const cleaned = scrubStdioStartText(probe, []);
    expect(cleaned).toContain("red");
    expect(cleaned).toContain("\n");
    expect(cleaned).toContain("second line");
    expect(cleaned).not.toContain(ESC);
    expect(cleaned).not.toContain(String.fromCharCode(7));
    expect(cleaned).not.toContain(String.fromCharCode(8));
    expect(cleaned).not.toContain(String.fromCharCode(0));
    expect(cleaned).not.toContain("evil title");
  });

  it("an exit code above 128 reads as its signal", () => {
    expect(stdioSignalFromExitCode(137)).toBe("SIGKILL");
    expect(stdioStartStatus({ exitCode: 137 })).toBe("signal SIGKILL (exit code 137)");
    expect(stdioStartFailureParts({ exitCode: 137, stderr: "killed" }).status).toBe("signal SIGKILL (exit code 137)");
  });

  it("masks a configured value split across chunks before cutting the tail", () => {
    const capture = createStdioStderrCapture(["some-credential=demoSuffix"], 40);
    capture.write(Buffer.from(`${"x".repeat(35)}some-credential=`));
    capture.write(Buffer.from(`demoSuffix${"z".repeat(25)}`));
    expect(capture.finish()).toBe(`xxxxx[redacted]${"z".repeat(25)}`);
  });

  it("masks overlapping values across chunks, including UTF-8 and short values", () => {
    const capture = createStdioStderrCapture(["private-é", "étude", "42"]);
    const first = Buffer.from("private-é");
    capture.write(first.subarray(0, -1));
    capture.write(first.subarray(-1));
    capture.write(Buffer.from("tude 42"));
    expect(capture.finish()).toBe("[redacted] [redacted]");
  });
});
