// Companion device registry contract. The three properties that matter:
// a token is never recoverable from disk, pairing credentials are one-time,
// a manual code cannot be ground down by guessing, and revocation works.
import { readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { DATA_DIR, ensureDataDir } from "../src/state.ts";
import {
  bearerToken,
  cleanDeviceName,
  DeviceRegistry,
  MAX_DEVICES,
  MAX_PAIRING_ATTEMPTS,
  PAIRING_LOCK_MS,
  PAIRING_TTL_MS,
} from "../src/devices.ts";
import { formatPairingCode } from "../src/pairing-code.ts";

const pair = (registry: DeviceRegistry, name = "iPhone") => {
  const { code } = registry.openPairing();
  const result = registry.redeem(code, name);
  if ("error" in result) throw new Error(`pairing failed: ${result.error}`);
  return result;
};

describe("DeviceRegistry", () => {
  beforeEach(() => {
    rmSync(DATA_DIR, { recursive: true, force: true });
  });

  it("issues a token that authenticates, and never stores it", () => {
    const registry = new DeviceRegistry();
    const { token, device } = pair(registry);

    expect(token.startsWith("omb_")).toBe(true);
    expect(registry.authenticate(token)?.id).toBe(device.id);

    // the file on disk holds a digest, not the credential
    const raw = readFileSync(join(DATA_DIR, "devices.json"), "utf8");
    expect(raw).not.toContain(token);
    expect(JSON.parse(raw).devices[0].tokenHash).toHaveLength(64);

    // and nothing the UI can read exposes it either
    expect(JSON.stringify(registry.list())).not.toContain(token);
    expect(registry.list()[0]).not.toHaveProperty("tokenHash");
  });

  it("closes only the pairing window named by an expected token", () => {
    const registry = new DeviceRegistry();
    const first = registry.openPairing();
    const second = registry.openPairing();

    expect(registry.closePairing(first.token)).toBe(false);
    expect(registry.pairing()?.token).toBe(second.token);
    expect(registry.closePairing(second.token)).toBe(true);
    expect(registry.pairing()).toBeNull();
  });

  it("survives a restart", () => {
    const { token } = pair(new DeviceRegistry());
    expect(new DeviceRegistry().authenticate(token)).not.toBeNull();
  });

  // A record written by an older build, or edited by hand, can be missing
  // everything except the two fields that make it a device at all. Reading it
  // back as-is puts "undefined" and "Last seen NaN" on the pairing page.
  it("completes a record that is missing its labels", () => {
    const registry = new DeviceRegistry();
    const { token, device } = pair(registry);

    const file = join(DATA_DIR, "devices.json");
    const stored = JSON.parse(readFileSync(file, "utf8"));
    delete stored.devices[0].name;
    delete stored.devices[0].lastSeenAt;
    delete stored.devices[0].createdAt;
    delete stored.devices[0].cloudDesktopAccess;
    writeFileSync(file, JSON.stringify(stored));

    const reloaded = new DeviceRegistry();
    const [listed] = reloaded.list();
    expect(listed.id).toBe(device.id);
    expect(listed.name).toBe("Companion");
    expect(Number.isFinite(listed.lastSeenAt)).toBe(true);
    expect(Number.isFinite(listed.createdAt)).toBe(true);
    expect(listed.cloudDesktopAccess).toBe(false);
    // and the token it was paired with still works
    expect(reloaded.authenticate(token)?.id).toBe(device.id);
  });

  // POSIX only. Windows has no mode bits — `stat` reports a synthesised 0666
  // for anything not marked read-only, and the mode arguments this asserts on
  // are ignored when the file is created. Access there is an ACL question,
  // and the data directory sits under the user's own profile, which is
  // already not readable by other accounts. Skipped rather than loosened: an
  // assertion that passes by measuring nothing is worse than no assertion.
  it.skipIf(process.platform === "win32")(
    "keeps token hashes out of reach of other accounts on the machine",
    () => {
      pair(new DeviceRegistry());
      // 0700 on the directory, 0600 on the file. A hash is an offline target
      // for anyone who can read it, and this process is the only reader.
      expect(statSync(DATA_DIR).mode & 0o777).toBe(0o700);
      expect(statSync(join(DATA_DIR, "devices.json")).mode & 0o777).toBe(0o600);
    },
  );

  it("refuses unknown, empty, and near-miss tokens", () => {
    const registry = new DeviceRegistry();
    const { token } = pair(registry);

    expect(registry.authenticate(undefined)).toBeNull();
    expect(registry.authenticate("")).toBeNull();
    expect(registry.authenticate("omb_nope")).toBeNull();
    expect(registry.authenticate(token.slice(0, -1))).toBeNull();
    expect(registry.authenticate(`${token}x`)).toBeNull();
  });

  // Changed for upstream 4760; the reason stays: a manual code cannot be
  // ground down by guessing. The six digits still stop working after
  // MAX_PAIRING_ATTEMPTS wrong guesses, and the guessing device is locked
  // until a clock time; the window itself now stays for the 12-character
  // code and the QR, so another device is not locked out with it.
  it("retires the six digits after too many wrong codes, and locks the guessing device", () => {
    const registry = new DeviceRegistry();
    const { code, pairingCode } = registry.openPairing();
    const wrong = code === "000000" ? "111111" : "000000";

    for (let i = 1; i < MAX_PAIRING_ATTEMPTS; i++) {
      expect(registry.redeem(wrong, "iPhone", undefined, undefined, "10.0.0.66")).toEqual({ error: "that pairing credential is not right" });
      expect(registry.pairing()).not.toBeNull();
    }
    // the last one locks that device until a clock time rather than counting down forever
    expect(registry.redeem(wrong, "iPhone", undefined, undefined, "10.0.0.66")).toMatchObject({
      code: "pairing_locked",
      error: expect.stringMatching(/try again at \d{1,2}:\d{2}/),
    });
    expect(registry.redeem(pairingCode, "iPhone", undefined, undefined, "10.0.0.66")).toMatchObject({ code: "pairing_locked" });

    // and the real six digits are worthless now, from any device
    expect(registry.redeem(code, "iPhone", undefined, undefined, "10.0.0.7")).toMatchObject({ error: expect.stringContaining("start pairing again") });
    expect(registry.count()).toBe(0);
  });

  it("pairs with the 12-character code however it is typed, and still with the six digits apps already installed type (upstream 4760)", () => {
    const registry = new DeviceRegistry();
    const { pairingCode } = registry.openPairing();
    expect(pairingCode).toMatch(/^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{12}$/);
    expect(registry.redeem(formatPairingCode(pairingCode).toLowerCase(), "Desktop")).toHaveProperty("token");
    // an installed phone app types the six digits of the next window
    const { code } = registry.openPairing();
    expect(registry.redeem(code, "iPhone")).toHaveProperty("token");
    expect(registry.count()).toBe(2);
  });

  it("locks only the device that guessed, until the clock time it says (upstream 4760)", () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 15, 10, 41) });
    try {
      const registry = new DeviceRegistry();
      const { pairingCode } = registry.openPairing();
      let last: unknown;
      for (let i = 0; i < MAX_PAIRING_ATTEMPTS; i++) last = registry.redeem("ZZZZ-ZZZZ-ZZZZ", "Guess", undefined, undefined, "10.0.0.66");
      expect(last).toEqual({
        error: "too many wrong codes from this device — try again at 10:42 AM",
        code: "pairing_locked",
        retryAt: Date.now() + PAIRING_LOCK_MS,
      });
      // the person's phone on another address pairs with the same code
      expect(registry.redeem(pairingCode, "iPhone", undefined, undefined, "10.0.0.7")).toHaveProperty("token");
    } finally {
      vi.useRealTimers();
    }
  });

  it("lets a locked device try again once its lock ends (upstream 4760)", () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 15, 10, 41) });
    try {
      const registry = new DeviceRegistry();
      const { pairingCode } = registry.openPairing();
      for (let i = 0; i < MAX_PAIRING_ATTEMPTS; i++) registry.redeem("ZZZZ-ZZZZ-ZZZZ", "Guess", undefined, undefined, "10.0.0.66");
      vi.advanceTimersByTime(PAIRING_LOCK_MS + 1);
      expect(registry.redeem(pairingCode, "iPhone", undefined, undefined, "10.0.0.66")).toHaveProperty("token");
    } finally {
      vi.useRealTimers();
    }
  });

  it("spends a code exactly once", () => {
    const registry = new DeviceRegistry();
    const { code } = registry.openPairing();
    expect(registry.redeem(code, "iPhone")).toHaveProperty("token");
    expect(registry.redeem(code, "iPad")).toMatchObject({ error: expect.stringContaining("no pairing") });
    expect(registry.count()).toBe(1);
  });

  it("points an out-of-window pairing attempt to Phone settings", () => {
    expect(new DeviceRegistry().redeem("000000", "iPhone")).toEqual({
      error: "no pairing is in progress — open Phone settings on your computer",
    });
  });

  it("replays one logical redemption without creating an orphan device", () => {
    const registry = new DeviceRegistry();
    const { token: credential } = registry.openPairing();
    const requestId = "4c825d5b-cf40-4db7-aac5-2455f805a8ec";

    const first = registry.redeem(credential, "iPhone", requestId);
    const replay = registry.redeem(credential, "iPhone", requestId);

    expect(first).toHaveProperty("token");
    expect(replay).toEqual(first);
    expect(registry.count()).toBe(1);
    // Possessing only one half of the replay key is not enough.
    expect(registry.redeem(credential, "iPhone", "different-request-id")).toMatchObject({
      error: expect.stringContaining("no pairing"),
    });
    expect(registry.redeem("omb_pair_wrong", "iPhone", requestId)).toMatchObject({
      error: expect.stringContaining("no pairing"),
    });
  });

  it("forgets a redemption replay when a fresh pairing window opens", () => {
    const registry = new DeviceRegistry();
    const { token: firstCredential } = registry.openPairing();
    const requestId = "4c825d5b-cf40-4db7-aac5-2455f805a8ec";
    expect(registry.redeem(firstCredential, "iPhone", requestId)).toHaveProperty("token");

    registry.openPairing();
    expect(registry.redeem(firstCredential, "iPhone", requestId)).toMatchObject({
      error: expect.stringContaining("not right"),
    });
  });

  it("actively erases a redemption replay at the original window expiry", () => {
    vi.useFakeTimers();
    try {
      const registry = new DeviceRegistry();
      const { token: credential } = registry.openPairing();
      const requestId = "4c825d5b-cf40-4db7-aac5-2455f805a8ec";
      expect(registry.redeem(credential, "iPhone", requestId)).toHaveProperty("token");
      const memory = registry as unknown as {
        replay: unknown;
        replayExpiryTimer: unknown;
      };
      expect(memory.replay).not.toBeNull();
      expect(memory.replayExpiryTimer).not.toBeNull();

      vi.advanceTimersByTime(PAIRING_TTL_MS + 1);
      expect(memory.replay).toBeNull();
      expect(memory.replayExpiryTimer).toBeNull();
      expect(registry.redeem(credential, "iPhone", requestId)).toMatchObject({
        error: expect.stringContaining("no pairing"),
      });
      expect(registry.count()).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps cloud desktop access off until enabled for that device", () => {
    const registry = new DeviceRegistry();
    const { token, device } = pair(registry);

    expect(device.cloudDesktopAccess).toBe(false);
    expect(registry.authenticate(token)?.cloudDesktopAccess).toBe(false);
    expect(registry.setCloudDesktopAccess(device.id, true)).toBe(true);
    expect(registry.authenticate(token)?.cloudDesktopAccess).toBe(true);
    expect(new DeviceRegistry().authenticate(token)?.cloudDesktopAccess).toBe(true);
    expect(registry.setCloudDesktopAccess(device.id, false)).toBe(true);
    expect(registry.authenticate(token)?.cloudDesktopAccess).toBe(false);
    expect(registry.setCloudDesktopAccess("missing", true)).toBe(false);
  });

  it("rolls cloud desktop access back when it cannot be saved", () => {
    const registry = new DeviceRegistry();
    const { token, device } = pair(registry);
    (registry as unknown as { persist: () => void }).persist = () => {
      throw new Error("ENOSPC: no space left on device");
    };

    expect(() => registry.setCloudDesktopAccess(device.id, true)).toThrow("ENOSPC");
    expect(registry.authenticate(token)?.cloudDesktopAccess).toBe(false);
  });

  it("uses a high-entropy QR credential and burns the manual fallback with it", () => {
    const registry = new DeviceRegistry();
    const { code, token } = registry.openPairing();

    expect(token).toMatch(/^omb_pair_[A-Za-z0-9_-]{43}$/);
    expect(registry.redeem(token, "iPhone")).toHaveProperty("token");
    expect(registry.redeem(code, "iPad")).toMatchObject({
      error: expect.stringContaining("no pairing"),
    });
    expect(registry.count()).toBe(1);
  });

  it("refuses an expired window without a timer", () => {
    // Move the clock, not the object. Ageing the window returned by
    // openPairing() only works while that object is the registry's own — the
    // day it hands back a copy, the test would be asserting against something
    // the registry never reads. The contract is "expiry is evaluated on read
    // against the wall clock", so the clock is the thing to control.
    vi.useFakeTimers();
    try {
      const registry = new DeviceRegistry();
      const { code } = registry.openPairing();
      expect(registry.pairing()).not.toBeNull();

      // one tick short of the TTL: still live, so the assertion below is
      // about expiry rather than about pairing being broken outright
      vi.advanceTimersByTime(PAIRING_TTL_MS - 1);
      expect(registry.pairing()).not.toBeNull();

      vi.advanceTimersByTime(2);
      expect(registry.pairing()).toBeNull();
      expect(registry.redeem(code, "iPhone")).toMatchObject({
        error: expect.stringContaining("no pairing"),
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("revokes one device without touching the others", () => {
    const registry = new DeviceRegistry();
    const phone = pair(registry, "iPhone");
    const tablet = pair(registry, "iPad");
    expect(registry.count()).toBe(2);

    expect(registry.revoke(phone.device.id)).toBe(true);
    expect(registry.revoke(phone.device.id)).toBe(false);
    expect(registry.authenticate(phone.token)).toBeNull();
    expect(registry.authenticate(tablet.token)?.name).toBe("iPad");

    // revocation is durable, not just in-memory
    expect(new DeviceRegistry().authenticate(phone.token)).toBeNull();
  });

  it("treats a corrupt devices.json as no paired devices, and says the list could not be read", () => {
    pair(new DeviceRegistry());
    writeFileSync(join(DATA_DIR, "devices.json"), "{ not json");
    expect(new DeviceRegistry().count()).toBe(0);
    expect(new DeviceRegistry().unreadable).toBe(true);
  });

  it("does not call an absent devices.json unreadable", () => {
    // First run: no file, no phones. That emptiness is the whole truth.
    expect(new DeviceRegistry().unreadable).toBe(false);
  });

  it("treats a valid JSON file with an unreadable shape as unreadable", () => {
    // `{}`, `{"devices":"invalid"}` or entries with no id parse, but they are
    // not a fleet: an empty list from them must not read as "no phone paired".
    for (const shape of [{}, { devices: "invalid" }, { devices: [{ name: "no id" }] }, { devices: [null, 3] }]) {
      ensureDataDir();
      writeFileSync(join(DATA_DIR, "devices.json"), JSON.stringify(shape));
      const registry = new DeviceRegistry();
      expect(registry.count()).toBe(0);
      expect(registry.unreadable).toBe(true);
    }
  });

  it("does not call a valid empty device list unreadable", () => {
    // The file says the fleet is empty, with a well-formed list. That is a
    // real answer, the same as the first run.
    pair(new DeviceRegistry());
    ensureDataDir();
    writeFileSync(join(DATA_DIR, "devices.json"), JSON.stringify({ devices: [] }));
    const registry = new DeviceRegistry();
    expect(registry.count()).toBe(0);
    expect(registry.unreadable).toBe(false);
  });

  it("clears the unreadable signal after a successful pairing", () => {
    // The alert must not outlive the problem: one saved device proves the
    // fleet file was written and read back, so the page stops warning.
    ensureDataDir();
    writeFileSync(join(DATA_DIR, "devices.json"), "{}");
    const registry = new DeviceRegistry();
    expect(registry.unreadable).toBe(true);
    pair(registry);
    expect(registry.unreadable).toBe(false);
  });

  it("replaces the phone's own device on a re-pair and starts that device with fresh grants", () => {
    const registry = new DeviceRegistry();
    const replacedIds: string[] = [];
    registry.onReplaced((id) => replacedIds.push(id));
    const phone = pair(registry, "Pocket");
    expect(registry.setCloudDesktopAccess(phone.device.id, true)).toBe(true);
    expect(registry.setBrowserControlAccess(phone.device.id, true)).toBe(true);
    const { code } = registry.openPairing();

    const next = registry.redeem(code, "Pocket", undefined, phone.token);
    if ("error" in next) throw new Error(next.error);

    expect(registry.count()).toBe(1);
    expect(registry.authenticate(phone.token)).toBeNull();
    expect(registry.authenticate(next.token)?.id).toBe(next.device.id);
    expect(next.device.id).not.toBe(phone.device.id);
    expect(next.device.cloudDesktopAccess).toBe(false);
    expect(next.device.browserControlAccess).toBe(false);
    expect(next).not.toHaveProperty("replaced");
    expect(replacedIds).toEqual([phone.device.id]);
    expect(new DeviceRegistry().authenticate(phone.token)).toBeNull();
    expect(new DeviceRegistry().authenticate(next.token)?.name).toBe("Pocket");
  });

  it("ignores an unknown, empty or non-string replacesToken and answers the same shape", () => {
    const registry = new DeviceRegistry();
    const kept = pair(registry, "Pocket");
    for (const token of ["not-a-live-token", "", 12]) {
      const { code } = registry.openPairing();
      const next = registry.redeem(code, "Pocket", undefined, token);
      if ("error" in next) throw new Error(next.error);
      expect(Object.keys(next).sort()).toEqual(["device", "token"]);
      expect(registry.authenticate(kept.token)?.id).toBe(kept.device.id);
    }
    expect(registry.count()).toBe(4);
  });

  it("lets a phone already at the device cap re-pair itself, and refuses a new phone", () => {
    const registry = new DeviceRegistry();
    const phones = Array.from({ length: MAX_DEVICES }, (_, index) => pair(registry, `Phone ${index}`));
    expect(registry.count()).toBe(MAX_DEVICES);
    const blocked = registry.openPairing();
    expect(registry.redeem(blocked.code, "New phone")).toEqual({
      error: "too many paired devices: remove an old phone on your computer first",
      code: "pairing_device_limit",
    });
    expect(registry.count()).toBe(MAX_DEVICES);

    let current = phones[0]!;
    for (let n = 0; n < 25; n += 1) {
      const { code } = registry.openPairing();
      const next = registry.redeem(code, "Pocket", undefined, current.token);
      if ("error" in next) throw new Error(next.error);
      expect(registry.authenticate(current.token)).toBeNull();
      current = next;
    }
    expect(registry.count()).toBe(MAX_DEVICES);
    expect(registry.authenticate(current.token)?.name).toBe("Pocket");
    expect(registry.authenticate(phones[1]!.token)?.name).toBe("Phone 1");
  });

  it("does not replace again when the same pairing request is replayed", () => {
    const registry = new DeviceRegistry();
    const phone = pair(registry, "Pocket");
    const other = pair(registry, "Tablet");
    const requestId = "repair-request-01";
    const { code } = registry.openPairing();
    const replacedIds: string[] = [];
    registry.onReplaced((id) => replacedIds.push(id));

    const first = registry.redeem(code, "Pocket", requestId, phone.token);
    const replay = registry.redeem(code, "Pocket", requestId, other.token);
    expect(replay).toEqual(first);
    expect(replacedIds).toEqual([phone.device.id]);
    expect(registry.count()).toBe(2);
    expect(registry.authenticate(other.token)?.id).toBe(other.device.id);
  });
});

describe("authenticate under a failing disk", () => {
  it("still authenticates when the lastSeenAt write throws", () => {
    const registry = new DeviceRegistry();
    const { token, device } = pair(registry);

    // A read-only home or a full disk. The write being attempted here is the
    // "last seen" timestamp, which decorates a row in a settings panel — it
    // must not be able to sign a working phone out, on every request, for
    // the user least equipped to work out why.
    let attempted = 0;
    // SAFETY: `persist` is private, so the type has to be widened to reach
    // it. Assigning on the instance shadows the prototype method for this
    // registry only — the failing disk is simulated where the disk is used,
    // rather than by mocking node:fs for the whole file.
    (registry as unknown as { persist: () => void }).persist = () => {
      attempted++;
      throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
    };

    expect(registry.authenticate(token)?.id).toBe(device.id);
    expect(attempted).toBe(1);
    // and again, so a throw cannot poison the path for later calls either
    expect(registry.authenticate(token)?.id).toBe(device.id);
  });
});


describe("a removal that cannot be saved", () => {
  beforeEach(() => {
    rmSync(DATA_DIR, { recursive: true, force: true });
  });

  it("keeps the device in memory, matching the file, and lets the removal be retried", () => {
    const registry = new DeviceRegistry();
    const { token, device } = pair(registry);
    const writable = registry as unknown as { persist: () => void };
    const persist = writable.persist;
    writable.persist = () => {
      throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
    };

    expect(() => registry.revoke(device.id)).toThrow(/ENOSPC/);
    expect(registry.authenticate(token)?.id).toBe(device.id);
    expect(new DeviceRegistry().authenticate(token)?.id).toBe(device.id);

    writable.persist = persist;
    expect(registry.revoke(device.id)).toBe(true);
    expect(registry.authenticate(token)).toBeNull();
    expect(new DeviceRegistry().authenticate(token)).toBeNull();
  });
});

describe("a pairing that cannot be saved", () => {
  // Same throwaway state as the suite above — a registry built on a leftover
  // devices.json would start with a device already in it.
  beforeEach(() => {
    rmSync(DATA_DIR, { recursive: true, force: true });
  });

  it("is not left live in memory", () => {
    const registry = new DeviceRegistry();
    // SAFETY: as above — the private `persist` shadowed on this one instance,
    // which is the only way to make the write fail without a filesystem that
    // really is read-only.
    (registry as unknown as { persist: () => void }).persist = () => {
      throw new Error("EROFS: read-only file system");
    };

    const { code } = registry.openPairing();
    const result = registry.redeem(code, "iPhone");

    // A device kept in memory but never written is paired until the next
    // restart and then silently is not — the phone holds a token that stops
    // working with nothing to explain it. Fail the pairing instead.
    expect("error" in result).toBe(true);
    expect(registry.count()).toBe(0);
    expect(registry.list()).toEqual([]);
  });

  it("keeps the old device when a replacement cannot be saved", () => {
    const registry = new DeviceRegistry();
    const phone = pair(registry, "Pocket");
    const replacedIds: string[] = [];
    registry.onReplaced((id) => replacedIds.push(id));
    (registry as unknown as { persist: () => void }).persist = () => {
      throw new Error("EROFS: read-only file system");
    };
    const { code } = registry.openPairing();
    const result = registry.redeem(code, "Pocket", undefined, phone.token);
    expect("error" in result).toBe(true);
    expect(registry.count()).toBe(1);
    expect(registry.authenticate(phone.token)?.id).toBe(phone.device.id);
    expect(replacedIds).toEqual([]);
    expect(new DeviceRegistry().authenticate(phone.token)?.id).toBe(phone.device.id);
  });
});

describe("cleanDeviceName", () => {
  it("clamps, trims, and strips control characters", () => {
    expect(cleanDeviceName("  Milind's iPhone  ")).toBe("Milind's iPhone");
    // an untrusted label must not carry NULs or ANSI escapes into a UI
    expect(cleanDeviceName("bad\u0000name\u001b[31m")).toBe("bad name [31m");
    expect(cleanDeviceName("x".repeat(200))).toHaveLength(60);
  });

  it("falls back rather than allowing an empty label", () => {
    expect(cleanDeviceName("")).toBe("Companion");
    expect(cleanDeviceName(undefined)).toBe("Companion");
    expect(cleanDeviceName("   ")).toBe("Companion");
  });
});

describe("bearerToken", () => {
  it("reads only a well-formed Bearer header", () => {
    expect(bearerToken("Bearer omb_abc")).toBe("omb_abc");
    expect(bearerToken("  Bearer omb_abc  ")).toBe("omb_abc");
    expect(bearerToken("omb_abc")).toBeUndefined();
    expect(bearerToken("Basic omb_abc")).toBeUndefined();
    expect(bearerToken(undefined)).toBeUndefined();
  });

  it("reads a header of many blanks in linear time", () => {
    const hostile = `bearer\t${"\t".repeat(100_000)}x`;
    const started = performance.now();
    expect(bearerToken(hostile)).toBe("x");
    expect(bearerToken(`bearer\t${"\t".repeat(100_000)}`)).toBeUndefined();
    expect(performance.now() - started).toBeLessThan(1_000);
    expect(bearerToken("Bearer \t omb_abc")).toBe("omb_abc");
  });

  // RFC 7235 says the scheme is case-insensitive, and a client sending
  // "bearer" is within its rights. This is the only parser in the sidecar,
  // so a phone cannot get a 401 from one half disagreeing with the other —
  // which is exactly what happened while the proxy carried a second, laxer
  // one of its own: the same header authenticated on one path and not the
  // other, depending on which code it happened to meet.
  it("matches the scheme however it is cased", () => {
    expect(bearerToken("bearer omb_abc")).toBe("omb_abc");
    expect(bearerToken("BEARER omb_abc")).toBe("omb_abc");
    expect(bearerToken("BeArEr omb_abc")).toBe("omb_abc");
    // a tab separates scheme from credential just as legally as a space
    expect(bearerToken("BeArEr\tomb_abc")).toBe("omb_abc");
    // still not a free-for-all: a scheme with nothing after it is not a
    // credential, however much whitespace is standing in for one
    expect(bearerToken("Bearer ")).toBeUndefined();
    expect(bearerToken("Bearer   ")).toBeUndefined();
    expect(bearerToken("Beareromb_abc")).toBeUndefined();
  });
});

describe("browser control capability", () => {
  beforeEach(() => {
    rmSync(DATA_DIR, { recursive: true, force: true });
  });

  it("is off for a newly paired device", () => {
    const registry = new DeviceRegistry();
    const { device } = pair(registry);

    expect(device.browserControlAccess).toBe(false);
    expect(registry.list()[0].browserControlAccess).toBe(false);
  });

  it("reads a record written before the capability existed as off", () => {
    // Not undefined-and-therefore-truthy somewhere downstream: a migrated
    // device must be denied until someone grants it on purpose.
    const registry = new DeviceRegistry();
    const { device } = pair(registry);
    const path = join(DATA_DIR, "devices.json");
    const stored = JSON.parse(readFileSync(path, "utf8"));
    delete stored.devices[0].browserControlAccess;
    writeFileSync(path, JSON.stringify(stored));

    expect(new DeviceRegistry().list().find((d) => d.id === device.id)?.browserControlAccess).toBe(false);
  });

  it("grants and revokes per device, leaving the other one alone", () => {
    const registry = new DeviceRegistry();
    const first = pair(registry, "First").device;
    const second = pair(registry, "Second").device;

    expect(registry.setBrowserControlAccess(first.id, true)).toBe(true);

    const byId = (id: string) => registry.list().find((d) => d.id === id)!;
    expect(byId(first.id).browserControlAccess).toBe(true);
    expect(byId(second.id).browserControlAccess).toBe(false);

    expect(registry.setBrowserControlAccess(first.id, false)).toBe(true);
    expect(byId(first.id).browserControlAccess).toBe(false);
  });

  it("is a separate grant from cloud desktop access", () => {
    const registry = new DeviceRegistry();
    const { device } = pair(registry);

    registry.setCloudDesktopAccess(device.id, true);

    // Trusting a device with a throwaway VM must never hand it the person's
    // signed-in browser as a side effect.
    expect(registry.list()[0].cloudDesktopAccess).toBe(true);
    expect(registry.list()[0].browserControlAccess).toBe(false);
  });

  it("survives a restart and refuses an unknown device", () => {
    const registry = new DeviceRegistry();
    const { device } = pair(registry);
    registry.setBrowserControlAccess(device.id, true);

    expect(new DeviceRegistry().list()[0].browserControlAccess).toBe(true);
    expect(registry.setBrowserControlAccess("nobody", true)).toBe(false);
  });
});
