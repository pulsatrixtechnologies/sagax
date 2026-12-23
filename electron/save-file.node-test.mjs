import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { pathToFileURL } from "node:url";

import { citedFileCopy, collisionFreeDownloadPath, defaultSaveName, localFilesExist, openLocalFile, registerChatFileIpc, resolveSavablePath, revealDownloadWhenDone, revealInFolder, withSavableFile } from "./save-file.mjs";

// Creating a symlink on Windows needs elevation or developer mode, so the
// symlink cases only run where the runner can actually make one.
const canSymlink = (() => {
  const probe = fs.mkdtempSync(path.join(os.tmpdir(), "omb-symlink-probe-"));
  try {
    fs.symlinkSync(probe, path.join(probe, "link"));
    return true;
  } catch {
    return false;
  } finally {
    fs.rmSync(probe, { recursive: true, force: true });
  }
})();

let home;
let botHome;

before(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "omb-save-file-"));
  botHome = path.join(home, ".sagax");
  fs.mkdirSync(path.join(botHome, "workspaces", "bot"), { recursive: true });
  fs.writeFileSync(path.join(botHome, "workspaces", "bot", "report.docx"), "docx");
  fs.writeFileSync(path.join(home, "secret.txt"), "private");
});

after(() => {
  fs.rmSync(home, { recursive: true, force: true });
});

describe("save-file path validation", () => {
  it("accepts a file inside the bot home, as a path or a file:// URL", async () => {
    const file = path.join(botHome, "workspaces", "bot", "report.docx");
    // must be fs.promises.realpath, the same call the module makes: on Windows
    // the callback API leaves 8.3 short names ("RUNNER~1") that the promises
    // API expands ("runneradmin"), so mixing the two compares different strings
    const expected = await fs.promises.realpath(file);
    assert.equal(await resolveSavablePath(file, { home }), expected);
    assert.equal(await resolveSavablePath(pathToFileURL(file).href, { home }), expected);
  });

  it("accepts a file under a symlinked bot home", { skip: !canSymlink }, async () => {
    const realHome = fs.mkdtempSync(path.join(os.tmpdir(), "omb-real-home-"));
    const linkedHome = fs.mkdtempSync(path.join(os.tmpdir(), "omb-linked-home-"));
    const realBotHome = path.join(realHome, "bot-data");
    fs.mkdirSync(realBotHome, { recursive: true });
    fs.writeFileSync(path.join(realBotHome, "report.docx"), "docx");
    fs.symlinkSync(realBotHome, path.join(linkedHome, ".sagax"));

    const viaLink = path.join(linkedHome, ".sagax", "report.docx");
    assert.equal(await resolveSavablePath(viaLink, { home: linkedHome }), await fs.promises.realpath(viaLink));

    fs.rmSync(realHome, { recursive: true, force: true });
    fs.rmSync(linkedHome, { recursive: true, force: true });
  });

  it("rejects paths outside the bot home, including via traversal", async () => {
    const rejected = "Only files created by your bots can be saved";
    await assert.rejects(resolveSavablePath(path.join(home, "secret.txt"), { home }), { message: rejected });
    await assert.rejects(resolveSavablePath(path.join(botHome, "..", "secret.txt"), { home }), { message: rejected });
  });

  it("rejects a symlink inside the bot home pointing outside it", { skip: !canSymlink }, async () => {
    const escape = path.join(botHome, "escape.txt");
    fs.symlinkSync(path.join(home, "secret.txt"), escape);
    await assert.rejects(resolveSavablePath(escape, { home }), {
      message: "Only files created by your bots can be saved",
    });
    fs.rmSync(escape);
  });

  it("rejects empty, relative, and non-file targets", async () => {
    await assert.rejects(resolveSavablePath("", { home }), { message: "A file path is required" });
    await assert.rejects(resolveSavablePath("workspaces/bot/report.docx", { home }), { message: "That file path is invalid" });
    await assert.rejects(resolveSavablePath(path.join(botHome, "nope.docx"), { home }), { message: "That file no longer exists" });
    await assert.rejects(resolveSavablePath(path.join(botHome, "workspaces"), { home }), { message: "That path is not a file" });
  });
});

describe("save-file dialog default name", () => {
  it("suggests a name that does not overwrite an existing file", async () => {
    const downloads = fs.mkdtempSync(path.join(os.tmpdir(), "omb-downloads-"));
    const source = path.join(botHome, "workspaces", "bot", "report.docx");

    assert.equal(await defaultSaveName(downloads, source), path.join(downloads, "report.docx"));
    fs.writeFileSync(path.join(downloads, "report.docx"), "");
    assert.equal(await defaultSaveName(downloads, source), path.join(downloads, "report (2).docx"));
    fs.writeFileSync(path.join(downloads, "report (2).docx"), "");
    assert.equal(await defaultSaveName(downloads, source), path.join(downloads, "report (3).docx"));

    fs.rmSync(downloads, { recursive: true, force: true });
  });

  it("keeps the extension on the suggestion", async () => {
    const downloads = fs.mkdtempSync(path.join(os.tmpdir(), "omb-downloads-ext-"));
    const source = path.join(botHome, "workspaces", "bot", "report.docx");
    fs.writeFileSync(path.join(downloads, "report.docx"), "");

    assert.equal(path.extname(await defaultSaveName(downloads, source)), ".docx");

    fs.rmSync(downloads, { recursive: true, force: true });
  });
});

describe("attachment download destination", () => {
  it("uses Chromium-style suffixes without replacing an existing download", () => {
    const downloads = fs.mkdtempSync(path.join(os.tmpdir(), "omb-attachment-downloads-"));
    try {
      assert.equal(
        collisionFreeDownloadPath(downloads, "report.tar.gz"),
        path.join(downloads, "report.tar.gz"),
      );
      fs.writeFileSync(path.join(downloads, "report.tar.gz"), "first");
      assert.equal(
        collisionFreeDownloadPath(downloads, "report.tar.gz"),
        path.join(downloads, "report.tar (1).gz"),
      );
      fs.writeFileSync(path.join(downloads, "report.tar (1).gz"), "second");
      assert.equal(
        collisionFreeDownloadPath(downloads, "report.tar.gz"),
        path.join(downloads, "report.tar (2).gz"),
      );
    } finally {
      fs.rmSync(downloads, { recursive: true, force: true });
    }
  });

  it("keeps renderer-supplied directories outside the destination", () => {
    const downloads = fs.mkdtempSync(path.join(os.tmpdir(), "omb-attachment-basename-"));
    try {
      assert.equal(
        collisionFreeDownloadPath(downloads, "../../outside.txt"),
        path.join(downloads, "outside.txt"),
      );
    } finally {
      fs.rmSync(downloads, { recursive: true, force: true });
    }
  });

  it("is installed on the default session before the primary window is created", () => {
    const main = fs.readFileSync(new URL("./main.mjs", import.meta.url), "utf8");
    const handler = main.indexOf('session.defaultSession.on("will-download"');
    assert.notEqual(handler, -1);
    assert.match(main.slice(handler), /item\.setSavePath\(collisionFreeDownloadPath\(/);
    assert.match(main.slice(handler), /revealDownloadWhenDone\(item, /);
    assert.ok(handler < main.indexOf("createWindow();"));
  });

  it("reveals only a completed download at its actual save path", () => {
    const revealed = [];
    for (const state of ["completed", "cancelled", "interrupted"]) {
      const item = new EventEmitter();
      item.getSavePath = () => `/downloads/report-${state}.txt`;
      revealDownloadWhenDone(item, (filePath) => revealed.push(filePath));
      item.emit("done", {}, state);
    }
    assert.deepEqual(revealed, ["/downloads/report-completed.txt"]);
  });
});

describe("save-file source handles", () => {
  it("copies from the validated open handle", async () => {
    const source = path.join(botHome, "workspaces", "bot", "report.docx");
    const destination = path.join(home, "copied-report.docx");
    await withSavableFile(source, { home }, ({ copyTo }) => copyTo(destination));
    assert.equal(fs.readFileSync(destination, "utf8"), "docx");
    fs.rmSync(destination);
  });

  it("does not follow a symlink swap after the source is opened", { skip: !canSymlink || process.platform === "win32" }, async () => {
    const source = path.join(botHome, "workspaces", "bot", "report.docx");
    const moved = `${source}.moved`;
    const destination = path.join(home, "swapped-report.docx");
    await withSavableFile(source, { home }, async ({ copyTo }) => {
      fs.renameSync(source, moved);
      fs.symlinkSync(path.join(home, "secret.txt"), source);
      await copyTo(destination);
      assert.equal(fs.readFileSync(destination, "utf8"), "docx");
    }).finally(() => {
      if (fs.existsSync(source)) fs.rmSync(source);
      if (fs.existsSync(moved)) fs.renameSync(moved, source);
      if (fs.existsSync(destination)) fs.rmSync(destination);
    });
  });

  it("rejects a validation-to-open identity swap on Windows", async () => {
    const source = path.join(botHome, "workspaces", "bot", "report.docx");
    // These IDs are distinct BigInts but collapse to the same Number. The
    // options assertions below make the precision guarantee executable.
    const expected = { dev: 1n, ino: 9007199254740992n, isFile: () => true };
    const opened = { dev: 1n, ino: 9007199254740993n, isFile: () => true };
    let closed = false;
    let statOptions;
    let handleStatOptions;
    const fsp = {
      realpath: async (target) => target,
      stat: async (_target, options) => {
        statOptions = options;
        return expected;
      },
      open: async () => ({
        stat: async (options) => {
          handleStatOptions = options;
          return opened;
        },
        close: async () => {
          closed = true;
        },
      }),
    };

    await assert.rejects(
      withSavableFile(source, { home, fsp, platform: "win32" }, async () => {}),
      { message: "That file changed while it was being opened" },
    );
    assert.equal(closed, true);
    assert.deepEqual(statOptions, { bigint: true });
    assert.deepEqual(handleStatOptions, { bigint: true });
  });
});

describe("Show in folder for a file outside the workspace", () => {
  // Stands in for Electron's shell: revealing is the only thing that may
  // happen to the path, and only after it has been validated.
  const shell = () => {
    const shown = [];
    return { shown, reveal: (target) => shown.push(target) };
  };

  it("reveals an existing file or folder by its normalised absolute path", async () => {
    const file = path.join(home, "secret.txt");
    const spelled = path.join(home, "workspace-elsewhere", "..", "secret.txt");
    const { shown, reveal } = shell();
    assert.equal(await revealInFolder(spelled, { reveal }), "shown");
    assert.equal(await revealInFolder(botHome, { reveal }), "shown");
    assert.deepEqual(shown, [file, botHome]);
  });

  it("opens a directory in the file manager while files remain selected in their parent", async () => {
    const { shown, reveal } = shell();
    const opened = [];
    const openDirectory = async (target) => { opened.push(target); return ""; };
    assert.equal(await revealInFolder(botHome, { reveal, openDirectory }), "shown");
    assert.deepEqual(opened, [botHome]);
    assert.deepEqual(shown, []);
    assert.equal(await revealInFolder(botHome, { reveal, openDirectory: async () => "unavailable" }), "failed");
  });

  it("shows a package directory (an .app bundle) in its parent instead of opening it", async () => {
    const { shown, reveal } = shell();
    const opened = [];
    const bundle = path.join(home, "Tool.app");
    fs.mkdirSync(bundle, { recursive: true });
    assert.equal(await revealInFolder(bundle, { reveal, openDirectory: async (target) => { opened.push(target); return ""; } }), "shown");
    assert.deepEqual(opened, []);
    assert.deepEqual(shown, [bundle]);
  });

  it("says a missing file is missing and reveals nothing", async () => {
    const { shown, reveal } = shell();
    assert.equal(await revealInFolder(path.join(home, "gone.js"), { reveal }), "missing");
    assert.deepEqual(shown, []);
  });

  it("refuses relative paths, URLs and network shares without touching the disk", async () => {
    const { shown, reveal } = shell();
    const fsp = { stat: () => assert.fail("an invalid path must not be looked up") };
    for (const rawPath of ["secret.txt", "../secret.txt", pathToFileURL(path.join(home, "secret.txt")).href,
      "https://example.com/x", "//server/share/x", "", "\0", null, 42]) {
      assert.equal(await revealInFolder(rawPath, { reveal, fsp }), "invalid", String(rawPath));
    }
    for (const rawPath of ["\\\\server\\share\\x.js", "\\\\?\\C:\\x.js", "C:relative.js", "file:///C:/x.js"]) {
      assert.equal(await revealInFolder(rawPath, { reveal, fsp, pathApi: path.win32 }), "invalid", rawPath);
    }
    assert.deepEqual(shown, []);
  });

  it("accepts a Windows drive path like the one in the report", async () => {
    const { shown, reveal } = shell();
    const fsp = { stat: async () => ({ isFile: () => true, isDirectory: () => false }) };
    const rawPath = "C:\\Users\\Maus\\_draft\\..\\_draft\\ollama-gen.js";
    assert.equal(await revealInFolder(rawPath, { reveal, fsp, pathApi: path.win32 }), "shown");
    assert.deepEqual(shown, ["C:\\Users\\Maus\\_draft\\ollama-gen.js"]);
  });
});

describe("Open a file a bot named in a message", () => {
  // Stands in for shell.openPath: nothing on this computer is really opened.
  const shell = (error = "") => {
    const opened = [];
    return { opened, open: async (target) => { opened.push(target); return error; } };
  };

  it("opens an existing file, expanding ~ to the home folder", async () => {
    const { opened, open } = shell();
    assert.equal(await openLocalFile(path.join(home, "secret.txt"), { open }), "opened");
    assert.equal(await openLocalFile("~/secret.txt", { open, home }), "opened");
    assert.deepEqual(opened, [path.join(home, "secret.txt"), path.join(home, "secret.txt")]);
  });

  it("says missing, failed or invalid without opening anything it should not", async () => {
    const { opened, open } = shell();
    assert.equal(await openLocalFile(path.join(home, "gone.html"), { open }), "missing");
    assert.equal(await openLocalFile("secret.txt", { open, home }), "invalid");
    assert.equal(await openLocalFile("https://example.com/x.html", { open, home }), "invalid");
    assert.equal(await openLocalFile("~/secret.txt", { open }), "invalid");
    assert.deepEqual(opened, []);
    const failing = shell("No application knows how to open it");
    assert.equal(await openLocalFile(path.join(home, "secret.txt"), { open: failing.open }), "failed");
  });

  it("lists which paths exist here, as absolute paths", async () => {
    const found = await localFilesExist([path.join(home, "secret.txt"), "~/secret.txt", "~/gone.html", "relative.txt", 42], { home });
    assert.deepEqual(found, [path.join(home, "secret.txt"), path.join(home, "secret.txt"), null, null, null]);
    assert.deepEqual(await localFilesExist("nope", { home }), []);
  });
});

for (const alias of ["same path", "hard link"]) {
  it(`keeps the source intact when saved onto itself by ${alias}`, async () => {
    const source = path.join(botHome, alias + ".txt");
    const bytes = Buffer.alloc(512 * 1024, 65);
    fs.writeFileSync(source, bytes);
    const destination = alias === "same path" ? source : source + ".link";
    if (destination !== source) fs.linkSync(source, destination);
    await withSavableFile(source, { home }, ({ copyTo }) => copyTo(destination));
    assert.equal(fs.statSync(source).size, bytes.length);
    assert.ok(fs.readFileSync(source).equals(bytes));
  });
}

it("copies a cited file byte for byte and keeps it intact on cancellation or self-copy", async () => {
  const source = path.join(home, "sample.bin");
  const destination = path.join(home, "duplicate.bin");
  const bytes = Buffer.from([0, 255, 10, 13, 128, 42]);
  fs.writeFileSync(source, bytes);
  const copy = (target) => citedFileCopy("~/sample.bin", { home, choose: async () => target });
  assert.equal(await citedFileCopy("~/sample.bin", { home }), "available");
  assert.equal(await copy(null), "cancelled");
  assert.equal(fs.existsSync(destination), false);
  assert.equal(await copy(path.join(home, "deleted-folder", "sample.bin")), "failed");
  assert.equal(await copy(destination), "saved");
  assert.deepEqual(fs.readFileSync(destination), bytes);
  assert.equal(await copy(source), "saved");
  assert.deepEqual(fs.readFileSync(source), bytes);
  fs.unlinkSync(source);
  assert.equal(await copy(destination), "missing");
  assert.deepEqual(fs.readFileSync(destination), bytes);
  assert.equal(await citedFileCopy(home, { home }), "missing");
});


it("keeps protected files out of the native chooser", async () => {
  const hidden = path.join(home, ".hidden.txt");
  fs.writeFileSync(hidden, "fixture");
  const choose = () => assert.fail("unexpected dialog");
  assert.equal(await citedFileCopy(hidden, { home, choose }), "missing");
  assert.equal(await citedFileCopy(path.join(home, "secret.txt"), { home, choose }), "missing");
  assert.equal(await citedFileCopy(path.join(botHome, "workspaces", "bot", "report.docx"), { home }), "available");
});

it("checks the active connection on each chat file request", async () => {
  const handlers = new Map();
  let remote = false;
  registerChatFileIpc({
    ipcMain: { handle: (channel, handler) => handlers.set(channel, handler) },
    desktopUiOnly: (channel, handler) => {
      assert.equal(channel, "desktop:cited-copy");
      return handler;
    },
    localOnly: (channel, handler) => {
      assert.ok(["desktop:open-file", "desktop:files-exist"].includes(channel));
      return handler;
    },
    home,
    isRemote: () => remote,
  });
  const file = path.join(home, "chat-link.txt");
  fs.writeFileSync(file, "example");
  const copy = handlers.get("desktop:cited-copy");
  assert.equal(await copy({}, file, false), "available");
  remote = true;
  assert.equal(await copy({}, file, true), "failed");
  assert.deepEqual(await handlers.get("desktop:files-exist")({}, [file]), []);
  await assert.rejects(handlers.get("desktop:open-file")({}, file), /connected to/);
});
