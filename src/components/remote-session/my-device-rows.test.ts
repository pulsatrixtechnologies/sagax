// The rows of the person's one device list (#6086), read alone: which phone is
// connected now, a device known to two sources is one row, this computer has a
// row where the server lists none, and a session is a row of the same list,
// only ever the person's own.
import { describe, expect, it } from "vitest";

import type { MyDevice } from "@/lib/desktop-bridge";
import { setLocale } from "@/lib/i18n";
import { deviceKind } from "./MyDevicesList";
import { THIS_COMPUTER_ROW, companionPhones, deviceRowsModel, sessionRowKey, type ServerSession } from "./my-device-rows";

const NOW = Date.UTC(2026, 11, 2, 12, 0, 0);
const computer: MyDevice = { key: "mac", name: "Work MacBook", kind: "computer", platform: "darwin", online: true, lastSeenAt: NOW, access: "always", current: true, desktopId: "d1" };
const other: MyDevice = { key: "desk", name: "Office desktop", kind: "computer", platform: "win32", online: false, lastSeenAt: NOW, access: "ask", current: false, desktopId: "d2" };
const listedPhone: MyDevice = { key: "k3", name: "Ada mobile", kind: "phone", platform: "ios", online: true, lastSeenAt: NOW, access: null, current: false, desktopId: null };
const phones = companionPhones({
  devices: [
    { id: "ph-1", name: "Ada mobile", createdAt: NOW, lastSeenAt: NOW, cloudDesktopAccess: true },
    { id: "ph-2", name: "Nimbus mini", createdAt: NOW, lastSeenAt: NOW - 86_400_000, cloudDesktopAccess: false },
  ],
  connectedDeviceIds: ["ph-1"],
});
const session = (id: string, label: string, over: Partial<ServerSession> = {}): ServerSession => ({ id, label, scopes: ["admin", "client"], lastSeenAt: NOW - 60_000, expiresAt: NOW + 1, ...over });

describe("the phones paired to this computer", () => {
  it("says which one is connected now", () => {
    expect(phones.map((phone) => [phone.name, phone.online])).toEqual([["Ada mobile", true], ["Nimbus mini", false]]);
    // no host (a server without a companion) means no phones, not an error
    expect(companionPhones(null)).toEqual([]);
  });
});

describe("the rows of the one device list", () => {
  it("shows a device once: the phone the server lists keeps its row, the one only this computer knows gets its own", () => {
    const model = deviceRowsModel({ listed: [computer, listedPhone], phones });
    expect(model.devices.map((device) => [device.key, device.name])).toEqual([
      ["mac", "Work MacBook"],
      ["k3", "Ada mobile"],
      ["paired:ph-2", "Nimbus mini"],
    ]);
    expect(model.pairedOn).toEqual({ k3: "ph-1", "paired:ph-2": "ph-2" });
    expect(model.signedInOn).toEqual({});
  });

  it("gives this computer a row where the server lists no device, and never a second one where it does", () => {
    const alone = deviceRowsModel({ listed: [], phones, thisComputer: "Studio computer", now: NOW });
    expect(alone.devices.map((device) => [device.key, device.name, device.current])).toEqual([
      [THIS_COMPUTER_ROW, "Studio computer", true],
      ["paired:ph-1", "Ada mobile", false],
      ["paired:ph-2", "Nimbus mini", false],
    ]);
    // no access to set and nothing to rename there: the row names the computer
    expect(alone.devices[0]).toMatchObject({ kind: "computer", access: null, desktopId: null, online: true });
    expect(deviceRowsModel({ listed: [computer], phones: [], thisComputer: "Studio computer" }).devices.map((device) => device.key)).toEqual(["mac"]);
    // a browser is not this computer's desktop app: no row is made up
    expect(deviceRowsModel({ listed: [], phones: [], thisComputer: null }).devices).toEqual([]);
  });

  it("puts a session on the row of the device it is, and gives any other a row of the same list", () => {
    setLocale("en");
    const model = deviceRowsModel({
      listed: [computer, other, listedPhone],
      phones,
      current: "s-here",
      sessions: [
        session("s-here", "Sagax on a computer"),
        session("s-desk", "office desktop"),
        session("s-web", "Tablet browser", { scopes: ["client"] }),
      ],
    });
    expect(model.devices.map((device) => device.key)).toEqual(["mac", "desk", "k3", "paired:ph-2", sessionRowKey("s-web")]);
    // this window's session is this device's row whatever its label, and is not ended from there
    expect(model.signedInOn).toEqual({ desk: "s-desk", [sessionRowKey("s-web")]: "s-web" });
    expect(model.devices.at(-1)).toMatchObject({ kind: "session", name: "Tablet browser", subtitle: "Chat and approvals only", current: false, online: false, lastSeenAt: NOW - 60_000 });
  });

  it("words an application by its team and its actions, and never as a device of the same name", () => {
    setLocale("en");
    const application = (actions: string[]) => ({ space: { name: "Support" }, actions });
    const model = deviceRowsModel({
      listed: [computer, other],
      phones: [],
      sessions: [
        session("s-app", "Office desktop", { scopes: ["client"], application: application(["agents.read"]) }),
        session("s-both", "Nimbus", { scopes: ["client"], application: application(["agents.read", "agents.send"]) }),
        session("s-desk", "Office desktop"),
      ],
    });
    expect(model.signedInOn).toEqual({ desk: "s-desk", [sessionRowKey("s-app")]: "s-app", [sessionRowKey("s-both")]: "s-both" });
    const row = (key: string) => model.devices.find((device) => device.key === key)!;
    expect(row("desk").subtitle).toBe("Full access");
    expect(row(sessionRowKey("s-app"))).toMatchObject({ kind: "application", name: "Office desktop", subtitle: "Support team · Read bots and conversations" });
    expect(row(sessionRowKey("s-both")).subtitle).toBe("Support team · Read bots and conversations · Send requests to bots");
    expect(deviceKind(row(sessionRowKey("s-app")))).toBe("Application");
  });

  it("words a one-time link by the remote session it opens, and never as a device of the same name", () => {
    setLocale("en");
    const model = deviceRowsModel({
      listed: [computer, other],
      phones: [],
      sessions: [session("s-link", "Office desktop", { scopes: ["client"], remoteSession: { id: "ab12cd34ef56" } }), session("s-desk", "Office desktop")],
    });
    expect(model.signedInOn).toEqual({ desk: "s-desk", [sessionRowKey("s-link")]: "s-link" });
    expect(model.devices.find((device) => device.key === sessionRowKey("s-link"))).toMatchObject({ kind: "session", name: "Office desktop", subtitle: "Remote session" });
  });

  it("attaches a session to the visible computer when two installs share a name", () => {
    const model = deviceRowsModel({
      listed: [
        { ...other, key: "alias", name: "Studio.local" },
        { ...other, key: "visible", name: "Studio", online: true },
      ],
      phones: [],
      sessions: [session("s-studio", "Studio")],
    });
    expect(model.signedInOn).toEqual({ visible: "s-studio" });
    expect(model.devices.find((device) => device.key === "visible")?.subtitle).toBe("Full access");
  });

  it("keeps two sessions of one label apart, and marks this window's own when no device answers for it", () => {
    const model = deviceRowsModel({ listed: [], phones: [], current: "s-1", sessions: [session("s-1", "Browser"), session("s-2", "Browser")] });
    expect(model.devices.map((device) => [device.key, device.current, device.online])).toEqual([
      [sessionRowKey("s-1"), true, true],
      [sessionRowKey("s-2"), false, false],
    ]);
    expect(model.signedInOn).toEqual({ [sessionRowKey("s-2")]: "s-2" });
  });
});
