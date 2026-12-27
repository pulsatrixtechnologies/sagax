// The stored row of a remote session, and the view the card and the panel
// render from it (the rows themselves live in remote-sessions.ts).
import {
  publicText,
  remoteSessionSuggestions,
  type RemoteInventoryState,
  type RemoteSessionClient,
  type RemoteSessionFacts,
  type RemoteSessionLatency,
  type RemoteSessionOs,
  type RemoteSessionStats,
  type RemoteSessionView,
} from "../../shared/remote-session.ts";
import { screenFlags } from "./remote-session-probe.ts";

export interface StoredSession {
  id: string;
  botId: string;
  threadId: string;
  principalId: string;
  code: string;
  os: RemoteSessionOs;
  /** How the computer joined, as Perspicax says it: the app serves its own
   * live stream, the script (or nothing said) keeps the PowerShell helper. */
  client?: RemoteSessionClient;
  elevated: boolean;
  endAt: string;
  state: "connected" | "ended";
  hostname?: string;
  osName?: string;
  user?: string;
  model?: string;
  serial?: string;
  cpu?: string;
  ram?: string;
  disk?: string;
  diskFreePercent?: number;
  ramGb?: number;
  messageId?: string;
  focused?: boolean;
  /** The OS was not given: ask the computer once the tunnel is here. */
  osGuessed?: boolean;
  /** Where reading the computer stands (shared/remote-session.ts). */
  inventory?: RemoteInventoryState;
  /** No desktop on that computer: shell only, no screen. */
  headless?: boolean;
  /** The screen is refused: Screen Recording off on that Mac, or a Wayland-only computer (applyDesktop). */
  screenDenied?: boolean;
  screenReadOnly?: boolean;
  /** The last bounded ping measurement of this session's tunnel. */
  latency?: RemoteSessionLatency;
  /** When Sagax last tried to read the computer. */
  checkedAt?: number;
  /** A bot computer (an enrolled host the person marked "Use as a bot
   * computer"): no chat card, no panel row; reached by its id only. */
  quiet?: boolean;
  createdAt: number;
}

export function viewOf(session: StoredSession, stats?: RemoteSessionStats, screenAsks = false): RemoteSessionView {
  const text = (value: string | undefined) => publicText(value);
  const facts: RemoteSessionFacts = {
    hostname: text(session.hostname),
    osName: text(session.osName),
    user: text(session.user),
    model: text(session.model),
    serial: text(session.serial),
    cpu: text(session.cpu),
    ram: text(session.ram),
    disk: text(session.disk),
    diskFreePercent: session.diskFreePercent,
    ramGb: session.ramGb,
  };
  return {
    id: session.id,
    code: session.code,
    state: session.state,
    os: session.os,
    ...(session.client ? { client: session.client } : {}),
    elevated: session.elevated,
    endAt: session.endAt,
    ...(facts.hostname ? { hostname: facts.hostname } : {}),
    ...(facts.osName ? { osName: facts.osName } : {}),
    ...(facts.user ? { user: facts.user } : {}),
    ...(facts.model ? { model: facts.model } : {}),
    ...(facts.serial ? { serial: facts.serial } : {}),
    ...(facts.cpu ? { cpu: facts.cpu } : {}),
    ...(facts.ram ? { ram: facts.ram } : {}),
    ...(facts.disk ? { disk: facts.disk } : {}),
    ...(session.focused ? { focused: true } : {}),
    inventory: session.inventory ?? (session.osGuessed ? "pending" : "ready"),
    ...(session.osGuessed ? { osKnown: false } : {}),
    ...(session.headless ? { headless: true } : {}),
    ...screenFlags(session),
    ...(screenAsks ? { screenAsks: true } : {}),
    ...(session.latency ? { latency: session.latency } : {}),
    ...(stats ? { stats } : {}),
    suggestions: session.state === "connected" ? remoteSessionSuggestions(facts, session.elevated) : [],
  };
}
