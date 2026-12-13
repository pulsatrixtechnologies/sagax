// The desktop app's private port to this server, and the only place in the server that listens on it.
//
// Electron's utility-process port holds what the app posted until its first listener is attached, then delivers it
// once, to whoever listens at that moment. A receiver that attaches later never sees those messages: the app's owner
// capability, posted as the server starts, was lost that way whenever a module listening at import ran ahead of the
// server's own receiver. So one listener is attached here, as this module loads, and every receiver registers with it
// instead. Each receiver is handed every message in arrival order, including the ones that arrived before it
// registered, and none can consume or drop a message meant for another.
//
// Plain Node (headless server) has no such port: `desktopParent` is undefined and nothing is kept.

export type ParentMessageEvent = { data?: object };
export type ParentMessageListener = (event: ParentMessageEvent) => void;
export interface ParentPortLike {
  on(event: "message", listener: ParentMessageListener): void;
  postMessage(message: object): void;
}
export interface DesktopParent extends ParentPortLike {
  /** Startup is over: receivers that register from now on hear only what arrives after them, and nothing is kept. */
  seal(): void;
}

type Receiver = { listener: ParentMessageListener; waiting: ParentMessageEvent[] | null };

export function createParentDispatcher(port: ParentPortLike): DesktopParent {
  const receivers: Receiver[] = [];
  let backlog: ParentMessageEvent[] | null = [];

  const hand = (receiver: Receiver, event: ParentMessageEvent) => {
    try {
      receiver.listener(event);
    } catch {
      console.error("[desktop-sync] A private parent message receiver failed.");
    }
  };

  port.on("message", (event) => {
    backlog?.push(event);
    // A snapshot: a receiver registered by another's handling starts with the backlog, which already holds this one.
    for (const receiver of receivers.slice()) {
      if (receiver.waiting) receiver.waiting.push(event);
      else hand(receiver, event);
    }
  });

  return {
    on(event, listener) {
      if (event !== "message") return;
      const receiver: Receiver = { listener, waiting: backlog ? [...backlog] : [] };
      receivers.push(receiver);
      // Never inside the registering call: a receiver registered part-way through a module would run before the
      // values declared after it exist. Earlier messages reach it once the registering code has run on, as the
      // port's own delivery does.
      setImmediate(() => {
        const waiting = receiver.waiting ?? [];
        // Iterated in place, so a message that arrives while these are handled still follows them.
        for (const message of waiting) hand(receiver, message);
        receiver.waiting = null;
      });
    },
    postMessage(message) { port.postMessage(message); },
    seal() { backlog = null; },
  };
}

const port = (process as NodeJS.Process & { parentPort?: ParentPortLike }).parentPort;

/** Only Electron's utility process supplies the port, private to the desktop main process; plain Node leaves it absent. */
export const desktopParent: DesktopParent | undefined = port ? createParentDispatcher(port) : undefined;
