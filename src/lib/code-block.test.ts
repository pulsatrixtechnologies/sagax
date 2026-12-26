import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it, vi } from "vitest";

import { hostTimeout } from "../../server/testing/host-timeout.ts";
import {
  codeFenceChrome,
  countLines,
  decorateCodeLines,
  downloadSnippetFile,
  formatLineCount,
  getCodeFileExtension,
  getLanguageDisplayName,
  getSnippetFileName,
  parseCodeFenceMeta,
  snippetDownloadName,
} from "./code-block";
import { setLocale } from "./i18n";

const FENCE_PARSE_DEADLINE_MS = hostTimeout(8_000);

function fenceParserChildEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const key of ["PATH", "HOME", "USERPROFILE", "TMPDIR", "TEMP", "TMP", "SystemRoot", "PATHEXT", "ComSpec", "LANG", "LC_ALL"]) {
    const value = process.env[key];
    if (value) env[key] = value;
  }
  return env;
}

/** Real parser, other process. The timer lives here, so a stuck range loop cannot block the suite. */
async function parseFenceMetaInChild(metas: readonly string[]): Promise<{ title?: string; lines: number[] }[]> {
  const child = spawn(process.execPath, [
    "--disable-warning=ExperimentalWarning",
    "--import",
    // a URL: `--import` reads a Windows path as the scheme "d:"
    new URL("./code-block-unsafe-range.hooks.mjs", import.meta.url).href,
    fileURLToPath(new URL("./code-block-unsafe-range.probe.ts", import.meta.url)),
  ], {
    cwd: fileURLToPath(new URL("../..", import.meta.url)),
    env: fenceParserChildEnv(),
    stdio: ["pipe", "pipe", "pipe"],
  });
  if (!child.stdin || !child.stdout || !child.stderr) throw new Error("fence parser pipes were not created");
  const stdout: Buffer[] = [];
  const stderr: Buffer[] = [];
  child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
  child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
  child.stdin.on("error", () => {});
  let killed = false;
  const timer = setTimeout(() => {
    killed = true;
    child.kill("SIGKILL");
  }, FENCE_PARSE_DEADLINE_MS);
  child.stdin.end(JSON.stringify(metas));
  const [code, signal] = await new Promise<[number | null, NodeJS.Signals | null]>((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (exitCode, exitSignal) => resolve([exitCode, exitSignal]));
  });
  clearTimeout(timer);
  if (killed) throw new Error("fence parser did not return before the deadline");
  if (code !== 0) {
    const detail = Buffer.concat(stderr).toString().trim();
    throw new Error(detail || `fence parser exited ${code ?? signal}`);
  }
  return JSON.parse(Buffer.concat(stdout).toString()) as { title?: string; lines: number[] }[];
}

describe("getLanguageDisplayName", () => {
  it("maps common programming language identifiers to clean names", () => {
    expect(getLanguageDisplayName("ts")).toBe("TypeScript");
    expect(getLanguageDisplayName("typescript")).toBe("TypeScript");
    expect(getLanguageDisplayName("tsx")).toBe("TypeScript (TSX)");
    expect(getLanguageDisplayName("js")).toBe("JavaScript");
    expect(getLanguageDisplayName("jsx")).toBe("JavaScript (JSX)");
    expect(getLanguageDisplayName("py")).toBe("Python");
    expect(getLanguageDisplayName("python")).toBe("Python");
    expect(getLanguageDisplayName("sh")).toBe("Bash");
    expect(getLanguageDisplayName("bash")).toBe("Bash");
    expect(getLanguageDisplayName("zsh")).toBe("Bash");
    expect(getLanguageDisplayName("json")).toBe("JSON");
    expect(getLanguageDisplayName("rs")).toBe("Rust");
    expect(getLanguageDisplayName("rust")).toBe("Rust");
    expect(getLanguageDisplayName("go")).toBe("Go");
    expect(getLanguageDisplayName("sql")).toBe("SQL");
    expect(getLanguageDisplayName("dockerfile")).toBe("Dockerfile");
  });

  it("normalizes case and leading/trailing whitespace", () => {
    expect(getLanguageDisplayName("  PYTHON  ")).toBe("Python");
    expect(getLanguageDisplayName("TS")).toBe("TypeScript");
    expect(getLanguageDisplayName("  c++ ")).toBe("C++");
  });

  it("returns 'Code' when language is omitted or empty", () => {
    expect(getLanguageDisplayName("")).toBe("Code");
    expect(getLanguageDisplayName("   ")).toBe("Code");
    expect(getLanguageDisplayName(null)).toBe("Code");
    expect(getLanguageDisplayName(undefined)).toBe("Code");
  });

  it("gracefully capitalizes unrecognized language identifiers", () => {
    expect(getLanguageDisplayName("zig")).toBe("Zig");
    expect(getLanguageDisplayName("elixir")).toBe("Elixir");
    expect(getLanguageDisplayName("solidity")).toBe("Solidity");
  });
});

describe("countLines", () => {
  it("returns 0 for empty or omitted input", () => {
    expect(countLines("")).toBe(0);
    expect(countLines(null)).toBe(0);
    expect(countLines(undefined)).toBe(0);
  });

  it("counts single line snippets accurately", () => {
    expect(countLines("const x = 10;")).toBe(1);
    expect(countLines(" ")).toBe(1);
  });

  it("keeps deliberate trailing blank lines after Markdown's newline is removed", () => {
    expect(countLines("const x = 10;\n")).toBe(2);
    expect(countLines("const x = 10;\r\n")).toBe(2);
    expect(countLines("\n")).toBe(2);
    expect(countLines("\n\n")).toBe(3);
  });

  it("counts multi-line snippets accurately", () => {
    expect(countLines("line 1\nline 2")).toBe(2);
    expect(countLines("line 1\nline 2\n")).toBe(3);
    expect(countLines("line 1\nline 2\nline 3\n")).toBe(4);
  });

  it("supports Windows CRLF newlines", () => {
    expect(countLines("line 1\r\nline 2\r\nline 3")).toBe(3);
    expect(countLines("line 1\r\nline 2\r\nline 3\r\n")).toBe(4);
    expect(countLines("line 1\rline 2\rline 3")).toBe(3);
  });
});

describe("formatLineCount", () => {
  it("formats singular line count correctly", () => {
    expect(formatLineCount(1)).toBe("1 line");
  });

  it("formats plural line counts correctly", () => {
    expect(formatLineCount(0)).toBe("0 lines");
    expect(formatLineCount(2)).toBe("2 lines");
    expect(formatLineCount(42)).toBe("42 lines");
  });

  it("says the line count in Quebec French, with the French plural rule (#3262)", () => {
    setLocale("fr");
    try {
      expect(formatLineCount(1)).toBe("1 ligne");
      expect(formatLineCount(15)).toBe("15 lignes");
      expect(formatLineCount(0)).toBe("0 ligne");
    } finally {
      setLocale("en");
    }
  });
});

describe("getCodeFileExtension", () => {
  it("maps common language identifiers to their standard file extensions", () => {
    expect(getCodeFileExtension("ts")).toBe("ts");
    expect(getCodeFileExtension("typescript")).toBe("ts");
    expect(getCodeFileExtension("tsx")).toBe("tsx");
    expect(getCodeFileExtension("js")).toBe("js");
    expect(getCodeFileExtension("jsx")).toBe("jsx");
    expect(getCodeFileExtension("py")).toBe("py");
    expect(getCodeFileExtension("python")).toBe("py");
    expect(getCodeFileExtension("sh")).toBe("sh");
    expect(getCodeFileExtension("bash")).toBe("sh");
    expect(getCodeFileExtension("zsh")).toBe("zsh");
    expect(getCodeFileExtension("json")).toBe("json");
    expect(getCodeFileExtension("sql")).toBe("sql");
    expect(getCodeFileExtension("rs")).toBe("rs");
    expect(getCodeFileExtension("rust")).toBe("rs");
    expect(getCodeFileExtension("go")).toBe("go");
    expect(getCodeFileExtension("html")).toBe("html");
    expect(getCodeFileExtension("css")).toBe("css");
    expect(getCodeFileExtension("md")).toBe("md");
    expect(getCodeFileExtension("markdown")).toBe("md");
    expect(getCodeFileExtension("yaml")).toBe("yaml");
    expect(getCodeFileExtension("yml")).toBe("yaml");
    expect(getCodeFileExtension("dockerfile")).toBe("dockerfile");
  });

  it("normalizes case and surrounding whitespace", () => {
    expect(getCodeFileExtension("  PYTHON  ")).toBe("py");
    expect(getCodeFileExtension("TS")).toBe("ts");
    expect(getCodeFileExtension(" JSON ")).toBe("json");
  });

  it("falls back to 'txt' for omitted, empty, or unknown long identifiers", () => {
    expect(getCodeFileExtension("")).toBe("txt");
    expect(getCodeFileExtension("   ")).toBe("txt");
    expect(getCodeFileExtension(null)).toBe("txt");
    expect(getCodeFileExtension(undefined)).toBe("txt");
    expect(getCodeFileExtension("averylongunknownlanguageidentifier")).toBe("txt");
    expect(getCodeFileExtension("../../file")).toBe("txt");
  });

  it("uses valid short alphanumeric identifiers directly as extension", () => {
    expect(getCodeFileExtension("zig")).toBe("zig");
    expect(getCodeFileExtension("lua")).toBe("lua");
    expect(getCodeFileExtension("r")).toBe("r");
  });
});

describe("downloadSnippetFile", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it.each([false, true])("cleans up a text download even when clicking fails (%s)", async (fails) => {
    vi.useFakeTimers();
    const click = vi.fn(() => { if (fails) throw new Error("Download blocked"); });
    const link = { href: "", download: "", click, remove: vi.fn() };
    const appendChild = vi.fn();
    vi.stubGlobal("document", { createElement: vi.fn(() => link), body: { appendChild } });
    const create = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:snippet");
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const code = 'print("hello ✓")\n';
    if (fails) expect(() => downloadSnippetFile("snippet.py", code)).toThrow("Download blocked");
    else downloadSnippetFile("snippet.py", code);
    expect(link.download).toBe("snippet.py");
    expect(link.href).toBe("blob:snippet");
    expect(appendChild).toHaveBeenCalledWith(link);
    expect(click).toHaveBeenCalledOnce();
    expect(link.remove).toHaveBeenCalledOnce();
    const blob = create.mock.calls[0][0] as Blob;
    expect(await blob.text()).toBe(code);
    expect(blob.type).toBe("text/plain;charset=utf-8");
    expect(revoke).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(revoke).toHaveBeenCalledWith("blob:snippet");
  });
});

describe("getSnippetFileName", () => {
  it("generates correct default filenames based on language", () => {
    expect(getSnippetFileName("python")).toBe("snippet.py");
    expect(getSnippetFileName("ts")).toBe("snippet.ts");
    expect(getSnippetFileName("json")).toBe("snippet.json");
    expect(getSnippetFileName("sql")).toBe("snippet.sql");
    expect(getSnippetFileName("")).toBe("snippet.txt");
    expect(getSnippetFileName(null)).toBe("snippet.txt");
  });

  it("preserves standalone filenames like dockerfile and makefile", () => {
    expect(getSnippetFileName("dockerfile")).toBe("dockerfile");
    expect(getSnippetFileName("makefile")).toBe("makefile");
  });
});

describe("parseCodeFenceMeta", () => {
  it("reads a quoted file name and an inclusive line range", () => {
    expect(parseCodeFenceMeta('title="refresh-tickets.ts" {9-12}')).toEqual({
      title: "refresh-tickets.ts",
      lines: [9, 10, 11, 12],
    });
  });

  it("reads a bare title, a single line, and a list of ranges", () => {
    expect(parseCodeFenceMeta("title=notes.py {1,3-4}")).toEqual({
      title: "notes.py",
      lines: [1, 3, 4],
    });
    expect(parseCodeFenceMeta("{12-9}")).toEqual({ lines: [9, 10, 11, 12] });
  });

  it("does not treat a title that looks like a range as highlighted lines", () => {
    expect(parseCodeFenceMeta('title="{9-12}"')).toEqual({ title: "{9-12}", lines: [] });
  });

  it("ignores an empty info string and a huge range", () => {
    expect(parseCodeFenceMeta("")).toEqual({ lines: [] });
    expect(parseCodeFenceMeta(null)).toEqual({ lines: [] });
    expect(parseCodeFenceMeta("{1-5000}")).toEqual({ lines: [] });
  });

  it("rejects a line number that is not a safe integer", async () => {
    // Reason: at 2^53, n += 1 stays put, and a two-line gap still fits under
    // the span cap, so the range loop never finishes. Both ends and a lone
    // number have to be safe integers. The span cap is unchanged.
    // The real parser runs in a child process. This parent kills that process
    // when the deadline passes, so the loop cannot block the suite timeout.
    const stalled = "9007199254740992";
    const [both, upper, lower, lone, huge, safe] = await parseFenceMetaInChild([
      `{${stalled}-${stalled}} {2-4}`,
      `{${stalled}-9007199254740994}`,
      `{1-${stalled}}`,
      `{${stalled}}`,
      `{${"9".repeat(40)}}`,
      "{9007199254740989-9007199254740991}",
    ]);
    expect(both).toEqual({ lines: [2, 3, 4] });
    expect(upper).toEqual({ lines: [] });
    expect(lower).toEqual({ lines: [] });
    expect(lone).toEqual({ lines: [] });
    expect(huge).toEqual({ lines: [] });
    expect(safe).toEqual({
      lines: [9007199254740989, 9007199254740990, 9007199254740991],
    });
  });
});

describe("snippetDownloadName", () => {
  it("uses the file name from the fence and drops a directory", () => {
    expect(snippetDownloadName("refresh-tickets.ts", "ts")).toBe("refresh-tickets.ts");
    expect(snippetDownloadName("src/app/refresh-tickets.ts", "ts")).toBe("refresh-tickets.ts");
  });

  it("falls back to the language snippet when the title is not a file name", () => {
    expect(snippetDownloadName(undefined, "py")).toBe("snippet.py");
    expect(snippetDownloadName("..", "ts")).toBe("snippet.ts");
    expect(snippetDownloadName("a:b", "ts")).toBe("snippet.ts");
  });
});

describe("decorateCodeLines", () => {
  it("numbers Shiki rows and marks the named lines", () => {
    const html = '<pre><code><span class="line">a</span><span class="line">b</span></code></pre>';
    const decorated = decorateCodeLines(html, [2]);
    expect(decorated).toContain('data-line="1"');
    expect(decorated).toContain('class="line hl"');
    expect(decorated).toContain('<span class="code-gutter" aria-hidden="true">2</span>b');
    expect(decorated).not.toContain('class="line hl" data-line="1"');
  });

  it("leaves highlight html without line rows unchanged", () => {
    expect(decorateCodeLines("<pre>dual palette</pre>", [1])).toBe("<pre>dual palette</pre>");
  });
});

describe("codeFenceChrome", () => {
  it("reads the data attributes the fence plugin writes", () => {
    expect(codeFenceChrome({ "data-code-title": "app.ts", "data-code-highlight": "2,4" })).toEqual({
      title: "app.ts",
      highlightedLines: [2, 4],
    });
    expect(codeFenceChrome(undefined)).toEqual({ highlightedLines: [] });
  });
});
