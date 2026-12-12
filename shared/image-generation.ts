export type AvatarImageProvider = "openai" | "xai" | "custom";

/** The id a person sheet's `sagax_server_engines` uses for image and video
 * generation (including bot avatars) on the organization's xAI key, next to
 * `xaiVoice` (shared/voice-mode.ts). */
export const IMAGE_SERVER_ENGINE = "xaiImage";

export interface ImageGenerationConfig {
  provider?: AvatarImageProvider;
  /** Legacy OpenAI key; never sent to another provider. */
  key?: string;
  customApiKey?: string;
  customUrl?: string;
  customModel?: string;
}

function reservedIPv4(host: string): boolean {
  return /^(?:0\.\d+|169\.254)\.\d+\.\d+$/.test(host)
    || host === "100.100.100.200" || host === "168.63.129.16";
}

/** URL already canonicalizes IPv6 (including dotted tails). Keep private
 * routers available while excluding metadata and link-local destinations. */
function reservedImageHost(host: string): boolean {
  if (!host.startsWith("[")) return reservedIPv4(host);
  if (host === "[::]" || host === "[fd00:ec2::254]" || /^\[fe[89ab][0-9a-f]:/.test(host)) return true;

  // IPv4-mapped and NAT64 carry the last two groups, 6to4 the second and third.
  const [head, tail] = host.slice(1, -1).split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = [...left, ...Array<string>(8 - left.length - right.length).fill("0"), ...right];
  const prefix = groups.slice(0, 6).join(":");
  const offset = groups[0] === "2002" ? 1
    : prefix === "0:0:0:0:0:ffff" || prefix === "64:ff9b:0:0:0:0" ? 6 : -1;
  if (offset < 0) return false;
  const high = Number.parseInt(groups[offset]!, 16);
  const low = Number.parseInt(groups[offset + 1]!, 16);
  return reservedIPv4([high >> 8, high & 255, low >> 8, low & 255].join("."));
}

/** A deliberately configured Images API endpoint, not a provider-returned URL.
 * Local HTTP is useful for self-hosted routers; internet endpoints require TLS. */
export function normalizeImageGenerationUrl(value: string): string {
  const message = "Use an HTTPS API base URL, or HTTP for a local router, without passwords, query parameters or fragments";
  let url: URL;
  try { url = new URL(value.trim()); } catch { throw new Error(message); }
  if (value.length > 2048 || url.username || url.password || url.search || url.hash) throw new Error(message);
  const host = url.hostname.toLowerCase();
  const ipv4 = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(host);
  const local = host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")
    || host === "host.docker.internal" || host === "host.containers.internal"
    || host === "[::1]" || /^\[f[cd][0-9a-f]{2}:/.test(host)
    || (ipv4 && (Number(ipv4[1]) === 127 || Number(ipv4[1]) === 10
      || (Number(ipv4[1]) === 192 && Number(ipv4[2]) === 168)
      || (Number(ipv4[1]) === 172 && Number(ipv4[2]) >= 16 && Number(ipv4[2]) <= 31)));
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) throw new Error(message);
  if (reservedImageHost(host)) throw new Error(message);
  url.pathname = url.pathname.replace(/\/+$/, "").replace(/\/images\/generations$/, "");
  return url.toString().replace(/\/+$/, "");
}
