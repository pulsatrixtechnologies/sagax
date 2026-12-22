import type { Message } from "../store.ts";
import { isOutsideLine } from "../../shared/outside-line.ts";

type Origin = "typed" | "call" | "other";

/** Keep the request's origin after its first answer, so a later teammate
 * result respects the same reading preference. One instance per call. */
export class LiveCallRequests {
  private readonly origins = new Map<string, Origin>();
  private readonly handoffs = new Map<string, Origin>();
  private readonly received = new Set<string>();
  private returned: Origin | undefined;
  private lastCaller: Origin = "call";
  private drain: string[] | null = null;
  readonly batches = new Map<string, string[]>();

  observe(message: Message, person: string | undefined): boolean {
    const line = message.role === "user" && message.kind === "text" && !isOutsideLine(message);
    if (line && message.queueId) {
      this.drain ??= [];
      this.drain.push(message.id);
      this.batches.set(message.id, this.drain);
      if (this.batches.size > 200) this.batches.delete(this.batches.keys().next().value!);
    } else this.drain = null;
    if (!line) {
      if (message.role === "bot") {
        if (message.tool?.handoffId && !message.roomRequest) this.handoffs.set(message.tool.handoffId, this.origin(message));
        // Only a receipt without a tool can leave a summary pending.
        if (message.roomRequest?.phase === "result") this.returned = message.tool ? undefined : this.origin(message);
      }
      return false;
    }
    const typed = Boolean(message.sendId) && message.sender?.id === person &&
      !message.peerAsk && !message.aside && !message.relayed && message.via !== "api";
    const origin = message.via === "call" ? "call" : typed ? "typed" : "other";
    this.remember(message.id, origin);
    return origin === "typed";
  }

  remember(id: string, origin: Origin): void {
    this.lastCaller = origin;
    this.origins.set(id, origin);
    if (this.origins.size > 200) this.origins.delete(this.origins.keys().next().value!);
  }

  private origin(message: Message): Origin {
    return message.requestMessageId === undefined ? this.lastCaller : this.origins.get(message.requestMessageId) ?? "other";
  }

  takeResult(message: Message, readTyped: boolean): string | undefined {
    const id = message.roomRequest?.id;
    if (!id || this.received.has(id) || message.role !== "bot" || !message.tool?.output?.trim() ||
        message.tool.ok === false || message.webhookPost || message.routineRun || message.callerData) return;
    this.returned = undefined;
    this.received.add(id);
    const origin = this.handoffs.get(id) ?? this.origin(message);
    this.handoffs.delete(id);
    if (origin === "call" || (origin === "typed" && readTyped)) return message.tool.output;
  }

  takeUpdate(message: Message, readTyped: boolean): boolean {
    if (!this.returned || message.from || message.webhookPost || message.routineRun || message.callerData) return false;
    const origin = message.requestMessageId === undefined ? this.returned : this.origin(message);
    if (origin === "other") return false;
    this.returned = undefined;
    return origin === "call" || readTyped;
  }
}
