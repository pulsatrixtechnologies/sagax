import { useCallback, useEffect, useRef, useState } from "react";

import { parseMcpCallTimeoutMinutes } from "@/lib/mcp-call-timeout";
import { useConfirm } from "@/components/ConfirmProvider";
import { t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";
import { updateMcpServers } from "@/lib/mcp-servers";
import { api } from "@/state/store";
import { useStoreFields, useStoreDispatch } from "@/state/store-selector";
import { readableError } from "@/lib/plain-error";
import { withResultBudget, type McpMessage } from "./McpResultBudgetField";
import {
  EMPTY_DRAFT,
  draftFor,
  fixedKeysHeaders,
  isRemoteMcpListing,
  parseMcpArguments,
  parseMcpEnvironment,
  parseMcpHeaders,
  type McpDraft,
  type McpServerListing,
  type ProbeResult,
  type ReservedMcpListing,
} from "./mcpServersModel";
import { useMcpServerAuth } from "./useMcpServerAuth";

/** The MCP servers of this installation and everything the Plugins panel
 * does with them: add, edit, paste a config, test, sign in and out, switch a
 * server or one of its tools, remove, and Whop's own connect flow. */
export function useMcpServers() {
  const confirm = useConfirm();
  const store = useStoreFields("config");
  const dispatch = useStoreDispatch();
  // While enrolled with custom servers off, only approved servers can be added.
  const policy = store.config?.managedPolicy;
  const restricted = Boolean(policy && !policy.mcp.allowCustom);
  const [servers, setServers] = useState<McpServerListing[] | null>(null);
  const [reserved, setReserved] = useState<ReservedMcpListing[]>([]);
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [draft, setDraft] = useState<McpDraft>(EMPTY_DRAFT);
  /** Fix the keys: the editor asks only for the header values, typed again. */
  const [fixingKeys, setFixingKeys] = useState(false);
  const [keyValues, setKeyValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | McpMessage | null>(null);
  const [notice, setNotice] = useState<(McpMessage & { stateKey?: LocaleKey }) | null>(null);
  const [probe, setProbe] = useState<Record<string, ProbeResult>>({});
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState("");
  const loadGeneration = useRef(0);
  const mounted = useRef(true);

  const auth = useMcpServerAuth({
    servers, setServers, busy, setBusy, setError, setNotice, setProbe, loadGeneration, mounted,
  });
  const {
    oauthError, waiting, signingIn, clientDraft, setClientDraft, forgetClientDraft,
    reloadQuietly, signIn, signOut, testAfterSignIn, followSignIn, whopServer, whopConnected, whopLoading, connectWhop, cancelWhop,
  } = auth;

  const importServers = async () => {
    if (!importText.trim()) return;
    const generation = ++loadGeneration.current;
    setBusy("import");
    setError(null);
    setNotice(null);
    try {
      const result = await api("/api/mcp/servers/import", {
        method: "POST",
        body: JSON.stringify({ json: importText }),
      });
      updateMcpServers(result.servers ?? []);
      if (generation !== loadGeneration.current) return;
      setServers(result.servers ?? []);
      setNotice({ key: "mcp.imported", params: { names: (result.added ?? []).join(", ") } });
      setImportText("");
      setImportOpen(false);
    } catch (cause) {
      if (generation === loadGeneration.current) setError(readableError(cause));
    } finally {
      if (generation === loadGeneration.current) setBusy(null);
    }
  };

  const load = useCallback((reprobe = false) => {
    const generation = ++loadGeneration.current;
    setBusy("load");
    setError(null);
    const apply = (result: { servers?: McpServerListing[]; reserved?: ReservedMcpListing[] }) => {
      if (generation !== loadGeneration.current) return;
      setServers(result.servers ?? []);
      setReserved(result.reserved ?? []);
      updateMcpServers(result.servers ?? []);
    };
    // The list at once, the sign-in probes after (#2273): a first look
    // after a start no longer holds the panel for the slowest server.
    return api(reprobe ? "/api/mcp/servers?reprobe=1" : "/api/mcp/servers?probe=background")
      .then(async (result) => {
        apply(result);
        if (generation === loadGeneration.current) setBusy(null);
        if (result.probing === true && generation === loadGeneration.current) apply(await api("/api/mcp/servers"));
      })
      .catch((cause) => {
        if (generation === loadGeneration.current) setError(readableError(cause));
      })
      .finally(() => {
        if (generation === loadGeneration.current) setBusy(null);
      });
  }, []);

  useEffect(() => {
    mounted.current = true;
    void load();
    return () => {
      mounted.current = false;
      loadGeneration.current += 1;
    };
  }, [load]);

  const closeEditor = () => {
    setEditing(null);
    setDraft(EMPTY_DRAFT);
    setFixingKeys(false);
    setKeyValues({});
  };

  /** The request body for the draft, or the message that stops it. Its Result
   * size limit is checked and added by withResultBudget (save, below). */
  const draftBody = (
    existing: McpServerListing | undefined,
    draft: McpDraft,
  ): { ok: true; body: Record<string, unknown> } | { ok: false; error: McpMessage } => {
    const name = draft.name.trim();
    if (draft.transport === "remote") {
      const url = draft.url.trim();
      if (!name || !/^https?:\/\//i.test(url)) return { ok: false, error: { key: "mcp.err.nameAndUrl" } };
      const parsed = parseMcpHeaders(draft.headers, existing && isRemoteMcpListing(existing) ? existing.headerKeys : []);
      if (!parsed.ok) return parsed;
      // Lot B: person-scoped rows keep header names in shared config with
      // blank values; the key lives under Settings > Connections. The server
      // refuses non-empty or ambiguous personal headers if any slip through.
      const headers = existing?.scope === "person"
        ? Object.fromEntries(Object.keys(parsed.headers).map((key) => [key, ""]))
        : parsed.headers;
      const app = existing && isRemoteMcpListing(existing) && existing.url === url ? existing.oauth : undefined;
      return { ok: true, body: { type: draft.type, url, headers,
        ...(draft.redirectUri?.trim() ? { redirectUri: draft.redirectUri.trim() } : {}),
        ...(app ? { oauth: { clientId: app.clientId, scopes: app.scopes, ...(app.clientSecretConfigured ? { clientSecret: true } : {}) } } : {}),
      } };
    }
    const command = draft.command.trim();
    if (!name || !command) return { ok: false, error: { key: "mcp.err.nameAndCommand" } };
    const parsed = parseMcpEnvironment(draft.env, existing && !isRemoteMcpListing(existing) ? existing.envKeys : []);
    if (!parsed.ok) return parsed;
    return { ok: true, body: { command, args: parseMcpArguments(draft.args), env: parsed.env } };
  };

  const save = async () => {
    const name = draft.name.trim();
    const existing = editing === "new" ? undefined : servers?.find((server) => server.name === editing);
    // Fix the keys saves the same server with only the header values typed again.
    const fixed = fixingKeys && existing && isRemoteMcpListing(existing) && existing.headerKeys.length
      ? { ...draft, headers: fixedKeysHeaders(existing.headerKeys, keyValues) }
      : draft;
    const retest = fixingKeys && existing !== undefined;
    if (fixed.callTimeoutMinutes && !parseMcpCallTimeoutMinutes(fixed.callTimeoutMinutes).ok) {
      setError({ key: "settings.mcpCalls.range" });
      return;
    }
    const prepared = withResultBudget(fixed.resultBudget, () => draftBody(existing, fixed));
    if (!prepared.ok) {
      setError(prepared.error);
      return;
    }
    setBusy("save");
    loadGeneration.current += 1;
    setError(null);
    setNotice(null);
    try {
      const result = await api(
        editing === "new" ? "/api/mcp/servers" : `/api/mcp/servers/${encodeURIComponent(name)}`,
        {
          method: editing === "new" ? "POST" : "PUT",
          body: JSON.stringify({
            ...(editing === "new" ? { name } : {}),
            ...prepared.body,
            ...(fixed.callTimeoutMinutes ? { callTimeoutMinutes: Number(fixed.callTimeoutMinutes) } : {}),
            ...(existing ? { enabled: existing.enabled } : {}),
          }),
        },
      );
      setServers(result.servers ?? []);
      updateMcpServers(result.servers ?? []);
      const saved = (result.servers as McpServerListing[] | undefined)?.find((server) => server.name === name);
      const needsSignIn = saved && isRemoteMcpListing(saved) && (saved.auth === "required" || saved.auth === "expired");
      setNotice({ key: needsSignIn && editing === "new" ? "mcp.oauth.addedNeedsSignIn" : editing === "new" ? "mcp.saved" : "mcp.updated", params: { name } });
      closeEditor();
      setBusy(null);
      // The keys typed again are tested at once: the row says what the server answers now.
      if (retest && saved) await test(saved);
    } catch (cause) {
      setError(readableError(cause));
    } finally {
      setBusy((current) => current === "save" ? null : current);
    }
  };

  const toggle = async (server: McpServerListing) => {
    setBusy(`toggle:${server.name}`);
    loadGeneration.current += 1;
    setError(null);
    try {
      const result = await api(`/api/mcp/servers/${server.name}`, {
        method: "PATCH",
        body: JSON.stringify({ enabled: !server.enabled }),
      });
      setServers(result.servers ?? []);
      updateMcpServers(result.servers ?? []);
      setNotice({
        key: "mcp.toggled",
        params: { name: server.name },
        stateKey: server.enabled ? "mcp.state.off" : "mcp.state.on",
      });
    } catch (cause) {
      setError(readableError(cause));
    } finally {
      setBusy(null);
    }
  };

  const interruptedTests = useRef(new Set<string>());
  /** Sign-ins that landed, per server: a test asked before one answers for before it. */
  const landedSignIns = useRef(new Map<string, number>());
  const test = async (server: Pick<McpServerListing, "name">) => {
    const signInsBefore = landedSignIns.current.get(server.name);
    setBusy(`test:${server.name}`);
    loadGeneration.current += 1;
    setError(null);
    setProbe((current) => {
      const next = { ...current };
      delete next[server.name];
      return next;
    });
    try {
      const result: ProbeResult = await api(`/api/mcp/servers/${server.name}/test`, { method: "POST" });
      setProbe((current) => ({ ...current, [server.name]: result }));
      if (!result.ok && result.auth === "required") {
        if (landedSignIns.current.get(server.name) !== signInsBefore) return await test(server);
        interruptedTests.current.add(server.name);
        if (result.signInPending) followSignIn(server.name);
        // the list says whether a sign-in is waiting to be resumed
        await reloadQuietly();
      } else interruptedTests.current.delete(server.name);
    } catch (cause) {
      setProbe((current) => ({
        ...current,
        [server.name]: { ok: false, error: readableError(cause) },
      }));
    } finally {
      setBusy(null);
    }
  };

  testAfterSignIn.current = async (name: string) => {
    landedSignIns.current.set(name, (landedSignIns.current.get(name) ?? 0) + 1);
    if (interruptedTests.current.delete(name)) await test({ name });
  };

  const remove = async (server: Pick<McpServerListing, "name">) => {
    if (!(await confirm({ title: t("mcp.removeConfirm", { name: server.name }), confirmLabel: t("common.confirmRemove"), tone: "danger" }))) return;
    setBusy(`delete:${server.name}`);
    loadGeneration.current += 1;
    setError(null);
    try {
      const result = await api(`/api/mcp/servers/${server.name}`, { method: "DELETE" });
      setServers(result.servers ?? []);
      setReserved(result.reserved ?? []);
      updateMcpServers(result.servers ?? []);
      setProbe((current) => {
        const next = { ...current };
        delete next[server.name];
        return next;
      });
      if (editing === server.name) closeEditor();
    } catch (cause) {
      setError(readableError(cause));
    } finally {
      setBusy(null);
    }
  };

  /** A saved server whose name is now reserved, renamed: it comes back off. */
  const renameReserved = async (server: ReservedMcpListing, to: string) => {
    const next = to.trim();
    if (!next) return;
    setBusy(`rename:${server.name}`);
    loadGeneration.current += 1;
    setError(null);
    setNotice(null);
    try {
      const result = await api(`/api/mcp/servers/${server.name}/rename`, {
        method: "POST",
        body: JSON.stringify({ to: next }),
      });
      setServers(result.servers ?? []);
      setReserved(result.reserved ?? []);
      updateMcpServers(result.servers ?? []);
      setNotice({ key: "mcp.reserved.renamed", params: { from: server.name, to: next } });
    } catch (cause) {
      setError(readableError(cause));
    } finally {
      setBusy(null);
    }
  };

  /** The tools switched off for every bot (Plugins > the server > Tools). */
  const setDisabledTools = async (server: McpServerListing, disabledTools: string[]) => {
    setBusy(`tools:${server.name}`);
    loadGeneration.current += 1;
    setError(null);
    // Show the switch where it was put at once; the answer confirms it.
    setServers((current) => current?.map((entry) => entry.name === server.name ? { ...entry, disabledTools } : entry) ?? current);
    try {
      const result = await api(`/api/mcp/servers/${server.name}`, {
        method: "PATCH",
        body: JSON.stringify({ disabledTools }),
      });
      setServers(result.servers ?? []);
      updateMcpServers(result.servers ?? []);
    } catch (cause) {
      setError(readableError(cause));
      void reloadQuietly();
    } finally {
      setBusy(null);
    }
  };

  const startAdd = () => {
    setEditing("new");
    setDraft(EMPTY_DRAFT);
    setError(null);
    setNotice(null);
  };
  const startEdit = (server: McpServerListing) => {
    setEditing(server.name);
    setDraft(draftFor(server));
    setFixingKeys(false);
    setKeyValues({});
    setError(null);
    setNotice(null);
  };
  /** Fix the keys, after a test the server refused: the editor asks only for
   * the values of the headers it was sent. */
  const startFixKeys = (server: McpServerListing) => {
    startEdit(server);
    setFixingKeys(isRemoteMcpListing(server));
  };
  const toggleImport = () => {
    setImportOpen((open) => !open);
    setError(null);
    setNotice(null);
  };
  return {
    store, dispatch, servers, reserved, renameReserved, policy, restricted, editing, draft, setDraft, fixingKeys, keyValues, setKeyValues, busy, error, notice, probe, importOpen, setImportOpen, importText, setImportText,
    oauthError, waiting, signingIn, clientDraft, setClientDraft, forgetClientDraft, load, signIn, signOut, save, toggle, test, remove,
    importServers, closeEditor, setDisabledTools, startAdd, startEdit, startFixKeys, toggleImport,
    whopServer, whopConnected, whopLoading, connectWhop, cancelWhop,
  };
}

export type McpServers = ReturnType<typeof useMcpServers>;
