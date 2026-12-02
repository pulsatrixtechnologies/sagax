// One phone, one row (#6086): the Devices page folds the phones paired to this
// computer into the list of the person's own devices. A phone the server lists
// keeps that row; a phone only this computer knows gets a row of the same list;
// two phones with one name get two rows, and a computer never lends its row to
// a phone of the same name.
import { describe, expect, it } from "vitest";

import type { MyDevice } from "@/lib/desktop-bridge";
import { pairedOnRows, pairedOnlyDevices, pairedRowKey, phoneIdentity, type PairedPhoneRow } from "./MyDevicesList";

const NOW = Date.UTC(2026, 11, 2, 12, 0, 0);
const device = (patch: Partial<MyDevice> & { key: string; name: string }): MyDevice => ({
  kind: "computer", platform: "darwin", online: true, lastSeenAt: NOW, access: "always", current: false, desktopId: "d1", ...patch,
});
const phoneRow = (key: string, name: string) => device({ key, name, kind: "phone", platform: "ios", access: null, desktopId: null });
const paired = (id: string, name: string): PairedPhoneRow => ({ id, name, lastSeenAt: NOW, online: true });

describe("phoneIdentity", () => {
  it("agrees on the same phone however each side wrote its name", () => {
    expect(phoneIdentity("  Ada Mobile \n")).toBe(phoneIdentity("ada   mobile"));
    expect(phoneIdentity("Ada mobile")).not.toBe(phoneIdentity("Ada's mobile"));
  });
});

describe("the row a paired phone belongs to", () => {
  it("takes the server's row of that name, and a row of its own when there is none", () => {
    const rows = pairedOnRows(
      [device({ key: "mac", name: "Work MacBook" }), phoneRow("k3", "Ada mobile")],
      [paired("ph-1", " ada  MOBILE "), paired("ph-2", "Nimbus mini")],
    );
    expect(rows).toEqual({ "k3": "ph-1", [pairedRowKey("ph-2")]: "ph-2" });
  });

  it("gives two phones of one name two rows, never one row twice", () => {
    const rows = pairedOnRows(
      [phoneRow("k3", "Ada mobile"), phoneRow("k4", "Ada mobile")],
      [paired("ph-1", "Ada mobile"), paired("ph-2", "Ada mobile")],
    );
    expect(Object.values(rows).sort()).toEqual(["ph-1", "ph-2"]);
    expect(new Set(Object.keys(rows)).size).toBe(2);
  });

  it("never lands a phone on a computer's row of the same name", () => {
    const rows = pairedOnRows([device({ key: "mac", name: "Nimbus mini" })], [paired("ph-2", "Nimbus mini")]);
    expect(rows).toEqual({ [pairedRowKey("ph-2")]: "ph-2" });
  });

  it("adds a row only for the phones the server does not list", () => {
    const extra = pairedOnlyDevices([phoneRow("k3", "Ada mobile")], [paired("ph-1", "Ada mobile"), paired("ph-2", "Nimbus mini")]);
    expect(extra).toHaveLength(1);
    expect(extra[0]).toMatchObject({ key: pairedRowKey("ph-2"), name: "Nimbus mini", kind: "phone", online: true, access: null, current: false });
    // a phone with no host list adds nothing at all
    expect(pairedOnlyDevices([phoneRow("k3", "Ada mobile")], [])).toEqual([]);
  });
});
