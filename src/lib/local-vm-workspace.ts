import { z } from "zod";
import type { JsonValue } from "../../shared/json";

export interface LocalVmWorkspaceBot {
  id: string;
  computer?: "cloud" | "vm" | "local" | "browser" | "off";
  hidden?: boolean;
}

export type LocalVmWorkspaceSlots = [string | null, string | null];

export interface LocalVmWorkspaceStatus {
  mode: "shared" | "per-bot" | "pool" | "unknown";
  maxInstances: number;
  container: "running" | "stopped" | "missing" | "unknown";
  network: "loopback" | "unsafe" | "unknown";
  security: "hardened" | "unsafe" | "unknown";
  persistence: "durable" | "unsafe" | "unknown";
  desktopReady: boolean;
  ready: boolean;
}

export interface LocalVmWorkspaceControlSnapshot {
  held: boolean;
  helpReason: string | null;
  /** The sign-in card an open plea stands for (src/lib/computer-control.ts). */
  help?: import("../../shared/wire").ComputerHelpRef | null;
  /** Present only on lease-aware control mutations, never on public reads. */
  owned?: boolean;
  acquired?: boolean;
  released?: boolean;
}

export interface LocalVmWorkspaceControlPort {
  take(botId: string): Promise<LocalVmWorkspaceControlSnapshot>;
  release(botId: string): Promise<LocalVmWorkspaceControlSnapshot>;
  setInteractive(contextId: string | null): Promise<boolean>;
}

export interface NativeViewRect {
  left: number;
  right: number;
  top: number;
  bottom: number;
  width: number;
  height: number;
}

export interface NativeViewOverlayCandidate {
  rect: NativeViewRect;
  explicit: boolean;
  visible: boolean;
  zIndex: number | null;
}

/** Native views paint above renderer content. Hide them only when a visible,
 * real overlay intersects a pane; ordinary positioned layout remains visible. */
export function nativeViewOverlayIntersects(
  hostRects: readonly NativeViewRect[],
  candidates: readonly NativeViewOverlayCandidate[],
): boolean {
  const intersects = (left: NativeViewRect, right: NativeViewRect) =>
    left.left < right.right &&
    left.right > right.left &&
    left.top < right.bottom &&
    left.bottom > right.top;
  return candidates.some(
    (candidate) =>
      candidate.visible &&
      candidate.rect.width > 0 &&
      candidate.rect.height > 0 &&
      (candidate.explicit || (candidate.zIndex !== null && candidate.zIndex >= 10)) &&
      hostRects.some((host) => intersects(candidate.rect, host)),
  );
}

export type LocalVmWorkspaceControlResult =
  | { status: "controlled"; botId: string; snapshot: LocalVmWorkspaceControlSnapshot }
  | { status: "held-elsewhere"; botId: string; snapshot: LocalVmWorkspaceControlSnapshot };

/** Release the workspace-owned pane before inspecting or taking the next one.
 * If native demotion fails, the main-process manager removes that view. */
export async function switchLocalVmWorkspaceControl(
  port: LocalVmWorkspaceControlPort,
  currentBotId: string | null,
  nextBotId: string,
  nextContextId: string,
): Promise<LocalVmWorkspaceControlResult> {
  if (currentBotId && currentBotId !== nextBotId) {
    await port.setInteractive(null);
    await port.release(currentBotId);
  }

  // The server performs this acquisition atomically. A separate read followed
  // by take cannot prove ownership because another viewer may win in between.
  const taken = await port.take(nextBotId);
  if (!taken.held) throw new Error("The Local VM control hold was not acquired");
  if (taken.owned !== true) {
    return { status: "held-elsewhere", botId: nextBotId, snapshot: taken };
  }
  try {
    await port.setInteractive(nextContextId);
  } catch (error) {
    // The native manager removes a view when demotion cannot reload it, so a
    // rejected demotion is still fail-closed before the API hold is released.
    await port.setInteractive(null).catch(() => {});
    await port.release(nextBotId).catch(() => {});
    throw error;
  }
  return { status: "controlled", botId: nextBotId, snapshot: taken };
}

export async function releaseLocalVmWorkspaceControl(
  port: LocalVmWorkspaceControlPort,
  currentBotId: string | null,
) {
  if (!currentBotId) return null;
  await port.setInteractive(null).catch(() => {});
  return port.release(currentBotId);
}

export function eligibleLocalVmBotIds(bots: readonly LocalVmWorkspaceBot[]): string[] {
  return bots
    .filter((bot) => bot.computer === "vm" && bot.hidden !== true)
    .map((bot) => bot.id);
}

export function initialLocalVmWorkspaceSlots(
  bots: readonly LocalVmWorkspaceBot[],
  primaryBotId: string,
): LocalVmWorkspaceSlots {
  const eligible = eligibleLocalVmBotIds(bots);
  const primary = eligible.includes(primaryBotId) ? primaryBotId : (eligible[0] ?? null);
  return [primary, eligible.find((id) => id !== primary) ?? null];
}

export function selectLocalVmWorkspaceSlot(
  slots: LocalVmWorkspaceSlots,
  index: 0 | 1,
  botId: string | null,
): LocalVmWorkspaceSlots {
  const next: LocalVmWorkspaceSlots = [...slots];
  const otherIndex = index === 0 ? 1 : 0;
  if (botId && next[otherIndex] === botId) next[otherIndex] = next[index];
  next[index] = botId;
  return next;
}

export function reconcileLocalVmWorkspaceSlots(
  slots: LocalVmWorkspaceSlots,
  bots: readonly LocalVmWorkspaceBot[],
): LocalVmWorkspaceSlots {
  const eligible = eligibleLocalVmBotIds(bots);
  const available = new Set(eligible);
  const next: LocalVmWorkspaceSlots = [null, null];
  for (const index of [0, 1] as const) {
    const id = slots[index];
    if (id && available.delete(id)) next[index] = id;
  }
  for (const index of [0, 1] as const) {
    if (next[index]) continue;
    const replacement = [...available][0];
    if (!replacement) continue;
    next[index] = replacement;
    available.delete(replacement);
  }
  return next;
}

const localVmStatusPayloadSchema = z.object({
  mode: z.enum(["shared", "per-bot", "pool"]).optional(),
  max_instances: z.number().int().positive().optional(),
  container: z.enum(["running", "stopped", "missing"]).optional(),
  network: z.enum(["loopback", "unsafe", "unknown"]).optional(),
  security: z.enum(["hardened", "unsafe", "unknown"]).optional(),
  persistence: z.enum(["durable", "unsafe", "unknown"]).optional(),
  desktopReady: z.boolean().optional(),
  ready: z.boolean().optional(),
  viewer_url: z.string().min(1).optional(),
});

function parseLocalVmStatusPayload(raw: JsonValue) {
  const parsed = localVmStatusPayloadSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/**
 * Keep only UI-safe readiness facts. The server response may contain arbitrary
 * diagnostic text, and the one asked for with localVmViewerPath also carries a
 * secret-bearing viewer_url; neither is retained in React state.
 */
export function sanitizeLocalVmWorkspaceStatus(raw: JsonValue): LocalVmWorkspaceStatus {
  const value = parseLocalVmStatusPayload(raw);
  const mode = value?.mode ?? "unknown";
  const container = value?.container ?? "unknown";
  const network = value?.network ?? "unknown";
  const security = value?.security ?? "unknown";
  const persistence = value?.persistence ?? "unknown";
  const maxInstances = value?.max_instances ?? 0;
  const desktopReady = value?.desktopReady === true;
  const ready = Boolean(
    value?.ready === true &&
      container === "running" &&
      network === "loopback" &&
      security === "hardened" &&
      persistence === "durable" &&
      desktopReady,
  );
  return { mode, maxInstances, container, network, security, persistence, desktopReady, ready };
}

/** Return the URL only to the immediate main-process handoff. Never place it
 * in component state, logs, errors, analytics or workspace state events. */
export function readyLocalVmViewerUrl(raw: JsonValue): string | null {
  const value = parseLocalVmStatusPayload(raw);
  if (!value || !sanitizeLocalVmWorkspaceStatus(raw).ready) return null;
  return value.viewer_url ?? null;
}

/** Where the screen's address is asked for: the status read that names the open. Every other status answer (the read
 * on mount and every few seconds, the answer of an action) comes without it, so only the moment a person opens a
 * screen may use this path, and its answer goes to the opener, never into state. */
export function localVmViewerPath(botId?: string): string {
  return `${botId ? `/api/bots/${botId}/local-computer` : "/api/local-computer"}?viewer=open`;
}

/** A status answer without its viewer address, which on the person's own computer carries the Local VM's VNC password
 * in its fragment: what a component may keep in state. The server already leaves it out of routine answers; this
 * holds against a server that predates that. */
export function withoutViewerUrl<T>(raw: unknown): T {
  const { viewer_url: _viewerUrl, ...rest } = (raw ?? {}) as { viewer_url?: unknown };
  return rest as T;
}

/** Opens the Local VM's screen with an address asked for at that moment (`read` asks localVmViewerPath). `page` is
 * reserved during the click (reserveConnectionPage): the default browser from the desktop app, a new tab on the web.
 * The address goes from the answer to the opener and is kept nowhere. False when nothing opened. */
export async function openLocalVmViewer(
  read: () => Promise<Response>,
  page: { open(url: string): Promise<boolean>; cancel(): void },
): Promise<boolean> {
  let target: string | null = null;
  try {
    const response = await read();
    const url = response.ok ? readyLocalVmViewerUrl(await response.json().catch(() => null)) : null;
    // A server reached from elsewhere answers with a path of its own; the opener wants a full address.
    target = url ? new URL(url, window.location.href).href : null;
  } catch {
    target = null;
  }
  if (!target) {
    page.cancel();
    return false;
  }
  try {
    return await page.open(target);
  } catch {
    // A page the main process does not trust for its bridge: the window's own link path, as the former link did.
    window.open(target, "_blank", "noopener,noreferrer");
    return true;
  }
}
