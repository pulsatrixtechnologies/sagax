import { Worker } from "node:worker_threads";

// One outstanding request per session. Never queue a trail of hover reads
// behind a stalled app. Termination may wait for AX, so detach immediately.
export function createReadChannel(spawn = () => new Worker(new URL("./quick-bar-read-worker.mjs", import.meta.url))) {
  let worker;
  let pending;
  let closed = false;
  function settle(value) {
    const resolve = pending;
    pending = undefined;
    resolve?.(value);
  }
  function close() {
    closed = true;
    settle(null);
    const previous = worker;
    worker = undefined;
    void previous?.terminate();
  }
  function read(mode, x, y) {
    if (closed || pending) return null;
    if (!worker) {
      worker = spawn();
      worker.on("message", settle);
      worker.once("error", close);
      worker.once("exit", close);
    }
    return new Promise(resolve => {
      pending = resolve;
      worker.postMessage([mode, x, y]);
    });
  }
  return { read, close };
}
