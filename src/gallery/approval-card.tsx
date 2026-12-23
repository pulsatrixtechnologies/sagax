/** Isolated gallery for headless screenshots of the composer's approval
 * card. Not shipped in the app.
 * ?lang=<code>&skin=<id>&card=command|send|candidate|confined-memory|confined-service
 * Every answer is recorded in window.__decisions (and every rule save in
 * window.__rules) so a headless run can check what one click sent. */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { PendingApprovalBox, type Pending } from "../components/PendingApproval";
import { loadLocale } from "../lib/i18n";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import { BotEditorStore, type Bot, type Message, type useStore } from "../state/store";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
await loadLocale(params.get("lang") ?? "fr");
const which = params.get("card") ?? "command";

declare global {
  interface Window { __decisions: unknown[]; __rules: unknown[] }
}
window.__decisions = [];
window.__rules = [];

const realFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  // card=admin-wait*: a member's session (no admin scope), who waits
  if (url.includes("/api/auth/session")) return new Response(JSON.stringify(which.startsWith("admin-wait") ? { kind: "session", id: "s-member", scopes: [] } : {}), { status: 200, headers: { "content-type": "application/json" } });
  // card=org-once: the organization's Perspicax policy keeps every approval to
  // one card (#2091: the only card without Always allow)
  if (url.includes("/api/custom-rules/policy")) return new Response(JSON.stringify({ alwaysAllow: which !== "org-once", orgRules: which === "org-once" ? 1 : 0 }), { status: 200, headers: { "content-type": "application/json" } });
  if (url.includes("/api/custom-rules")) {
    window.__rules.push(JSON.parse(String(init?.body ?? "{}")));
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } });
  }
  return realFetch(input, init);
};

const store = {
  state: {},
  dispatch: (action: unknown) => { window.__decisions.push(action); },
  flushBotPatches: async () => null,
} as unknown as ReturnType<typeof useStore>;

const bot = { id: "bot-ottoline", name: "Ottoline", color: "violet" } as unknown as Bot;

const COMMAND = "ls /workspace/sagax-plugins/ 2>/dev/null; echo CLAUDECODE=$CLAUDECODE; ls ~/.pulsatrix-flow | head";
const cards: Record<string, { card: NonNullable<Message["card"]>; tool: string }> = {
  command: {
    tool: "mcp__sagax-environment__run_command",
    card: {
      requestId: "req-1",
      tool: "mcp__sagax-environment__run_command",
      mcpTool: "mcp__sagax-environment__run_command",
      title: "",
      subtitle: COMMAND,
      toolInput: JSON.stringify({ command: COMMAND }),
      options: ["Allow", "Deny"],
      held: "The provider requires your approval for this action.",
      heldCode: "approval.held.native",
      ownerRule: { tool: "mcp__sagax-environment__run_command", scope: { call: "x" }, description: "Run a command on your cloud computer (ls, echo, head)", from: "origin" },
      customRuleCandidate: { when: "run a command on the cloud computer", risks: ["irreversible"] as never },
    } as unknown as NonNullable<Message["card"]>,
  },
  send: {
    tool: "mcp__perspicax__outlook_send_mail",
    card: {
      requestId: "req-2",
      tool: "mcp__perspicax__outlook_send_mail",
      mcpTool: "mcp__perspicax__outlook_send_mail",
      title: "",
      subtitle: "",
      toolInput: JSON.stringify({ to: ["client@example.com"], subject: "Suivi du billet", body: "Bonjour, voici le suivi." }),
      options: ["Allow", "Deny"],
      held: "This sends something on your behalf. Allow it once, or always for this tool.",
      heldCode: "approval.held.outbound",
      ownerRule: { tool: "mcp__perspicax__outlook_send_mail", scope: { to: "client@example.com" }, description: "Send an email (client@example.com)", destructive: "external-message" },
    } as unknown as NonNullable<Message["card"]>,
  },
};

// card=app: a click in one app of the person's own computer, whose Always
// allow keeps that app (parité R10, ligne 80)
cards.app = {
  tool: "mcp__computer__click",
  card: {
    requestId: "req-3",
    tool: "mcp__computer__click",
    mcpTool: "mcp__computer__click",
    title: "",
    subtitle: "",
    toolInput: JSON.stringify({ pid: 812, window_id: 2, element_index: 14 }),
    options: ["Allow", "Deny"],
    ownerRule: { tool: "computer_app", scope: { app: "Safari" }, description: "Utiliser Safari sur cet ordinateur (voir, cliquer et saisir du texte)" },
  } as unknown as NonNullable<Message["card"]>,
};

// card=flow-go: a Pulsatrix Flow GO (a pack guard's elicitation for one
// ConnectWise write) as confirmHeldCard builds it (#2091, the reported example):
// the title names the write, the human line reads once, the raw arguments
// fold once, and Always allow keeps a rule for this tool and action
const GO_ARGS = JSON.stringify({ action: "create", parent: 299334, resource: "service.tickets.notes", set: { text: "Suivi: le client confirme que le poste redémarre." } });
cards["flow-go"] = {
  tool: "mcp__perspicax__cw_psa_write",
  card: {
    requestId: "req-4",
    tool: "mcp__perspicax__cw_psa_write",
    title: "Approval needed",
    subtitle: "Create service.tickets.notes under 299334 with cw_psa_write. Pulsatrix Flow asks your GO before this write is sent. Why: the pack asks a GO for every note.",
    toolInput: GO_ARGS,
    toolHints: { product: "ConnectWise PSA", productId: "cw_psa" },
    options: ["Allow", "Deny"],
    ownerRule: { tool: "safety:mcp__perspicax__cw_psa_write", scope: { action: "go:cw_psa_write:create" }, description: "Send cw_psa_write create writes through Pulsatrix Flow", from: "hold" },
  } as unknown as NonNullable<Message["card"]>,
};

// card=artifact-data: an ArtifactData write (#4525), its consent disclosure
// as the subtitle and the bot's ArtifactData grant behind Always allow
cards["artifact-data"] = {
  tool: "ArtifactData",
  card: {
    requestId: "req-6",
    tool: "ArtifactData",
    title: "",
    subtitle: "Writing to this artifact's database stores the data with the artifact. Everyone the artifact is shared with can read what is written. Approving lets this bot write it from now on.",
    toolInput: JSON.stringify({ action: "set", collection: "days", key: "2026-11-17", value: { checked: 12 } }),
    options: ["Allow", "Deny"],
    allowKey: "ArtifactData",
  } as unknown as NonNullable<Message["card"]>,
};

// card=confined-memory|confined-service: what a turn from an email wants to
// write or install, as server/approvals/confined-writes.ts draws it
const confined = (kind: string, tool: string, subtitle: string, input: Record<string, unknown>) => ({
  tool,
  card: { requestId: `req-${kind}`, tool, title: "Ton oui est nécessaire", subtitle, toolInput: JSON.stringify(input), options: ["Allow", "Deny"], confinedRequest: { kind }, noHold: true,
    ownerRule: { tool: `confined:${tool}`, scope: { call: "x" }, description: "Cette demande exacte seulement, venue pendant le traitement d'un courriel" } } as unknown as NonNullable<Message["card"]>,
});
const FROM_MAIL = "Pendant le traitement d'un courriel ou d'un message téléphonique reçu, Ottoline demande";
cards["confined-memory"] = confined("memory", "memory_update", `${FROM_MAIL} d'écrire ceci dans sa mémoire : « Les colis vont à la porte bleue. »`, { action: "append", text: "Les colis vont à la porte bleue." });
cards["confined-service"] = confined("service", "add_mcp_server", `${FROM_MAIL} d'installer un service pour tes bots : « parcel-desk · https://parcels.example.test »`, { name: "parcel-desk", address: "https://parcels.example.test", operations: ["GET /parcels"] });

// card=candidate: the command card without an owner rule, whose Always allow
// saves the server's proposed custom rule in one click
if (which === "candidate") cards.candidate = { ...cards.command!, card: { ...cards.command!.card, ownerRule: undefined } };
if (which === "org-once") cards["org-once"] = cards.command!;
// card=admin-wait[-other-bot|-foreign|-host-tool]: a member's card waiting
// for an organization admin, by the reason the server gives (#4449); no
// reason is the line an older server leaves
const ADMIN_WAIT_REASONS: Record<string, string | undefined> = {
  "admin-wait": undefined, "admin-wait-other-bot": "other-bot-act", "admin-wait-foreign": "foreign-tool", "admin-wait-host-tool": "host-tool",
};
if (which in ADMIN_WAIT_REASONS) {
  const reason = ADMIN_WAIT_REASONS[which];
  cards[which] = {
    tool: "mcp__elsewhere__list_issues",
    card: {
      ...cards.command!.card, requestId: "req-5", tool: "mcp__elsewhere__list_issues", mcpTool: "mcp__elsewhere__list_issues", subtitle: "list_issues",
      toolInput: JSON.stringify({ state: "open" }), adminApproval: true, adminNames: ["Alice"], ownerRule: undefined, customRuleCandidate: undefined,
      ...(reason ? { adminReason: reason } : {}),
    } as unknown as NonNullable<Message["card"]>,
  };
}
const chosen = cards[which] ?? cards.command!;
const message = { id: "m1", role: "bot", kind: "options", at: 0, text: "", card: chosen.card } as unknown as Message;
const pending: Pending = {
  message,
  requestId: chosen.card.requestId!,
  tool: chosen.tool,
  detail: chosen.card.subtitle,
  held: chosen.card.held,
  heldCode: chosen.card.heldCode,
  threadId: "thread-quasar-ottoline",
  askedBy: "Quasar",
  ...(chosen.card.allowKey ? { allowKey: chosen.card.allowKey } : {}),
};

function Gallery() {
  return (
    <div className="min-h-screen bg-canvas p-6 text-ink">
      <div className="mx-auto max-w-[760px]">
        <div className="mb-3 rounded-2xl bg-card px-4 py-3 text-[14px]">Ottoline : je regarde ce qui est installé dans ton ordinateur cloud.</div>
        <div data-shot="approval-card"><PendingApprovalBox approvals={[pending]} threadId="thread-main" botFor={() => bot} onCancelTurn={() => window.__decisions.push({ type: "cancelTurn" })} /></div>
        <div className="h-12 rounded-[22px] border-[0.5px] border-border bg-composer px-4 py-3 text-[14px] text-ink-secondary">Écris à Ottoline</div>
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BotEditorStore value={store}>
      <Gallery />
    </BotEditorStore>
  </StrictMode>,
);
