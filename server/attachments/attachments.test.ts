// attachments.ts: save + read-back, the mime allowlist, size ceiling, and
// the name-lock that keeps the serving route inside the attachments dir.
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  truncateSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { link, unlink } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("node:fs/promises", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs/promises")>();
  return { ...fs, link: vi.fn(fs.link), unlink: vi.fn(fs.unlink) };
});
vi.mock("node:fs", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs")>();
  return { ...fs, unlinkSync: vi.fn(fs.unlinkSync), writeFileSync: vi.fn(fs.writeFileSync) };
});
const realUnlink = (await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises")).unlink;
const realLink = (await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises")).link;
const realUnlinkSync = (await vi.importActual<typeof import("node:fs")>("node:fs")).unlinkSync;
const realWriteFileSync = (await vi.importActual<typeof import("node:fs")>("node:fs")).writeFileSync;
afterEach(() => {
  vi.mocked(unlink).mockReset().mockImplementation(realUnlink);
  vi.mocked(link).mockReset().mockImplementation(realLink);
  vi.mocked(unlinkSync).mockReset().mockImplementation(realUnlinkSync);
  vi.mocked(writeFileSync).mockReset().mockImplementation(realWriteFileSync);
});

// The module reads DATA_DIR at import time, so the env var must be set
// before the import is evaluated.
const DATA_ROOT = mkdtempSync(join(tmpdir(), "sagax-attachments-"));
process.env.SAGAX_DATA_DIR = join(DATA_ROOT, "data");

const {
  ATTACHMENTS_DIR,
  ATTACHMENTS_MAX_BYTES,
  ATTACHMENT_PARTIAL_MAX_AGE_MS,
  FILE_MAX_BYTES,
  IMAGE_AGGREGATE_MAX_BYTES,
  MESSAGE_IMAGE_MAX_COUNT,
  VIDEO_MAX_BYTES,
  ARCHIVE_MAX_BYTES,
  isArchiveAttachment,
  maxBytesForAttachment,
  maxBytesForFileMime,
  IMAGE_MAX_BYTES,
  fileMaxBytes,
  imageMaxBytes,
  __resetAttachmentAccountingForTests,
  cleanupStaleAttachmentPartials,
  deleteAttachment,
  BOT_ARCHIVE_DOWNLOAD_MIMES,
  extensionForFileMime,
  extensionForMime,
  storedFileType,
  parseAudioRange,
  readAttachment,
  sanitizeSharedFileName,
  saveAudio,
  saveFile,
  saveImage,
  saveImageUpload,
  validateAttachmentUploadId,
} = await import("./attachments.ts");
const { setSharedHost } = await import("../host-kind.ts");

// The cache tracks committed bytes in memory; anything that mutates
// ATTACHMENTS_DIR directly on disk (rmSync/truncateSync/writeFileSync, all
// used below to force quota states without a real 512MiB file) must reset it
// so the next quota check rescans instead of trusting stale counts.
function resetDir() {
  rmSync(ATTACHMENTS_DIR, { recursive: true, force: true });
  __resetAttachmentAccountingForTests();
}

const UPLOAD_A = "11111111-1111-4111-8111-111111111111";
const UPLOAD_B = "22222222-2222-4222-8222-222222222222";

describe("#1098: attachment ceilings by host", () => {
  afterEach(() => setSharedHost(true));

  it("keeps the better image ceilings and accepts 250 MB files on either host", () => {
    expect(imageMaxBytes(true)).toBe(IMAGE_MAX_BYTES);
    expect(fileMaxBytes(true)).toBe(FILE_MAX_BYTES);
    expect(imageMaxBytes(false)).toBe(90 * 1024 * 1024);
    expect(fileMaxBytes(false)).toBe(ARCHIVE_MAX_BYTES);
    setSharedHost(false);
    expect(maxBytesForFileMime("application/pdf")).toBe(ARCHIVE_MAX_BYTES);
    expect(maxBytesForAttachment("a.pdf")).toBe(ARCHIVE_MAX_BYTES);
    setSharedHost(true);
    expect(maxBytesForFileMime("application/pdf")).toBe(FILE_MAX_BYTES);
  });
});

describe("extensionForMime", () => {
  it("maps the accepted image mimes to extensions", () => {
    expect(extensionForMime("image/png")).toBe(".png");
    expect(extensionForMime("image/jpeg")).toBe(".jpg");
    expect(extensionForMime("image/gif")).toBe(".gif");
    expect(extensionForMime("image/webp")).toBe(".webp");
  });

  it("tolerates parameters and casing", () => {
    expect(extensionForMime("Image/PNG; charset=binary")).toBe(".png");
    expect(extensionForMime("  image/webp  ")).toBe(".webp");
  });

  it("refuses everything else — including svg, which executes script", () => {
    expect(extensionForMime("image/svg+xml")).toBeNull();
    expect(extensionForMime("text/plain")).toBeNull();
    expect(extensionForMime(undefined)).toBeNull();
  });
});

describe("saveImage", () => {
  beforeEach(() => {
    resetDir();
  });
  afterEach(() => {
    resetDir();
  });

  it("persists bytes under the attachments dir with a generated name", () => {
    const saved = saveImage(Buffer.from("png-bytes"), "image/png");
    expect(saved.path.startsWith(ATTACHMENTS_DIR)).toBe(true);
    expect(saved.path.endsWith(".png")).toBe(true);
    expect(saved.bytes).toBe(9);
    expect(saved.mime).toBe("image/png");
    if (process.platform !== "win32") {
      expect(statSync(ATTACHMENTS_DIR).mode & 0o777).toBe(0o700);
      expect(statSync(saved.path).mode & 0o777).toBe(0o600);
    }
  });

  it("round-trips through readAttachment with the right mime", () => {
    const saved = saveImage(Buffer.from("gif!"), "image/gif");
    const name = saved.path.split(/[\\/]/).pop()!;
    const back = readAttachment(name);
    expect(back?.bytes.toString()).toBe("gif!");
    expect(back?.mime).toBe("image/gif");
  });

  it("rejects unsupported mimes, empty bodies, and oversize bodies", () => {
    expect(() => saveImage(Buffer.from("x"), "image/svg+xml")).toThrow(/unsupported image type/);
    expect(() => saveImage(Buffer.alloc(0), "image/png")).toThrow(/empty/);
    expect(() => saveImage(Buffer.alloc(IMAGE_MAX_BYTES + 1), "image/png")).toThrow(/exceeds/);
  });

  it("makes UUID-keyed image retries idempotent without changing legacy callers", () => {
    const first = saveImage(Buffer.from("same"), "image/png", UPLOAD_A);
    const retry = saveImage(Buffer.from("same"), "image/png", UPLOAD_A.toUpperCase());
    expect(retry).toEqual(first);
    expect(readdirSync(ATTACHMENTS_DIR).filter((name) => !name.startsWith("."))).toEqual([`${UPLOAD_A}.png`]);

    expect(() => saveImage(Buffer.from("different"), "image/png", UPLOAD_A)).toThrow(/different image bytes/);
    expect(() => saveImage(Buffer.from("same"), "image/jpeg", UPLOAD_A)).toThrow(/another content type/);

    const legacyOne = saveImage(Buffer.from("same"), "image/png");
    const legacyTwo = saveImage(Buffer.from("same"), "image/png");
    expect(legacyOne.path).not.toBe(legacyTwo.path);
  });

  it("validates upload IDs before they can become filenames", () => {
    expect(validateAttachmentUploadId(UPLOAD_A.toUpperCase())).toBe(UPLOAD_A);
    for (const value of ["", "short", "../../escape", `${UPLOAD_A}.png`, "00000000-0000-0000-0000-000000000000"]) {
      expect(() => validateAttachmentUploadId(value)).toThrow(/UUID/);
    }
  });
});

describe("saveAudio", () => {
  beforeEach(() => {
    resetDir();
  });
  afterEach(() => {
    resetDir();
  });

  it("persists an mp3 under the attachments dir with a generated name", () => {
    const saved = saveAudio(Buffer.from("mp3-bytes"), "audio/mpeg");
    expect(saved.path.startsWith(ATTACHMENTS_DIR)).toBe(true);
    expect(saved.path.endsWith(".mp3")).toBe(true);
    expect(saved.bytes).toBe(9);
    expect(saved.mime).toBe("audio/mpeg");
    if (process.platform !== "win32") expect(statSync(saved.path).mode & 0o777).toBe(0o600);
    expect(readFileSync(saved.path).toString()).toBe("mp3-bytes");
    expect(readdirSync(ATTACHMENTS_DIR)).toEqual([saved.path.split(/[\\/]/).pop()!]);
  });

  it("serves a saved note back through readAttachment as audio/mpeg", () => {
    const saved = saveAudio(Buffer.from("mp3-note!"), "audio/mpeg");
    const name = saved.path.split(/[\\/]/).pop()!;
    const back = readAttachment(name);
    expect(back?.bytes.toString()).toBe("mp3-note!");
    expect(back?.mime).toBe("audio/mpeg");
  });

  it("normalizes mime parameters and casing", () => {
    const saved = saveAudio(Buffer.from("x"), "Audio/MPEG; charset=binary");
    expect(saved.mime).toBe("audio/mpeg");
    expect(saved.path.endsWith(".mp3")).toBe(true);
  });

  it("rejects other audio mimes, empty bodies, and oversize bodies", () => {
    expect(() => saveAudio(Buffer.from("x"), "audio/wav")).toThrow(/unsupported audio type/);
    expect(() => saveAudio(Buffer.alloc(0), "audio/mpeg")).toThrow(/empty/);
    expect(() => saveAudio(Buffer.alloc(FILE_MAX_BYTES + 1), "audio/mpeg")).toThrow(/exceeds/);
  });

  it("rejects at the aggregate ceiling without leaving partials and releases its reservation", () => {
    const referenced = saveImage(Buffer.from("x"), "image/png");
    truncateSync(referenced.path, ATTACHMENTS_MAX_BYTES);
    __resetAttachmentAccountingForTests();

    try {
      saveAudio(Buffer.from("y"), "audio/mpeg");
      throw new Error("expected quota rejection");
    } catch (error) {
      expect(error).toMatchObject({ status: 507 });
      expect(error).toHaveProperty("message", expect.stringMatching(/storage is full/));
      expect(error).toHaveProperty("message", expect.stringContaining("attachments folder in the workspace data directory"));
    }
    expect(readdirSync(ATTACHMENTS_DIR).every((name) => !name.endsWith(".partial"))).toBe(true);

    truncateSync(referenced.path, 4);
    __resetAttachmentAccountingForTests();
    const note = saveAudio(Buffer.from("note"), "audio/mpeg");
    expect(statSync(note.path).size).toBe(4);
  });

  it("cleans up its partial and reservation when the write fails", () => {
    vi.mocked(writeFileSync).mockImplementationOnce(() => {
      throw new Error("disk full");
    });
    expect(() => saveAudio(Buffer.from("note"), "audio/mpeg")).toThrow(/disk full/);
    expect(readdirSync(ATTACHMENTS_DIR).every((name) => !name.endsWith(".partial"))).toBe(true);
    expect(() => saveAudio(Buffer.from("note"), "audio/mpeg")).not.toThrow();
  });
});

describe("aggregate attachment storage", () => {
  beforeEach(() => {
    resetDir();
  });
  afterEach(() => {
    resetDir();
  });

  it("rejects new data at the aggregate ceiling without pruning committed attachments", () => {
    const referenced = saveImage(Buffer.from("x"), "image/png");
    truncateSync(referenced.path, ATTACHMENTS_MAX_BYTES);
    __resetAttachmentAccountingForTests();

    try {
      saveImage(Buffer.from("y"), "image/png");
      throw new Error("expected quota rejection");
    } catch (error) {
      expect(error).toMatchObject({ status: 507 });
      expect(error).toHaveProperty("message", expect.stringMatching(/storage is full/));
    }
    expect(existsSync(referenced.path)).toBe(true);
    expect(statSync(referenced.path).size).toBe(ATTACHMENTS_MAX_BYTES);
    expect(readdirSync(ATTACHMENTS_DIR)).toEqual([referenced.path.split(/[\\/]/).pop()!]);
  });

  it("counts concurrent reservations so uploads cannot race past the ceiling", async () => {
    const existing = saveImage(Buffer.from("x"), "image/png");
    truncateSync(existing.path, ATTACHMENTS_MAX_BYTES - 5);
    __resetAttachmentAccountingForTests();

    const first = saveFile((async function* () {
      yield Buffer.from("four");
    })(), "first.txt", "text/plain", { expectedBytes: 4 });

    expect(() => saveImage(Buffer.from("xx"), "image/png")).toThrow(/storage is full/);
    await expect(first).resolves.toMatchObject({ bytes: 4 });
  });

  it("lets an unknown-length stream use the exact space left below a reservation increment", async () => {
    const existing = saveImage(Buffer.from("x"), "image/png");
    truncateSync(existing.path, ATTACHMENTS_MAX_BYTES - 2);
    __resetAttachmentAccountingForTests();

    const saved = await saveFile((async function* () {
      yield Buffer.from("a");
    })(), "last-byte.txt", "text/plain");
    expect(saved.bytes).toBe(1);
    expect(() => saveImage(Buffer.from("b"), "image/png")).not.toThrow();
  });

  it("releases reservations and removes partials after failed uploads", async () => {
    const existing = saveImage(Buffer.from("x"), "image/png");
    truncateSync(existing.path, ATTACHMENTS_MAX_BYTES - 3);
    __resetAttachmentAccountingForTests();

    await expect(saveFile((async function* () {})(), "empty.txt", "text/plain", { expectedBytes: 3 }))
      .rejects.toThrow(/empty file/);
    expect(() => saveImage(Buffer.from("123"), "image/png")).not.toThrow();
    expect(readdirSync(ATTACHMENTS_DIR).every((name) => !name.endsWith(".partial"))).toBe(true);
  });

  it("cleans only stale upload partials, never committed or active-looking files", () => {
    saveImage(Buffer.from("kept"), "image/png", UPLOAD_A);
    const stale = `${ATTACHMENTS_DIR}/.openmaus-upload-${UPLOAD_A}-${UPLOAD_B}.partial`;
    const fresh = `${ATTACHMENTS_DIR}/.openmaus-upload-${UPLOAD_B}-${UPLOAD_A}.partial`;
    const unrelated = `${ATTACHMENTS_DIR}/notes.partial`;
    writeFileSync(stale, "stale");
    writeFileSync(fresh, "fresh");
    writeFileSync(unrelated, "not ours");
    const now = Date.now();
    const old = new Date(now - ATTACHMENT_PARTIAL_MAX_AGE_MS - 1_000);
    utimesSync(stale, old, old);

    expect(cleanupStaleAttachmentPartials(now)).toBe(1);
    expect(existsSync(stale)).toBe(false);
    expect(existsSync(fresh)).toBe(true);
    expect(existsSync(unrelated)).toBe(true);
    expect(existsSync(`${ATTACHMENTS_DIR}/${UPLOAD_A}.png`)).toBe(true);
  });

  it("counts fresh crash leftovers against quota, then reclaims them once a cleanup sweep runs", () => {
    const existing = saveImage(Buffer.from("x"), "image/png");
    truncateSync(existing.path, ATTACHMENTS_MAX_BYTES - 2);
    __resetAttachmentAccountingForTests();
    const orphan = `${ATTACHMENTS_DIR}/.openmaus-upload-${UPLOAD_A}-${UPLOAD_B}.partial`;
    writeFileSync(orphan, "xx");

    expect(() => saveImage(Buffer.from("y"), "image/png")).toThrow(/storage is full/);
    const old = new Date(Date.now() - ATTACHMENT_PARTIAL_MAX_AGE_MS - 1_000);
    utimesSync(orphan, old, old);
    // Reservation checks no longer rescan the directory on every call (that
    // was the PERF-03 hot loop); a stale partial is reclaimed by an explicit
    // cleanup sweep, not automatically on the next quota check.
    expect(cleanupStaleAttachmentPartials()).toBe(1);
    expect(() => saveImage(Buffer.from("y"), "image/png")).not.toThrow();
    expect(existsSync(orphan)).toBe(false);
  });

  it("reclaims an inactive partial immediately when its upload ID retries", async () => {
    const existing = saveImage(Buffer.from("x"), "image/png");
    truncateSync(existing.path, ATTACHMENTS_MAX_BYTES - 3);
    __resetAttachmentAccountingForTests();
    const orphan = `${ATTACHMENTS_DIR}/.openmaus-upload-${UPLOAD_A}-${UPLOAD_B}.partial`;
    writeFileSync(orphan, "old");

    const saved = await saveFile((async function* () {
      yield Buffer.from("new");
    })(), "retry.txt", "text/plain", { uploadId: UPLOAD_A, expectedBytes: 3 });
    expect(saved.path.endsWith(`${UPLOAD_A}.txt`)).toBe(true);
    expect(existsSync(orphan)).toBe(false);
  });

  it("frees quota after deleteAttachment, without a rescan, for a file the cache already knows about", () => {
    const first = saveImage(Buffer.from("x"), "image/png");
    truncateSync(first.path, ATTACHMENTS_MAX_BYTES - 2);
    __resetAttachmentAccountingForTests();
    expect(() => saveImage(Buffer.from("yyy"), "image/png")).toThrow(/storage is full/);

    deleteAttachment(first.path);
    expect(existsSync(first.path)).toBe(false);
    const second = saveImage(Buffer.from("yyy"), "image/png");
    expect(second.bytes).toBe(3);
    expect(readdirSync(ATTACHMENTS_DIR)).toEqual([second.path.split(/[\\/]/).pop()!]);
  });

  it("deletes a stored file reached through a symlink to the attachments folder", () => {
    const first = saveImage(Buffer.from("symlink-target"), "image/png");
    const linkedDir = join(DATA_ROOT, "attachments-via-link");
    try { unlinkSync(linkedDir); } catch { /* none */ }
    symlinkSync(ATTACHMENTS_DIR, linkedDir);
    const viaLink = join(linkedDir, basename(first.path));
    expect(existsSync(viaLink)).toBe(true);
    deleteAttachment(viaLink);
    expect(existsSync(first.path)).toBe(false);
    expect(existsSync(viaLink)).toBe(false);
  });

  it("leaves a file outside the attachments folder where it is, and moves no quota", () => {
    const first = saveImage(Buffer.from("x"), "image/png");
    truncateSync(first.path, ATTACHMENTS_MAX_BYTES - 2);
    __resetAttachmentAccountingForTests();
    expect(() => saveImage(Buffer.from("yyy"), "image/png")).toThrow(/storage is full/);

    // a caller's path elsewhere on the machine: not ours to unlink, and its
    // bytes were never in this store's quota, however large the file is
    const elsewhere = join(mkdtempSync(join(tmpdir(), "sagax-not-attachments-")), "large.bin");
    writeFileSync(elsewhere, "x");
    truncateSync(elsewhere, ATTACHMENTS_MAX_BYTES);
    deleteAttachment(elsewhere);
    expect(existsSync(elsewhere)).toBe(true);

    // a path that walks out of the store by name is refused the same way
    const neighbour = join(ATTACHMENTS_DIR, "..", "attachments-neighbour");
    mkdirSync(neighbour, { recursive: true });
    const escaped = join(neighbour, "x.png");
    writeFileSync(escaped, "not an upload");
    deleteAttachment(escaped);
    expect(existsSync(escaped)).toBe(true);

    // the quota the store counts is untouched: the same save that had just
    // been refused is refused again, and not because a big unlink freed room
    expect(() => saveImage(Buffer.from("yyy"), "image/png")).toThrow(/storage is full/);
    // and a stored file still deletes, so the guard is not a blanket refusal
    deleteAttachment(first.path);
    expect(existsSync(first.path)).toBe(false);
    expect(saveImage(Buffer.from("yyy"), "image/png").bytes).toBe(3);
  });

  it("frees quota for a file deleted outside the app once the store looks full", () => {
    const first = saveImage(Buffer.from("x"), "image/png");
    truncateSync(first.path, ATTACHMENTS_MAX_BYTES - 2);
    __resetAttachmentAccountingForTests();
    expect(() => saveImage(Buffer.from("yyy"), "image/png")).toThrow(/storage is full/);

    realUnlinkSync(first.path);
    expect(saveImage(Buffer.from("yyy"), "image/png").bytes).toBe(3);
  });

  it.each([1, 2])("counts a committed upload after %i partial-cleanup failures and an idempotent retry", async (failures) => {
    const existing = saveImage(Buffer.from("x"), "image/png");
    truncateSync(existing.path, ATTACHMENTS_MAX_BYTES - 3);
    __resetAttachmentAccountingForTests();
    const cleanupError = Object.assign(new Error("partial file is locked"), { code: "EPERM" });
    for (let attempt = 0; attempt < failures; attempt++) {
      vi.mocked(unlink).mockRejectedValueOnce(cleanupError);
    }
    const chunks = async function* () { yield Buffer.from("xx"); };

    await expect(saveFile(chunks(), "retry.txt", "text/plain", { uploadId: UPLOAD_A }))
      .rejects.toThrow("partial file is locked");
    expect(readFileSync(join(ATTACHMENTS_DIR, `${UPLOAD_A}.txt`), "utf8")).toBe("xx");
    expect(readdirSync(ATTACHMENTS_DIR).filter((name) => name.endsWith(".partial"))).toHaveLength(failures - 1);

    await expect(saveFile(chunks(), "retry.txt", "text/plain", { uploadId: UPLOAD_A }))
      .resolves.toMatchObject({ bytes: 2 });
    expect(readdirSync(ATTACHMENTS_DIR).some((name) => name.endsWith(".partial"))).toBe(false);
    expect(() => saveImage(Buffer.from("y"), "image/png")).not.toThrow();
    expect(() => saveImage(Buffer.from("z"), "image/png")).toThrow(/storage is full/);
  });

  it.each([1, 2])("counts an image after %i partial-cleanup failures and an idempotent retry", async (failures) => {
    const existing = saveImage(Buffer.from("x"), "image/png");
    truncateSync(existing.path, ATTACHMENTS_MAX_BYTES - 3);
    __resetAttachmentAccountingForTests();
    for (let attempt = 0; attempt < failures; attempt++) {
      vi.mocked(unlinkSync).mockImplementationOnce(() => {
        throw Object.assign(new Error("partial file is locked"), { code: "EPERM" });
      });
    }

    expect(() => saveImage(Buffer.from("xx"), "image/png", UPLOAD_A)).toThrow("partial file is locked");
    expect(readFileSync(join(ATTACHMENTS_DIR, `${UPLOAD_A}.png`), "utf8")).toBe("xx");
    expect(readdirSync(ATTACHMENTS_DIR).filter((name) => name.endsWith(".partial"))).toHaveLength(failures - 1);
    await expect(saveImageUpload(Buffer.from("xx"), "image/png", UPLOAD_A)).resolves.toMatchObject({ bytes: 2 });
    expect(readdirSync(ATTACHMENTS_DIR).some((name) => name.endsWith(".partial"))).toBe(false);
    expect(() => saveImage(Buffer.from("y"), "image/png")).not.toThrow();
    expect(() => saveImage(Buffer.from("z"), "image/png")).toThrow(/storage is full/);
  });

  it("does not count an in-flight commit twice when cleanup failure causes a rescan", async () => {
    const existing = saveImage(Buffer.from("x"), "image/png");
    truncateSync(existing.path, ATTACHMENTS_MAX_BYTES - 5);
    __resetAttachmentAccountingForTests();
    let markLinked!: () => void;
    let finishCommit!: () => void;
    const linked = new Promise<void>((resolve) => { markLinked = resolve; });
    const finishing = new Promise<void>((resolve) => { finishCommit = resolve; });
    vi.mocked(link).mockImplementationOnce(async (...args) => {
      await realLink(...args);
      markLinked();
      await finishing;
    });
    const pending = saveFile((async function* () { yield Buffer.from("xx"); })(), "pending.txt", "text/plain", {
      uploadId: UPLOAD_A, expectedBytes: 2,
    });
    try {
      await linked;
      for (let attempt = 0; attempt < 2; attempt++) {
        vi.mocked(unlinkSync).mockImplementationOnce(() => {
          throw Object.assign(new Error("partial file is locked"), { code: "EPERM" });
        });
      }
      expect(() => saveImage(Buffer.from("x"), "image/png", UPLOAD_B)).toThrow("partial file is locked");
      // This scan sees the linked file while its commit callback is pending.
      expect(() => saveImage(Buffer.from("y"), "image/png")).toThrow(/storage is full/);
    } finally {
      finishCommit();
      await pending;
    }
    await saveImageUpload(Buffer.from("x"), "image/png", UPLOAD_B);
    expect(() => saveImage(Buffer.from("yy"), "image/png")).not.toThrow();
    expect(() => saveImage(Buffer.from("z"), "image/png")).toThrow(/storage is full/);
  });

  it("initializes correctly on a fresh process against a directory that already has files", () => {
    // No saveImage/saveFile call has happened yet in this test, so the cache
    // is still cold (__resetAttachmentAccountingForTests in the previous
    // test's afterEach already guaranteed that) — this mirrors a process
    // restart that finds attachments already on disk from a prior run.
    mkdirSync(ATTACHMENTS_DIR, { recursive: true });
    const preexisting = join(ATTACHMENTS_DIR, "11111111-1111-4111-8111-111111111111.png");
    writeFileSync(preexisting, "x");
    truncateSync(preexisting, ATTACHMENTS_MAX_BYTES - 2);

    expect(() => saveImage(Buffer.from("yyy"), "image/png")).toThrow(/storage is full/);
    expect(() => saveImage(Buffer.from("y"), "image/png")).not.toThrow();
  });
});

describe("readAttachment name lock", () => {
  beforeEach(() => {
    resetDir();
  });
  afterEach(() => {
    resetDir();
  });

  it("refuses traversal, dotfiles, and names the saver never writes", () => {
    expect(readAttachment("..%2F..%2Fconfig.json")).toBeNull();
    expect(readAttachment(".env")).toBeNull();
    expect(readAttachment("a/b.png")).toBeNull();
    expect(readAttachment("no-extension")).toBeNull();
    expect(readAttachment("uuid.jpeg")).toBeNull(); // saved as .jpg
    expect(readAttachment("note.wav")).toBeNull(); // only .mp3 audio is written
  });
});

describe("parseAudioRange", () => {
  const SIZE = 1000;

  it("parses bounded, open-ended, and suffix ranges", () => {
    expect(parseAudioRange("bytes=0-499", SIZE)).toEqual({ kind: "range", start: 0, end: 499 });
    expect(parseAudioRange("bytes=500-999", SIZE)).toEqual({ kind: "range", start: 500, end: 999 });
    expect(parseAudioRange("bytes=400-", SIZE)).toEqual({ kind: "range", start: 400, end: 999 });
    expect(parseAudioRange("bytes=-100", SIZE)).toEqual({ kind: "range", start: 900, end: 999 });
    // a suffix longer than the file is the whole file
    expect(parseAudioRange("bytes=-9999", SIZE)).toEqual({ kind: "range", start: 0, end: 999 });
  });

  it("clamps an end past EOF to the last byte", () => {
    expect(parseAudioRange("bytes=990-5000", SIZE)).toEqual({ kind: "range", start: 990, end: 999 });
  });

  it("answers unsatisfiable for a start at or past EOF and a zero suffix", () => {
    expect(parseAudioRange("bytes=1000-", SIZE)).toEqual({ kind: "unsatisfiable" });
    expect(parseAudioRange("bytes=1000-1200", SIZE)).toEqual({ kind: "unsatisfiable" });
    expect(parseAudioRange("bytes=-0", SIZE)).toEqual({ kind: "unsatisfiable" });
    expect(parseAudioRange("bytes=0-", 0)).toEqual({ kind: "unsatisfiable" });
  });

  it("ignores absent, malformed, multi-range, and non-bytes headers", () => {
    expect(parseAudioRange(undefined, SIZE)).toEqual({ kind: "none" });
    expect(parseAudioRange("", SIZE)).toEqual({ kind: "none" });
    expect(parseAudioRange("bytes=-", SIZE)).toEqual({ kind: "none" });
    expect(parseAudioRange("bytes=0-99,200-299", SIZE)).toEqual({ kind: "none" });
    expect(parseAudioRange("bytes=a-b", SIZE)).toEqual({ kind: "none" });
    expect(parseAudioRange("bytes=99-0", SIZE)).toEqual({ kind: "none" });
    expect(parseAudioRange("bytes=0 - 99", SIZE)).toEqual({ kind: "none" });
    expect(parseAudioRange("chunks=0-99", SIZE)).toEqual({ kind: "none" });
    // surrounding OWS is legal per RFC 9110 and common from proxies
    expect(parseAudioRange("  bytes=0-99  ", SIZE)).toEqual({ kind: "range", start: 0, end: 99 });
  });

  it("distinguishes an empty suffix from a zero suffix", () => {
    // no bounds at all is malformed input: answer with the full 200 body
    expect(parseAudioRange("bytes=-", SIZE)).toEqual({ kind: "none" });
    // a real zero-length suffix is valid but unsatisfiable, per RFC 9110
    expect(parseAudioRange("bytes=-0", SIZE)).toEqual({ kind: "unsatisfiable" });
  });
});

describe("shared files", () => {
  beforeEach(() => {
    resetDir();
  });
  afterEach(() => {
    resetDir();
  });

  it("allows useful document and archive mimes but not executables or active markup", () => {
    expect(extensionForFileMime("text/plain; charset=utf-8")).toBe(".txt");
    expect(extensionForFileMime("application/pdf")).toBe(".pdf");
    expect(extensionForFileMime("application/vnd.openxmlformats-officedocument.wordprocessingml.document")).toBe(".docx");
    expect(extensionForFileMime("application/zip")).toBe(".zip");
    expect(extensionForFileMime("application/x-zip-compressed")).toBe(".zip");
    expect(extensionForFileMime("application/x-tar")).toBe(".tar");
    expect(extensionForFileMime("application/gzip")).toBe(".tgz");
    expect(extensionForFileMime("application/x-7z-compressed")).toBe(".7z");
    expect(extensionForFileMime("application/x-msdownload")).toBeNull();
    expect(extensionForFileMime("application/octet-stream")).toBeNull();
    expect(extensionForFileMime("text/html")).toBeNull();
    expect(extensionForFileMime("image/svg+xml")).toBeNull();
  });

  it("types a bot's plain-download archives without touching what an upload may claim", () => {
    // A person's rar, bz2 or xz upload stays the inert .bin download it always
    // was: an archive the app cannot list would only say "unreadable" on the chip.
    for (const mime of ["application/vnd.rar", "application/x-rar-compressed", "application/x-bzip2", "application/x-xz"]) {
      expect(extensionForFileMime(mime)).toBeNull();
      expect(storedFileType(mime)).toEqual({ mime: "application/octet-stream", extension: ".bin" });
      // Only the bot's own attach_file path names its copy by that type.
      expect(storedFileType(mime, BOT_ARCHIVE_DOWNLOAD_MIMES)).toEqual({ mime, extension: BOT_ARCHIVE_DOWNLOAD_MIMES[mime] });
    }
    // And an archive an upload may claim is still an archive for both paths.
    expect(storedFileType("application/zip")).toEqual({ mime: "application/zip", extension: ".zip" });
    expect(isArchiveAttachment("3f2a1b6c-0000-4000-8000-000000000000.zip")).toBe(true);
    expect(isArchiveAttachment("3f2a1b6c-0000-4000-8000-000000000000.rar")).toBe(false);
  });

  it("sanitizes the display name and derives its extension from the mime", () => {
    expect(sanitizeSharedFileName("  Quarterly: report.exe  ", "application/pdf")).toBe("Quarterly_ report.pdf");
    expect(sanitizeSharedFileName("notes", "text/markdown")).toBe("notes.md");
    expect(() => sanitizeSharedFileName("../../secret.txt", "text/plain")).toThrow(/filename, not a path/);
    expect(() => sanitizeSharedFileName("..\\..\\secret.txt", "text/plain")).toThrow(/filename, not a path/);
    expect(() => sanitizeSharedFileName("..%2F..%2Fsecret.txt", "text/plain")).toThrow(/filename, not a path/);
    // port of upstream: any other type keeps its own short extension in the display name
    expect(sanitizeSharedFileName("Setup Tool.EXE", "application/x-msdownload")).toBe("Setup Tool.exe");
    expect(sanitizeSharedFileName("Makefile", "")).toBe("Makefile");
    expect(sanitizeSharedFileName("odd.name~", "application/octet-stream")).toBe("odd.name~");
    expect(sanitizeSharedFileName("project.zip", "application/zip")).toBe("project.zip");
    expect(sanitizeSharedFileName("src.tar.gz", "application/gzip")).toBe("src.tar.gz");
    expect(sanitizeSharedFileName("src.tgz", "application/gzip")).toBe("src.tgz");
  });

  it.each([
    // script.py left this list when administration scripts became real text
    // attachments (#6638). An executable, HTML and SVG stay inert downloads.
    ["Setup.exe", "application/x-msdownload", "Setup.exe"],
    ["page.html", "text/html", "page.html"],
    ["logo.svg", "image/svg+xml", "logo.svg"],
    ["Makefile", "", "Makefile"],
  ])("keeps %s (%s) as an inert download (port of upstream)", async (original, mime, name) => {
    const saved = await saveFile((async function* () { yield Buffer.from("<b>x</b>"); })(), original, mime, { uploadId: UPLOAD_A });
    expect(saved).toMatchObject({ name, mime: "application/octet-stream", bytes: 8 });
    expect(saved.path).toBe(join(ATTACHMENTS_DIR, `${UPLOAD_A}.bin`));
    await expect(saveFile((async function* () { yield Buffer.from("x"); })(), "../evil.sh", mime)).rejects.toThrow(/filename, not a path/);
  });

  it("keeps a plain-text config under its own extension (#5005)", async () => {
    const bytes = Buffer.from("worker_processes 1;\n");
    const saved = await saveFile((async function* () { yield bytes; })(), "nginx.conf", "text/x-conf");
    expect(saved.name).toBe("nginx.conf");
    expect(saved.mime).toBe("text/x-conf");
    expect(saved.path.endsWith(".conf")).toBe(true);
    expect(readFileSync(saved.path)).toEqual(bytes);
    const properties = Buffer.from("welcome=Bonjour\n");
    const text = await saveFile((async function* () { yield properties; })(), "site.properties", "text/plain");
    expect(text.name).toBe("site.txt");
    expect(text.path.endsWith(".txt")).toBe(true);
    expect(readFileSync(text.path)).toEqual(properties);
  });

  it("stores a draw.io diagram under its extension and a plain .xml as before (#7158)", async () => {
    const bytes = Buffer.from("<mxfile host='app.diagrams.net'/>");
    const saved = await saveFile((async function* () { yield bytes; })(), "network.drawio", "application/x-drawio");
    expect(saved.name).toBe("network.drawio");
    expect(saved.mime).toBe("application/x-drawio");
    expect(saved.path.endsWith(".drawio")).toBe(true);
    // The issue asked for diagrams, not for XML files: a declared .xml is
    // still the inert download every other unlisted type is.
    const xml = Buffer.from("<backup-config><target>/srv</target></backup-config>");
    const backup = await saveFile((async function* () { yield xml; })(), "backup-config.xml", "application/xml", { uploadId: UPLOAD_B });
    expect(backup).toMatchObject({ name: "backup-config.xml", mime: "application/octet-stream", bytes: xml.byteLength });
    expect(backup.path).toBe(join(ATTACHMENTS_DIR, `${UPLOAD_B}.bin`));
  });

  it("keeps an administration script under its own extension (#6638)", async () => {
    const bytes = Buffer.from("Write-Output 'ok'\n");
    const saved = await saveFile((async function* () { yield bytes; })(), "script.ps1", "text/x-powershell");
    expect(saved.name).toBe("script.ps1");
    expect(saved.mime).toBe("text/x-powershell");
    expect(saved.path.endsWith(".ps1")).toBe(true);
    expect(readFileSync(saved.path)).toEqual(bytes);
    const shell = Buffer.from("#!/bin/sh\necho ok\n");
    const sh = await saveFile((async function* () { yield shell; })(), "run.sh", "text/x-shellscript");
    expect(sh.name).toBe("run.sh");
    expect(sh.mime).toBe("text/x-shellscript");
    expect(sh.path.endsWith(".sh")).toBe(true);
  });

  it("keeps a Windows event log as a binary attachment", async () => {
    const bytes = Buffer.alloc(4096);
    bytes.write("ElfFile\0");
    const saved = await saveFile((async function* () { yield bytes; })(), "System.evtx", "application/x-ms-evtx");
    expect(saved.name).toBe("System.evtx");
    expect(saved.path.endsWith(".evtx")).toBe(true);
    expect(readFileSync(saved.path)).toEqual(bytes);
  });

  it("streams a file under a generated name with private permissions", async () => {
    async function* chunks() {
      yield Buffer.from("first ");
      yield Buffer.from("second");
    }
    const saved = await saveFile(chunks(), "Meeting notes.md", "Text/Markdown; charset=utf-8");
    expect(saved.name).toBe("Meeting notes.md");
    expect(saved.mime).toBe("text/markdown");
    expect(saved.bytes).toBe(12);
    expect(saved.path.startsWith(ATTACHMENTS_DIR)).toBe(true);
    expect(saved.path).toMatch(/[0-9a-f-]+\.md$/);
    expect(readFileSync(saved.path, "utf8")).toBe("first second");
    if (process.platform !== "win32") {
      expect(statSync(ATTACHMENTS_DIR).mode & 0o777).toBe(0o700);
      expect(statSync(saved.path).mode & 0o777).toBe(0o600);
    }
  });

  it.each([
    ["audio/opus", ".opus"], ["audio/ogg; codecs=opus", ".ogg"],
    ["audio/mpeg", ".mp3"], ["audio/mp4", ".m4a"],
    ["audio/x-wav", ".wav"], ["audio/aac", ".aac"],
    ["audio/flac", ".flac"], ["audio/webm", ".webm"],
  ])("stores %s audio privately and retries without duplicating it", async (mime, extension) => {
    const bytes = Buffer.from([0, 255, 1, 128, 79, 103, 103, 83]);
    const chunks = async function* () { yield bytes.subarray(0, 3); yield bytes.subarray(3); };
    const first = await saveFile(chunks(), "Voice note.opus", mime, { uploadId: UPLOAD_A });
    const again = await saveFile(chunks(), "Voice note.opus", mime, { uploadId: UPLOAD_A });
    expect(again.path).toBe(first.path);
    expect(first.path).toBe(join(ATTACHMENTS_DIR, `${UPLOAD_A}${extension}`));
    expect(first.name).toBe(`Voice note${extension}`);
    expect(readFileSync(first.path)).toEqual(bytes);
    if (process.platform !== "win32") expect(statSync(first.path).mode & 0o777).toBe(0o600);
    expect(readdirSync(ATTACHMENTS_DIR)).toEqual([`${UPLOAD_A}${extension}`]);
  });

  it("rejects empty and oversized streams without leaving partial files", async () => {
    await expect(saveFile((async function* () {})(), "empty.txt", "text/plain")).rejects.toThrow(/empty file/);
    expect(readdirSync(ATTACHMENTS_DIR)).toEqual([]);

    async function* tooLarge() {
      yield Buffer.from("partial");
      yield Buffer.alloc(FILE_MAX_BYTES);
    }
    await expect(saveFile(tooLarge(), "large.pdf", "application/pdf")).rejects.toMatchObject({ status: 413 });
    expect(readdirSync(ATTACHMENTS_DIR)).toEqual([]);
  });

  it("accepts documents and archives up to the same 250 MB ceiling", async () => {
    expect(maxBytesForFileMime("application/zip")).toBe(ARCHIVE_MAX_BYTES);
    expect(maxBytesForFileMime("application/pdf")).toBe(FILE_MAX_BYTES);
    expect(maxBytesForAttachment("/x/0b5a3c1e-0000-4000-8000-000000000000.tgz")).toBe(ARCHIVE_MAX_BYTES);
    expect(isArchiveAttachment("a.docx")).toBe(false);
    async function* overDocumentLimit() {
      yield Buffer.alloc(64 * 1024);
    }
    const saved = await saveFile(overDocumentLimit(), "big.zip", "application/zip");
    expect(saved).toMatchObject({ name: "big.zip", bytes: 64 * 1024 });
    expect(saved.path).toMatch(/\.zip$/);
    await expect(saveFile(overDocumentLimit(), "big.zip", "application/zip", { expectedBytes: ARCHIVE_MAX_BYTES + 1 }))
      .rejects.toMatchObject({ status: 413 });
  });

  it("deduplicates concurrent and later file retries by upload ID", async () => {
    const makeChunks = async function* () {
      yield Buffer.from("same ");
      await Promise.resolve();
      yield Buffer.from("document");
    };
    const [first, concurrentRetry] = await Promise.all([
      saveFile(makeChunks(), "Report.pdf", "application/pdf", { uploadId: UPLOAD_A, expectedBytes: 13 }),
      saveFile(makeChunks(), "Report.pdf", "application/pdf", { uploadId: UPLOAD_A, expectedBytes: 13 }),
    ]);
    expect(concurrentRetry.path).toBe(first.path);
    expect(readFileSync(first.path, "utf8")).toBe("same document");
    expect(readdirSync(ATTACHMENTS_DIR)).toEqual([`${UPLOAD_A}.pdf`]);

    await expect(saveFile((async function* () {
      yield Buffer.from("other bytes");
    })(), "Report.pdf", "application/pdf", { uploadId: UPLOAD_A }))
      .rejects.toMatchObject({ status: 409 });
    expect(readFileSync(first.path, "utf8")).toBe("same document");
  });

  it("serializes the upload ID namespace across image and document routes", async () => {
    let started!: () => void;
    let finish!: () => void;
    const didStart = new Promise<void>((resolve) => { started = resolve; });
    const mayFinish = new Promise<void>((resolve) => { finish = resolve; });
    const document = saveFile((async function* () {
      yield Buffer.from("first");
      started();
      await mayFinish;
      yield Buffer.from("second");
    })(), "race.pdf", "application/pdf", { uploadId: UPLOAD_A, expectedBytes: 11 });

    await didStart;
    const image = saveImageUpload(Buffer.from("image"), "image/png", UPLOAD_A);
    finish();
    await expect(document).resolves.toMatchObject({ bytes: 11 });
    await expect(image).rejects.toMatchObject({ status: 409 });
    expect(readdirSync(ATTACHMENTS_DIR)).toEqual([`${UPLOAD_A}.pdf`]);
  });
});

describe("image size limit shared with the iOS app", () => {
  it("keeps AttachmentPolicy.maximumImageBytes equal to IMAGE_MAX_BYTES", async () => {
    const { readFileSync } = await import("node:fs");
    const swift = readFileSync(new URL("../../ios/Sources/CompanionCore/MessageAttachments.swift", import.meta.url), "utf8");
    const match = /maximumImageBytes = (\d+) \* 1_024 \* 1_024/.exec(swift);
    expect(match).not.toBeNull();
    expect(Number(match![1]) * 1024 * 1024).toBe(IMAGE_MAX_BYTES);
  });

  it("keeps the iOS picture budget, count, file and video ceilings equal to the server's", async () => {
    const { readFileSync } = await import("node:fs");
    const swift = readFileSync(new URL("../../ios/Sources/CompanionCore/MessageAttachments.swift", import.meta.url), "utf8");
    const bytes = (name: string) => {
      const match = new RegExp(`${name} = ([\\d_* ]+)\\n`).exec(swift);
      expect(match, name).not.toBeNull();
      return match![1].split("*").reduce((product, factor) => product * Number(factor.trim().replaceAll("_", "")), 1);
    };
    expect(bytes("maximumTotalBytes")).toBe(IMAGE_AGGREGATE_MAX_BYTES);
    expect(bytes("maximumFileBytes")).toBe(FILE_MAX_BYTES);
    expect(bytes("maximumVideoBytes")).toBe(VIDEO_MAX_BYTES);
    expect(bytes("maximumItems")).toBe(MESSAGE_IMAGE_MAX_COUNT);
  });
});

it.skipIf(process.platform === "win32")("rejects a linked image on read, lookup and upload retry", async () => {
  const { attachmentExists, ensureAttachmentsDir } = await import("./attachments.ts");
  resetDir();
  ensureAttachmentsDir();
  const id = "12345678-1234-4123-8123-123456789abc";
  const name = id + ".png";
  const target = join(DATA_ROOT, "outside.png");
  const bytes = Buffer.from("sample");
  writeFileSync(target, bytes);
  try {
    symlinkSync(target, join(ATTACHMENTS_DIR, name));
    expect.soft(readAttachment(name)).toBeNull();
    expect.soft(attachmentExists(name)).toBe(false);
    expect(() => saveImage(bytes, "image/png", id)).toThrow();
  } finally {
    resetDir();
    unlinkSync(target);
  }
});

it("saves and reads images through a relocated attachments directory", () => {
  resetDir();
  const target = mkdtempSync(join(DATA_ROOT, "relocated-"));
  mkdirSync(join(ATTACHMENTS_DIR, ".."), { recursive: true });
  symlinkSync(target, ATTACHMENTS_DIR, "junction");
  try {
    const saved = saveImage(Buffer.from("sample"), "image/png");
    expect(readAttachment(basename(saved.path))?.bytes.toString()).toBe("sample");
  } finally {
    resetDir();
    rmSync(target, { recursive: true });
  }
});

it("keeps serving an image that has a second name elsewhere", async () => {
  const { attachmentExists } = await import("./attachments.ts");
  resetDir();
  const saved = saveImage(Buffer.from("sample"), "image/png");
  const copy = join(DATA_ROOT, "second-name.png");
  try {
    await link(saved.path, copy);
    expect(readAttachment(basename(saved.path))?.bytes.toString()).toBe("sample");
    expect(attachmentExists(basename(saved.path))).toBe(true);
  } finally {
    resetDir();
    rmSync(copy, { force: true });
  }
});
