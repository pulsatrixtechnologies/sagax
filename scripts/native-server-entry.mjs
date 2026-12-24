// Launched by the supervisor with the version directory as cwd.
import { resolve } from "node:path";

if (!process.env.COMPANION_DATA) throw new Error("COMPANION_DATA required");
process.env.SAGAX_DATA_DIR = resolve(process.env.COMPANION_DATA);
process.env.SAGAX_STATIC_DIR = resolve("dist");
process.env.SAGAX_SANDBOXD_URL = "";
delete process.env.SAGAX_TUNNEL_SOCKET;
if (process.argv.length > 2) {
  await import("./dist-server/cli-entry.js");
} else {
  await import("./dist-server/index.js");
  // Closing the supervisor pipe requests the same drain as a service stop.
  process.stdin.once("end", () => process.emit("SIGTERM"));
  process.stdin.resume();
}
