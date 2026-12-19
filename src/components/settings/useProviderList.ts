// #4329 lot 1: the data of Settings > Providers, read once for the list and
// for a provider's page (a settings sub-page that mounts on its own): the
// rows of src/lib/provider-rows.ts grouped by the shared providers, this
// computer's models and the person's model servers for pi.
import { useEffect, useMemo, useRef, useState } from "react";

import { api, type InstanceInfo } from "@/state/store";
import { useStoreFields, useStoreCommands } from "@/state/store-selector";
import { useOfferedInstances } from "@/lib/offered-instances";
import { removedAccountsOf, useMyEngines, type MyEngine } from "@/lib/perspicax-org";
import { loadLocalModels, saveLocalModels, type LocalModelSettings } from "@/lib/desktop-local-models";
import { lineUses, pageProviderRows, providerGroups, providerRows, splitProviderRows, visibleProviderRows, type ProviderGroup, type ProviderRow } from "@/lib/provider-rows";
import { useProviderAccounts } from "@/lib/provider-accounts";
import type { ProviderAccountsView } from "../../../shared/provider-accounts";
import { useModelsVoiceAccess } from "../EnginesSettings";
import { engineReady } from "../EngineLibrary";
import { isApiKeyEngine } from "../EngineSetup";
import { MAIN_KEY_ROWS, MORE_KEY_ROWS, keyRowForEngine, keyRowName, keyRowSaved } from "./ProviderKeys";
import { usePiServers, type PiServerRow } from "./PiModelServers";
import { COMPUTER_PROVIDER_ID } from "../../../shared/model-provider";
import type { ProviderCatalog } from "../../../shared/provider-catalog";
import { computerModelCount, ollamaGroup } from "./ollama-row";
import { PI_SERVER_PREFIX, rememberProviderNames } from "./provider-page-id";

export { PI_SERVER_PREFIX, focusProviderLine, providerIdOfPage, providerPageId, useProviderFocus, useProviderName, PROVIDER_PAGE_PREFIX } from "./provider-page-id";

/** This person's local model servers (the same GET /api/me/local-models as
 * Settings > Computer had; null on an older server). `set` saves a change. */
export function useLocalModels(): { value: LocalModelSettings | null; set: (patch: { expose?: boolean }) => void } {
  const [value, setValue] = useState<LocalModelSettings | null>(null);
  useEffect(() => {
    let live = true;
    // #8614: an empty endpoints list is a real state (the local engine is
    // missing, its row says so), not an old server: null stays for a server
    // that does not answer the route at all.
    api<LocalModelSettings>("/api/me/local-models").then((next) => { if (live) setValue(next && Array.isArray(next.endpoints) ? next : null); }, () => { if (live) setValue(null); });
    return () => { live = false; };
  }, []);
  const set = (patch: { expose?: boolean }) => {
    void saveLocalModels(patch).then((next) => setValue(next)).catch(() => {
      void loadLocalModels().then((next) => { if (next) setValue(next); }).catch(() => {});
    });
  };
  return { value, set };
}

/** This computer as one line (#8614): on with its models and what the
 * served list says it does besides chat (#5742), off, not responding (every
 * listed server probed offline while the switch is off), or missing (no
 * loopback server added yet). */
export function computerRow(local: LocalModelSettings | null, catalog: ProviderCatalog | null = null): ProviderRow | null {
  if (!local) return null;
  // D-20261215-026 (mockup A): the models the served list gives to its Ollama
  // entry are counted on that line, not on this computer's.
  const models = computerModelCount(local, catalog);
  const endpoints = local.endpoints;
  const silent = !local.expose && local.connected && endpoints.length > 0
    && endpoints.every((endpoint) => local.probes.find((probe) => probe.id === endpoint.id)?.status === "offline");
  const row: ProviderRow = {
    id: COMPUTER_PROVIDER_ID, kind: "local", name: "", payer: "computer", keyWhere: "none",
    state: endpoints.length === 0 ? "missing" : silent ? "offline" : local.expose ? "connected" : "available",
    instanceIds: [], brings: [{ models }], manage: true,
  };
  row.brings.push(...lineUses(row, catalog));
  return row;
}

/** What the server builds the served list from, as this window sees it, part
 * by part: the engines (what the list reads of each, a server's announced
 * uses too), the person's keys and servers, the installation's keys, who pays
 * each engine, this computer's switch, connection and models. null: not read
 * here yet. A new array with the same contents (a refresh on focus,
 * EngineSetup's probe) changes no part. */
export function catalogInputs(instances: readonly InstanceInfo[], accounts: ProviderAccountsView | null, savedKeys: readonly string[], mine: readonly MyEngine[] | null, local: LocalModelSettings | null): Array<string | null> {
  return [
    JSON.stringify(instances.map((instance) => [
      instance.instanceId, instance.driverKind, instance.access, instance.displayName, instance.providerAccount?.serverId,
      instance.snapshot.state, instance.snapshot.authenticated, instance.snapshot.account?.email, instance.snapshot.chatgptPlan,
      instance.models.options.map((option) => option.id), instance.models.issue, (instance.models as { uses?: unknown }).uses,
    ])),
    accounts && JSON.stringify([accounts.keys.map((key) => key.provider), accounts.servers.map((server) => [server.instanceId, server.protocol, server.url])]),
    JSON.stringify(savedKeys),
    mine && JSON.stringify(mine.map((engine) => [engine.instanceId, engine.myTurns])),
    local && JSON.stringify([local.expose, local.connected, local.published]),
  ];
}

/** #5742 review 2, point 3: the served provider list (GET
 * /api/me/providers/catalog), read once, then again only when a part of what
 * it is built from changes (catalogInputs; a part read here for the first
 * time is this window catching up, not a change), when the window comes back
 * after a while (the admin's grant and this person's computer change
 * elsewhere, with no word to this window), and after a failure, a little
 * later each time. The last list read stays meanwhile; null until the
 * first: the lines keep their own words (lineUses). */
export function useServedCatalog(parts: ReadonlyArray<string | null>): ProviderCatalog | null {
  const [catalog, setCatalog] = useState<ProviderCatalog | null>(null);
  const [asked, setAsked] = useState(0);
  const seen = useRef(parts);
  const readAt = useRef(0);
  const key = JSON.stringify(parts);
  useEffect(() => {
    const before = seen.current;
    seen.current = parts;
    if (parts.some((part, at) => before[at] !== null && before[at] !== part)) setAsked((count) => count + 1);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    // focus and visibilitychange both fire on a window return: coalesce to
    // one read (#5948 review 3).
    let coalesce: ReturnType<typeof setTimeout> | undefined;
    const onBack = () => {
      // a read under 30 s old stays; stamp so focus and visibilitychange
      // never schedule two reads for one return
      if (document.visibilityState === "hidden" || Date.now() - readAt.current < 30_000) return;
      readAt.current = Date.now();
      clearTimeout(coalesce);
      coalesce = setTimeout(() => setAsked((count) => count + 1), 0);
    };
    window.addEventListener("focus", onBack);
    document.addEventListener("visibilitychange", onBack);
    return () => {
      clearTimeout(coalesce);
      window.removeEventListener("focus", onBack);
      document.removeEventListener("visibilitychange", onBack);
    };
  }, []);
  useEffect(() => {
    let live = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const read = (attempt: number) => {
      readAt.current = Date.now();
      api<ProviderCatalog>("/api/me/providers/catalog").then((next) => {
        if (live && Array.isArray(next?.providers)) setCatalog(next);
      }, () => {
        if (live && attempt < 5) retry = setTimeout(() => read(attempt + 1), 2_000 * 2 ** attempt);
      });
    };
    read(0);
    return () => { live = false; clearTimeout(retry); };
  }, [asked]);
  return catalog;
}

/** A server for pi as a provider of its own (#4329 B7: "Runs with: pi"). */
export function piServerGroup(server: PiServerRow): ProviderGroup {
  const row: ProviderRow = {
    id: `${PI_SERVER_PREFIX}${server.id}`, kind: "server", name: server.name, payer: "me", keyWhere: server.configured ? "server" : "none",
    state: server.models.length > 0 ? "connected" : "offline", instanceIds: [], brings: [{ models: server.models.length }], manage: true,
  };
  return { id: row.id, name: server.name, kind: "server", rows: [row], state: row.state };
}

export interface ProviderList {
  rows: ProviderRow[];
  /** The providers of the list: what the person uses. */
  groups: ProviderGroup[];
  /** Every provider a page can show, with what waits to be connected. */
  pages: ProviderGroup[];
  /** Not connected yet (Add a provider). */
  toConnect: ProviderRow[];
  member: boolean;
  organization: boolean;
  manageKeys: boolean;
  installation: boolean;
  issuer?: string;
  mine: readonly MyEngine[] | null;
  instances: readonly InstanceInfo[];
  local: LocalModelSettings | null;
  setLocal: (patch: { expose?: boolean }) => void;
  piServers: ReturnType<typeof usePiServers>;
  accounts: ReturnType<typeof useProviderAccounts>;
}

export function useProviderList(): ProviderList {
  const state = useStoreFields("config", "instances");
  const { refreshModels } = useStoreCommands();
  const { member, org, keys, installation } = useModelsVoiceAccess();
  const organization = org !== null;
  const offered = useOfferedInstances("settings");
  const mine = useMyEngines();
  const accounts = useProviderAccounts();
  const { value: local, set: setLocal } = useLocalModels();
  const piServers = usePiServers();
  const issuer = org?.org.identity.issuer;
  const savedKeys = useMemo(() => [...MAIN_KEY_ROWS, ...MORE_KEY_ROWS].filter((id) => keyRowSaved(id, state.config)), [state.config]);
  // #5935: re-read /models for the person's own servers when Providers opens
  // so a server that stopped answering sets models.issue (Not responding).
  const personalIds = useMemo(
    () => state.instances.filter((instance) => instance.providerAccount?.serverId).map((instance) => instance.instanceId).join("\0"),
    [state.instances],
  );
  useEffect(() => {
    if (!personalIds) return;
    for (const instanceId of personalIds.split("\0")) {
      void Promise.resolve(refreshModels(instanceId)).catch(() => {});
    }
  }, [personalIds, refreshModels]);
  // #5742: what each line does is read off the served provider list, read
  // again when what the server builds it from changes (catalogInputs)
  const catalog = useServedCatalog(useMemo(
    () => catalogInputs(state.instances, accounts.view, savedKeys, mine, local),
    [state.instances, accounts.view, savedKeys, mine, local],
  ));
  const rows = useMemo(() => providerRows({
    organization,
    instances: offered.filter((instance) => member ? mine?.some((engine) => engine.instanceId === instance.instanceId) : true),
    allInstances: state.instances,
    allowedEngines: state.config?.allowedEngines ?? null,
    mine: organization ? mine : null,
    removedAccounts: organization ? removedAccountsOf(mine) : [],
    manageKeys: keys,
    savedKeys,
    keyRowOf: keyRowForEngine,
    apiKeyEngine: isApiKeyEngine,
    ready: engineReady,
    compatServers: state.config?.openaiCompatServers ?? [],
    voiceKeys: null,
    accounts: accounts.view,
    // this computer is one line of its own (computerRow): its servers are its page's
    local: null,
    keyName: keyRowName,
    catalog,
  }), [organization, offered, member, mine, state.instances, state.config, keys, accounts.view, savedKeys, catalog]);

  const computer = computerRow(local, catalog);
  // D-20261215-026 (mockup A): Ollama as its own line, after the servers and
  // before this computer, from the served catalog alone (no line when the
  // probes know no Ollama address).
  const ollama = useMemo(() => ollamaGroup(catalog), [catalog]);
  const groups = useMemo(() => {
    const list = providerGroups(visibleProviderRows(rows), state.instances);
    const servers = (piServers.servers ?? []).map(piServerGroup);
    const at = list.findIndex((group) => group.kind === "computer" || group.kind === "other");
    const withServers = at < 0 ? [...list, ...servers] : [...list.slice(0, at), ...servers, ...list.slice(at)];
    const withOllama = ollama ? [...withServers, ollama] : withServers;
    // #8614: the local engine keeps its own row whatever its state: the list
    // says whether it is missing or not responding, not only when it is on.
    return computer ? [...withOllama, ...providerGroups([computer], state.instances)] : withOllama;
  }, [rows, state.instances, piServers.servers, computer?.state, ollama]); // eslint-disable-line react-hooks/exhaustive-deps
  const pages = useMemo(() => [
    ...providerGroups(pageProviderRows(rows), state.instances),
    ...(piServers.servers ?? []).map(piServerGroup),
    ...(computer ? providerGroups([computer], state.instances) : []),
  ], [rows, state.instances, piServers.servers, computer?.state]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { rememberProviderNames(pages); }, [pages]);

  return {
    rows, groups, pages, toConnect: splitProviderRows(rows).toConnect,
    member, organization, manageKeys: keys, installation, ...(issuer ? { issuer } : {}), mine, instances: state.instances,
    local, setLocal, piServers, accounts,
  };
}
