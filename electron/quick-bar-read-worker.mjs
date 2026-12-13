import { createRequire } from "node:module";
import { parentPort } from "node:worker_threads";

// The addon is Node-API and has no process-global session state. Keep AX
// messaging on this worker under the same application grant as main.
const native = createRequire(import.meta.url)("./resources/quick-bar.node");
parentPort.on("message", ([mode, x, y]) => {
  parentPort.postMessage(native.read(mode, x, y));
});
