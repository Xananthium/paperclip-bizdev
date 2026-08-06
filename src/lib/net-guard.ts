/** SSRF egress guard. Every fetch of a user-influenced URL (crawler targets,
 * feed URLs, Overpass mirrors, integration base URLs) and every SMTP/IMAP
 * host must pass through here so a hostile value can never reach localhost,
 * RFC1918 space, link-local, or cloud metadata endpoints from inside a
 * customer's box.
 *
 * Escape hatch: ALLOW_PRIVATE_EGRESS=1 disables the checks for self-hosters
 * who intentionally point at an internal relay. Default is blocked.
 *
 * Note: checks happen at resolve time (all A/AAAA records). A DNS-rebinding
 * attacker who flips records between check and connect is out of scope for
 * this layer; the crawler's per-domain rate limit and 20s timeout narrow
 * that window further. */
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

export class BlockedUrlError extends Error {
  constructor(public readonly reason: string, target: string) {
    super(`blocked egress (${reason}): ${target}`);
    this.name = "BlockedUrlError";
  }
}

function privateEgressAllowed(): boolean {
  return process.env.ALLOW_PRIVATE_EGRESS === "1";
}

function ipv4IsPrivate(ip: string): boolean {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((p) => Number.isNaN(p))) return true;
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true; // this-net, private, loopback
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a === 169 && b === 254) return true; // link-local + AWS/GCP metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // private
  if (a === 192 && b === 0) return true; // IETF protocol assignments (192.0.0/24, 192.0.2/24 doc)
  if (a === 192 && b === 168) return true; // private
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
  if (a >= 224) return true; // multicast + reserved + broadcast
  return false;
}

function ipv6IsPrivate(ip: string): boolean {
  const lower = ip.toLowerCase();
  // IPv4-mapped/translated — check the embedded IPv4.
  const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return ipv4IsPrivate(mapped[1]);
  if (lower === "::" || lower === "::1") return true; // unspecified, loopback
  const head = lower.split(":")[0];
  if (head.startsWith("fc") || head.startsWith("fd")) return true; // ULA fc00::/7
  if (/^fe[89ab]/.test(head)) return true; // link-local fe80::/10
  if (head.startsWith("ff")) return true; // multicast
  if (head === "64" && lower.startsWith("64:ff9b")) return true; // NAT64
  return false;
}

export function ipIsPrivate(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) return ipv4IsPrivate(ip);
  if (family === 6) return ipv6IsPrivate(ip);
  return true; // not an IP at all — treat as unsafe input
}

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "metadata.google.internal",
  "metadata.goog",
]);

/** Assert a hostname (SMTP/IMAP servers, URL hosts) resolves only to public
 * addresses. Throws BlockedUrlError otherwise. */
export async function assertPublicHost(host: string): Promise<void> {
  if (privateEgressAllowed()) return;
  const bare = host.replace(/^\[|\]$/g, "").toLowerCase();
  if (BLOCKED_HOSTNAMES.has(bare) || bare.endsWith(".localhost") || bare.endsWith(".internal")) {
    throw new BlockedUrlError("blocked_hostname", host);
  }
  if (isIP(bare)) {
    if (ipIsPrivate(bare)) throw new BlockedUrlError("private_ip", host);
    return;
  }
  let addrs;
  try {
    addrs = await lookup(bare, { all: true, verbatim: true });
  } catch {
    throw new BlockedUrlError("dns_failure", host);
  }
  if (addrs.length === 0) throw new BlockedUrlError("dns_empty", host);
  for (const { address } of addrs) {
    if (ipIsPrivate(address)) throw new BlockedUrlError("private_ip", host);
  }
}

/** Assert a URL is http(s) and points at a public host. */
export async function assertPublicUrl(url: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new BlockedUrlError("invalid_url", url);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new BlockedUrlError("bad_protocol", url);
  }
  await assertPublicHost(parsed.hostname);
  return parsed;
}

const MAX_REDIRECTS = 5;

/** fetch() that guards the initial URL and every redirect hop. Use for any
 * user-influenced URL; same signature as fetch minus `redirect` (managed
 * here). */
export async function fetchPublic(
  url: string,
  init: Omit<RequestInit, "redirect"> = {},
): Promise<Response> {
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    await assertPublicUrl(current);
    const res = await fetch(current, { ...init, redirect: "manual" });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      if (!location) return res;
      res.body?.cancel().catch(() => {});
      current = new URL(location, current).toString();
      continue;
    }
    return res;
  }
  throw new BlockedUrlError("too_many_redirects", url);
}
