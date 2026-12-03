import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { minutesLeft, phoneRefusedHost, phoneSecretNote, ServerPairingCard } from "./ServerPairingCard";
import { canPairDevices, pairingCodeAccess, pairingCodeShown, pairingCodesOffered } from "./usePairingCodeAccess";

const admin = { kind: "session" as const, id: "s", label: "Studio computer", scopes: ["admin", "client"], expiresAt: 1 };
const chatOnly = { ...admin, label: "Staff phone", scopes: ["client"] };

describe("a server's one-time pairing code", () => {
  it("is offered to the owner on the box and to admin sessions, never to chat-only sessions", () => {
    expect(canPairDevices({ kind: "loopback" })).toBe(true);
    // a shared server that treats session-less local requests as a service, not the owner
    expect(canPairDevices({ kind: "loopback", trust: "service" })).toBe(false);
    expect(canPairDevices(admin)).toBe(true);
    expect(canPairDevices(chatOnly)).toBe(false);
    expect(canPairDevices({ kind: "unauthenticated", error: "pair" })).toBe(false);
    expect(canPairDevices(null)).toBe(false);
  });

  it("counts down whole minutes", () => {
    expect(minutesLeft(60_000 * 5 + 1, 0)).toBe(6);
    expect(minutesLeft(60_000 * 5, 0)).toBe(5);
    expect(minutesLeft(0, 1)).toBe(0);
  });

  it("is on a solo or local server only: not on a linked organization, a portal membership or a hosted workspace", () => {
    expect(pairingCodesOffered({ pairingCodes: true, authority: "local", perspicaxLinked: false })).toBe(true);
    expect(pairingCodesOffered({ pairingCodes: false, authority: "local", perspicaxLinked: false })).toBe(false);
    expect(pairingCodesOffered({ pairingCodes: true, authority: "local", perspicaxLinked: true })).toBe(false);
    expect(pairingCodesOffered({ pairingCodes: true, authority: "portal", perspicaxLinked: false })).toBe(false);
  });

  it("is shown only where it can work: a session that may pair, on a server that hands codes out", () => {
    expect(pairingCodeShown(pairingCodeAccess({ session: admin }))).toBe(true);
    expect(pairingCodeShown(pairingCodeAccess({ session: { kind: "loopback" } }))).toBe(true);
    // nobody yet (the session is not read), a chat-only session, a server that refuses codes
    expect(pairingCodeShown(pairingCodeAccess())).toBe(false);
    expect(pairingCodeShown(pairingCodeAccess({ session: chatOnly }))).toBe(false);
    expect(pairingCodeShown(pairingCodeAccess({ session: admin, pairingCodes: false }))).toBe(false);
    expect(pairingCodeShown(pairingCodeAccess({ session: admin, perspicaxLinked: true }))).toBe(false);
    expect(pairingCodeShown(pairingCodeAccess({ session: admin, authority: "portal" }))).toBe(false);
  });

  it("draws the form with one button that shows the code, and no list of devices", () => {
    const html = renderToStaticMarkup(createElement(ServerPairingCard, { access: pairingCodeAccess({ session: admin }) }));
    // a pairing request lands focus on the one button that shows the code
    expect(html).toMatch(/<button[^>]*data-phone-pairing-action[^>]*>Create pairing code<\/button>/);
    expect(html.match(/data-phone-pairing-action/g)?.length).toBe(1);
    expect(html).toContain('data-phone-pairing="server"');
    expect(html).toContain("Full access");
    expect(html).toContain("Chat and approvals only");
    // the devices that hold a session are rows of the page's one device list
    expect(html).not.toMatch(/Paired devices|Signed-in devices|Sign out/);
  });

  it("draws nothing where a code cannot be made: no refusal to read, no empty panel", () => {
    for (const access of [
      pairingCodeAccess(),
      pairingCodeAccess({ session: chatOnly }),
      pairingCodeAccess({ session: admin, pairingCodes: false }),
      pairingCodeAccess({ session: admin, perspicaxLinked: true }),
      pairingCodeAccess({ session: chatOnly, authority: "portal" }),
    ]) {
      expect(renderToStaticMarkup(createElement(ServerPairingCard, { access }))).toBe("");
    }
  });

  it("on a personal home offers no chat-only choice and says why in one line", () => {
    const home = renderToStaticMarkup(createElement(ServerPairingCard, { access: pairingCodeAccess({ session: admin }), cloudHome: true }));
    expect(home).toContain("Create pairing code");
    expect(home).not.toContain("Chat and approvals only");
    expect(home).toContain("data-server-pairing-personal");
    const elsewhere = renderToStaticMarkup(createElement(ServerPairingCard, { access: pairingCodeAccess({ session: admin }) }));
    expect(elsewhere).toContain("Chat and approvals only");
    expect(elsewhere).not.toContain("data-server-pairing-personal");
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
