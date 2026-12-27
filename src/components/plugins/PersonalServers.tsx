// Plugins > Me > Installed: the person's own MCP servers (organization
// server, 2026-11-06). One row each, like an installed plugin: name, where
// it runs, its state, Sign in when it waits for one, and the "..." menu
// (Edit, Sign in / Sign out, Remove); its scope pill (Me) and its switch
// (on or off for all of the person's bots) at the right (#4453). "+ Add" opens the same
// flows as under Organization (Add an MCP server, Paste config), each one
// adding a server of the person's own. No admin needed: they are theirs.
import { useState, type ReactNode } from "react";
import { LogIn, LogOut, Pencil, Server } from "lucide-react";

import { openExternalLink } from "@/lib/app-links";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import {
  addPersonalServer, disconnectPersonalServer, personalServerError, removePersonalServer, setPersonalServerEnabled, startPersonalServerSignIn, suggestServerName,
  type MyConnections, type PersonalServer,
} from "@/lib/my-connections";
import { PersonalImportForm, PersonalServerForm, stateLabel, useMyConnections } from "../settings/MyConnectionsSettings";
import { CardTrail, ITEM_ROW_ATTR, ItemTrailer } from "./ItemTrailer";
import { reasonText } from "@/lib/capabilities";
import { statusState, type RowState } from "./StateIcon";
import type { EntryActions } from "./InstalledView";
import { CARD_BOX, CARD_ICON, PLUGINS } from "./plugins-style";

type Form = { kind: "add" } | { kind: "import" } | { kind: "edit"; name: string } | null;

/** an OAuth sign-in under way: read again until it lands */
const signingIn = (data: { servers: PersonalServer[] }) => data.servers.some((server) => server.kind === "remote" && server.authPending);
const waitsForSignIn = (server: PersonalServer) => server.kind === "remote" && server.auth === "oauth" && server.authState !== "connected";

export interface PersonalMcp {
  rows: Array<{ key: string; node: ReactNode; connected?: boolean }>;
  forms: ReactNode;
  startAdd: () => void;
  startImport: () => void;
  refresh: () => Promise<void>;
  busy: boolean;
  /** the names of the person's servers */
  names: string[];
  /** an add, import or edit form is open, or a load error is waiting */
  formOpen: boolean;
  /** Connect Apps > Recommended for you under Me (#4207): a catalog app
   * (its id and address) becomes a server of the person's own, then its
   * sign-in opens when it has one; a failure is the caller's to show */
  connect: (listing: { id: string; url: string; auth: "oauth" | "none" }) => Promise<void>;
  /** the catalog app being connected, by its id */
  connecting: string | null;
}

/** `active`: the Me scope on an organization server (the /api/me routes).
 * `initial`: what was already read (tests, a preloaded view). */
export function usePersonalMcp(active: boolean, initial?: MyConnections): PersonalMcp {
  const { data, error: loadError, refresh } = useMyConnections(initial, signingIn, active);
  const [form, setForm] = useState<Form>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async (key: string, work: () => Promise<unknown>) => {
    setBusy(key);
    setError(null);
    try {
      await work();
      await refresh();
    } catch (failure) {
      setError(personalServerError(failure));
    } finally {
      setBusy(null);
    }
  };
  const signIn = (name: string) => run(`signin:${name}`, async () => {
    const started = await startPersonalServerSignIn(name);
    await openExternalLink(started.authorizationUrl);
  });
  const servers = active ? data?.servers ?? [] : [];
  const done = async () => { setForm(null); await refresh(); };

  const rows = servers.map((server) => {
    const oauth = server.kind === "remote" && server.auth === "oauth";
    const actions: EntryActions = {
      links: [
        { id: "edit", label: t("myConnections.servers.edit"), icon: <Pencil size={14} />, run: () => setForm({ kind: "edit", name: server.name }) },
        ...(oauth && server.authState === "connected"
          ? [{ id: "signout", label: t("myConnections.servers.signOut"), icon: <LogOut size={14} />, run: () => void run(`out:${server.name}`, () => disconnectPersonalServer(server.name)) }]
          : oauth ? [{ id: "signin", label: t("myConnections.servers.signIn"), icon: <LogIn size={14} />, run: () => void signIn(server.name) }] : []),
      ],
      remove: () => void run(`rm:${server.name}`, () => removePersonalServer(server.name)),
    };
    const status = !server.enabled ? "off" : server.authState === "connected" || server.authState === "ready" ? "connected" : "needs_auth";
    // A server the mount leaves out of the turns (their network is off, this
    // launch has no path into it yet, or their computer is away) is not
    // "connected": its row says that one
    // state, in its sub-line, and the icon only carries the same sentence as
    // its tooltip. The reason comes from the server's own address check, so the
    // row and the turn can never disagree.
    const blocked = server.kind === "remote" ? server.pathState : undefined;
    const blockedWord = blocked ? reasonText(blocked) : null;
    const rowState: RowState | null = server.enabled && blocked
      ? { tone: "info", text: blockedWord ?? "" }
      : server.enabled && waitsForSignIn(server)
        ? null
        : statusState(status, () => setForm({ kind: "edit", name: server.name }));
    return {
      key: server.name,
      connected: status === "connected" && !blocked,
      node: (
        <div className={cn("group", CARD_BOX)} data-installed-entry={`personal:${server.name}`} data-personal-server={server.name} {...{ [ITEM_ROW_ATTR]: "" }}>
          <button type="button" onClick={() => setForm({ kind: "edit", name: server.name })} className="flex min-w-0 flex-1 items-center gap-3 rounded-xl text-left"
            aria-label={t("connectApps.openAria", { name: server.name })}>
            <span className={cn("flex shrink-0 items-center justify-center bg-card text-ink-secondary", CARD_ICON)}><Server size={20} aria-hidden="true" /></span>
            <span className="min-w-0 flex-1">
              <span className={PLUGINS.rowName}>{server.name}</span>
              <span className={PLUGINS.rowSub}>
                {server.kind === "remote" ? server.domain : t("myConnections.servers.runsInEnvironment", { command: server.command })}
                {/* which path a tailnet server takes, named once, next to its address */}
                {server.kind === "remote" && server.tailnet && <>{" · "}{t("myConnections.servers.onTailnet")}</>}
                {/* and which path one on their own computer takes */}
                {server.kind === "remote" && server.ownComputer && <>{" · "}{t("myConnections.servers.onOwnComputer")}</>}
                {/* the path they chose: the computer by its name, or their network */}
                {server.kind === "remote" && server.via && <span data-personal-via={server.via.path}>{" · "}{server.via.path === "network" ? t("myConnections.servers.onNetwork")
                  : server.computer ? t("myConnections.servers.onEnrolled", { computer: server.computer }) : t("myConnections.servers.onEnrolledUnknown")}</span>}
                {/* what the person can do about it: the blocked state, once,
                    or the sign-in state ("connected" is the status right here) */}
                {blocked
                  ? <span data-personal-path={blocked}>{" · "}{blockedWord}</span>
                  : server.authState !== "connected" && <>{" · "}{stateLabel(server)}</>}
              </span>
              {server.kind === "remote" && server.authError && <span className="block truncate text-[12px] leading-4 text-danger">{server.authError}</span>}
              {server.kind === "stdio" && server.startError && (
                <span className="block whitespace-pre-wrap break-words text-[12px] leading-4 text-danger" data-personal-start-error={server.name}>
                  {t("myConnections.servers.startFailed", { status: server.startError.status })}
                  {server.startError.tail ? `\n${server.startError.tail}` : ""}
                </span>
              )}
            </span>
            
          </button>
          <CardTrail>
          {server.enabled && waitsForSignIn(server) && (
            <button type="button" className="ui-button shrink-0" data-personal-sign-in={server.name} disabled={busy !== null} onClick={() => void signIn(server.name)}>{t("myConnections.servers.signIn")}</button>
          )}
          <ItemTrailer state={rowState} name={server.name} where={server.enabled ? { kind: "all" } : { kind: "none" }} whereKind={server.enabled ? "all" : "none"} on={server.enabled} busy={busy !== null}
            onToggle={(next) => void run(`toggle:${server.name}`, () => setPersonalServerEnabled(server.name, next))}
            actions={{ allBots: () => void run(`toggle:${server.name}`, () => setPersonalServerEnabled(server.name, true)), offEverywhere: () => void run(`toggle:${server.name}`, () => setPersonalServerEnabled(server.name, false)), links: actions.links, remove: actions.remove }} />
          </CardTrail>
        </div>
      ),
    };
  });

  const editing = form?.kind === "edit" ? servers.find((server) => server.name === form.name) : undefined;
  const forms = active ? (
    <>
      {(error ?? loadError) && <p role="alert" className="mb-3 text-[12px] text-danger">{error ?? loadError}</p>}
      {form?.kind === "import" && <PersonalImportForm onDone={done} onCancel={() => setForm(null)} />}
      {data && form?.kind === "add" && <PersonalServerForm data={data} onDone={done} onCancel={() => setForm(null)} />}
      {data && editing && <PersonalServerForm key={editing.name} data={data} editing={editing} onDone={done} onCancel={() => setForm(null)} />}
    </>
  ) : null;

  return {
    rows,
    forms,
    startAdd: () => setForm({ kind: "add" }),
    startImport: () => setForm((current) => current?.kind === "import" ? null : { kind: "import" }),
    refresh,
    busy: busy !== null,
    names: servers.map((server) => server.name),
    formOpen: form !== null || Boolean(error ?? loadError),
    connect: async (listing) => {
      setBusy(`connect:${listing.id}`);
      try {
        const name = suggestServerName(listing.id);
        await addPersonalServer({ name, url: listing.url, auth: listing.auth });
        if (listing.auth === "oauth") await openExternalLink((await startPersonalServerSignIn(name)).authorizationUrl);
        await refresh();
      } finally {
        setBusy(null);
      }
    },
    connecting: busy?.startsWith("connect:") ? busy.slice("connect:".length) : null,
  };
}
