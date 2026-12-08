import { describe, expect, it } from "vitest";
import { createServer } from "node:net";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { GENERIC_FILE_MIME, assertContentMatches, checkUploadedFile, clamdScanFile, sniff, sniffModeFromEnv } from "./upload-content-check.ts";

const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const zip = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0]);
const elf = Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1]);
const pe = Buffer.from("MZ\x90\x00", "latin1");
const rar = Buffer.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00]);
const bzip2 = Buffer.from("BZh91AY&SY", "latin1");
const xz = Buffer.from([0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00]);

describe("upload content check", () => {
  it("sniffs common kinds", () => {
    expect(sniff(png)).toBe("png");
    expect(sniff(zip)).toBe("zip");
    expect(sniff(elf)).toBe("elf");
    expect(sniff(pe)).toBe("pe");
    expect(sniff(Buffer.from("%PDF-1.7"))).toBe("pdf");
    expect(sniff(Buffer.from("hello, world\n"))).toBe("text");
  });

  it("names the archives a bot may hand over, and proves each one by its bytes", () => {
    expect(sniff(rar)).toBe("rar");
    expect(sniff(bzip2)).toBe("bzip2");
    expect(sniff(xz)).toBe("xz");
    expect(assertContentMatches("application/vnd.rar", rar, "enforce")).toBe("rar");
    expect(assertContentMatches("application/x-bzip2", bzip2, "enforce")).toBe("bzip2");
    expect(assertContentMatches("application/x-xz", xz, "enforce")).toBe("xz");
    // "unknown" in the allow-list would store any binary as .rar, .bz2 or .xz.
    expect(() => assertContentMatches("application/vnd.rar", Buffer.from([0x00, 0x01, 0x02]), "enforce")).toThrow(/does not match/);
    expect(() => assertContentMatches("application/x-xz", zip, "enforce")).toThrow(/does not match/);
    // A person's upload of the same bytes declares no type at all: the inert .bin
    // download accepts every kind the sniffer names, these three included, or a
    // real .rar would answer 415 once the sniffer knew what it was.
    expect(assertContentMatches(GENERIC_FILE_MIME, rar, "enforce")).toBe("rar");
    expect(assertContentMatches(GENERIC_FILE_MIME, bzip2, "enforce")).toBe("bzip2");
    expect(assertContentMatches(GENERIC_FILE_MIME, xz, "enforce")).toBe("xz");
  });

  it("keeps a text file that merely starts like an archive a text file", () => {
    for (const text of ["Rar! is what the pirate said.\n", "BZh, the code on the ticket\n", "BZh9 then plain words\n"]) {
      const head = Buffer.from(text);
      expect(sniff(head)).toBe("text");
      expect(assertContentMatches("text/plain", head, "enforce")).toBe("text");
      expect(assertContentMatches("text/markdown", head, "enforce")).toBe("text");
    }
    // An empty bzip2 stream is still one: its end-of-stream magic follows the header.
    expect(sniff(Buffer.from([0x42, 0x5a, 0x68, 0x39, 0x17, 0x72, 0x45, 0x38, 0x50, 0x90, 0, 0, 0, 0]))).toBe("bzip2");
  });

  it("recognizes the event log header when file checks are enforced", () => {
    const mime = "application/x-ms-evtx";
    expect(assertContentMatches(mime, Buffer.from("ElfFile\0"), "enforce")).toBe("evtx");
    expect(() => assertContentMatches(mime, Buffer.from("ElfFileX"), "enforce")).toThrow(/does not match/);
  });

  it("accepts matching content", () => {
    expect(assertContentMatches("image/png", png, "enforce")).toBe("png");
    expect(assertContentMatches("application/zip", zip, "enforce")).toBe("zip");
    expect(assertContentMatches("application/vnd.openxmlformats-officedocument.wordprocessingml.document", zip, "enforce")).toBe("zip");
    expect(assertContentMatches("text/markdown", Buffer.from("# hi"), "enforce")).toBe("text");
    expect(assertContentMatches("text/x-conf", Buffer.from("server {\n}\n"), "enforce")).toBe("text");
    expect(() => assertContentMatches("text/x-conf", png, "enforce")).toThrow(/does not match/);
  });

  it("accepts a text administration script, including a shebang, and still refuses an executable that claims that type (#6638)", () => {
    expect(assertContentMatches("text/x-powershell", Buffer.from("Write-Output 'ok'\n"), "enforce")).toBe("text");
    expect(assertContentMatches("text/x-shellscript", Buffer.from("#!/bin/sh\necho ok\n"), "enforce")).toBe("shebang");
    expect(assertContentMatches("text/x-python", Buffer.from("print('ok')\n"), "enforce")).toBe("text");
    expect(() => assertContentMatches("text/x-powershell", pe, "enforce")).toThrow(/executable content \(pe\)/);
    expect(() => assertContentMatches("text/x-python", elf, "enforce")).toThrow(/executable content \(elf\)/);
    expect(() => assertContentMatches("text/x-bat", png, "enforce")).toThrow(/does not match/);
  });

  it("takes any other content as an inert download, but still refuses an executable (port of OpenMausBot #5800)", () => {
    expect(assertContentMatches("application/octet-stream", Buffer.from("<b>x</b>"), "enforce")).toBe("text");
    expect(assertContentMatches("application/octet-stream", Buffer.from([0x00, 0x01, 0x02]), "enforce")).toBe("unknown");
    expect(() => assertContentMatches("application/octet-stream", elf, "enforce")).toThrow(/executable/);
    expect(() => assertContentMatches("application/octet-stream", pe, "enforce")).toThrow(/executable/);
  });

  it("refuses an executable kept as an inert download in every mode, never only logged (#4963)", () => {
    // #4954 dropped the type list that refused binaries outright: the content
    // check is now the only thing between an executable and the chat, so the
    // default "warn" and the test runner's "off" refuse it too.
    for (const mode of ["warn", "off"] as const) {
      expect(() => assertContentMatches(GENERIC_FILE_MIME, pe, mode)).toThrow(/executable content \(pe\)/);
      expect(() => assertContentMatches(GENERIC_FILE_MIME, elf, mode)).toThrow(/executable content \(elf\)/);
      expect(assertContentMatches(GENERIC_FILE_MIME, Buffer.from("plain words"), mode)).toBe("text");
    }
    // a known type keeps its modes: a mismatch is only logged under "warn"
    expect(assertContentMatches("application/zip", Buffer.from("plain words"), "warn")).toBe("text");
  });

  it("refuses executables disguised as archives, images or text", () => {
    expect(() => assertContentMatches("application/zip", elf, "enforce")).toThrow(/executable/);
    expect(() => assertContentMatches("application/x-7z-compressed", pe, "enforce")).toThrow(/executable/);
    expect(() => assertContentMatches("image/png", Buffer.from([0xcf, 0xfa, 0xed, 0xfe]), "enforce")).toThrow(/executable/);
  });

  it("refuses mismatches", () => {
    expect(() => assertContentMatches("image/png", zip, "enforce")).toThrow(/does not match/);
    expect(() => assertContentMatches("application/pdf", Buffer.from("plain"), "enforce")).toThrow(/does not match/);
  });

  it("defaults to warn outside tests; warn and off never throw", () => {
    expect(assertContentMatches("application/zip", elf, "warn")).toBe("elf");
    expect(assertContentMatches("application/zip", elf, "off")).toBe("elf");
    expect(sniffModeFromEnv({})).toBe("warn");
    expect(sniffModeFromEnv({ VITEST: "true" })).toBe("off");
    expect(sniffModeFromEnv({ SAGAX_UPLOAD_SNIFF: "enforce" })).toBe("enforce");
  });

  it("scans through clamd INSTREAM", async () => {
    const dir = mkdtempSync(join(tmpdir(), "clamd-"));
    // Windows listens on a named pipe, not a socket file
    const pipe = (name: string) => process.platform === "win32" ? `\\\\.\\pipe\\${basename(dir)}-${name}` : join(dir, name);
    const sock = pipe("clamd.sock");
    const server = createServer((conn) => {
      let data = Buffer.alloc(0);
      conn.on("data", (d: Buffer) => {
        data = Buffer.concat([data, d]);
        if (data.subarray(-4).equals(Buffer.alloc(4))) {
          conn.end(data.includes(Buffer.from("EICAR")) ? "stream: Eicar-Test-Signature FOUND\0" : "stream: OK\0");
        }
      });
    });
    await new Promise<void>((r) => server.listen(sock, r));
    try {
      const clean = join(dir, "a.zip"); writeFileSync(clean, Buffer.concat([zip, Buffer.from("clean")]));
      const bad = join(dir, "b.zip"); writeFileSync(bad, Buffer.concat([zip, Buffer.from("EICAR")]));
      const config = { socket: sock, required: true, timeoutMs: 5000 };
      expect(await clamdScanFile(clean, config)).toEqual({ status: "clean" });
      expect(await clamdScanFile(bad, config)).toEqual({ status: "infected", signature: "Eicar-Test-Signature" });
      const env = { SAGAX_CLAMD_SOCKET: sock, SAGAX_UPLOAD_SNIFF: "enforce" };
      await expect(checkUploadedFile(clean, "application/zip", env)).resolves.toBeUndefined();
      await expect(checkUploadedFile(bad, "application/zip", env)).rejects.toThrow(/antivirus/);
      await expect(checkUploadedFile(clean, "application/zip", { SAGAX_CLAMD_SOCKET: pipe("none"), SAGAX_CLAMD_REQUIRED: "1" })).rejects.toThrow(/unavailable/);
    } finally { server.close(); }
  });

  it("pauses the file source on socket backpressure and resumes to a clean reply", async () => {
    const dir = mkdtempSync(join(tmpdir(), "clamd-pressure-"));
    const socket = process.platform === "win32" ? `\\\\.\\pipe\\${basename(dir)}-clamd` : join(dir, "clamd.sock");
    const file = join(dir, "large.zip");
    writeFileSync(file, Buffer.alloc(8 * 1024 * 1024, 0x61));
    const server = createServer((conn) => {
      conn.pause();
      setTimeout(() => conn.resume(), 75);
      let tail = Buffer.alloc(0);
      conn.on("data", (data: Buffer) => {
        tail = Buffer.concat([tail, data]).subarray(-4);
        if (tail.equals(Buffer.alloc(4))) conn.end("stream: OK\0");
      });
    });
    await new Promise<void>((resolve) => server.listen(socket, resolve));
    let backpressure = 0;
    try {
      await expect(clamdScanFile(file, { socket, required: true, timeoutMs: 5_000 }, {
        onBackpressure: () => { backpressure += 1; },
      })).resolves.toEqual({ status: "clean" });
      expect(backpressure).toBeGreaterThan(0);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("times out a stalled scan and closes its file source", async () => {
    const dir = mkdtempSync(join(tmpdir(), "clamd-timeout-"));
    const socket = process.platform === "win32" ? `\\\\.\\pipe\\${basename(dir)}-clamd` : join(dir, "clamd.sock");
    const file = join(dir, "large.zip");
    writeFileSync(file, Buffer.alloc(8 * 1024 * 1024, 0x61));
    let stalled: import("node:net").Socket | undefined;
    const server = createServer((conn) => {
      stalled = conn;
      conn.pause();
    });
    await new Promise<void>((resolve) => server.listen(socket, resolve));
    let sourceClosed!: () => void;
    const closed = new Promise<void>((resolve) => { sourceClosed = resolve; });
    try {
      await expect(clamdScanFile(file, { socket, required: true, timeoutMs: 25 }, {
        onSourceClose: sourceClosed,
      })).resolves.toEqual({ status: "error", message: "clamd timeout" });
      await expect(Promise.race([
        closed.then(() => true),
        new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 1_000)),
      ])).resolves.toBe(true);
    } finally {
      stalled?.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
