import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { canPairDevices, lastSeen, minutesLeft, pairingBlockedReason, pairingCodesOffered, phoneRefusedHost, phoneSecretNote, ServerPairingCard, shownDevices } from "./ServerPairingCard";

describe("pairing devices from a hosted server's settings", () => {
  it("is offered to the owner on the box and to admin sessions, never to chat-only sessions", () => {
    expect(canPairDevices({ kind: "loopback" })).toBe(true);
    // a shared server that treats session-less local requests as a service, not the owner
    expect(canPairDevices({ kind: "loopback", trust: "service" })).toBe(false);
    expect(canPairDevices({ kind: "session", id: "s", label: "Her iPad", scopes: ["admin", "client"], expiresAt: 1 })).toBe(true);
    expect(canPairDevices({ kind: "session", id: "s", label: "Staff phone", scopes: ["client"], expiresAt: 1 })).toBe(false);
    expect(canPairDevices({ kind: "unauthenticated", error: "pair" })).toBe(false);
    expect(canPairDevices(null)).toBe(false);
  });

  it("counts down whole minutes and describes when a device was last seen", () => {
    expect(minutesLeft(60_000 * 5 + 1, 0)).toBe(6);
    expect(minutesLeft(60_000 * 5, 0)).toBe(5);
    expect(minutesLeft(0, 1)).toBe(0);
    expect(lastSeen(1_000, 30_000)).toBe("just now");
    expect(lastSeen(0, 3 * 60_000)).toBe("3 min ago");
    expect(lastSeen(0, 5 * 3_600_000)).toBe("5 h ago");
    expect(lastSeen(0, 3 * 86_400_000)).toBe("3 d ago");
  });

  it("renders nothing until it knows who is asking", () => {
    expect(renderToStaticMarkup(createElement(ServerPairingCard))).toBe("");
  });

  it("explains a chat-only connection instead of showing nothing", () => {
    const chatOnly = { kind: "session" as const, id: "s", label: "Mac Studio", scopes: ["client"], expiresAt: 1 };
    expect(pairingBlockedReason(chatOnly)).toBe("chat-only");
    expect(pairingBlockedReason({ kind: "loopback" })).toBeNull();
    expect(pairingBlockedReason({ kind: "unauthenticated", error: "pair" })).toBeNull();
    const html = renderToStaticMarkup(createElement(ServerPairingCard, { initialSession: chatOnly }));
    expect(html).toContain("data-server-pairing-chat-only");
    expect(html).toContain("openmausbot pair");
    expect(html).not.toContain("Create pairing code");
    const admin = renderToStaticMarkup(createElement(ServerPairingCard, { initialSession: { ...chatOnly, scopes: ["admin", "client"] } }));
    expect(admin).toContain("Create pairing code");
    expect(admin).not.toContain("data-server-pairing-chat-only");
    // Connect your phone lands focus on the one button that shows the code
    expect(admin).toMatch(/<button[^>]*data-phone-pairing-action[^>]*>Create pairing code<\/button>/);
    expect(admin.match(/data-phone-pairing-action/g)?.length).toBe(1);
    expect(admin).toContain('data-phone-pairing="server"');
    expect(html).toContain('data-phone-pairing="server"');
    expect(html).not.toContain("data-phone-pairing-action");
  });

  it("offers no pairing code on a hosted workspace, where people sign in through the portal", () => {
    const admin = { kind: "session" as const, id: "s", label: "Hosted workspace", scopes: ["admin", "client"], expiresAt: 1 };
    const html = renderToStaticMarkup(createElement(ServerPairingCard, { initialSession: admin, initialPairingCodes: false }));
    expect(html).toContain("data-server-pairing-portal");
    expect(html).toContain("organization&#x27;s Admin");
    expect(html).not.toContain("Create pairing code");
    expect(html).not.toMatch(/pairing code from|openmausbot pair/);
    expect(html).toContain("Signed-in devices");
    // no code to show here: focus goes to the card, never to a device's Sign out
    expect(html).not.toContain("data-phone-pairing-action");
    const member = renderToStaticMarkup(createElement(ServerPairingCard, { initialSession: { ...admin, scopes: ["client"] }, initialPairingCodes: false }));
    expect(member).toContain("data-server-pairing-chat-only");
    expect(member).not.toContain("openmausbot pair");
  });

  it("on an OMB Cloud home, which is personal, offers no chat-only choice, lists only the owner's devices, and says why in one line", () => {
    const admin = { kind: "session" as const, id: "s", label: "Mac", scopes: ["admin", "client"], expiresAt: 1 };
    const cloud = renderToStaticMarkup(createElement(ServerPairingCard, { initialSession: admin, cloudHome: true }));
    expect(cloud).toContain("Create pairing code");
    expect(cloud).not.toContain("Chat and approvals only");
    expect(cloud).toContain("data-server-pairing-personal");
    expect(cloud).toContain("My Cloud is personal: only your own devices can connect");
    const elsewhere = renderToStaticMarkup(createElement(ServerPairingCard, { initialSession: admin }));
    expect(elsewhere).toContain("Chat and approvals only");
    expect(elsewhere).not.toContain("data-server-pairing-personal");
    const devices = [
      { id: "a", label: "Mac", scopes: ["admin", "client"], lastSeenAt: 0, expiresAt: 1 },
      { id: "b", label: "Old phone", scopes: ["client"], lastSeenAt: 0, expiresAt: 1 },
    ];
    expect(shownDevices(devices, true).map((device) => device.id)).toEqual(["a"]);
    expect(shownDevices(devices, false).map((device) => device.id)).toEqual(["a", "b"]);
  });

  it("hides pairing codes on a linked Perspicax organisation or a portal membership", () => {
    expect(pairingCodesOffered({ pairingCodes: true, authority: "local", perspicaxLinked: false })).toBe(true);
    expect(pairingCodesOffered({ pairingCodes: false, authority: "local", perspicaxLinked: false })).toBe(false);
    expect(pairingCodesOffered({ pairingCodes: true, authority: "local", perspicaxLinked: true })).toBe(false);
    expect(pairingCodesOffered({ pairingCodes: true, authority: "portal", perspicaxLinked: false })).toBe(false);

    const admin = { kind: "session" as const, id: "s", label: "Org", scopes: ["admin", "client"], expiresAt: 1 };
    const linked = renderToStaticMarkup(createElement(ServerPairingCard, { initialSession: admin, initialPairingCodes: true, perspicaxLinked: true }));
    expect(linked).toContain("data-server-pairing-portal");
    expect(linked).toContain("Signed-in devices");
    expect(linked).not.toContain("Full access");
    expect(linked).not.toContain("Chat and approvals only");
    expect(linked).not.toContain("Create pairing code");
    expect(linked).not.toContain("five minutes");

    const portal = renderToStaticMarkup(createElement(ServerPairingCard, { initialSession: admin, initialPairingCodes: true, initialAuthority: "portal" }));
    expect(portal).toContain("data-server-pairing-portal");
    expect(portal).toContain("Signed-in devices");
    expect(portal).not.toContain("Create pairing code");
    expect(portal).not.toContain("five minutes");

    const chatOnly = { ...admin, scopes: ["client"] as ["client"] };
    const chat = renderToStaticMarkup(createElement(ServerPairingCard, { initialSession: chatOnly, perspicaxLinked: true, initialPairingCodes: true }));
    expect(chat).toContain("data-server-pairing-chat-only");
    expect(chat).not.toContain("five minutes");
    expect(chat).not.toContain("openmausbot pair");
    expect(chat).toContain("Browsers and devices signed in to this installation.");
  });

  it("says under the code that secrets go on the web when the server has no phone key, and nothing otherwise", () => {
    expect(phoneSecretNote({ phoneSecrets: false })).toBe("This phone can chat and approve here, but secrets must be entered on the web or computer.");
    expect(phoneSecretNote({ phoneSecrets: true })).toBeNull();
    expect(phoneSecretNote({})).toBeNull();
  });

  it("shows no phone QR for an address the phone app refuses over plain http, and names that address", () => {
    const code = "/pair#code=ABCD-EFGH-JKLM";
    expect(phoneRefusedHost(`http://100.101.102.103:8799${code}`)).toBe("100.101.102.103:8799");
    expect(phoneRefusedHost(`http://homeserver:8799${code}`)).toBe("homeserver:8799");
    expect(phoneRefusedHost(`http://nas.home.arpa:8799${code}`)).toBe("nas.home.arpa:8799");
    expect(phoneRefusedHost(`http://bots.example.com${code}`)).toBe("bots.example.com");
    for (const origin of ["https://bots.example.com", "https://100.101.102.103:8799", "http://192.168.1.20:5199", "http://10.0.0.5:5199", "http://172.16.0.9:5199",
      "http://my-pc.local:5199", "http://my-pc.tail1234.ts.net:5199", "http://localhost:8799", "http://[fd00::1]:8799", "http://[fe80::1]:8799"]) {
      expect(phoneRefusedHost(`${origin}${code}`), origin).toBeNull();
    }
    expect(phoneRefusedHost(null)).toBeNull();
  });
});
