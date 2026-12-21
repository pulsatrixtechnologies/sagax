// A person's own connections (organization server), since 2026-10-28 both
// in Connect apps: GitHub (MyGithubConnection, in its GitHub section) and
// their MCP servers, rows of Plugins > Me > Installed since 2026-11-06
// (plugins/PersonalServers.tsx) added through PersonalServerForm. What each
// state draws, in English and in French. A bot's plugins: see
// src/components/plugins/BotPluginCard.test.ts.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";

import { setLocale, t } from "@/lib/i18n";
import { parseArgsLine, parseEnvLines, personalServerError, suggestServerName, type MyConnections } from "@/lib/my-connections";
import { SECTIONS, organizationHidesSection } from "../SettingsModal";
import { usePersonalMcp } from "../plugins/PersonalServers";
import { MyGithubConnection, PersonalServerForm } from "./MyConnectionsSettings";

const noop = async () => {};
/** The person's own servers, as rows of Plugins > Me > Installed. */
function PersonalRows({ initial }: { initial: MyConnections }) {
  const personal = usePersonalMcp(true, initial);
  return createElement("ul", null, personal.rows.map((row) => createElement("li", { key: row.key }, row.node)));
}
/** GitHub, the Add form and the rows, as a person sees them. */
function MyConnectionsSettings({ initial }: { initial: MyConnections }) {
  return createElement("div", null, createElement(MyGithubConnection, { initial }),
    createElement(PersonalServerForm, { data: initial, onDone: noop, onCancel: () => {} }), createElement(PersonalRows, { initial }));
}

afterEach(() => setLocale("en"));

const base: MyConnections = { github: { state: "none", deviceFlow: true }, servers: [], sandbox: true };

describe("Mes connexions", () => {
  it("is no Settings section any more: it lives in Connect apps", () => {
    expect(SECTIONS.map((section) => section.id)).not.toContain("myConnections");
    expect(organizationHidesSection("mail", true)).toBe(true);
    expect(organizationHidesSection("privacy", false)).toBe(true);
  });

  it("GitHub and the servers are two parts, each alone", () => {
    const github = renderToStaticMarkup(createElement(MyGithubConnection, { initial: base }));
    expect(github).toContain("Connect GitHub");
    expect(github).not.toContain("Add an MCP server");
    const servers = renderToStaticMarkup(createElement(PersonalServerForm, { data: base, onDone: noop, onCancel: () => {} }));
    expect(servers).toContain("Add an MCP server");
    expect(servers).toContain("never on the Sagax server");
    expect(servers).not.toContain("Connect GitHub");
    expect(servers).not.toContain("data-github-state");
  });

  it("offers Connect GitHub with the token under Advanced, and Add an MCP server", () => {
    const html = renderToStaticMarkup(createElement(MyConnectionsSettings, { initial: base }));
    expect(html).toContain('data-github-state="none"');
    expect(html).toContain("Connect GitHub");
    expect(html).not.toContain("Use a token");
    expect(html).toContain(">Advanced<");
    expect(html).not.toMatch(/personal access token/i);
    expect(html).toContain("Add an MCP server");
    // 2026-11-06: no card of its own any more, the servers are Installed rows
    expect(html).not.toContain("No MCP server of your own yet.");
    expect(html).not.toContain("My MCP servers");
  });

  // 2026-11-08: one Connect GitHub whatever the server has, always the link
  // and the code (built-in OAuth App). No admin step (#1550): each person
  // manages their own accounts.
  it("one Connect GitHub (link and code) even when the server reports no OAuth App, in French", () => {
    setLocale("fr");
    const html = renderToStaticMarkup(createElement(MyConnectionsSettings, { initial: { ...base, github: { state: "none", deviceFlow: false } } }));
    expect(html).toContain('data-github-connect="device"');
    expect(html).toContain("Connecter GitHub</button>");
    expect(html).not.toMatch(/personal access token|OAuth App/i);
    expect(html).not.toContain("Utiliser un jeton");
    expect(html).not.toContain("admin");
    expect(html).toContain("Ajouter un serveur MCP");
  });

  it("shows the code to type at GitHub, then who is connected", () => {
    const pending = renderToStaticMarkup(createElement(MyConnectionsSettings, { initial: { ...base, github: { state: "pending", deviceFlow: true, userCode: "WDJB-MJHT", verificationUri: "https://github.com/login/device", expiresAt: 1 } } }));
    expect(pending).toContain("WDJB-MJHT");
    expect(pending).toContain("Open GitHub");
    const connected = renderToStaticMarkup(createElement(MyConnectionsSettings, { initial: { ...base, github: { state: "connected", deviceFlow: true, login: "octo", via: "device", connectedAt: 1 } } }));
    expect(connected).not.toContain("data-github-fine-grained");
    const fine = renderToStaticMarkup(createElement(MyConnectionsSettings, { initial: { ...base, github: { state: "connected", deviceFlow: true, login: "octo", via: "token", connectedAt: 1, fineGrained: true } } }));
    expect(fine).toContain("data-github-fine-grained");
    expect(connected).toContain("Connected as @octo");
    expect(connected).toContain("Disconnect");
    const refused = renderToStaticMarkup(createElement(MyConnectionsSettings, { initial: { ...base, github: { state: "error", deviceFlow: true, error: "GitHub refused this token. Connect again.", login: "octo" } } }));
    expect(refused).toContain("data-github-auth-error");
    expect(refused).toContain("Reconnect");
    expect(refused).not.toContain("Connected as @octo");
  });

  it("lists a person's servers with where they run and what they need", () => {
    const html = renderToStaticMarkup(createElement(MyConnectionsSettings, { initial: { ...base, servers: [
      { name: "notes", kind: "remote", type: "http", url: "https://mcp.notion.com/mcp", domain: "mcp.notion.com", tailnet: false, ownComputer: false, auth: "oauth", tokenConfigured: false, enabled: true, addedAt: 1, authState: "needs_sign_in" },
      { name: "tools", kind: "stdio", command: "npx", args: ["-y", "x"], envKeys: ["API_KEY"], runsIn: "environment", enabled: true, addedAt: 1, authState: "ready" },
    ] } }));
    expect(html).toContain('data-personal-server="notes"');
    expect(html).toContain("sign-in needed");
    expect(html).toContain(">Sign in<");
    expect(html).toContain("npx in your server environment");
  });

  // A server that lives inside the person's own Tailscale network is reached
  // through their own node: the row names that path once, next to its address.
  // Example name only.
  it("names the path a tailnet server takes, once", () => {
    const html = renderToStaticMarkup(createElement(MyConnectionsSettings, { initial: { ...base, servers: [
      { name: "lab", kind: "remote", type: "http", url: "http://workstation.example.ts.net:9001/mcp", domain: "workstation.example.ts.net", tailnet: true, ownComputer: false, auth: "none", tokenConfigured: false, enabled: true, addedAt: 1, authState: "ready" },
    ] } }));
    expect(html).toContain("workstation.example.ts.net");
    expect(html.match(/on your Tailscale network/g)?.length).toBe(1);
  });

  // The other private path of the same rule: a port on the person's own
  // computer, reached through their own desktop tunnel. The row names it once,
  // and waits plainly while that computer is not connected here.
  it("names the path a server on their own computer takes, once", () => {
    const html = renderToStaticMarkup(createElement(MyConnectionsSettings, { initial: { ...base, servers: [
      { name: "desk", kind: "remote", type: "http", url: "http://127.0.0.1:3000/mcp", domain: "127.0.0.1", tailnet: false, ownComputer: true, auth: "none", tokenConfigured: false, enabled: true, addedAt: 1, authState: "ready" },
    ] } }));
    expect(html).toContain("127.0.0.1");
    expect(html.match(/on your own computer/g)?.length).toBe(1);
  });

  // Their computer being away is the same channel as the other paths: the
  // mount's own answer (`pathState`), said once on the row instead of "ready",
  // never a sign-in state.
  it("says on the row of such a server that their computer is away", () => {
    const html = renderToStaticMarkup(createElement(MyConnectionsSettings, { initial: { ...base, servers: [
      { name: "desk", kind: "remote", type: "http", url: "http://localhost:3000/mcp", domain: "localhost", tailnet: false, ownComputer: true, pathState: "computer_off", auth: "none", tokenConfigured: false, enabled: true, addedAt: 1, authState: "ready" },
    ] } }));
    expect(html.match(/data-personal-path="computer_off"/g)?.length).toBe(1);
    expect(html).toContain("which is not connected to this server");
    expect(html).not.toContain('data-row-state="ok"');
    expect(html).not.toContain("Its address is private");
  });

  it("names no path for a server on the public internet", () => {
    const html = renderToStaticMarkup(createElement(MyConnectionsSettings, { initial: { ...base, servers: [
      { name: "notes", kind: "remote", type: "http", url: "https://mcp.notion.com/mcp", domain: "mcp.notion.com", tailnet: false, ownComputer: false, auth: "none", tokenConfigured: false, enabled: true, addedAt: 1, authState: "ready" },
    ] } }));
    // the tailnet is named once for the whole screen, in the subtitle that
    // states the rule; a row for an address off any tailnet never claims a
    // path of its own is missing
    expect(html).not.toContain("no path into it yet");
    expect(html).not.toContain("which is not connected");
  });

  // The server says when a saved address is out of the turns and why
  // (`pathState`, the mount's own answer): a row that needs no sign-in is not
  // "connected" while nothing can dial its address. The word is said once, in
  // the sub-line; the icon carries the same sentence as its tooltip only.
  it("says a blocked tailnet path on the row, instead of connected", () => {
    const html = renderToStaticMarkup(createElement(MyConnectionsSettings, { initial: { ...base, servers: [
      { name: "lab", kind: "remote", type: "http", url: "http://workstation.example.ts.net:9001/mcp", domain: "workstation.example.ts.net", tailnet: true, ownComputer: false, pathState: "route_not_ready", auth: "none", tokenConfigured: false, enabled: true, addedAt: 1, authState: "ready" },
    ] } }));
    expect(html.match(/data-personal-path="route_not_ready"/g)?.length).toBe(1);
    expect(html).toContain("no path into it yet");
    // no longer a green check for a server no turn can reach
    expect(html).not.toContain('data-row-state="ok"');
    expect(html).toContain('data-row-state="info"');
    // and it says which of the two blocked states this is, not a private address
    expect(html).not.toContain("Its address is private");
  });

  it("words every blocked state in French", () => {
    setLocale("fr");
    const row = (pathState: "route_not_ready" | "tailnet_off" | "computer_off" | "computer_network_off" | "computer_outdated") => renderToStaticMarkup(createElement(PersonalRows, { initial: { ...base, servers: [
      { name: "lab", kind: "remote", type: "http", url: "http://workstation.example.ts.net:9001/mcp", domain: "workstation.example.ts.net", tailnet: true, ownComputer: false, pathState, auth: "none", tokenConfigured: false, enabled: true, addedAt: 1, authState: "ready" },
    ] } }));
    expect(row("route_not_ready")).toContain("pas encore de chemin");
    expect(row("tailnet_off")).toContain("pas connecté");
    expect(row("tailnet_off")).not.toContain("pas encore de chemin");
    expect(row("computer_off")).toContain("ton propre ordinateur, qui");
    // the option is named by the label its switch has in French
    expect(row("computer_network_off")).toContain("« Acheminer le trafic par cet ordinateur » est désactivé");
    expect(row("computer_outdated")).toContain("mets Sagax à jour sur cet ordinateur");
  });

  // A refusal of the add form is worded here from its code, so it reads in the
  // person's language; the server's English sentence is only the fallback.
  it("words an address refusal of the add form from its code, in English and in French", () => {
    const refusal = (code: string, error = "server words") => Object.assign(new Error(error), { status: 400, body: { error, code } });
    expect(personalServerError(refusal("tailnet_off"))).toContain("Tailscale network, which is not connected");
    expect(personalServerError(refusal("https_required"))).toContain("http:// on your own computer or your own Tailscale network");
    expect(personalServerError(refusal("https_on_computer"))).toContain("https:// cannot work there");
    expect(personalServerError(refusal("oauth_on_computer"))).toContain("with a token or not at all");
    expect(personalServerError(refusal("computer_off"))).toContain("not connected to this server");
    expect(personalServerError(refusal("computer_network_off"))).toContain(`"${t("botWorkplace.routeTraffic")}" is off`);
    expect(personalServerError(refusal("computer_outdated"))).toContain("update Sagax on that computer");
    setLocale("fr");
    expect(personalServerError(refusal("tailnet_off"))).toContain("pas connecté");
    expect(personalServerError(refusal("private_address"))).toContain("Son adresse est privée");
    expect(personalServerError(refusal("https_required"))).toContain("ton propre ordinateur ou ton propre réseau Tailscale");
    expect(personalServerError(refusal("no_environment"))).toContain("environnement");
    expect(personalServerError(refusal("unresolved"))).toContain("ne trouve pas cette adresse");
    expect(personalServerError(refusal("computer_off"))).toContain("ton propre ordinateur");
    expect(personalServerError(refusal("computer_network_off"))).toContain(`« ${t("botWorkplace.routeTraffic")} » est désactivé`);
    expect(personalServerError(refusal("computer_outdated"))).toContain("trop ancienne");
    expect(personalServerError(refusal("https_on_computer"))).toContain("se joint en http://");
    expect(personalServerError(refusal("oauth_on_computer"))).toContain("avec un jeton");
    // a code this build does not know keeps the server's own sentence
    expect(personalServerError(refusal("name_taken", "That name is taken."))).toBe("That name is taken.");
  });

  it("words a stdio start failure through t() in English and French", () => {
    const server = {
      name: "tools",
      kind: "stdio" as const,
      command: "npx",
      args: ["-y", "x"],
      envKeys: ["API_KEY"],
      runsIn: "environment" as const,
      enabled: true,
      addedAt: 1,
      authState: "ready" as const,
      startError: { status: "exit code 127", tail: "command not found: demo-bin" },
    };
    const en = renderToStaticMarkup(createElement(PersonalRows, { initial: { ...base, servers: [server] } }));
    expect(en).toContain('data-personal-start-error="tools"');
    expect(en).toContain("Could not start (exit code 127)");
    expect(en).toContain("command not found: demo-bin");
    expect(en).not.toMatch(/Impossible de démarrer/);
    setLocale("fr");
    const fr = renderToStaticMarkup(createElement(PersonalRows, { initial: { ...base, servers: [server] } }));
    expect(fr).toContain("Impossible de démarrer (exit code 127)");
    expect(fr).toContain("command not found: demo-bin");
    expect(fr).not.toMatch(/Could not start/);
  });

  it("the person manages them with no admin, even when an older server still sends managedByAdmin", () => {
    const html = renderToStaticMarkup(createElement(MyConnectionsSettings, { initial: { ...base, managedByAdmin: true, github: { state: "connected", deviceFlow: true, login: "octo", via: "device", connectedAt: 1 }, servers: [
      { name: "notes", kind: "remote", type: "http", url: "https://mcp.notion.com/mcp", domain: "mcp.notion.com", tailnet: false, auth: "oauth", tokenConfigured: false, enabled: true, addedAt: 1, authState: "connected" },
    ] } as never }));
    expect(html).not.toContain("administrator");
    expect(html).toContain('data-personal-server="notes"');
    expect(html).toContain("@octo");
    expect(html).toContain("data-entry-menu");
    expect(html).toContain("Add an MCP server");
  });

  it("drops comments after quoted env values and keeps literal hashes", () => {
    expect(parseEnvLines(`A="one # two" # note
B='x=y' # note
C=plain#text`)).toEqual({ ok: true, env: { A: "one # two", B: "x=y", C: "plain#text" } });
  });

  it("reads names, arguments and variables the way a person types them", () => {
    expect(suggestServerName("https://api.githubcopilot.com/mcp/")).toBe("githubcopilot");
    expect(suggestServerName("@modelcontextprotocol/server-github")).toBe("server-github");
    expect(parseArgsLine(`-y "@scope/pkg name" --flag`)).toEqual(["-y", "@scope/pkg name", "--flag"]);
    expect(parseEnvLines("A=1\nB=x=y\n")).toEqual({ ok: true, env: { A: "1", B: "x=y" } });
    expect(parseEnvLines("nope")).toEqual({ ok: false, line: "nope" });
  });
});

