// The rules of the Devices page (Settings > Computer > Devices, #6086), kept
// apart from its JSX so they can be read alone: which phone is connected now,
// the rows of the page's one device list, and the addresses a device can dial
// to reach this computer.
import { describe, expect, it } from "vitest";

import type { MyDevice } from "@/lib/desktop-bridge";
import { setLocale } from "@/lib/i18n";
import { companionPhones, connectionRoutes, deviceRows } from "./DevicesSettings";

const NOW = Date.UTC(2026, 11, 2, 12, 0, 0);
const computer: MyDevice = { key: "mac", name: "Work MacBook", kind: "computer", platform: "darwin", online: true, lastSeenAt: NOW, access: "always", current: true, desktopId: "d1" };
const listedPhone: MyDevice = { key: "k3", name: "Ada mobile", kind: "phone", platform: "ios", online: true, lastSeenAt: NOW, access: null, current: false, desktopId: null };

describe("the Devices page's list", () => {
  it("says which phone paired to this computer is connected now", () => {
    const phones = companionPhones({
      devices: [
        { id: "ph-1", name: "Ada mobile", createdAt: NOW, lastSeenAt: NOW, cloudDesktopAccess: true },
        { id: "ph-2", name: "Nimbus mini", createdAt: NOW, lastSeenAt: NOW - 86_400_000, cloudDesktopAccess: false },
      ],
      connectedDeviceIds: ["ph-1"],
    });
    expect(phones.map((phone) => [phone.name, phone.online])).toEqual([["Ada mobile", true], ["Nimbus mini", false]]);
    // no host (a server without a companion) means no phones, not an error
    expect(companionPhones(null)).toEqual([]);
  });

  it("shows a device once: the phone the server lists keeps its row, the one only this computer knows gets its own", () => {
    const rows = deviceRows([computer, listedPhone], companionPhones({
      devices: [
        { id: "ph-1", name: "Ada mobile", createdAt: NOW, lastSeenAt: NOW, cloudDesktopAccess: true },
        { id: "ph-2", name: "Nimbus mini", createdAt: NOW, lastSeenAt: NOW, cloudDesktopAccess: false },
      ],
      connectedDeviceIds: [],
    }));
    expect(rows.map((device) => [device.key, device.name])).toEqual([
      ["mac", "Work MacBook"],
      ["k3", "Ada mobile"],
      ["paired:ph-2", "Nimbus mini"],
    ]);
  });
});

describe("the addresses a device can dial", () => {
  const state = {
    port: 8790,
    tailscale: "100.64.12.34",
    tailnetName: "studio.acme.ts.net",
    lan: "192.168.1.24",
    discovery: { advertising: true, name: "Studio computer" },
    addresses: ["100.64.12.34", "192.168.1.24", "127.0.0.1"],
    endpoints: [
      { url: "https://route.acme.example/", kind: "hosted" as const, priority: 0 },
      { url: "http://studio.acme.ts.net:8790", kind: "tailnet" as const, priority: 1 },
    ],
  };

  it("leads with the secure route, then Tailscale, Wi-Fi and the nearby name, each with its port", () => {
    setLocale("en");
    expect(connectionRoutes(state)).toEqual([
      { label: "Secure route", value: "https://route.acme.example/" },
      { label: "Tailscale", value: "studio.acme.ts.net:8790" },
      { label: "Wi-Fi", value: "192.168.1.24:8790" },
      { label: "Nearby discovery", value: "Studio computer:8790" },
      // the Wi-Fi and Tailscale addresses are already named above
      { label: "Local route 1", value: "127.0.0.1:8790" },
    ]);
  });

  it("reads in French, with no stray dash", () => {
    setLocale("fr");
    expect(connectionRoutes(state).map((route) => route.label)).toEqual([
      "Route sécurisée",
      "Tailscale",
      "Wi-Fi",
      "Découverte à proximité",
      "Route locale 1",
    ]);
    setLocale("en");
  });

  it("says there is nothing to dial while the host has offered no route", () => {
    expect(connectionRoutes({ port: 8790 })).toEqual([]);
  });
});
