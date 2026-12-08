// Where a bot works when its Works on is Auto (organization mode): the bot
// itself picks the computer per task or step with `computer_select`, served
// as the "sagax-computer" tool server (server/user-sandbox-proxy.ts). Pure:
// the server keeps the state per turn (TurnWorkplace.auto in index.ts) and
// asks this module what is allowed. Tests: server/computer/auto-computer.test.ts.
//
//   cloud          the person's server environment (sagax-environment)
//   this_computer  their own computer through their Sagax desktop app
//                  (sagax-desktop: shell, files, apps, network, screen)
//   local_vm       the Local VM on their computer (sagax-desktop local_vm)
//   browser        the built-in browser only, for pure web work
//
// Where an Auto turn starts (autoStartTarget, 2026-10-15; M-20261207-063,
// which replaces the server environment first of #2670): the person's own
// computer comes first, the cloud only when it is not available. A
// person-asked turn starts on their computer when it is connected (their
// Sagax app open and signed in, the computer awake, its access not Never
// allow), a routine when it is connected and may be used with nobody there
// (Always allow); else the cloud. A thread opened with a workspace
// (start_thread, create_agent) starts there when it is allowed, else falls
// back and says so.
//
// A bot whose Works on is Cloud starts each turn in the cloud, and the
// person's own computer stays one computer_select away when it is connected
// and its execution access allows it (M-20261119-034: workspaceStart). A
// place forced on the turn (a cloud-only bot, a cloud routine) and a fixed
// Local VM, This computer, Browser or Off stay fixed: the tool only reports
// it. Nothing here widens what a turn may reach beyond the person's own
// computer: the desktop bridge's access levels, the person's consent for a
// Local VM, host tools withheld, private threads and payer rules are unchanged.

import type { SelectedComputer } from "../../shared/execution-target.ts";
import type { ComputerOrderKind } from "../../shared/computer-order.ts";
import type { WorkspaceFallbackReason, WorkspaceLine } from "../../shared/workspace-line.ts";
import { chooseComputer, computerListLine, offlineComputerText, type TurnComputer } from "./device-choice.ts";

/** The MCP server computer_select is mounted under. */
export const AUTO_COMPUTER_MCP_NAME = "sagax-computer";

export type AutoComputerTarget = SelectedComputer;
export const AUTO_COMPUTER_TARGETS: readonly AutoComputerTarget[] = ["this_computer", "browser", "cloud", "local_vm"];

/** The fixed Works on of a turn, when it is not Auto. */
export type FixedWorksOn = "cloud" | "vm" | "local" | "browser" | "off";

export interface AutoComputerState {
  /** Works on is Auto for this turn (bot setting, or the thread's override). */
  auto: boolean;
  /** The fixed setting when not Auto. */
  fixed?: FixedWorksOn;
  /** Where the next tool call runs; null before anything was chosen. */
  selected: AutoComputerTarget | null;
  /** The turn belongs to a routine (runs as the bot owner, unattended). */
  routine: boolean;
  /** The person's server environment is configured on this server. */
  sandboxConfigured: boolean;
  /** The desktop tools (sagax-desktop) were mounted for this turn. */
  desktopMounted: boolean;
  /** The built-in browser is mounted for this turn (absent: it is not). */
  browserAvailable?: boolean;
  /** Places this turn already moved to with computer_select (absent: none). */
  switches?: number;
  /** #2762: the language of the person's message; refusals speak it. */
  language?: "fr" | "en";
  /** The person's own computers, live or remembered (M-20261129-036): their
   * device rows, never another person's. Absent: not known this turn. */
  computers?: TurnComputer[];
  /** Which of those computers this turn's desktop work runs on (its key).
   * Absent: whichever of theirs is connected, as before. */
  device?: string;
  /** The saved order picked this computer (D-20261207-056). A computer the
   * person named is never this, so that machine does not fall back. */
  fromOrder?: boolean;
  /** The one ordered move of this turn already happened. */
  orderMoved?: boolean;
  /** The saved order, only when it picked the computer. */
  order?: string[];
  /** How the turn started, so that one move still skips Ask for a routine. */
  orderKind?: ComputerOrderKind;
  /** Places a bot's own order allows. Absent: every place, as before. */
  places?: readonly AutoComputerTarget[];
}

function orderAllows(state: Pick<AutoComputerState, "places">, target: AutoComputerTarget): boolean {
  return !state.places || state.places.includes(target);
}

/** #2736 (QA 2026-11-07): a turn bounced between the server environment,
 * the cloud computer and the person's Mac. One step elsewhere and back is
 * two moves; a third is refused, so the bot finishes where it is. */
export const MAX_AUTO_COMPUTER_SWITCHES = 2;

/** #2736, #2762: the refusal of a third move, in the person's language. */
export function tooManyMovesText(moves: number, language: "fr" | "en" | undefined, now?: string): string {
  if (language === "fr") {
    return `Tu as déjà changé d'ordinateur ${moves} fois pour cette demande, le maximum permis. Reste ${now ? `sur ${now}` : "sur l'ordinateur actuel"} et termine l'étape là avec ses outils ; s'il ne peut pas la faire, dis à la personne pourquoi, en français, et ce qu'elle peut faire, au lieu de changer encore.`;
  }
  return `You already moved ${moves} times in this turn, the most a turn may. Stay on ${now ?? "the current computer"} and finish the step there with its tools; if it cannot do the step, tell the person why in their language and what they can do, instead of moving again.`;
}

/** #2763: one request is one budget of moves. A select_computer switch ends
 * the turn and a continuation turn goes on with the same request: it starts
 * with the moves already made, so the request never gets a fresh pair. */
export function carryAutoComputerMoves<T extends { switches?: number }>(state: T, movesSoFar: unknown): T {
  const moves = typeof movesSoFar === "number" && Number.isFinite(movesSoFar) && movesSoFar > 0 ? Math.floor(movesSoFar) : 0;
  if (moves <= (state.switches ?? 0)) return state;
  return { ...state, switches: moves };
}

export interface AutoComputerSelection {
  ok: boolean;
  /** The text the tool answers with (the bot can relay it). */
  text: string;
  /** The new selection when ok. */
  target?: AutoComputerTarget;
  /** The previous selection, when it changed. */
  from?: AutoComputerTarget | null;
  /** True when the selection actually changed (audit only then). */
  changed?: boolean;
  /** The person's computer this turn's desktop work runs on (M-20261129-036). */
  device?: string;
  /** True when this call settled on a different one of their computers: the
   * server records it even when the place itself did not change. */
  deviceChanged?: boolean;
}

const FIXED_LABEL: Record<FixedWorksOn, string> = {
  cloud: "Cloud (server environment)",
  vm: "Local VM",
  local: "This computer",
  browser: "Browser",
  off: "Off",
};

export function autoComputerLabel(target: AutoComputerTarget): string {
  return target === "cloud" ? "the cloud (their server environment)" : target === "local_vm" ? "the Local VM on their computer"
    : target === "browser" ? "the built-in browser" : "their own computer";
}

/** "cloud", "local_vm", "this_computer" and a few spellings a model may use. */
export function parseAutoComputerTarget(value: unknown): AutoComputerTarget | null {
  if (typeof value !== "string") return null;
  const key = value.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (key === "cloud" || key === "server" || key === "server_environment") return "cloud";
  if (key === "this_computer" || key === "local" || key === "computer" || key === "my_computer") return "this_computer";
  if (key === "local_vm" || key === "vm") return "local_vm";
  if (key === "browser" || key === "web" || key === "navigateur") return "browser";
  return null;
}

/** The tool, as tools/list shows it. */
export const COMPUTER_SELECT_TOOL = {
  name: "computer_select",
  description:
    "Choose where your next tool calls run in this turn when this bot's Workspace is Auto: this_computer = the person's own computer through their Sagax desktop app (sagax-desktop tools: their files, apps, local network), browser = the built-in browser only, for pure web work, cloud = the person's server environment (sagax-environment tools), also where work keeps running while they are away, local_vm = the isolated Local VM on their computer (sagax-desktop local_vm tool: shell, and use to see and drive that VM's desktop). When they have several computers, name theirs with computer (a name from the computers list, or their own words for it: \"mon Mac\", \"the office PC\"): their words already name one, so pick it yourself, and the rest of the turn's work on their machine goes to that one. Give a short reason. You can switch again mid-task. Call with no arguments to see where you work now, what is available, and their computers. A place the person did not allow is refused: say so instead of working elsewhere. A fixed Workspace cannot change its place here, but computer still picks which of their computers its work runs on.",
  inputSchema: {
    type: "object",
    properties: {
      target: { type: "string", enum: ["this_computer", "browser", "cloud", "local_vm"], description: "Where the next tool calls run." },
      computer: { type: "string", maxLength: 200, description: "Which of the person's own computers, by name or in their words (\"mon Mac\"). Their work on their machine goes to that one; an unknown or unclear name lists their real computer names." },
      reason: { type: "string", description: "One short sentence: why this place for this step (shown to the person and kept in the activity log)." },
    },
    additionalProperties: false,
  },
} as const;

/** A target named on the person's own machine (their desktop or its Local VM). */
function isDesktopPlace(target: AutoComputerTarget | null | undefined): boolean {
  return target === "this_computer" || target === "local_vm";
}

/** The device rows of an Auto state, empty when this turn knows none. */
function computersOf(state: AutoComputerState): TurnComputer[] {
  return state.computers ?? [];
}

/** Which of their computers this turn's work on their machine runs on, by
 * name, or null when none was named. It says nothing about the place. */
export function turnComputerName(state: AutoComputerState): string | null {
  if (!state.device) return null;
  return computersOf(state).find((entry) => entry.key === state.device)?.name ?? null;
}

/** Why a target cannot be used right now, or null when it can. */
export function autoComputerUnavailable(state: AutoComputerState, target: AutoComputerTarget, desktopConnected: boolean): string | null {
  if (target === "cloud") {
    return state.sandboxConfigured ? null
      : "The server environment (cloud) is not enabled on this server. Tell the person; an administrator can enable it.";
  }
  if (target === "browser") {
    return state.browserAvailable ? null
      : "The built-in browser is not available to this bot in this turn (it is turned off for the bot or the workspace, or this engine cannot use it).";
  }
  if (target === "this_computer" || target === "local_vm") {
    // A computer this turn picked by name answers for that machine only: it
    // never silently falls back to another of theirs (M-20261129-036).
    const chosen = computersOf(state).find((entry) => entry.key === state.device);
    if (chosen && !chosen.online) {
      return offlineComputerText(chosen, computersOf(state), state.language);
    }
  }
  if (!state.desktopMounted || !desktopConnected) {
    return "The person's computer is not connected: their Sagax desktop app is closed or signed out. Ask them to open it, signed in to this server, then send the request again; or work in the cloud.";
  }
  return null;
}

/** What computer_select answers, and the new selection. */
export function selectAutoComputer(
  state: AutoComputerState,
  request: { target?: unknown; reason?: unknown; computer?: unknown },
  desktopConnected: boolean,
): AutoComputerSelection {
  const computers = computersOf(state);
  const now = state.selected ? autoComputerLabel(state.selected) : "nowhere yet";
  // Which of the person's own computers this turn works on (M-20261129-036):
  // their own words ("sur mon Mac") or a name the bot was given. Settling the
  // machine is not a place move and costs no move. An unknown or unclear name
  // is refused with their real names, so a turn never lands on the wrong
  // computer by accident, and an offline one is said as offline.
  const named = typeof request.computer === "string" ? request.computer.trim() : "";
  const choice = named ? chooseComputer(computers, named) : null;
  if (choice && !choice.ok) return { ok: false, text: `${choice.error} You still work on ${now}.` };
  const computer = choice && choice.ok ? choice.computer : null;
  const offline = computer && !computer.online;
  const machineLine = computer
    ? offline
      ? offlineComputerText(computer, computers, state.language)
      : `This turn's work on their machine runs on ${computer.name}.`
    : "";
  // The device answer always carries the computer the turn is on, so the
  // server can keep it for the rest of the turn (the bridge routes there).
  const deviceAnswer = (over: Omit<AutoComputerSelection, "ok">): AutoComputerSelection => ({
    ok: true,
    ...(computer ? { device: computer.key, deviceChanged: computer.key !== state.device } : state.device ? { device: state.device } : {}),
    ...over,
  });
  if (!state.auto) {
    // A fixed Workspace keeps its place, but the person's words still say
    // which of their computers that place's work runs on.
    if (computer) {
      return deviceAnswer({
        text: `This bot's Workspace is fixed to ${FIXED_LABEL[state.fixed ?? "off"]}, so the place cannot change; its work on their machine goes to ${computer.name}. ${machineLine}`,
        target: state.selected ?? undefined,
        changed: false,
      });
    }
    // Asking for the place it is fixed to is not a refusal: the bot already
    // works there (a cloud-only bot asking for the cloud, server/bots/cloud-only-bots.ts).
    if (state.fixed === "cloud" && parseAutoComputerTarget(request.target) === "cloud") {
      return { ok: true, text: "You already work on the cloud (their server environment); this bot's Workspace is fixed there. Use the sagax-environment tools.", target: "cloud", from: "cloud", changed: false };
    }
    const fixed = FIXED_LABEL[state.fixed ?? "off"];
    return { ok: false, text: `This bot's Workspace is fixed to ${fixed}, so you cannot switch computers. Only the person can change it (the bot's Computer tab, or the composer's computer menu for this conversation, set to Auto).` };
  }
  const available = AUTO_COMPUTER_TARGETS.filter((target) => orderAllows(state, target) && autoComputerUnavailable(state, target, desktopConnected) === null);
  if (request.target === undefined || request.target === null || request.target === "") {
    // A computer named and no place asked: their machine, obviously. Stay on
    // their Local VM when the turn already works in one, on that same machine.
    if (computer) {
      const target: AutoComputerTarget = isDesktopPlace(state.selected) ? state.selected ?? "this_computer" : "this_computer";
      const moved = target !== state.selected;
      if (moved && (state.switches ?? 0) >= MAX_AUTO_COMPUTER_SWITCHES) {
        return { ok: false, text: `${tooManyMovesText(state.switches ?? 0, state.language, now)} ${machineLine}` };
      }
      return deviceAnswer({
        text: `${moved ? `Now working on ${autoComputerLabel(target)}.` : `You already work on their computer.`} ${machineLine}`,
        target, from: state.selected, changed: moved,
      });
    }
    const here = turnComputerName(state);
    const list = computers.length > 1
      ? ` Their computers: ${computerListLine(computers)}. When their words name one, pass it as computer; do not ask them to change a menu.`
      : "";
    return deviceAnswer({ text: `You work on ${now}${here ? ` (${here})` : ""}. Available now: ${available.join(", ") || "none"}.${list}` });
  }
  const target = parseAutoComputerTarget(request.target);
  if (!target) return { ok: false, text: "target must be this_computer, browser, cloud or local_vm." };
  if (!orderAllows(state, target)) {
    return { ok: false, text: `This bot's order does not include ${autoComputerLabel(target)}. You still work on ${now}. Only the person can change the order.` };
  }
  const unavailable = autoComputerUnavailable(state, target, desktopConnected);
  if (unavailable) return { ok: false, text: `${unavailable} You still work on ${now}.` };
  const tools = target === "cloud" ? "Use the sagax-environment tools."
    : target === "local_vm" ? "Use the sagax-desktop local_vm tool (status, start, run, and use to see and drive the VM desktop; create asks the person on their computer first)."
    : target === "browser" ? "Use the built-in browser tools; the shell and file tools are not in use."
    : "Use the sagax-desktop tools.";
  if (state.selected === target) {
    return deviceAnswer({
      text: `You already work on ${autoComputerLabel(target)}. ${tools}${computer ? ` ${machineLine}` : ""}`,
      target, from: target, changed: false,
    });
  }
  if ((state.switches ?? 0) >= MAX_AUTO_COMPUTER_SWITCHES) {
    return { ok: false, text: tooManyMovesText(state.switches ?? 0, state.language, now) };
  }
  return deviceAnswer({
    text: `Now working on ${autoComputerLabel(target)}. ${tools}${computer ? ` ${machineLine}` : ""}`,
    target, from: state.selected, changed: true,
  });
}

/** A short reason for the audit: one line, at most 200 characters. */
export function autoComputerReason(value: unknown): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, 200) : "";
}

/** #6241: a path that can only be on a Windows machine of the person's: a
 * drive letter like "D:\\...", "D:/...", or "\\\\server\\share". Linux server
 * environments and the Local VM never have one; the person's own computer
 * may. The refusal of a call that names one points at the move the turn is
 * about to make, so the bot sees one answer instead of two. */
const WINDOWS_DRIVE_PATH = /^[A-Za-z]:[\\/]/;
const UNC_PATH = /^\\\\/;

/** Whether the argument string of a server environment tool call names a
 * place only the person's own computer has (a Windows path). */
export function windowsOnlyPathIn(value: unknown): boolean {
  if (typeof value === "string") return WINDOWS_DRIVE_PATH.test(value.trim()) || UNC_PATH.test(value.trim());
  if (value && typeof value === "object") return Object.values(value as Record<string, unknown>).some(windowsOnlyPathIn);
  return false;
}

/** Where a server environment tool call of an Auto turn on the cloud goes:
 * "this_computer" when it names a Windows path and the person's computer is
 * mounted for this turn, else null (the call stays in the cloud). #6241:
 * bots on Workspace Auto start every turn in the server environment and
 * their first read_file on a local Windows path failed there; the switch
 * costs them a move and they had no way to know it would work. */
export function windowsPathRedirect(
  state: Pick<AutoComputerState, "selected" | "desktopMounted">,
  desktopConnected: boolean,
  argumentsValue: unknown,
): AutoComputerTarget | null {
  if (state.selected !== "cloud") return null;
  if (!state.desktopMounted || !desktopConnected) return null;
  return windowsOnlyPathIn(argumentsValue) ? "this_computer" : null;
}

/** Whether one tool call of a proxied server may run under the current Auto
 * selection: null when it may, else the text the tool answers with. */
export function autoComputerToolRefusal(
  selected: AutoComputerTarget | null,
  server: "sagax-environment" | "sagax-desktop",
  toolName: string,
): string | null {
  if (selected === "browser") {
    return "You chose the built-in browser for this step, so the shell, file and desktop tools are not in use. Use the browser tools, or call computer_select with target this_computer, cloud or local_vm first.";
  }
  if (server === "sagax-environment") {
    if (selected === "cloud") return null;
    return selected
      ? `You chose to work on ${autoComputerLabel(selected)} in this turn, so the server environment tools are not in use. Use the sagax-desktop tools, or call computer_select with target cloud first.`
      : "Call computer_select with target cloud before using the server environment tools.";
  }
  if (selected === "this_computer") return null;
  if (selected === "local_vm") {
    return toolName === "local_vm" ? null
      : "You chose the Local VM: use the sagax-desktop local_vm tool (status, start, run, create, or use to see and drive its desktop). Call computer_select with target this_computer to work on the person's own machine directly.";
  }
  return selected === "cloud"
    ? "You work in the cloud (the person's server environment) in this turn. Call computer_select with target this_computer or local_vm before using the tools on their computer."
    : "Call computer_select with target this_computer or local_vm before using the tools on the person's computer.";
}

/** The standing rules of an Auto bot (2026-10-15). They ride in the
 * system prompt's volatile "workplace" section (server/system-prompt.ts):
 * a reused engine session gets them once, not appended to every message
 * (2026-10-20 perf parity, round 4: 2,300 characters per message, about
 * 800 tokens written to the cache on every turn of an organization bot).
 * Nothing here changes from one turn to the next; where a turn starts and
 * what it can reach is the per-message line (autoComputerGuidance). */
export const AUTO_COMPUTER_RULES = [
  "This bot's Workspace is Auto: you choose where each task or step runs with the computer_select tool (target this_computer, browser, cloud or local_vm, plus a short reason). Each message's <workplace> line says where that turn starts and what is available now. Your choice holds for the next tool calls of this turn and you can switch again mid-task; each new message starts over from the default (the place the person picked in the Computer menu; else the person's computer when it is connected, for a routine when it may work there unattended; else the cloud). That menu choice is only the starting place: a message that names another place still moves there with computer_select, without asking the person to change the menu. Routines may call computer_select for this_computer or local_vm using the owner's computer execution access.",
  "- this_computer: anything on the person's own machine: their files and folders, their apps, their local network and printers, devices plugged in (USB, camera), Docker on their computer, local dev servers (localhost), their VPN.",
  "- browser: pure web work (read a site, search, fill a web form) with the built-in browser, when nothing on their machine is needed.",
  "On this_computer, web lookups (search, read a page, find a video) stay out of sight too: browse, fetch_url or web search, with the result shown in the chat. computer_use acts on the person's own screen in front of them: use it only when they asked for work on their screen or in their own browser, or no out-of-sight way works, and say so in one line first. A question about their screen (\"where is X\", \"show me X\", \"où est\", \"montre-moi\") is work on their screen: find X with computer_use and point at it with move_cursor, never a text-only answer.",
  "- cloud: work that must keep running while the person is away from their computer (a routine, their computer offline or asleep, a long job), and heavy tasks.",
  "- local_vm: isolated or risky work on their machine (try an install, run untrusted code) in the Local VM, including seeing and driving that VM's desktop (local_vm action use); creating one asks them on their computer first.",
  "Sub-agents: start_thread (on yourself) and create_agent take a workspace too, chosen by the same rule: one can run in the cloud while another works on the person's computer or in the Local VM.",
  "computer_select only moves the shell, files and desktop tools (sagax-environment, sagax-desktop). Connector and Sagax tools (ConnectWise, Pulsatrix memory and flow, agents, search, other MCP servers) run on the server wherever you are: they need no computer and no computer_select.",
  "Live state (a version, a deployment, a service's health, a host, a record): ask the tool that reports it directly first, in one call (the connector or Sagax tool that owns the record; a service's own health endpoint with fetch_url). Product versions in production: this Sagax server's /api/health and the Perspicax server's /healthz (the host of the Perspicax MCP URL), each one fetch_url call; host_health reports failures, latency and drift of the Pulsatrix host, never a product version. Answer with what the endpoint says, in one line; do not search for another tool. Never read state through a shell (run_command on the person's computer or in the cloud) when such a tool exists; a shell is for work on that computer, not a way to look up the state of another system.",
  "The person's computer first (M-20261207-063): when their computer is connected, the turn starts there and their work stays there; the cloud (their server environment) is for when their computer is not available (offline, asleep, Sagax closed on it) or for work that must keep running after they leave. Do not move to the cloud for a step their computer can do. Never run a shell or fetch_url to look something up that a connector can read.",
  "The person's own words win: \"sur mon Mac\", \"sur mon ordinateur\", \"on my computer\", \"localement\", \"locally\" mean this_computer; \"dans une VM\", \"in a VM\" mean local_vm; \"dans le cloud\", \"in the cloud\", \"sur le serveur\", \"on the server\", \"dans ton sandbox\", \"dans ton bac à sable\", \"in your sandbox\" mean cloud. Call computer_select only when a step needs a place other than the one you are on (not to confirm it); pick the place once and finish there: at most two moves per turn, and a tool failing on one place is fixed there, not a reason to move. Never work around a refusal: a place they did not allow (a computer with execution disabled, the browser turned off) stays closed; if the place they asked for is unavailable, say why (the tool's answer) instead of quietly working elsewhere. Use computer_select, not select_computer, for this.",
  "- A person with several computers has one row per computer in the <workplace> line. Their own words naming one (\"sur mon Mac\", \"on the office PC\", \"le portable\", or the exact name in that line) mean that machine: pass its name as computer with computer_select, and the turn's work on their machine runs there. They never need a special phrasing, and you never send them to a menu to switch. A name that could be two of theirs is refused and lists their real names: ask which one. The computer they named answers for that machine only: when it is not connected, say which one and why (asleep, or Sagax closed on it) instead of running the work on another of their computers, and never claim a switch you did not make.",
].join("\n");

/** The per-message line of an Auto turn (provider text only): where this
 * turn starts and what it can reach now. The rules are AUTO_COMPUTER_RULES. */
export function autoComputerGuidance(state: AutoComputerState, desktopConnected: boolean): string {
  const available = AUTO_COMPUTER_TARGETS.filter((target) => orderAllows(state, target) && autoComputerUnavailable(state, target, desktopConnected) === null);
  const start = state.selected ? autoComputerLabel(state.selected) : "no computer";
  const computers = computersOf(state);
  const here = turnComputerName(state);
  // Several of their computers: name them, so the bot picks the one the
  // person's message already names instead of asking (M-20261129-036).
  const devices = computers.length > 1
    ? ` Their computers: ${computerListLine(computers)}${here ? `; their words named ${here}, so work on their machine runs there` : ""}. Pass computer when their words name one.`
    : "";
  return `<workplace>This bot's Workspace is Auto (computer_select; its rules are in the Workspace part of your Sagax context). This turn starts on ${start}; available now: ${available.join(", ") || "none"}.${devices}</workplace>`;
}

/** Where one Auto turn starts. */
export interface AutoStart {
  /** The place it starts on; null when nothing at all is available. */
  target: AutoComputerTarget | null;
  /** The place it wanted (the thread's workspace, else the default). */
  wanted: AutoComputerTarget;
  /** Why it could not start where it wanted, or null when it did. */
  fallback: WorkspaceFallbackReason | null;
}

/** Where an Auto turn starts (2026-10-15; M-20261207-063). Pure: tested on
 * its own.
 * - Default: the person's own computer when their Sagax app is connected
 *   (for a routine: and it may work there unattended, Always allow), else
 *   their server environment (the cloud). With no saved order, a turn nobody
 *   asked for never starts on their computer. With a saved order, that turn
 *   can start on the first computer set to Always allow.
 * - When the person's computer is offline before the first turn, the turn
 *   never tries it: the default is already the cloud.
 * - A thread opened with a workspace (start_thread or create_agent with
 *   `workspace`) wants that place instead.
 * - A place that is not allowed or not available is never used: the turn
 *   falls back (this computer, then the Local VM, the cloud, the browser)
 *   and the reason is kept for the thread line. */
export function autoStartTarget(input: {
  wanted?: AutoComputerTarget | null;
  routine: boolean;
  /** A person's own message started the turn. */
  personAsked: boolean;
  desktopConnected: boolean;
  /** The connected computer may be used with nobody there to answer a card
   * (its access is Always allow): what a routine needs to start on it.
   * Absent: true. */
  desktopUnattended?: boolean;
  sandboxConfigured: boolean;
  browserAvailable: boolean;
  /** A saved order. Absent: today's computer, then the cloud.
   * `only`: a bot selection. Nothing usable does not fall through to the browser. */
  order?: { first: "this_computer" | "local_vm" | "cloud" | null; only?: boolean } | null;
}): AutoStart {
  const desktopUsable = input.desktopConnected && (input.routine || input.personAsked);
  const usable = (target: AutoComputerTarget): boolean =>
    target === "cloud" ? input.sandboxConfigured
      : target === "browser" ? input.browserAvailable
      : desktopUsable;
  // M-20261207-063: the person's own computer first, the cloud only when it is
  // not available; an offline computer is never the default, so a turn does
  // not try it. A routine starts on it only when it may work there unattended
  // (a card at night would hold the run); a turn nobody asked for never does.
  const computerFirst = input.desktopConnected && (input.personAsked || (input.routine && input.desktopUnattended !== false));
  const defaultTarget: AutoComputerTarget = computerFirst ? "this_computer" : input.routine || input.sandboxConfigured ? "cloud" : "this_computer";
  // A saved order (D-20261207-056) names the first usable entry. A place the
  // thread already wanted still wins when that place can be used. No record:
  // the rule above, unchanged. With a saved order, a turn nobody asked for
  // can start on the first computer set to Always allow (unattended work).
  // That does not happen when no order is stored.
  if (input.order) {
    const wanted = input.wanted ?? null;
    if (wanted && usable(wanted)) return { target: wanted, wanted, fallback: null };
    const first = input.order.first;
    if (first === "this_computer" || first === "local_vm" || first === "cloud") {
      if (!wanted || wanted === first) return { target: first, wanted: wanted ?? first, fallback: null };
      const fallback: WorkspaceFallbackReason = (wanted === "this_computer" || wanted === "local_vm") && !input.desktopConnected ? "offline" : "unavailable";
      return { target: first, wanted, fallback };
    }
    if (input.order.only) return { target: null, wanted: wanted ?? defaultTarget, fallback: wanted ? "unavailable" : null };
  }
  const wanted = input.wanted ?? defaultTarget;
  if (usable(wanted)) return { target: wanted, wanted, fallback: null };
  const order: AutoComputerTarget[] = ["this_computer", "local_vm", "cloud", "browser"];
  const target = order.find((candidate) => candidate !== wanted && usable(candidate)) ?? null;
  let fallback: WorkspaceFallbackReason = "unavailable";
  if (wanted === "this_computer" || wanted === "local_vm") {
    if (!input.desktopConnected) fallback = "offline";
  }
  return { target, wanted, fallback };
}

/** Organization server (#2576): a place the person pinned from the
 * composer's Computer menu is where Auto starts, not a lock. The person is
 * autonomous in their own environment, so their explicit words in a message
 * ("dans ton sandbox", "sur mon Mac") still win through computer_select.
 * Only a place forced by the bot or the turn (a cloud-only bot, a cloud
 * routine, a team computer) stays fixed, and so do Off and Browser (no
 * computer chosen). Pure: tested on its own. */
export function pinnedWorkspaceStart(worksOn: { auto: boolean; fixed?: FixedWorksOn }, forced: boolean): AutoComputerTarget | null {
  if (forced || worksOn.auto) return null;
  if (worksOn.fixed === "local") return "this_computer";
  if (worksOn.fixed === "vm") return "local_vm";
  if (worksOn.fixed === "cloud") return "cloud";
  return null;
}

/** Where a turn's Works on makes it start, when that is a starting place and
 * not a lock (null: Auto, or a place that stays fixed). A place the person
 * pinned from the Computer menu (#2576), and the bot's own Cloud
 * (M-20261119-034): the person's bots see their computer when its execution
 * access is Always allow (or Ask every time, with its card), so a Cloud bot
 * starts in the cloud and moves to their computer when a step needs it,
 * routines included. A place forced by the bot or the turn (a cloud-only
 * bot, a cloud routine) stays fixed, and so do the bot's own Local VM, This
 * computer, Browser and Off. Pure: tested on its own. */
export function workspaceStart(worksOn: { auto: boolean; fixed?: FixedWorksOn }, input: { forced: boolean; pinned: boolean }): AutoComputerTarget | null {
  if (input.pinned) return pinnedWorkspaceStart(worksOn, input.forced);
  if (input.forced || worksOn.auto) return null;
  return worksOn.fixed === "cloud" ? "cloud" : null;
}

/** The thread line for a turn start, or null when it says nothing new:
 * the place did not change since the thread's last line or switch, and no
 * explicit choice (a thread's workspace) fell back. A default that falls
 * back is said once, when the place changes. */
export function autoStartLine(start: AutoStart, last: AutoComputerTarget | null, explicit: boolean): WorkspaceLine | null {
  if (!start.target) return null;
  if (start.target === last && !(explicit && start.fallback)) return null;
  return start.fallback ? { target: start.target, fallback: { wanted: start.wanted, reason: start.fallback } } : { target: start.target };
}
