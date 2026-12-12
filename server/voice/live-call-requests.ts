import type { Message } from "../store.ts";

/** Keep the request's origin after its first answer, so a later teammate
 * result respects the same reading preference. One instance per call. */
export class LiveCallRequests {
  private readonly origins = new Map<string, "typed" | "call" | "other">();
  private returned = false;
  private lastCaller: "call" | "typed" = "call";
  private drain: string[] | null = null;
  readonly batches = new Map<string, string[]>();

  observe(message: Message, person: string | undefined): boolean {
    const line = message.role === "user" && message.kind === "text";
    if (line && message.queueId) {
      this.drain ??= [];
      this.drain.push(message.id);
      this.batches.set(message.id, this.drain);
      if (this.batches.size > 200) this.batches.delete(this.batches.keys().next().value!);
    } else this.drain = null;
    if (!line) {
      if (message.role === "bot" && message.roomRequest?.phase === "result") this.returned = true;
      return false;
    }
    const typed = Boolean(message.sendId) && message.sender?.id === person &&
      !message.peerAsk && !message.aside && !message.relayed && message.via !== "api";
    const origin = message.via === "call" ? "call" : typed ? "typed" : "other";
    this.remember(message.id, origin);
    return origin === "typed";
  }

  remember(id: string, origin: "call" | "typed" | "other"): void {
    if (origin !== "other") this.lastCaller = origin;
    this.origins.set(id, origin);
    if (this.origins.size > 200) this.origins.delete(this.origins.keys().next().value!);
  }

  takeUpdate(message: Message, readTyped: boolean): boolean {
    if (!this.returned || message.from || message.webhookPost || message.routineRun || message.callerData) return false;
    const origin = message.requestMessageId === undefined ? this.lastCaller : this.origins.get(message.requestMessageId);
    if (!origin || origin === "other") return false;
    this.returned = false;
    return origin === "call" || readTyped;
  }
}
