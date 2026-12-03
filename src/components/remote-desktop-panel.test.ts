import { readFileSync } from "node:fs";
import en from "@/locales/en.json";
import fr from "@/locales/fr.json";
import { describe, expect, it } from "vitest";

import { boatCapableEngine, isActiveTurnRefusal, isRemoteScreenshotContention, localVmScreenshotSource, remoteScreenshotSource } from "@/lib/remote-desktop";
import type { InstanceInfo } from "@/state/store";
import { CLOUD_COMPUTER_BUSY_ERROR } from "../../shared/computer-contention";

describe("remote VPS preview", () => {
  it("runs the cloud computer on the bot's own engine, never on a swapped-in Boat runner", () => {
    const plain = { instanceId: "plain", driverKind: "openai-compat", snapshot: { state: "available" }, capabilities: { computerMcp: false } } as InstanceInfo;
    const tools = { ...plain, instanceId: "tools", driverKind: "claude", capabilities: { computerMcp: true } } as InstanceInfo;
    // An engine without computer tools can't work on the Boat: no other
    // engine is ever borrowed for it (the provider_not_configured bug).
    expect(boatCapableEngine([plain, tools], "plain")).toBeUndefined();
    expect(boatCapableEngine([plain, tools], "tools")).toBe(tools);
    expect(boatCapableEngine([plain, { ...tools, snapshot: { state: "unavailable" } }], "tools")?.snapshot.state).toBe("unavailable");
    expect(boatCapableEngine([plain, tools])).toBeUndefined();
  });
  it("retries only known transient contention, not permanent 409 failures", () => {
    expect(isRemoteScreenshotContention({ status: 409, message: "this bot's cloud computer is being changed — wait for it to finish" })).toBe(true);
    expect(isRemoteScreenshotContention({ status: 409, message: "the VPS is being prepared — try again shortly" })).toBe(true);
    for (const message of ["VPS is not configured", "The VPS computer is not ready", "Choose Cloud computer before changing or opening this cloud computer. Auto only checks existing computer state."]) {
      expect(isRemoteScreenshotContention({ status: 409, message })).toBe(false);
    }
    expect(isRemoteScreenshotContention({ status: 503, message: "this bot's cloud computer is being changed — wait for it to finish" })).toBe(false);
  });
  it("recognises the active-turn refusal as a wait, not a fault", () => {
    const message = CLOUD_COMPUTER_BUSY_ERROR;
    expect(isActiveTurnRefusal({ status: 409, message })).toBe(true);
    // api() rejections do not always carry a status
    expect(isActiveTurnRefusal(new Error(message))).toBe(true);
    // server and panel read one constant, so a reword cannot drift them
    // apart; a wrapper around it must still be recognised
    expect(isActiveTurnRefusal({ status: 409, message: `computer: ${message}` })).toBe(true);
    expect(isActiveTurnRefusal({ status: 503, message })).toBe(false);
    expect(isActiveTurnRefusal({ status: 409, message: "this bot's cloud computer is being changed — wait for it to finish" })).toBe(false);
    expect(isActiveTurnRefusal(null)).toBe(false);
  });

  it("accepts only validated screenshot response shapes", () => {
    expect(remoteScreenshotSource({ png: "aGVsbG8=", format: "png" }))
      .toBe("data:image/png;base64,aGVsbG8=");
    expect(remoteScreenshotSource({ png: "aGVsbG8=", format: "jpeg" }))
      .toBe("data:image/jpeg;base64,aGVsbG8=");
  });

  it("rejects malformed formats and payloads", () => {
    expect(remoteScreenshotSource({ png: "<svg onload=alert(1)>", format: "png" })).toBeNull();
    expect(remoteScreenshotSource({ png: "aGVsbG8=", format: "image/svg+xml" })).toBeNull();
    expect(remoteScreenshotSource({ format: "png" })).toBeNull();
    expect(remoteScreenshotSource(null)).toBeNull();
  });
});

describe("remote Local VM preview", () => {
  it("reports another view holding control in English and Québec French", () => {
    const source = readFileSync(new URL("./remote-desktop-panel.tsx", import.meta.url), "utf8");
    const key = source.match(/take\.owned !== true\) throw new Error\(t\("([^"]+)"\)\)/)?.[1] as keyof typeof en & keyof typeof fr;
    expect(en[key]).toBe("Someone is already controlling this desktop in another view.");
    expect(fr[key]).toBe("Quelqu’un contrôle déjà ce bureau dans une autre vue.");
  });

  it("shows only a PNG or JPEG data URL from the host's Local VM", () => {
    expect(localVmScreenshotSource({ image: "data:image/png;base64,iVBORw0KGgo=" })).toBe("data:image/png;base64,iVBORw0KGgo=");
    expect(localVmScreenshotSource({ image: "data:image/jpeg;base64,/9j/4AAQ" })).toBe("data:image/jpeg;base64,/9j/4AAQ");
    for (const raw of [null, "x", {}, { image: "" }, { image: "data:image/svg+xml;base64,PHN2Zz4=" }, { image: "javascript:alert(1)" },
      { image: "data:image/png;base64,abc\"><" }, { png: "iVBORw0KGgo=", format: "png" }]) {
      expect(localVmScreenshotSource(raw)).toBeNull();
    }
  });

  it("opens the routine editor as a panel push, not a centred window", () => {
    const source = readFileSync(new URL("./remote-desktop-panel.tsx", import.meta.url), "utf8");
    expect(source).toContain('presentation="panel"');
    expect(source).toMatch(/creatingRoutine && \([\s\S]*presentation="panel"/);
  });
});
