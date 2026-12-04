import { existsSync } from "node:fs";

export function browserInContainer(platform = process.platform, env = process.env): boolean {
  return platform === "linux" && (existsSync("/.dockerenv") || existsSync("/run/.containerenv") || Boolean(env.KUBERNETES_SERVICE_HOST));
}
