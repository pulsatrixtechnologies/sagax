// bot-attachment.ts: what a bot may hand to the chat, from where, and as what.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertContentMatches } from "../attachments/upload-content-check.ts";

// attachments.ts reads DATA_DIR at import time.
const DATA_ROOT = mkdtempSync(join(tmpdir(), "omb-bot-attachment-"));
process.env.SAGAX_DATA_DIR = join(DATA_ROOT, "data");
const { attachAnyReadable, attachForTurn, deliveredCopy, grantsAnyReadableFile, guestWorkspaceToHost, saveBotAttachment } = await import("./bot-attachment.ts");
const { ATTACHMENTS_DIR, FILE_MAX_BYTES } = await import("../attachments/attachments.ts");

const WORK = join(DATA_ROOT, "work");
const VM_HOME = join(DATA_ROOT, "vm-home");
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("rest-of-png")]);

beforeAll(() => {
  mkdirSync(WORK, { recursive: true });
  mkdirSync(join(VM_HOME, "reports"), { recursive: true });
});
afterAll(() => rmSync(DATA_ROOT, { recursive: true, force: true }));

describe("guestWorkspaceToHost", () => {
  const guest = "/home/cua/workspace";
  const host = join("C:", "vm-home");

  it("maps a guest path and a file:// URL onto the bind-mounted host directory", () => {
    expect(guestWorkspaceToHost("/home/cua/workspace/reports/q3.pdf", guest, host)).toBe(join(host, "reports", "q3.pdf"));
    expect(guestWorkspaceToHost("file:///home/cua/workspace/a%20b.mp3", guest, host)).toBe(join(host, "a b.mp3"));
  });

  it("refuses anything that is not a file inside the guest workspace", () => {
    for (const bad of [
      "/home/cua/workspace",
      "/home/cua/workspace/",
      "/home/cua/workspace/../.ssh/id_rsa",
      "/home/cua/workspace/a/../../other",
      "/home/cua/other/file.pdf",
      "/etc/passwd",
      "relative/file.pdf",
      "file:///etc/passwd",
      "",
    ]) {
      expect(guestWorkspaceToHost(bad, guest, host), bad).toBeNull();
    }
  });
});

describe("saveBotAttachment", () => {
  const cases: Array<[string, string, "image" | "file", string]> = [
    ["chart.png", "png", "image", "image/png"],
    ["photo.jpeg", "jpeg", "image", "image/jpeg"],
    ["anim.gif", "gif", "image", "image/gif"],
    ["report.pdf", "pdf", "file", "application/pdf"],
    ["clip.mp4", "mp4", "file", "video/mp4"],
    ["song.mp3", "mp3", "file", "audio/mpeg"],
    ["deck.pptx", "pptx", "file", "application/vnd.openxmlformats-officedocument.presentationml.presentation"],
    ["book.xlsx", "xlsx", "file", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
    ["table.csv", "csv", "file", "text/csv"],
  ];

  it.each(cases)("attaches %s as a %s", async (name, _label, kind, mime) => {
    const bytes = kind === "image" ? PNG : Buffer.from(`bytes of ${name}`);
    writeFileSync(join(WORK, name), bytes);
    const saved = await saveBotAttachment({ path: name, roots: [WORK] });
    expect(saved.attachment.kind).toBe(kind);
    expect(saved.attachment.mime).toBe(mime);
    expect(saved.bytes).toBe(bytes.byteLength);
    // A private copy in the attachment store, not the bot's own file.
    expect(saved.attachment.path.startsWith(ATTACHMENTS_DIR)).toBe(true);
    expect(readFileSync(saved.attachment.path)).toEqual(bytes);
    if (saved.attachment.kind === "file") expect(saved.attachment.name.toLowerCase()).toBe(name.toLowerCase());
  });

  it("reads a file from the VM guest workspace through its host mount", async () => {
    writeFileSync(join(VM_HOME, "reports", "nekoneko.pdf"), "%PDF-1.4 fake");
    const saved = await saveBotAttachment({
      path: "/home/cua/workspace/reports/nekoneko.pdf",
      name: "決算書.pdf",
      roots: [WORK],
      guest: { root: "/home/cua/workspace", host: VM_HOME },
    });
    expect(saved.attachment).toMatchObject({ kind: "file", mime: "application/pdf", name: "決算書.pdf" });
    expect(readFileSync(saved.attachment.path, "utf8")).toBe("%PDF-1.4 fake");
  });

  it("does not let a guest path or a name reach outside its folder", async () => {
    writeFileSync(join(DATA_ROOT, "secret.pdf"), "secret");
    const guest = { root: "/home/cua/workspace", host: VM_HOME };
    await expect(saveBotAttachment({ path: "/home/cua/workspace/../../secret.pdf", roots: [WORK], guest })).rejects.toMatchObject({ status: 404 });
    await expect(saveBotAttachment({ path: join(DATA_ROOT, "secret.pdf"), roots: [WORK] })).rejects.toMatchObject({ status: 403 });
    // A path in the display name is reduced to its last segment.
    writeFileSync(join(WORK, "plain.txt"), "hello");
    const saved = await saveBotAttachment({ path: "plain.txt", name: "../../evil/notes.txt", roots: [WORK] });
    expect(saved.attachment).toMatchObject({ kind: "file", name: "notes.txt" });
  });

  it("attaches a draw.io diagram as a file under its own name (#7158)", async () => {
    // A diagram is XML. attach_file stored none before .drawio was known, so a
    // bot had to deliver it as .drawio.txt and the person renamed it by hand.
    const diagram = '<?xml version="1.0" encoding="UTF-8"?>\n<mxfile host="app.diagrams.net"><diagram id="0" name="page-1">7HsIZw==</diagram></mxfile>\n';
    writeFileSync(join(WORK, "network-backups-2026-12-10.drawio"), diagram);
    const saved = await saveBotAttachment({ path: "network-backups-2026-12-10.drawio", roots: [WORK] });
    expect(saved.attachment).toMatchObject({ kind: "file", mime: "application/x-drawio", name: "network-backups-2026-12-10.drawio" });
    expect(saved.attachment.path.toLowerCase().endsWith(".drawio")).toBe(true);
    expect(readFileSync(saved.attachment.path, "utf8")).toBe(diagram);
    expect(saved.bytes).toBe(Buffer.byteLength(diagram));
    // The stored bytes pass the magic-byte check an upload goes through.
    expect(assertContentMatches("application/x-drawio", Buffer.from(diagram), "enforce")).toBe("text");
    // Only the diagrams the issue asked for: a plain .xml is as unknown to
    // attach_file as before (#7158).
    writeFileSync(join(WORK, "backup-config.xml"), "<backup-config><target>/srv</target></backup-config>\n");
    await expect(saveBotAttachment({ path: "backup-config.xml", roots: [WORK] })).rejects.toMatchObject({ status: 415 });
    await expect(saveBotAttachment({ path: "backup-config.xml", roots: [WORK] })).rejects.toThrow(/backup-config\.xml is not a supported attachment type\./);
    writeFileSync(join(WORK, "layout.drawio.svg"), "<svg xmlns='http://www.w3.org/2000/svg'></svg>");
    await expect(saveBotAttachment({ path: "layout.drawio.svg", roots: [WORK] })).rejects.toMatchObject({ status: 415 });
  });

  it("attaches administration scripts as text files (#6638)", async () => {
    const scripts: Array<[string, string, string]> = [
      ["script.ps1", "Write-Output 'ok'\n", "text/x-powershell"],
      ["module.psm1", "function Hi {}\n", "text/x-powershell-module"],
      ["data.psd1", "@{ Name = 'demo' }\n", "text/x-powershell-data"],
      ["start.bat", "@echo off\r\n", "text/x-bat"],
      ["start.cmd", "@echo off\r\n", "text/x-cmd"],
      ["run.sh", "#!/bin/sh\necho ok\n", "text/x-shellscript"],
      ["tool.py", "print('ok')\n", "text/x-python"],
      ["macro.vbs", "WScript.Echo \"ok\"\n", "text/x-vbs"],
      ["keys.reg", "Windows Registry Editor Version 5.00\r\n", "text/x-reg"],
      ["login.kix", "? 'ok'\n", "text/x-kix"],
    ];
    for (const [name, body, mime] of scripts) {
      writeFileSync(join(WORK, name), body);
      const saved = await saveBotAttachment({ path: name, roots: [WORK] });
      expect(saved.attachment, name).toMatchObject({ kind: "file", mime, name });
      expect(saved.attachment.path.toLowerCase().endsWith(name.slice(name.lastIndexOf(".")))).toBe(true);
      expect(assertContentMatches(mime, Buffer.from(body), "enforce")).toBe(body.startsWith("#!") ? "shebang" : "text");
    }
    const pe = Buffer.from("MZ\x90\x00payload", "latin1");
    expect(() => assertContentMatches("text/x-powershell", pe, "enforce")).toThrow(/executable content \(pe\)/);
    writeFileSync(join(WORK, "page.html"), "<html></html>");
    writeFileSync(join(WORK, "run.exe"), pe);
    await expect(saveBotAttachment({ path: "page.html", roots: [WORK] })).rejects.toMatchObject({ status: 415 });
    await expect(saveBotAttachment({ path: "run.exe", roots: [WORK] })).rejects.toMatchObject({ status: 415 });
  });

  it("names what is supported when the type is not", async () => {
    for (const name of ["page.html", "logo.svg", "run.exe", "noextension"]) {
      writeFileSync(join(WORK, name), "x");
      await expect(saveBotAttachment({ path: name, roots: [WORK] }), name).rejects.toMatchObject({
        status: 415,
        message: expect.stringContaining("Supported:"),
      });
    }
  });

  it("rejects a missing path and an empty request", async () => {
    await expect(saveBotAttachment({ path: "nope.pdf", roots: [WORK] })).rejects.toMatchObject({ status: 404 });
    await expect(saveBotAttachment({ path: "  ", roots: [WORK] })).rejects.toMatchObject({ status: 400 });
    expect(existsSync(ATTACHMENTS_DIR)).toBe(true);
  });
});

describe("saveBotAttachment for an archive", () => {
  // Every format with the bytes it claims: the stored file must pass the same
  // magic-byte check an upload goes through, in its strictest mode. The runner
  // turns SAGAX_UPLOAD_SNIFF off for uploads (placeholder fixtures elsewhere),
  // so the check is asked here instead of trusted to the mode.
  const MAGIC: Record<string, Buffer> = {
    zip: Buffer.from([0x50, 0x4b, 0x03, 0x04]),
    rar: Buffer.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00]),
    "7z": Buffer.from([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]),
    // a tar header names itself with "ustar" at byte 257
    tar: Buffer.concat([Buffer.alloc(257), Buffer.from("ustar\0"), Buffer.alloc(255)]),
    gzip: Buffer.from([0x1f, 0x8b]),
    bzip2: Buffer.from("BZh91AY&SY", "latin1"),
    xz: Buffer.from([0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00]),
  };
  // Typed by the name's last extension: build.tar.gz is a .gz (stored as .tgz, Sagax convention).
  const archives: Array<[string, string, string, keyof typeof MAGIC]> = [
    ["project.zip", "application/zip", ".zip", "zip"],
    ["photos.rar", "application/vnd.rar", ".rar", "rar"],
    ["dump.7z", "application/x-7z-compressed", ".7z", "7z"],
    ["site.tar", "application/x-tar", ".tar", "tar"],
    ["log.gz", "application/gzip", ".tgz", "gzip"],
    ["src.tgz", "application/x-compressed-tar", ".tgz", "gzip"],
    ["data.bz2", "application/x-bzip2", ".bz2", "bzip2"],
    ["db.xz", "application/x-xz", ".xz", "xz"],
    ["build.tar.gz", "application/gzip", ".tgz", "gzip"],
    ["BUNDLE.ZIP", "application/zip", ".zip", "zip"],
    ["Release.TAR.GZ", "application/gzip", ".tgz", "gzip"],
  ];

  it.each(archives)("attaches %s as a plain file, stored as sent", async (name, mime, extension, kind) => {
    const bytes = Buffer.concat([MAGIC[kind], Buffer.from(`not unpacked: ${name}`)]);
    writeFileSync(join(WORK, name), bytes);
    const saved = await saveBotAttachment({ path: name, roots: [WORK] });
    expect(saved.attachment).toMatchObject({ kind: "file", mime });
    // Sagax stores a lone .gz as .tgz (person-upload convention); .tar.gz keeps its double extension.
    const expectedName = /\.gz$/i.test(name) && !/\.tar\.gz$/i.test(name)
      ? name.replace(/\.gz$/i, ".tgz").toLowerCase()
      : name.toLowerCase();
    if (saved.attachment.kind === "file") expect(saved.attachment.name.toLowerCase()).toBe(expectedName);
    expect(saved.attachment.path.startsWith(ATTACHMENTS_DIR)).toBe(true);
    expect(saved.attachment.path.endsWith(extension)).toBe(true);
    expect(readFileSync(saved.attachment.path)).toEqual(bytes);
    expect(saved.bytes).toBe(bytes.byteLength);
    // The bytes on disk really are that archive under the mime it carries.
    const stored = readFileSync(saved.attachment.path);
    expect(assertContentMatches(mime, stored.subarray(0, 4100), "enforce")).toBe(kind);
    // A binary that is not this archive fails the same check: the type is proved,
    // not granted by name (rar, bz2 and xz have no manifest to fall back on).
    expect(() => assertContentMatches(mime, Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01, 0x01]), "enforce")).toThrow(/does not match|executable/);
  });

  it("keeps the file size limit and the folder rules", async () => {
    const big = join(WORK, "huge.zip");
    writeFileSync(big, "PK");
    truncateSync(big, FILE_MAX_BYTES + 1);
    await expect(saveBotAttachment({ path: "huge.zip", roots: [WORK] })).rejects.toMatchObject({ status: 413 });
    rmSync(big);
    writeFileSync(join(DATA_ROOT, "outside.zip"), "PK");
    await expect(saveBotAttachment({ path: join(DATA_ROOT, "outside.zip"), roots: [WORK] })).rejects.toMatchObject({ status: 403 });
    await expect(saveBotAttachment({ path: "../outside.zip", roots: [WORK] })).rejects.toMatchObject({ status: 403 });
  });
});

describe("saveBotAttachment for a file a turn saved outside its folders", () => {
  // Where a person might ask for output: outside every root, not hidden.
  const DESIGNS = join(DATA_ROOT, "Desktop", "designs", "2026-10-08_News");
  const refuse = [process.env.SAGAX_DATA_DIR!];
  const hourAgo = () => new Date(Date.now() - 3_600_000);
  beforeAll(() => mkdirSync(DESIGNS, { recursive: true }));

  it("copies it into the attachment store and leaves the original where it is", async () => {
    const since = Date.now();
    const source = join(DESIGNS, "00_غلاف.jpg");
    writeFileSync(source, "jpeg-bytes");
    // Bots on macOS write the URL unencoded; Windows needs a real file URL.
    const href = process.platform === "win32" ? pathToFileURL(source).href : `file://${source}`;
    const saved = await saveBotAttachment({ path: href, roots: [WORK], savedThisTurn: { since, refuse } });
    expect(saved.attachment).toMatchObject({ kind: "image", mime: "image/jpeg", name: "00_غلاف.jpg" });
    expect(saved.attachment.path.startsWith(ATTACHMENTS_DIR)).toBe(true);
    expect(readFileSync(saved.attachment.path, "utf8")).toBe("jpeg-bytes");
    expect(readFileSync(source, "utf8")).toBe("jpeg-bytes");
  });

  it("stays roots only without the grant, for a VM turn, and for a relative path", async () => {
    const since = Date.now();
    writeFileSync(join(DESIGNS, "fresh.pdf"), "%PDF-fresh");
    const refusal = { status: 403, code: "outside_workspace" };
    await expect(saveBotAttachment({ path: join(DESIGNS, "fresh.pdf"), roots: [WORK] })).rejects.toMatchObject(refusal);
    await expect(saveBotAttachment({
      path: join(DESIGNS, "fresh.pdf"),
      roots: [WORK],
      guest: { root: "/home/cua/workspace", host: VM_HOME },
      savedThisTurn: { since, refuse },
    })).rejects.toMatchObject(refusal);
    await expect(saveBotAttachment({ path: "../Desktop/designs/2026-10-08_News/fresh.pdf", roots: [WORK], savedThisTurn: { since, refuse } }))
      .rejects.toMatchObject(refusal);
  });

  it("refuses a file that was not written during this turn", async () => {
    const old = join(DESIGNS, "last-week.pdf");
    writeFileSync(old, "%PDF-old");
    utimesSync(old, hourAgo(), hourAgo());
    await expect(saveBotAttachment({ path: old, roots: [WORK], savedThisTurn: { since: Date.now(), refuse } }))
      .rejects.toMatchObject({ status: 403, message: expect.stringContaining("not saved during this turn") });
  });

  it("refuses hidden folders and the app's data, however fresh", async () => {
    const since = Date.now();
    const hidden = join(DATA_ROOT, ".ssh");
    mkdirSync(hidden, { recursive: true });
    writeFileSync(join(hidden, "key.pdf"), "%PDF-key");
    mkdirSync(join(process.env.SAGAX_DATA_DIR!, "workspaces"), { recursive: true });
    writeFileSync(join(process.env.SAGAX_DATA_DIR!, "workspaces", "MEMORY.md"), "# private");
    for (const path of [join(hidden, "key.pdf"), join(process.env.SAGAX_DATA_DIR!, "workspaces", "MEMORY.md")]) {
      await expect(saveBotAttachment({ path, roots: [WORK], savedThisTurn: { since, refuse } }), path)
        .rejects.toMatchObject({ status: 403, code: "outside_workspace" });
    }
  });

  // creating a symlink needs extra rights on windows
  it.skipIf(process.platform === "win32")("refuses a fresh link into a hidden folder", async () => {
    const since = Date.now();
    const hidden = join(DATA_ROOT, ".ssh");
    mkdirSync(hidden, { recursive: true });
    writeFileSync(join(hidden, "linked-key.pdf"), "%PDF-key");
    symlinkSync(join(hidden, "linked-key.pdf"), join(DESIGNS, "innocent.pdf"));
    await expect(saveBotAttachment({ path: join(DESIGNS, "innocent.pdf"), roots: [WORK], savedThisTurn: { since, refuse } }))
      .rejects.toMatchObject({ status: 403, code: "outside_workspace" });
  });

  it("keeps every other check: folders, types, the size cap and a missing file in the roots", async () => {
    const since = Date.now();
    const turn = { roots: [WORK], savedThisTurn: { since, refuse } };
    await expect(saveBotAttachment({ path: DESIGNS, ...turn })).rejects.toMatchObject({ status: 400 });
    writeFileSync(join(DESIGNS, "page.html"), "<html>");
    await expect(saveBotAttachment({ path: join(DESIGNS, "page.html"), ...turn })).rejects.toMatchObject({ status: 415 });
    // Sparse files: the per-kind transport ceilings, not the old 25 MB one.
    const big = join(DESIGNS, "big.mp4");
    writeFileSync(big, "x");
    truncateSync(big, 1024 * 1024 * 1024 + 1);
    await expect(saveBotAttachment({ path: big, ...turn })).rejects.toMatchObject({ status: 413 });
    const report = join(DESIGNS, "big.pdf");
    writeFileSync(report, "x");
    truncateSync(report, 250 * 1024 * 1024 + 1);
    await expect(saveBotAttachment({ path: report, ...turn })).rejects.toMatchObject({ status: 413 });
    await expect(saveBotAttachment({ path: "nope.pdf", ...turn })).rejects.toMatchObject({ status: 404 });
    await expect(saveBotAttachment({ path: join(DESIGNS, "nope.pdf"), ...turn })).rejects.toMatchObject({ status: 404 });
  });
});

describe("saveBotAttachment for any readable file in full access", () => {
  const DESIGNS = join(DATA_ROOT, "Desktop", "notes");
  const refuse = [process.env.SAGAX_DATA_DIR!];
  const grant = { refuse };
  const hourAgo = () => new Date(Date.now() - 3_600_000);
  const storeNames = () => {
    try { return readdirSync(ATTACHMENTS_DIR).sort(); } catch { return []; }
  };
  beforeAll(() => mkdirSync(DESIGNS, { recursive: true }));

  it("hands over an older readable file outside the working folder and leaves the original", async () => {
    const source = join(DESIGNS, "quarter-notes.txt");
    writeFileSync(source, "quarter notes\n");
    utimesSync(source, hourAgo(), hourAgo());
    const saved = await saveBotAttachment({
      path: source,
      roots: [WORK],
      savedThisTurn: { since: Date.now(), refuse },
      anyReadable: grant,
    });
    expect(saved.attachment).toMatchObject({ kind: "file", name: "quarter-notes.txt" });
    expect(saved.attachment.path.startsWith(ATTACHMENTS_DIR)).toBe(true);
    expect(readFileSync(saved.attachment.path, "utf8")).toBe("quarter notes\n");
    expect(readFileSync(source, "utf8")).toBe("quarter notes\n");
  });

  it("keeps a file inside the working folder on the roots, and a source file whose name only looks like a credential", async () => {
    writeFileSync(join(WORK, "inside.txt"), "inside the folder\n");
    const inside = await saveBotAttachment({ path: "inside.txt", roots: [WORK], anyReadable: grant });
    expect(readFileSync(inside.attachment.path, "utf8")).toBe("inside the folder\n");
    // A source file whose name only looks like a credential is not a secret.
    // Full access hands it over as a download: refusing the type was a limit
    // nobody asked for (D-20261212-072).
    writeFileSync(join(DESIGNS, "token.ts"), "export const sample = 1;\n");
    const handed = await saveBotAttachment({ path: join(DESIGNS, "token.ts"), roots: [WORK], anyReadable: grant });
    expect(handed.attachment).toMatchObject({ kind: "file", name: "token.ts" });
    expect(handed.attachment.path.startsWith(ATTACHMENTS_DIR)).toBe(true);
    expect(readFileSync(handed.attachment.path, "utf8")).toBe("export const sample = 1;\n");
    expect(readFileSync(join(DESIGNS, "token.ts"), "utf8")).toBe("export const sample = 1;\n");
  });

  it("keeps the size cap on a download of a readable file outside the working folder", async () => {
    const big = join(DESIGNS, "big-notes.ts");
    writeFileSync(big, "x");
    truncateSync(big, FILE_MAX_BYTES + 1);
    await expect(saveBotAttachment({ path: big, roots: [WORK], anyReadable: grant })).rejects.toMatchObject({ status: 413 });
  });

  it("stays refused without the grant, for a VM turn, and for a relative path", async () => {
    const source = join(DESIGNS, "older.txt");
    writeFileSync(source, "older notes\n");
    utimesSync(source, hourAgo(), hourAgo());
    const refusal = { status: 403, code: "outside_workspace" };
    await expect(saveBotAttachment({ path: source, roots: [WORK] })).rejects.toMatchObject(refusal);
    await expect(saveBotAttachment({
      path: source,
      roots: [WORK],
      guest: { root: "/home/cua/workspace", host: VM_HOME },
      anyReadable: grant,
    })).rejects.toMatchObject(refusal);
    await expect(saveBotAttachment({ path: "../Desktop/notes/older.txt", roots: [WORK], anyReadable: grant })).rejects.toMatchObject(refusal);
  });

  it("refuses a hidden folder, a secret store, a credential name and the app data, and copies none of them", async () => {
    const before = storeNames();
    const hidden = join(DATA_ROOT, ".cache");
    mkdirSync(hidden, { recursive: true });
    writeFileSync(join(hidden, "page.txt"), "hidden page\n");
    const cookies = join(DATA_ROOT, "Library", "Cookies");
    mkdirSync(cookies, { recursive: true });
    writeFileSync(join(cookies, "note.txt"), "store page\n");
    writeFileSync(join(DESIGNS, "credentials.txt"), "sample-marker\n");
    mkdirSync(join(process.env.SAGAX_DATA_DIR!, "workspaces"), { recursive: true });
    writeFileSync(join(process.env.SAGAX_DATA_DIR!, "workspaces", "MEMORY.md"), "# private\n");
    const paths = [
      join(hidden, "page.txt"),
      join(cookies, "note.txt"),
      join(DESIGNS, "credentials.txt"),
      join(process.env.SAGAX_DATA_DIR!, "workspaces", "MEMORY.md"),
    ];
    for (const path of paths) {
      await expect(saveBotAttachment({ path, roots: [WORK], anyReadable: grant }), path).rejects.toMatchObject({ status: 403 });
    }
    expect(storeNames()).toEqual(before);
  });

  it.skipIf(process.platform === "win32")("refuses a link that leads into a hidden folder", async () => {
    const hidden = join(DATA_ROOT, ".cache");
    mkdirSync(hidden, { recursive: true });
    writeFileSync(join(hidden, "linked.txt"), "linked page\n");
    symlinkSync(join(hidden, "linked.txt"), join(DESIGNS, "plain.txt"));
    await expect(saveBotAttachment({ path: join(DESIGNS, "plain.txt"), roots: [WORK], anyReadable: grant }))
      .rejects.toMatchObject({ status: 403, code: "secret_file" });
  });

  it("grants the wider read only at full access, on a host engine, with no VM", () => {
    expect(grantsAnyReadableFile({ level: "full", deliversSavedFiles: true, guest: false })).toBe(true);
    for (const level of ["ask", "auto", "custom", "edits"]) {
      expect(grantsAnyReadableFile({ level, deliversSavedFiles: true, guest: false }), level).toBe(false);
    }
    expect(grantsAnyReadableFile({ level: "full", deliversSavedFiles: false, guest: false })).toBe(false);
    expect(grantsAnyReadableFile({ level: "full", deliversSavedFiles: true, guest: true })).toBe(false);
    expect(attachAnyReadable({ anyReadableFiles: true, deliversSavedFiles: true, guest: false })).toBe(true);
    expect(attachAnyReadable({ deliversSavedFiles: true, guest: false })).toBe(false);
    expect(attachAnyReadable({ anyReadableFiles: true, deliversSavedFiles: false, guest: false })).toBe(false);
    expect(attachAnyReadable({ anyReadableFiles: true, deliversSavedFiles: true, guest: true })).toBe(false);
  });
});

describe("attachForTurn", () => {
  /** A copy the test finishes by hand, so timing is never a guess. */
  const deferred = <T>() => {
    let resolve!: (value: T) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
  };
  const hooks = (over: Partial<Parameters<typeof attachForTurn<string>>[2]> = {}) => {
    const published: string[] = [];
    const discarded: string[] = [];
    return {
      published,
      discarded,
      hooks: {
        save: async () => "saved",
        stillLive: () => true,
        publish: (saved: string) => { published.push(saved); },
        discard: (saved: string) => { discarded.push(saved); },
        ...over,
      },
    };
  };

  it("holds the cap under parallel calls that are all still copying", async () => {
    const turn: { attachedFiles?: number } = {};
    const copies = Array.from({ length: 6 }, () => deferred<string>());
    let started = 0;
    const seen = hooks();
    const calls = copies.map((copy, index) => attachForTurn(turn, 3, {
      ...seen.hooks,
      save: () => { started += 1; return copy.promise.then(() => `file-${index}`); },
    }));
    // Nothing has finished, yet only three may even start copying; the rest are refused at once.
    expect(started).toBe(3);
    expect(await Promise.all(calls.slice(3))).toEqual([{ status: "limit" }, { status: "limit" }, { status: "limit" }]);
    copies.slice(0, 3).forEach((copy) => copy.resolve("done"));
    const settled = await Promise.all(calls.slice(0, 3));
    expect(settled.map((outcome) => outcome.status)).toEqual(["attached", "attached", "attached"]);
    expect(seen.published).toHaveLength(3);
    expect(turn.attachedFiles).toBe(3);
    expect(await attachForTurn(turn, 3, seen.hooks)).toEqual({ status: "limit" });
  });

  it("gives the slot back when a copy fails, so a bad path does not use up the turn's budget", async () => {
    const turn: { attachedFiles?: number } = {};
    const seen = hooks({ save: async () => { throw Object.assign(new Error("not found"), { status: 404 }); } });
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await expect(attachForTurn(turn, 2, seen.hooks)).rejects.toMatchObject({ status: 404 });
    }
    expect(turn.attachedFiles).toBe(0);
    expect(seen.discarded).toEqual([]);
    expect((await attachForTurn(turn, 2, hooks().hooks)).status).toBe("attached");
  });

  it("posts nothing and removes the copy when the turn ends while the file is being copied", async () => {
    const turn: { attachedFiles?: number } = {};
    const copy = deferred<string>();
    let live = true;
    const seen = hooks({ save: () => copy.promise, stillLive: () => live });
    const call = attachForTurn(turn, 10, seen.hooks);
    live = false; // stopped, replaced, deleted or moved mid-copy
    copy.resolve("half-second-later.pdf");
    expect(await call).toEqual({ status: "ended" });
    expect(seen.published).toEqual([]);
    expect(seen.discarded).toEqual(["half-second-later.pdf"]);
    expect(turn.attachedFiles).toBe(0);
  });

  it("removes the copy when publishing itself fails", async () => {
    const turn: { attachedFiles?: number } = {};
    const seen = hooks({ publish: () => { throw new Error("thread is gone"); } });
    await expect(attachForTurn(turn, 10, seen.hooks)).rejects.toThrow("thread is gone");
    expect(seen.discarded).toEqual(["saved"]);
    expect(turn.attachedFiles).toBe(0);
  });

  it("does not discard a copy it published", async () => {
    const seen = hooks();
    expect(await attachForTurn({}, 10, seen.hooks)).toEqual({ status: "attached", saved: "saved" });
    expect(seen.discarded).toEqual([]);
  });
});

describe("deliveredCopy", () => {
  type Message = Parameters<typeof deliveredCopy>[1];
  const bot = (id: string, parentId: string | null, extra: Partial<Message> = {}): Message =>
    ({ id, at: 1, parentId, role: "bot", kind: "text", text: "", ...extra }) as Message;
  const photo = { kind: "image" as const, path: "/store/copy.png", mime: "image/png", name: "sideboard.png" };
  const ask = { id: "ask", at: 1, parentId: null, role: "user", kind: "text", text: "find a sideboard" } as Message;

  it("finds the picture the reply's turn delivered under the name its inline image uses", () => {
    const attached = bot("attached", "ask", { attachments: [photo] });
    const tool = bot("tool", "attached", { kind: "activity" });
    const reply = bot("reply", "tool", { text: "![Sideboard](/tmp/sideboard.png)" });
    expect(deliveredCopy([ask, attached, tool, reply], reply, "sideboard.png")).toEqual(photo);
    expect(deliveredCopy([ask, attached, tool, reply], reply, "other.png")).toBeNull();
  });

  it("stops at the person's message, so an earlier turn's delivery is not this reply's", () => {
    const attached = bot("attached", null, { attachments: [photo] });
    const again = { ...ask, parentId: "attached" };
    const reply = bot("reply", "ask");
    expect(deliveredCopy([attached, again, reply], reply, "sideboard.png")).toBeNull();
  });

  it("counts only the reply's author, and two deliveries with one name match neither", () => {
    const by = (botId: string) => ({ from: { botId, name: botId, color: "blue" } }) as Partial<Message>;
    const peer = bot("peer", "ask", { ...by("other"), attachments: [photo] });
    const reply = bot("reply", "peer", by("me"));
    expect(deliveredCopy([ask, peer, reply], reply, "sideboard.png")).toBeNull();
    const first = bot("first", "ask", { ...by("me"), attachments: [photo] });
    const second = bot("second", "first", { ...by("me"), attachments: [{ ...photo, path: "/store/copy-2.png" }] });
    const twice = bot("twice", "second", by("me"));
    expect(deliveredCopy([ask, first, second, twice], twice, "sideboard.png")).toBeNull();
    expect(deliveredCopy([ask, first, twice], { ...twice, parentId: "first" }, "sideboard.png")).toEqual(photo);
  });

  it("finds a renamed delivery by its source path", () => {
    const renamed = { kind: "file" as const, path: "/store/copy.md", mime: "text/markdown; charset=utf-8", name: "notes-README.md", source: "D:\\AI\\bot-skills\\README.md" };
    const attached = bot("attached", "ask", { attachments: [renamed] });
    const reply = bot("reply", "attached", { text: "[README](D:/AI/bot-skills/README.md)" });
    expect(deliveredCopy([ask, attached, reply], reply, "README.md", "D:\\AI\\bot-skills\\README.md")).toEqual(renamed);
  });

  it("finds the same source spelled as a file:// URL or with an encoded space", () => {
    const spaced = { kind: "file" as const, path: "/store/copy.pdf", mime: "application/pdf", name: "notes.pdf", source: "D:\\AI\\bot-skills\\my file.pdf" };
    const attached = bot("attached", "ask", { attachments: [spaced] });
    const reply = bot("reply", "attached", { text: "[pdf](file:///D:/AI/bot-skills/my%20file.pdf)" });
    expect(deliveredCopy([ask, attached, reply], reply, "my file.pdf", "file:///D:/AI/bot-skills/my%20file.pdf")).toEqual(spaced);
  });

  it("still finds a delivery by display name when the record has no source", () => {
    const attached = bot("attached", "ask", { attachments: [photo] });
    const reply = bot("reply", "attached", { text: "![Sideboard](/tmp/sideboard.png)" });
    expect(deliveredCopy([ask, attached, reply], reply, "sideboard.png", "/tmp/sideboard.png")).toEqual(photo);
  });

  it("refuses when two deliveries share the clicked source", () => {
    const renamed = { kind: "file" as const, path: "/store/copy.md", mime: "text/markdown; charset=utf-8", name: "notes-README.md", source: "D:\\AI\\bot-skills\\README.md" };
    const by = (botId: string) => ({ from: { botId, name: botId, color: "blue" } }) as Partial<Message>;
    const first = bot("first", "ask", { ...by("me"), attachments: [renamed] });
    const second = bot("second", "first", { ...by("me"), attachments: [{ ...renamed, path: "/store/copy-2.md" }] });
    const reply = bot("reply", "second", by("me"));
    expect(deliveredCopy([ask, first, second, reply], reply, "README.md", "D:\\AI\\bot-skills\\README.md")).toBeNull();
  });

  it("ignores a different bot's delivery even when its source matches", () => {
    const renamed = { kind: "file" as const, path: "/store/copy.md", mime: "text/markdown; charset=utf-8", name: "notes-README.md", source: "D:\\AI\\bot-skills\\README.md" };
    const by = (botId: string) => ({ from: { botId, name: botId, color: "blue" } }) as Partial<Message>;
    const peer = bot("peer", "ask", { ...by("other"), attachments: [renamed] });
    const reply = bot("reply", "peer", by("me"));
    expect(deliveredCopy([ask, peer, reply], reply, "README.md", "D:\\AI\\bot-skills\\README.md")).toBeNull();
  });
});

// M-20261216-012: attach_file in another person's conversation of the bot
// never hands over a file of a project's folder (projects/<id>/ of its
// workspace), from the roots or from the later places a turn may attach from.
describe("saveBotAttachment with a project's folder shut", () => {
  const PROJECT = join(WORK, "projects", "p-nimbus", "files");
  const ELSEWHERE = join(DATA_ROOT, "elsewhere");
  const shut = [WORK];
  beforeAll(() => {
    mkdirSync(PROJECT, { recursive: true });
    mkdirSync(ELSEWHERE, { recursive: true });
    writeFileSync(join(PROJECT, "brief.md"), "Nimbus brief\n");
    writeFileSync(join(WORK, "shared-notes.md"), "shared\n");
    symlinkSync(join(PROJECT, "brief.md"), join(WORK, "brief-link.md"));
  });

  it("refuses it by any spelling, through a link, and in the places beyond the roots", async () => {
    const turn = { roots: [WORK], closedProjects: shut, savedThisTurn: { since: 0, refuse: [process.env.SAGAX_DATA_DIR!] }, anyReadable: { refuse: [process.env.SAGAX_DATA_DIR!] } };
    for (const path of ["projects/p-nimbus/files/brief.md", "Projects/p-nimbus/files/brief.md", "projectſ/p-nimbus/files/brief.md", "brief-link.md", join(PROJECT, "brief.md")]) {
      await expect(saveBotAttachment({ path, ...turn }), path).rejects.toMatchObject({ status: 404 });
    }
    // outside every root, the file saved this turn and any readable file stay shut too
    await expect(saveBotAttachment({ ...turn, roots: [ELSEWHERE], path: join(PROJECT, "brief.md") })).rejects.toMatchObject({ status: 404 });
    await expect(saveBotAttachment({ roots: [ELSEWHERE], closedProjects: shut, anyReadable: { refuse: [] }, path: join(PROJECT, "brief.md") })).rejects.toMatchObject({ status: 404 });
    await expect(saveBotAttachment({ roots: [ELSEWHERE], closedProjects: shut, savedThisTurn: { since: 0, refuse: [] }, path: join(PROJECT, "brief.md") })).rejects.toMatchObject({ status: 404 });
    // the rest of the workspace is still attached
    const shared = await saveBotAttachment({ path: "shared-notes.md", ...turn });
    expect(readFileSync(shared.attachment.path, "utf8")).toBe("shared\n");
  });

  it("attaches it in the project person's own conversation", async () => {
    const own = await saveBotAttachment({ path: "projects/p-nimbus/files/brief.md", roots: [WORK], closedProjects: [] });
    expect(readFileSync(own.attachment.path, "utf8")).toBe("Nimbus brief\n");
  });
});
