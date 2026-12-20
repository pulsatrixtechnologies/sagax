import { execFileSync } from "node:child_process";
import { closeSync, constants, mkdirSync, mkdtempSync, openSync, rmSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import {
  MESSAGE_FILE_MAX_BYTES,
  MESSAGE_VIDEO_MAX_BYTES,
  messageFileDisposition,
  messageFileDownloadName,
  messageAttachmentName,
  messageFileRoots,
  messageImageTargetAt,
  messageReferencesFile,
  homeRelativePath,
  listMessageFolder,
  messageFolderEntryName,
  openMessageFile,
  openMessageFolderEntry,
  statMessageFile,
} from "./message-file.ts";

const referencesAttachment = (text: string, requested: string) => messageAttachmentName(text, requested) !== null;
const suite = mkdtempSync(join(tmpdir(), "omb-message-file-"));
const workspace = join(suite, "workspace");
const outside = join(suite, "outside");

beforeEach(() => {
  rmSync(workspace, { recursive: true, force: true });
  rmSync(outside, { recursive: true, force: true });
  mkdirSync(workspace, { recursive: true });
  mkdirSync(outside, { recursive: true });
});

afterAll(() => rmSync(suite, { recursive: true, force: true }));

describe("message-linked files", () => {
  it.skipIf(process.platform === "win32")("rejects a named pipe without waiting for a writer", async () => {
    const fifo = join(workspace, "waiting-pipe");
    execFileSync("mkfifo", [fifo]);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const opened = openMessageFile(fifo, [workspace]).then(
      async (file) => { await file.handle.close(); return null; },
      (error: unknown) => error,
    );
    const result = await Promise.race([
      opened,
      new Promise<"blocked">((resolve) => { timer = setTimeout(() => resolve("blocked"), 1_000); }),
    ]);
    try {
      expect(result).toMatchObject({ status: 400, message: "the link does not point to a regular file" });
    } finally {
      clearTimeout(timer);
      if (result === "blocked") closeSync(openSync(fifo, constants.O_WRONLY | constants.O_NONBLOCK));
      await opened;
    }
  });

  it("resolves a Markdown image from an opaque source offset", () => {
    const markdown = [
      "See this:",
      "",
      "![Direct](./direct.png)",
      "",
      "![Referenced][preview]",
      "",
      "[preview]: ./referenced.png",
    ].join("\n");

    expect(messageImageTargetAt(markdown, markdown.indexOf("![Direct]"))).toBe("./direct.png");
    expect(messageImageTargetAt(markdown, markdown.indexOf("![Referenced]"))).toBe("./referenced.png");
    expect(messageImageTargetAt(markdown, 1)).toBeNull();
    expect(messageImageTargetAt(markdown, -1)).toBeNull();
  });

  it("never widens an explicitly null pinned cwd to the configured folder", () => {
    expect(messageFileRoots({
      senderWorkspace: "/app/workspace",
      attachments: "/app/attachments",
      pinnedCwd: null,
      configuredCwd: "/later/project",
    })).toEqual(["/app/workspace", "/app/attachments"]);
    expect(messageFileRoots({
      senderWorkspace: "/app/workspace",
      attachments: "/app/attachments",
      pinnedCwd: undefined,
      configuredCwd: "/current/project",
    })[0]).toBe("/current/project");
  });

  it("matches Unix, Windows, and UNC links independently of the server OS", () => {
    expect(messageReferencesFile(
      "[Open the notes](file:///Users/milind/Project/release%20notes.md)",
      "/Users/milind/Project/release notes.md",
    )).toBe(true);
    // A path with spaces stays prose (plain-path scanner needs no spaces).
    expect(messageReferencesFile(
      "I created /Users/milind/Project/release notes.md for you.",
      "/Users/milind/Project/release notes.md",
    )).toBe(false);
    // A plain path without spaces is authorized the same way a Markdown link is.
    expect(messageReferencesFile(
      "I saved it to /Users/me/Project/report.md for you.",
      "/Users/me/Project/report.md",
    )).toBe(true);
    expect(messageReferencesFile(
      "Open `/Users/me/Project/release notes.md`.",
      "/Users/me/Project/release notes.md",
    )).toBe(true);
    expect(messageReferencesFile(
      "[Open it](C:\\Users\\Maus\\report.md)",
      "C:\\Users\\Maus\\report.md",
    )).toBe(true);
    expect(messageReferencesFile(
      "[Open it](file:///C:/Users/Maus/release%20notes.md)",
      "C:\\Users\\Maus\\release notes.md",
    )).toBe(true);
    expect(messageReferencesFile(
      "[Open it](file://server/share/phone%20report.md)",
      "\\\\server\\share\\phone report.md",
    )).toBe(true);
    expect(messageReferencesFile(
      "[This is a website](//server/share/phone%20report.md)",
      "\\\\server\\share\\phone report.md",
    )).toBe(false);
    expect(messageReferencesFile(
      "[Open A&amp;B](docs/A&amp;B.md \"download\")",
      "docs/A&B.md",
    )).toBe(true);
    expect(messageReferencesFile("<file:///Users/milind/report.md>", "/Users/milind/report.md"))
      .toBe(true);

    // Equivalent separators and dot segments are normalised within a path
    // flavour, but distinct path flavours and casing remain distinct.
    expect(messageReferencesFile(
      "[Open it](C:/Users/Maus/drafts/../report.md)",
      "C:\\Users\\Maus\\report.md",
    )).toBe(true);
    expect(messageReferencesFile("[Open it](/C:/Users/Maus/report.md)", "C:/Users/Maus/report.md"))
      .toBe(false);
    expect(messageReferencesFile("[Open it](C:/Users/Maus/report.md)", "c:/users/maus/report.md"))
      .toBe(false);
  });

  it("normalizes encoded Windows and UNC targets before authorization", () => {
    expect(messageReferencesFile(
      "[Open it](C:/Users/Maus/release%20notes.md?download=1#latest)",
      "C:\\Users\\Maus\\release notes.md",
    )).toBe(true);
    expect(messageReferencesFile(
      "[Web link](//server/share/team%20notes.md?download=1#latest)",
      "\\\\server\\share\\team notes.md",
    )).toBe(false);
    expect(messageReferencesFile(
      "[Open it](%5C%5Cserver%5Cshare%5Cteam%20notes.md?download=1)",
      "//server/share/team notes.md",
    )).toBe(true);
    // encodeURI keeps a slash and encodes a backslash, so a drive path becomes
    // `C:%5C...`. That spelling is the same file. A second encoding is not.
    const drive = "C:\\Users\\Maus\\final report.pdf";
    expect(messageReferencesFile("Open `" + drive + "`.", encodeURI(drive))).toBe(true);
    expect(messageReferencesFile("Open `" + drive + "`.", encodeURI(encodeURI(drive)))).toBe(false);

    // Decoding is deliberately single-pass: a double-encoded space must not
    // authorize the ordinary decoded path.
    expect(messageReferencesFile(
      "[Open it](C:/Users/Maus/release%2520notes.md?download=1)",
      "C:\\Users\\Maus\\release notes.md",
    )).toBe(false);
  });

  it("keeps a Windows path's backslash before punctuation, as in \\.openmausbot", () => {
    const report = "C:\\Users\\Maus\\.openmausbot\\workspaces\\bot\\_drafts\\report.md";
    const chart = "C:\\Users\\Maus\\.openmausbot\\workspaces\\bot\\chart.png";
    const notes = "C:\\Users\\Maus\\.openmausbot\\release notes.md";
    const markdown = `[Report](${report})\n\n![Chart](${chart})\n\n[Notes][notes]\n\n[notes]: <${notes}>`;

    expect(messageReferencesFile(markdown, report)).toBe(true);
    expect(messageReferencesFile(markdown, notes)).toBe(true);
    expect(messageImageTargetAt(markdown, markdown.indexOf("![Chart]"))).toBe(chart);
    // The folders a dropped backslash would have joined are not what was linked.
    expect(messageReferencesFile(markdown, "C:\\Users\\Maus.openmausbot\\workspaces\\bot_drafts\\report.md")).toBe(false);
  });

  it("resolves only definitions used by rendered reference links", () => {
    expect(messageReferencesFile(
      "[Open the report][Download]\n\n[download]: /Users/milind/report.md",
      "/Users/milind/report.md",
    )).toBe(true);
    expect(messageReferencesFile(
      "[unused]: /project/.env",
      "/project/.env",
    )).toBe(false);
  });

  it("does not grant file paths from Markdown that is not a rendered link", () => {
    const path = "/project/.env";
    for (const markdown of [
      "```markdown\n[x](/project/.env)\n```",
      "~~~\n[x](/project/.env)\n~~~",
      "    [x](/project/.env)",
      "\t[x](/project/.env)",
      "> ```\n> [x](/project/.env)\n> ```",
      "- ```markdown\n  [x](/project/.env)\n  ```",
      "`[x](/project/.env)`",
      "``look at `[x](/project/.env)` here``",
      "\\[x](/project/.env)",
      "<!-- [x](/project/.env) -->",
      "<attached-file path=\"/project/.env\" />",
      "I saved it at /project/.env.",
    ]) {
      expect(messageReferencesFile(markdown, path), markdown).toBe(false);
    }

    expect(messageReferencesFile(
      "`[sample](/project/.env)` but [open the real file](/project/.env)",
      path,
    )).toBe(true);
    expect(messageReferencesFile("\\![open](/project/.env)", path)).toBe(true);
    expect(messageReferencesFile("![preview](/project/.env)", path)).toBe(true);
    expect(messageReferencesFile("![preview][secret]\n\n[secret]: /project/.env", path)).toBe(true);
    expect(messageReferencesFile(
      "[not a valid destination](/project/foo\\ bar.md)",
      "/project/foo\\ bar.md",
    )).toBe(false);
  });

  it("matches only exact standalone attachment tags", () => {
    const path = "/app/attachments/report & notes.pdf";
    expect(referencesAttachment(
      '<attached-file path="/app/attachments/report &amp; notes.pdf" />',
      path,
    )).toBe(true);
    expect(referencesAttachment(
      'A note\n<attached-image path="/app/attachments/report &amp; notes.pdf" name="report.pdf" />\n',
      path,
    )).toBe(true);
    expect(referencesAttachment(`<attached-file path="${path}" />`, "/app/attachments/other.pdf"))
      .toBe(false);

    for (const text of [
      `Use <attached-file path="${path}" /> as an example`,
      `<attached-file path="${path}" /> as an example`,
      `\`<attached-file path="${path}" />\``,
      `\`\`\`\n<attached-file path="${path}" />\n\`\`\``,
      `    <attached-file path="${path}" />`,
      `> <attached-file path="${path}" />`,
      `<!-- example\n<attached-file path="${path}" />\n-->`,
      `<pre>\n<attached-file path="${path}" />\n</pre>`,
      `<div>\n<attached-file path="${path}" />\n</div>`,
      `<pasted-text>\n<attached-file path="${path}" />\n</pasted-text>`,
      `<attached-file name="report.pdf" path="${path}" />`,
      `<attached-file path="${path}" extra="yes" />`,
      `<attached-file path="${path}">`,
    ]) {
      expect(referencesAttachment(text, path), text).toBe(false);
    }
  });

  it("preserves the sanitized attachment display name", () => {
    const path = "/app/attachments/4e8d.pdf";
    expect(messageAttachmentName(
      `<attached-file path="${path}" name="Quarterly &amp; review.pdf" />`,
      path,
    )).toBe("Quarterly & review.pdf");
    expect(messageAttachmentName(`<attached-file path="${path}" name="../renamed.pdf" />`, path))
      .toBe("renamed.pdf");
    expect(messageAttachmentName("not an attachment", path)).toBeNull();
    expect(messageAttachmentName(`<attached-file path="${path}" />`, "\0")).toBeNull();
    const hostile = `folder\\sub/${"a".repeat(220)}\u202E\ud800.pdf`;
    const safe = messageAttachmentName(`<attached-file path="${path}" name="${hostile}" />`, path);
    expect(Buffer.byteLength(safe ?? "")).toBeLessThanOrEqual(180);
    expect(safe).not.toContain("/");
    expect(safe).not.toContain("\\");
    expect(() => messageFileDisposition(hostile)).not.toThrow();
  });

  it("bounds Unicode display names by UTF-8 bytes while preserving the extension", () => {
    const path = "/app/attachments/4e8d.pdf";
    const safe = messageAttachmentName(
      `<attached-file path="${path}" name="${"📄".repeat(100)}.pdf" />`,
      path,
    );

    expect(safe).toMatch(/\.pdf$/);
    expect(Buffer.byteLength(safe ?? "")).toBeLessThanOrEqual(180);
    expect(() => messageFileDisposition(safe ?? "")).not.toThrow();
  });

  it("opens encoded relative and file URL links through a stable handle", async () => {
    const path = join(workspace, "release notes.md");
    writeFileSync(path, "# unchanged bytes\n");

    const relative = await openMessageFile("release%20notes.md#today", [workspace]);
    expect(relative).toMatchObject({
      bytes: 18,
      name: "release notes.md",
      mime: "text/markdown; charset=utf-8",
    });
    expect(await relative.handle.readFile("utf8")).toBe("# unchanged bytes\n");
    await relative.handle.close();

    const absolute = await openMessageFile(pathToFileURL(path).href, [workspace]);
    expect(await absolute.handle.readFile("utf8")).toBe("# unchanged bytes\n");
    await absolute.handle.close();
  });

  it("normalizes an encoded Windows path before opening it", async () => {
    const path = process.platform === "win32"
      ? join(workspace, "release notes.md")
      : join(workspace, "C:\\Users\\Maus\\release notes.md");
    const href = process.platform === "win32"
      ? `${path.replace("release notes.md", "release%20notes.md")}?download=1#latest`
      : "C:\\Users\\Maus\\release%20notes.md?download=1#latest";
    writeFileSync(path, "windows path bytes");

    const opened = await openMessageFile(href, [workspace]);
    expect(await opened.handle.readFile("utf8")).toBe("windows path bytes");
    await opened.handle.close();
  });

  it("accepts an authored file URL without double-decoding percent or filename suffix characters", async () => {
    for (const name of ["demo#one.mp4", "r%20.pdf", "r .pdf"]) {
      const path = join(workspace, name);
      writeFileSync(path, name);
      const href = pathToFileURL(path).href;
      expect(messageReferencesFile(`[file](${href})`, href)).toBe(true);
      const opened = await openMessageFile(href, [workspace]);
      expect(opened.name).toBe(name);
      await opened.handle.close();
    }
  });

  it("serves a draw.io diagram with its own MIME type (#7158)", async () => {
    writeFileSync(join(workspace, "network.drawio"), "<mxfile host='app.diagrams.net'/>");
    const file = await openMessageFile("network.drawio", [workspace]);
    expect(file.mime).toBe("application/x-drawio");
    await file.handle.close();
  });

  it("keeps a plain .xml an untyped download named as before (#7158)", async () => {
    writeFileSync(join(workspace, "backup-config.xml"), "<backup-config><target>/srv</target></backup-config>");
    const file = await openMessageFile("backup-config.xml", [workspace]);
    expect(file.mime).toBe("application/octet-stream");
    expect(messageFileDownloadName(undefined, "backup-config.xml")).toBe("backup-config.xml");
    await file.handle.close();
  });

  it("serves OpenDocument formats with their standard MIME types", async () => {
    for (const [extension, mime] of [
      ["odt", "application/vnd.oasis.opendocument.text"],
      ["ods", "application/vnd.oasis.opendocument.spreadsheet"],
      ["odp", "application/vnd.oasis.opendocument.presentation"],
    ] as const) {
      writeFileSync(join(workspace, `document.${extension}`), "open document");
      const file = await openMessageFile(`document.${extension}`, [workspace]);
      expect(file.mime).toBe(mime);
      await file.handle.close();
    }
  });

  it("serves message-authorized video formats through the 1 GiB streaming ceiling", async () => {
    for (const [extension, mime] of [
      ["mp4", "video/mp4"], ["m4v", "video/x-m4v"],
      ["webm", "video/webm"], ["mov", "video/quicktime"],
    ]) {
      writeFileSync(join(workspace, `clip.${extension}`), "video fixture");
      const file = await openMessageFile(`clip.${extension}`, [workspace]);
      expect(file.mime).toBe(mime);
      await file.handle.close();
    }
    const large = join(workspace, "large.mp4");
    writeFileSync(large, "x");
    truncateSync(large, MESSAGE_VIDEO_MAX_BYTES);
    const atLimit = await openMessageFile(large, [workspace]);
    expect(atLimit.bytes).toBe(MESSAGE_VIDEO_MAX_BYTES);
    const tail = atLimit.stream({ start: MESSAGE_VIDEO_MAX_BYTES - 4, end: MESSAGE_VIDEO_MAX_BYTES - 1 });
    const chunks: Buffer[] = [];
    for await (const chunk of tail) chunks.push(Buffer.from(chunk));
    expect(Buffer.concat(chunks)).toEqual(Buffer.alloc(4));

    truncateSync(large, MESSAGE_VIDEO_MAX_BYTES + 1);
    await expect(openMessageFile(large, [workspace])).rejects.toMatchObject({ status: 413 });
    await expect(statMessageFile(large, [workspace])).resolves.toBeNull();
  });

  it("refuses traversal and a symlink that resolves outside the allowed root", async () => {
    const secret = join(outside, "secret.md");
    writeFileSync(secret, "not for this conversation");
    symlinkSync(secret, join(workspace, "escape.md"));

    // The code lets the client offer Show in folder for exactly this refusal.
    const refusal = { status: 403, code: "outside_workspace" };
    await expect(openMessageFile("../outside/secret.md", [workspace])).rejects.toMatchObject(refusal);
    await expect(openMessageFile(secret, [workspace])).rejects.toMatchObject(refusal);
    await expect(openMessageFile("escape.md", [workspace])).rejects.toMatchObject(refusal);
  });

  it("accepts only regular files no larger than the durable file ceiling", async () => {
    await expect(openMessageFile(".", [workspace]))
      .rejects.toMatchObject({ status: 400 });

    const large = join(workspace, "large.pdf");
    writeFileSync(large, "x");
    truncateSync(large, MESSAGE_FILE_MAX_BYTES);
    const atLimit = await openMessageFile("large.pdf", [workspace]);
    expect(atLimit.bytes).toBe(MESSAGE_FILE_MAX_BYTES);
    await atLimit.handle.close();

    truncateSync(large, MESSAGE_FILE_MAX_BYTES + 1);
    await expect(openMessageFile("large.pdf", [workspace]))
      .rejects.toMatchObject({ status: 413 });
    await expect(statMessageFile("large.pdf", [workspace])).resolves.toBeNull();
  });

  it("lists the regular files directly inside a linked folder", async () => {
    const folder = join(workspace, "Posts", "2026-10-07_News");
    mkdirSync(join(folder, "nested"), { recursive: true });
    writeFileSync(join(folder, "b.png"), "png");
    writeFileSync(join(folder, "a.md"), "# a");
    writeFileSync(join(folder, "nested", "deep.txt"), "not listed");
    writeFileSync(join(folder, "huge.pdf"), "x");
    truncateSync(join(folder, "huge.pdf"), MESSAGE_FILE_MAX_BYTES + 1);

    await expect(openMessageFile("Posts/2026-10-07_News/", [workspace]))
      .rejects.toMatchObject({ status: 400, code: "directory" });
    await expect(listMessageFolder("Posts/2026-10-07_News/", [workspace])).resolves.toEqual({
      name: "2026-10-07_News",
      entries: [
        { name: "a.md", bytes: 3, mime: "text/markdown; charset=utf-8" },
        { name: "b.png", bytes: 3, mime: "image/png" },
      ],
      truncated: false,
    });

    const opened = await openMessageFolderEntry("Posts/2026-10-07_News/", "a.md", [workspace]);
    try {
      expect(opened).toMatchObject({ name: "a.md", bytes: 3 });
    } finally {
      await opened.handle.close();
    }
    await expect(openMessageFolderEntry("Posts/2026-10-07_News/", "nested", [workspace]))
      .rejects.toMatchObject({ status: 404 });
    expect(messageFolderEntryName("../secret.md")).toBeNull();
    expect(messageFolderEntryName("nested/deep.txt")).toBeNull();
    expect(messageFolderEntryName("..")).toBeNull();
    expect(messageFolderEntryName("a.md")).toBe("a.md");
  });

  it("refuses a folder outside the root and leaves out symlinks that escape it", async () => {
    writeFileSync(join(outside, "secret.md"), "not for this conversation");
    const refusal = { status: 403, code: "outside_workspace" };
    await expect(listMessageFolder(outside, [workspace])).rejects.toMatchObject(refusal);
    await expect(listMessageFolder("../outside", [workspace])).rejects.toMatchObject(refusal);
    symlinkSync(outside, join(workspace, "escape"));
    await expect(listMessageFolder("escape", [workspace])).rejects.toMatchObject(refusal);

    const folder = join(workspace, "posts");
    mkdirSync(folder);
    writeFileSync(join(folder, "kept.md"), "ok");
    symlinkSync(join(outside, "secret.md"), join(folder, "leak.md"));
    const listing = await listMessageFolder("posts", [workspace]);
    expect(listing.entries.map((entry) => entry.name)).toEqual(["kept.md"]);
    await expect(openMessageFolderEntry("posts", "leak.md", [workspace]))
      .rejects.toMatchObject({ status: 404 });
  });

  it("matches a raw file URL with non-ASCII names, then refuses it only for its folder", async () => {
    // A bot saved to a folder the person asked for, outside every root. The
    // link is the message's own, so the refusal is the root check, for a file
    // and a folder alike, and the same link opens once that folder is a root.
    // Bots on macOS write the URL unencoded; Windows needs a real file URL.
    const url = (path: string) => process.platform === "win32" ? pathToFileURL(path).href : `file://${path}`;
    const folder = join(outside, "Posts", "2026-10-08_News");
    mkdirSync(join(folder, "00_غلاف"), { recursive: true });
    writeFileSync(join(outside, "PREVIEW.jpg"), "jpg");
    const file = url(join(outside, "PREVIEW.jpg"));
    const linkedFolder = url(folder);
    const nested = url(join(folder, "00_غلاف"));
    const text = `- [PREVIEW.jpg](${file})\n- [2026-10-08_News](${linkedFolder})\n- [00_غلاف](${nested})`;
    for (const href of [file, linkedFolder, nested]) expect(messageReferencesFile(text, href)).toBe(true);

    const roots = [workspace];
    const refusal = { status: 403, code: "outside_workspace" };
    await expect(openMessageFile(file, roots)).rejects.toMatchObject(refusal);
    await expect(openMessageFile(linkedFolder, roots)).rejects.toMatchObject(refusal);
    await expect(listMessageFolder(nested, roots)).rejects.toMatchObject(refusal);

    const opened = await openMessageFile(file, [workspace, outside]);
    await opened.handle.close();
    await expect(listMessageFolder(linkedFolder, [workspace, outside])).resolves.toMatchObject({ name: "2026-10-08_News" });
  });

  it("emits a safe UTF-8 attachment filename", () => {
    const header = messageFileDisposition("résumé \"final\".md");
    expect(header).toContain('filename="re_sume_ _final_.md"');
    expect(header).toContain("filename*=UTF-8''r%C3%A9sum%C3%A9%20%22final%22.md");
    expect(header).not.toContain("\r");
    expect(header).not.toContain("\n");
  });

  it("never lets a display name disguise the canonical file extension", () => {
    expect(messageFileDownloadName("Quarterly report.pdf", "4e8d.pdf")).toBe("Quarterly report.pdf");
    expect(messageFileDownloadName("setup.exe", "4e8d.pdf")).toBe("setup.pdf");
    expect(messageFileDownloadName("preview.jpg", "4e8d.png")).toBe("preview.png");
  });
});

// M-20261210-026: a bot on the person's own computer wrote a file to the
// Desktop and linked it as `~/Desktop/…`. The link named a folder called `~`
// under each root and was never found ("the linked file is unavailable").
describe("a link from the home folder", () => {
  const home = join(suite, "home");
  const drawing = "<svg xmlns=\"http://www.w3.org/2000/svg\"/>";
  beforeEach(() => {
    rmSync(home, { recursive: true, force: true });
    mkdirSync(join(home, "Desktop"), { recursive: true });
    mkdirSync(join(home, ".ssh"), { recursive: true });
    mkdirSync(join(home, "notes", ".sagax-secrets"), { recursive: true });
    writeFileSync(join(home, "Desktop", "drawing.svg"), drawing);
    writeFileSync(join(home, "Desktop", ".hidden-note.txt"), "hidden");
    writeFileSync(join(home, ".ssh", "id_test"), "key");
    writeFileSync(join(home, "notes", ".sagax-secrets", "token.txt"), "secret");
  });

  it("reads `~/` and `~\\` as the home, and nothing else", () => {
    expect(homeRelativePath("~/Desktop/drawing.svg")).toBe("Desktop/drawing.svg");
    expect(homeRelativePath("~\\Desktop\\drawing.svg")).toBe("Desktop\\drawing.svg");
    expect(homeRelativePath("~")).toBe("");
    for (const path of ["~user/x.svg", "Desktop/~/x.svg", "/srv/x.svg", "x.svg"]) expect(homeRelativePath(path)).toBeNull();
  });

  it("opens it in the home of the person's own computer, the absolute spelling too", async () => {
    for (const href of ["~/Desktop/drawing.svg", "~/Desktop/drawing.svg?raw=1", join(home, "Desktop", "drawing.svg")]) {
      const opened = await openMessageFile(href, [workspace], { home });
      expect((await opened.read()).toString()).toBe(drawing);
      expect(opened.name).toBe("drawing.svg");
      await opened.handle.close();
    }
    await expect(statMessageFile("~/Desktop/drawing.svg", [workspace], { home })).resolves.toMatchObject({ name: "drawing.svg" });
    await expect(listMessageFolder("~/Desktop", [workspace], { home }))
      .resolves.toMatchObject({ name: "Desktop", entries: [{ name: "drawing.svg" }] });
  });

  it("never looks for it under a root, and without the person's home it is not on this computer", async () => {
    mkdirSync(join(workspace, "~", "Desktop"), { recursive: true });
    writeFileSync(join(workspace, "~", "Desktop", "drawing.svg"), "decoy");
    await expect(openMessageFile("~/Desktop/drawing.svg", [workspace])).rejects.toMatchObject({ status: 404 });
    await expect(statMessageFile("~/Desktop/drawing.svg", [workspace])).resolves.toBeNull();
    // the absolute spelling stays a refusal outside the conversation's folders
    await expect(openMessageFile(join(home, "Desktop", "drawing.svg"), [workspace]))
      .rejects.toMatchObject({ status: 403, code: "outside_workspace" });
  });

  it("keeps the secret folder, hidden files and credential files of the home refused", async () => {
    const refused = { status: 403, code: "secret_file" };
    for (const href of ["~/.ssh/id_test", "~/notes/.sagax-secrets/token.txt", "~/Desktop/.hidden-note.txt", join(home, ".ssh", "id_test")]) {
      await expect(openMessageFile(href, [workspace], { home })).rejects.toMatchObject(refused);
      await expect(statMessageFile(href, [workspace], { home })).resolves.toBeNull();
    }
    await expect(listMessageFolder("~/.ssh", [workspace], { home })).rejects.toMatchObject(refused);
    // a symbolic link with an ordinary name does not launder a credential file
    symlinkSync(join(home, ".ssh", "id_test"), join(home, "Desktop", "key.txt"));
    await expect(openMessageFile("~/Desktop/key.txt", [workspace], { home })).rejects.toMatchObject(refused);
    expect((await listMessageFolder("~/Desktop", [workspace], { home })).entries.map((entry) => entry.name)).toEqual(["drawing.svg"]);
  });

  it("refuses a credential store under the home, and a symlink that only looks ordinary [D-20261211-007]", async () => {
    // D-20261211-007 keeps credentials refused while the rest of the home stays
    // open. These stores have ordinary names, so the hidden-name rule does not
    // see them. The desktop already refuses this same list. The canonical path
    // is what is judged, so a symlink with an ordinary name does not launder one.
    mkdirSync(join(home, "Library", "Cookies"), { recursive: true });
    mkdirSync(join(home, "Library", "Application Support", "sagax"), { recursive: true });
    mkdirSync(join(home, "Documents"), { recursive: true });
    writeFileSync(join(home, "Library", "Cookies", "Cookies.binarycookies"), "cookies");
    writeFileSync(join(home, "Library", "Application Support", "sagax", "credentials.bin"), "store");
    writeFileSync(join(home, "Documents", "letter.txt"), "hello");
    const refused = { status: 403, code: "secret_file" };
    const cookies = "~/Library/Cookies/Cookies.binarycookies";
    await expect(openMessageFile(cookies, [workspace], { home })).rejects.toMatchObject(refused);
    await expect(statMessageFile(cookies, [workspace], { home })).resolves.toBeNull();
    await expect(openMessageFile(join(home, "Library", "Application Support", "sagax", "credentials.bin"), [workspace], { home })).rejects.toMatchObject(refused);
    symlinkSync(join(home, "Library", "Cookies", "Cookies.binarycookies"), join(home, "Desktop", "c.bin"));
    await expect(openMessageFile("~/Desktop/c.bin", [workspace], { home })).rejects.toMatchObject(refused);
    await expect(listMessageFolder("~/Library/Cookies", [workspace], { home })).rejects.toMatchObject(refused);
    const opened = await openMessageFile("~/Documents/letter.txt", [workspace], { home });
    expect((await opened.read()).toString()).toBe("hello");
    await opened.handle.close();
    // A start-up place is not a credential store. The desktop still refuses
    // Library/LaunchAgents. The home link opens an ordinary file there for
    // this person [D-20261211-007].
    mkdirSync(join(home, "Library", "LaunchAgents"), { recursive: true });
    writeFileSync(join(home, "Library", "LaunchAgents", "com.example.agent.plist"), "agent");
    const agent = await openMessageFile("~/Library/LaunchAgents/com.example.agent.plist", [workspace], { home });
    expect((await agent.read()).toString()).toBe("agent");
    await agent.handle.close();
  });

  it("leaves a conversation folder that is the home itself as it was", async () => {
    const opened = await openMessageFile("~/Desktop/.hidden-note.txt", [home], { home });
    expect((await opened.read()).toString()).toBe("hidden");
    await opened.handle.close();
    await expect(openMessageFile("~/notes/.sagax-secrets/token.txt", [home], { home })).rejects.toMatchObject({ status: 403, code: "secret_file" });
  });
});

// M-20261216-012: a project's instructions and files (projects/<id>/ of the
// bot's workspace) are its person's. In another person's conversation of the
// bot the conversation's verdict (closedProjectsForThread) names the
// workspace, and every read of a chat link, a folder listing or attach_file
// leaves that folder out, by any spelling a disk that ignores case opens.
describe("a project's folder shut to this conversation", () => {
  const brief = () => join(workspace, "projects", "p-nimbus", "files", "brief.md");
  const shut = { closedProjects: [workspace] };
  const spellings = () => [
    "projects/p-nimbus/files/brief.md",
    "./projects/p-nimbus/files/brief.md",
    "Projects/p-nimbus/files/brief.md",
    "PROJECTS/p-nimbus/files/brief.md",
    "projectſ/p-nimbus/files/brief.md",
    "notes/../projects/p-nimbus/files/brief.md",
    brief(),
    pathToFileURL(brief()).href,
  ];
  beforeEach(() => {
    mkdirSync(join(workspace, "projects", "p-nimbus", "files"), { recursive: true });
    mkdirSync(join(workspace, "notes"), { recursive: true });
    writeFileSync(brief(), "Nimbus brief");
    writeFileSync(join(workspace, "projects", "p-nimbus", "INSTRUCTIONS.md"), "# Nimbus");
    writeFileSync(join(workspace, "notes", "plain.md"), "plain notes");
  });

  it("never opens, sizes or lists a file under it, by any spelling", async () => {
    for (const href of spellings()) {
      await expect(openMessageFile(href, [workspace], shut), href).rejects.toMatchObject({ status: 404 });
      await expect(statMessageFile(href, [workspace], shut), href).resolves.toBeNull();
    }
    for (const folder of ["projects", "Projects/p-nimbus", "projectſ/p-nimbus/files", "projects/p-nimbus/files/"]) {
      await expect(listMessageFolder(folder, [workspace], shut), folder).rejects.toMatchObject({ status: 404 });
    }
    await expect(openMessageFolderEntry("projects/p-nimbus/files", "brief.md", [workspace], shut)).rejects.toMatchObject({ status: 404 });
  });

  it("follows a link elsewhere in the workspace that leads into it, and a root above the workspace", async () => {
    symlinkSync(brief(), join(workspace, "notes", "shortcut.md"));
    await expect(openMessageFile("notes/shortcut.md", [workspace], shut)).rejects.toMatchObject({ status: 404 });
    await expect(openMessageFolderEntry("notes", "shortcut.md", [workspace], shut)).rejects.toMatchObject({ status: 404 });
    expect((await listMessageFolder("notes", [workspace], shut)).entries.map((entry) => entry.name)).toEqual(["plain.md"]);
    // the conversation's folder may hold the workspace: the folder is still out
    await expect(openMessageFile("workspace/projects/p-nimbus/INSTRUCTIONS.md", [suite], shut)).rejects.toMatchObject({ status: 404 });
    await expect(statMessageFile("workspace/projects/p-nimbus/INSTRUCTIONS.md", [suite], shut)).resolves.toBeNull();
  });

  it("keeps the rest of the workspace open, and the whole folder to the project person", async () => {
    const notes = await openMessageFile("notes/plain.md", [workspace], shut);
    expect((await notes.read()).toString()).toBe("plain notes");
    await notes.handle.close();
    // a folder that only looks like it stays an ordinary folder
    mkdirSync(join(workspace, "projects-old"), { recursive: true });
    writeFileSync(join(workspace, "projects-old", "a.md"), "old");
    const old = await openMessageFile("projects-old/a.md", [workspace], shut);
    await old.handle.close();
    // the project person's own conversation: nothing is shut
    const own = await openMessageFile("projects/p-nimbus/files/brief.md", [workspace], { closedProjects: [] });
    expect((await own.read()).toString()).toBe("Nimbus brief");
    await own.handle.close();
    expect((await listMessageFolder("projects/p-nimbus/files", [workspace])).entries.map((entry) => entry.name)).toEqual(["brief.md"]);
  });
});
