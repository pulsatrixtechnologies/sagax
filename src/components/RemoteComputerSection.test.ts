import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setLocale } from "@/lib/i18n";
import { companionCodeProblem, isServerPairingLink, RemoteComputerSection } from "./RemoteComputerSection";

afterEach(() => {
  vi.unstubAllGlobals();
  setLocale("en");
});

describe("self-hosted server pairing links", () => {
  it.each([
    "https://bots.example.com/pair#code=ABCD-EFGH-JKLM",
    " https://custom.example.com:8443/pair/#code=ABCD%2DEFGH%2DJKLM ",
    "https://random.trycloudflare.com/pair#code=ABCDEFGHJKLM",
  ])("accepts a complete custom HTTPS link: %s", (link) => {
    expect(isServerPairingLink(link)).toBe(true);
  });

  it.each([
    "",
    "ABCD-EFGH-JKLM",
    "http://bots.example.com/pair#code=ABCD-EFGH-JKLM",
    "https:example.com/pair#code=ABCD-EFGH-JKLM",
    "https://user:secret@bots.example.com/pair#code=ABCD-EFGH-JKLM",
    "https://bots.example.com",
    "https://bots.example.com/pair",
    "https://bots.example.com/pair#code=",
    "https://bots.example.com/pair#code=%20",
    "https://bots.example.com/pair#code=%",
    "https://bots.example.com/other#code=ABCD-EFGH-JKLM",
    "https://bots.example.com/pair?code=ABCD-EFGH-JKLM",
    "https://bots.example.com/pair?code=secret#code=ABCD-EFGH-JKLM",
    "https://bots.example.com/pair#code=ABCD EFGH JKLM",
    "https://bots.example.com\\@other.example/pair#code=ABCD-EFGH-JKLM",
    "sagax://pair?code=123456",
  ])("rejects an incomplete, malformed, or insecure link: %s", (link) => {
    expect(isServerPairingLink(link)).toBe(false);
  });
});

describe("remote connection Settings", () => {
  const render = (ogb?: unknown) => {
    vi.stubGlobal("window", { ogb });
    setLocale("en");
    return renderToStaticMarkup(createElement(RemoteComputerSection));
  };
  const environments = { addFromLink: vi.fn() };

  it("defaults to server pairing and explains how to obtain a fresh full link", () => {
    const html = render({ environments, remoteClient: { active: false } });
    // the Settings menu (PillSelect), not a native <select>; it opens on Self-hosted server
    expect(html).toMatch(/<button[^>]*aria-label="Connection type"[^>]*title="Self-hosted server"[^>]*data-pill-select=""/);
    expect(html).not.toContain("<select");
    expect(html).toContain("Server pairing link");
    expect(html).toContain("pnpm omb pair --client");
    expect(html).toContain("12-character code");
    expect(html).toContain("custom domains and Cloudflare Tunnel");
    expect(html).toContain("Connect to server");
    expect(html).toContain("Server menu");
    expect(html).not.toContain('placeholder="000000"');
    expect(environments.addFromLink).not.toHaveBeenCalled();
  });

  it("allows a server-only bridge without presenting a companion option", () => {
    const html = render({ environments });
    expect(html).toContain("Server pairing link");
    expect(html).not.toContain("<select");
  });

  // Changed for upstream 4760; the reason stays: companion pairing is kept
  // when the server bridge is unavailable. The box now takes the other
  // computer's 12-character code as well as an older one's six digits.
  it("preserves companion pairing when the server bridge is unavailable", () => {
    const html = render({ remoteClient: { active: false } });
    expect(html).toContain("Companion address");
    expect(html).toContain("Companion code");
    expect(html).toContain('placeholder="XXXX-XXXX-XXXX"');
    expect(html).toContain("managed Sagax HTTPS address");
    expect(html).toContain("Tailscale name ending in .ts.net");
    expect(html).not.toContain("<select");
    expect(html).not.toContain("Server pairing link");
  });

  it("keeps an active companion connection on its disconnect screen", () => {
    const html = render({ environments, remoteClient: { active: true } });
    expect(html).toContain("Disconnect and use this computer");
    expect(html).not.toContain("<form");
    expect(html).not.toContain("<select");
  });

  it.each([undefined, { platform: "darwin" }])("hides unavailable actions on browser and remote server pages", (bridge) => {
    const html = render(bridge);
    expect(html).toContain("requires the installed app");
    expect(html).not.toContain("<form");
    expect(html).not.toContain("<input");
  });
});

describe("the companion code box (upstream 4760)", () => {
  it("takes the other computer's 12-character code or an older one's six digits, and names anything else", () => {
    expect(companionCodeProblem("abcd-efgh-jklm")).toBeNull();
    expect(companionCodeProblem("123456")).toBeNull();
    expect(companionCodeProblem("12345678")).toBe("email_code");
    expect(companionCodeProblem(`sgx_sess_${"k".repeat(43)}`)).toBe("script_key");
    expect(companionCodeProblem("ABCD")).toBe("incomplete");
  });
});
