/** Isolated gallery for headless screenshots of the Settings pages split on
 * 2026-10-28: Account, Security, Vault, Models and Voice, as the real
 * SettingsModal draws them on a stand-in /api (a solo person with saved
 * approval rules, a security key, tool access, vault items, voice and model
 * settings). Fictional data only, neutral names. Not shipped in the app.
 * ?section=account|security|credentials|providers|engines|voice &skin=<id> &lang=<code>
 * &providers=1: several engines, keys, a named server and a local server
 * &org=1: an organization server, the viewer an admin (with providers=1)
 * &keys=unreadable (#3320): the desktop could not read its saved keys, so Vault and Providers offer Reset saved keys
 * &usage=one|three|error (#4095): Settings > Usage with one engine, three, or three with one in error
 * &subPage=<id> (#4329): a sub-page of the section, e.g. providers.provider:anthropic
 * &empty=1 (#4329): no engine and no key, Providers' empty list
 * &decider=1 (#8129): Fast decisions with a saved key and its two job switches (section=engines);
 *   &decider=announced: a local model server announces a decision model, Jev still the source; &decider=local: that model is the source;
 *   &decider=twins: two servers announce the same model name, the second one the source;
 *   &decider=unnamed (#8188): this computer's server has no name, its model the source
 * &keyonly=1 (#4376): a key engine with no key row and no key; &expired=1 (with org=1): a second xAI account to sign in again
 * &accounts=claude|claude-one|claude-removed|openai|openai-solo|xai (#4415, #4426, M-20261215-004): a provider's Accounts in each state (with subPage=providers.provider:<id>), &member=1 as an organization member (#4435)
 * &moves=1|none (2026-11-18): Remove and Sign out list where each bot on the account goes; none: no other engine
 * &firstKey=1 (#4360): Security with no key and no recent proof; &vault=unpaired|noperson: the vault refused
 * &logconflict=append|rewrite: saving the per-bot daily log meets a bot that appended a line, or rewrote one
 * ?picker=1: the models window (ModelManager); ?picker=bar: the composer's chip and menu; ?picker=chip: the chat head's chip
 * scripts/capture/settings-pages.mjs shoots each page in light and dark. */
import { StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { ConfirmProvider } from "../components/ConfirmProvider";
import { ModelPicker } from "../components/ModelPicker";
import { SettingsModal } from "../components/SettingsModal";
import { loadLocale } from "../lib/i18n";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import { StoreProvider, useStore, type AppSettingsSection } from "../state/store";
import { settingsPagesApi } from "./settings-pages-api";
import { usagePageAnswer } from "./usage-page-api";
import { answerGalleryWrite, applyStoredGalleryNames } from "./settings-pages-writes";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
await loadLocale(params.get("lang") ?? "en");
// ?mode=simple (2026-11-05): Simple interface mode, to see the Advanced fold.
if (params.get("mode") === "simple") { try { localStorage.setItem("sagax.interfaceMode.v1", "simple"); localStorage.setItem("sagax.advancedModeMigratedAt.v1", "2026-10-16"); } catch { /* private window */ } }

const API = settingsPagesApi(params);
applyStoredGalleryNames(API);

// #2636: the desktop shell's diagnostics and logs exist, so Settings > Developer draws its Diagnostics card.
{
  const ogb = ((window as { ogb?: Record<string, unknown> }).ogb ??= {});
  ogb.exportDiagnostics ??= async () => null;
  ogb.exportLogs ??= async () => null;
}

// ?perm=mac|win (#2614): the desktop app's permission answers, so Settings >
// Permissions and the in-context banners draw as on a computer.
const permPlatform = params.get("perm");
if (permPlatform) {
  const pane = (name: string) => `x-apple.systempreferences:com.apple.preference.security?Privacy_${name}`;
  const answer = permPlatform === "win"
    ? { platform: "win32", permissions: [
      { id: "microphone", status: "denied", action: { kind: "settings", url: "ms-settings:privacy-microphone" } },
      { id: "notifications", status: "granted", action: { kind: "none" } },
    ] }
    : { platform: "darwin", permissions: [
      { id: "microphone", status: "granted", action: { kind: "none" } },
      { id: "screen", status: "denied", action: { kind: "settings", url: pane("ScreenCapture"), secondary: { kind: "relaunch" } } },
      { id: "accessibility", status: "not-determined", action: { kind: "prompt" } },
      { id: "notifications", status: "denied", action: { kind: "settings", url: "x-apple.systempreferences:com.apple.Notifications-Settings.extension" } },
      { id: "speech", status: "unknown", action: { kind: "settings", url: pane("SpeechRecognition") } },
      { id: "automation", status: "unknown", action: { kind: "settings", url: pane("Automation") } },
      { id: "fullDisk", status: "unknown", action: { kind: "settings", url: pane("AllFiles") } },
    ] };
  const ogb = ((window as { ogb?: Record<string, unknown> }).ogb ??= {});
  ogb.permAll = async () => answer;
  ogb.permAct = async () => ({ ok: true });
}

// &updater=1 (M-20261211-002): the desktop app's updater answers, so General > Updates draws its rows.
if (params.get("updater")) {
  const ogb = ((window as { ogb?: Record<string, unknown> }).ogb ??= {});
  ogb.desktopAppVersion = "1.2.3";
  ogb.updater = {
    onState: (listener: (state: unknown) => void) => { listener({ status: "idle", channel: "stable", autoInstallWhenAway: true }); return () => {}; },
    check: async () => {}, install: async () => {}, setChannel: async () => {}, setAutoInstallAway: async () => {},
  };
}

if (params.get("keys") === "unreadable") {
  const ogb = ((window as { ogb?: Record<string, unknown> }).ogb ??= {});
  ogb.credentialStore ??= { unreadable: async () => true, reset: async () => ({ status: "failed", error: "gallery" }) };
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
// The per-bot card lists these logs; opening one reads and saves the file here.
const galleryLogs: Record<string, { text: string; hash: string }> = {
  "memory/log/2026-11-06.md": { text: "# 2026-11-06\n\n- Monday standup.\n- Reviewed the deploy plan.\n", hash: "h-1106" },
  "memory/log/2026-11-05.md": { text: "# 2026-11-05\n\n- Friday wrap-up.\n", hash: "h-1105" },
};
const galleryLogDoc = (path: string) => galleryLogs[path] ?? { text: "# log\n\n- nothing yet.\n", hash: "h-empty" };
const realFetch = window.fetch.bind(window);
window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, location.href);
  if (!url.pathname.startsWith("/api/")) return realFetch(input, init);
  // &vault=unpaired|noperson (#4360): the vault refused to a caller with no person, solo or linked words
  const refusedVault = params.get("vault");
  if (url.pathname === "/api/me/credentials/list" && (refusedVault === "unpaired" || refusedVault === "noperson")) {
    return json(refusedVault === "unpaired" ? { error: "Pair this device.", code: "not_paired" } : { error: "Sign in to use your credential vault.", code: "no_person" }, 403);
  }
  // &moves=1|none (2026-11-18): where each bot on an account goes when it is
  // removed or signed out of; none: no other engine exists
  if (/^\/api\/(me\/engines|instances)\/[\w.-]+\/moves$/.test(url.pathname)) {
    const moves = params.get("moves");
    if (moves === "none") return json({ moves: [{ botId: "b1", name: "Scout", via: "none" }, { botId: "b2", name: "Atlas", via: "none" }], noEngine: true });
    if (moves) {
      return json({
        moves: [
          { botId: "b1", name: "Scout", via: "account", engine: "Work" },
          { botId: "b2", name: "Atlas", via: "fallback", engine: "Codex" },
          { botId: "b3", name: "Juniper", via: "stays", engine: "Codex" },
        ],
        defaultModel: { via: "account", engine: "Work" },
        noEngine: false,
      });
    }
    return json({ moves: [], noEngine: false });
  }
  if (url.pathname === "/api/bots/bot-0/memory/file") {
    const path = url.searchParams.get("path") ?? "";
    const method = (init?.method ?? "GET").toUpperCase();
    const doc = galleryLogDoc(path);
    if (method !== "PUT") return json({ path, text: doc.text, hash: doc.hash, exists: true });
    const sent = JSON.parse(String(init?.body ?? "{}")) as { text?: string; expectedHash?: string; path?: string };
    const putPath = sent.path ?? path;
    const doc2 = galleryLogDoc(putPath);
    const mode = params.get("logconflict");
    if (mode && sent.expectedHash === doc2.hash) {
      if (mode === "append") return json({ error: "conflict", current: doc2.text + "- Bot note: vault checked.\n", currentHash: "h-append" }, 409);
      if (mode === "rewrite") return json({ error: "conflict", current: "# 2026-11-06\n\n- Rewritten by the bot.\n", currentHash: "h-rewrite" }, 409);
    }
    doc2.text = sent.text ?? doc2.text;
    doc2.hash = "h-saved";
    return json({ path: putPath, text: doc2.text, hash: doc2.hash, exists: true, overview: API["/api/bots/bot-0/memory"] });
  }
  // #4376: a rename, a model switch, a key change the page's data in memory
  const written = answerGalleryWrite(API, url, init);
  if (written !== undefined) return json(written);
  const body = usagePageAnswer(url, params) ?? API[url.pathname];
  if (body !== undefined) return json(body);
  return json({ error: "not in this gallery" }, 404);
}) as typeof window.fetch;

const section = (params.get("section") ?? "account") as AppSettingsSection;

function OpenModelPicker() {
  const { state } = useStore();
  // ?bot=<name> (2026-11-17): which of the gallery's bots (Scout Claude, Atlas Grok, Piper an OpenAI-compatible server); &pick=auto: that bot on Auto
  const shown = state.bots.find((candidate) => candidate.name === params.get("bot")) ?? state.bots[0];
  if (!shown) return null;
  const chosen = params.get("pick") === "auto" ? { ...shown, modelSelection: { ...shown.modelSelection, auto: true as const } } : shown;
  // ?picker=bar (#2963): the composer's model chip, which opens the chat bar menu.
  if (params.get("picker") === "bar") return <div className="m-auto w-[640px]"><ModelPicker bot={chosen} inComposer /></div>;
  // ?picker=chip (#4376): the chat head's chip, which names the account in use
  if (params.get("picker") === "chip") return <div className="m-auto w-[640px]"><ModelPicker bot={chosen} /></div>;
  // ?picker=card: the bot card's model row. ?picker=list: the models table chip.
  if (params.get("picker") === "card") return <div className="m-auto w-[720px] p-6"><ModelPicker bot={chosen} contained label={<div className="text-[13px] leading-[18px] text-ink">Model</div>} /></div>;
  if (params.get("picker") === "list") return <div className="m-auto w-[420px] p-6"><ModelPicker bot={chosen} listChip /></div>;
  return <ModelPicker bot={chosen} windowOnly />;
}

function OpenSettings() {
  const { dispatch } = useStore();
  useEffect(() => {
    // The store hydrates only after the live stream says hello; this page has
    // no stream, so it hands the store its bots itself (#2658: Settings >
    // Developer > Per bot draws the first bot's technical cards).
    const { bots } = API["/api/bots"] as { bots: unknown[] };
    dispatch({ type: "hydrate", bots, groups: [], sections: [], computerControl: {} } as never);
    // This page has no live stream, so the model menus read the stand-in engines directly.
    const { instances } = API["/api/instances"] as { instances: unknown[] };
    if (Array.isArray(instances)) dispatch({ type: "instances", instances } as never);
    dispatch({ type: "configStatus", config: { ...(API["/api/config"] as object) } } as never);
    const subPage = params.get("subPage");
    if (!params.has("picker")) dispatch({ type: "toggleAppSettings", open: true, section, ...(subPage ? { subPage } : {}) });
    // #4376: the server tells the page its config after a personal key
    // changes (its live stream); this page has none, so it says it itself
    const configChanged = () => dispatch({ type: "configStatus", config: { ...(API["/api/config"] as object) } } as never);
    window.addEventListener("sagax:provider-accounts", configChanged);
    return () => window.removeEventListener("sagax:provider-accounts", configChanged);
  }, [dispatch]);
  return null;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <StoreProvider>
      {/* the app's one confirmation, as App mounts it (Remove and Sign out read it) */}
      <ConfirmProvider>
        <div className="flex h-screen bg-app text-ink" data-gallery-settings-pages="">
          <OpenSettings />
          {params.has("picker") ? <OpenModelPicker /> : <SettingsModal />}
        </div>
      </ConfirmProvider>
    </StoreProvider>
  </StrictMode>,
);
