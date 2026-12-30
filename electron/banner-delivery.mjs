// Keep the action in main until the posting document has installed its
// store listener. A load event alone can precede that subscription.
// `answering`: whether the account's own server runs at its address. Until
// then nothing is opened or sent there: another program may answer instead.
export function createBannerDelivery({ ipc, pages, allowed, answering = () => true, syncBundle, timeoutMs = 30_000 }) {
  const ready = new WeakMap();
  const pending = new Map();
  const loading = new Set();
  let sequence = 0;

  function finish(job, received) {
    if (!pending.delete(job.key)) return;
    clearTimeout(job.timer);
    job.resolve(received);
    if (![...pending.values()].some(other => other.origin === job.origin) && loading.delete(job.origin)) {
      syncBundle();
    }
  }

  function attempt(job) {
    const context = pages();
    if (!context?.homeOrigin() || job.frame) return;
    // The account may have moved, or left its address to another one, meanwhile.
    const origin = job.address();
    if (!origin || (job.page && origin !== job.origin) || !allowed(origin)) return finish(job, false);
    job.origin = origin;
    if (!answering(origin)) return;
    if (!job.page) {
      job.page = context.contentsFor(origin);
      if (!job.page) {
        loading.add(origin);
        if (syncBundle() === false) return finish(job, false);
        job.page = context.prepare(origin, origin, { makeRoom: true });
      }
    }
    const page = job.page;
    if (!page || page.isDestroyed() || context.contentsFor(origin) !== page) return finish(job, false);
    const frame = page.mainFrame;
    if (!frame || ready.get(page) !== frame) return;
    if (new URL(frame.url).origin !== origin) return finish(job, false);
    job.frame = frame;
    frame.send("desktop:notification-action", job.id, "deny", job.target, job.key);
  }

  function resume() {
    for (const job of pending.values()) {
      try { attempt(job); } catch { finish(job, false); }
    }
  }

  ipc.on("desktop:notification-ready", ({ sender, senderFrame }, listening) => {
    if (!senderFrame || senderFrame !== sender.mainFrame || !pages()?.originOf(sender)) return;
    if (listening) ready.set(sender, senderFrame);
    else ready.delete(sender);
    resume();
  });
  ipc.on("desktop:notification-received", ({ sender, senderFrame }, key) => {
    const job = pending.get(key);
    if (!job?.frame || job.frame !== senderFrame || sender !== job.page) return;
    if (pages()?.contentsFor(job.origin) === sender && sender.mainFrame === senderFrame) finish(job, true);
  });

  /** `address` answers the posting account's address at that moment, or null. */
  function deliver(id, action, target, address, signal) {
    const origin = address();
    if (action !== "deny" || !origin || signal.aborted) return false;
    return new Promise(resolve => {
      const job = { id, origin, address, target, resolve, key: ++sequence };
      pending.set(job.key, job);
      signal.addEventListener("abort", () => finish(job, false), { once: true });
      job.timer = setTimeout(() => finish(job, false), timeoutMs);
      job.timer.unref?.();
      resume();
    });
  }

  return { deliver, resume, loading };
}
