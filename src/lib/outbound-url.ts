/** SSRF guards for server-side outbound fetches.
 *
 * Extracted from app/api/settings/ai/route.ts so the crawler can use the
 * same address logic. The route's behaviour is unchanged — it imports
 * `assertSafeOutboundUrl` from here.
 *
 * TWO guards, because the two callers have genuinely different needs:
 *
 *  - `assertSafeOutboundUrl` (async, DNS-resolving, https-only) is for a
 *    URL an authenticated user typed into settings and the server then
 *    fetches. Resolving and checking every returned address is the real
 *    guard, and it closes DNS-rebinding for that one call.
 *
 *  - `isSafeOutboundUrl` (sync, no DNS, http or https) is for CRAWL
 *    targets. A crawl issues thousands of fetches, so a DNS lookup per URL
 *    would double the network cost of every page; and crawling plain http
 *    sites is legitimate, which the settings guard rightly forbids. It
 *    blocks literal private/loopback addresses and internal-looking
 *    hostnames — which is the failure actually observed (the `pages` table
 *    accumulated rows for localhost and 127.0.0.1). It is deliberately NOT
 *    rebinding-proof: say so rather than implying a guarantee it does not
 *    provide.
 */
import dns from "node:dns";

/** Is this dotted-quad IPv4 address private/loopback/link-local/reserved?
 * Malformed input fails closed (treated as private) rather than falling
 * through as "safe". */
export function isPrivateIPv4(ip: string): boolean {
  const parts = ip.split(".").map((p) => Number(p));
  if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local — covers the cloud metadata IP
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a >= 224) return true; // 224.0.0.0/4 multicast + reserved (224-255)
  return false;
}

/** Expand a compressed IPv6 address (with an optional embedded dotted-quad
 * IPv4 tail) into its 8 hextets. Returns an empty array if the address
 * cannot be parsed — callers must treat that as "unsafe". */
export function expandIPv6Groups(ipInput: string): number[] {
  let ip = ipInput;
  const v4Tail = ip.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (v4Tail) {
    const octets = v4Tail[1].split(".").map(Number);
    if (octets.length !== 4 || octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255)) {
      return [];
    }
    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    ip = ip.slice(0, ip.length - v4Tail[1].length) + `${hi}:${lo}`;
  }

  const hasDoubleColon = ip.includes("::");
  const [head, tail] = hasDoubleColon ? ip.split("::") : [ip, undefined];
  const headParts = head ? head.split(":").filter(Boolean) : [];
  const tailParts = tail ? tail.split(":").filter(Boolean) : [];
  if (!hasDoubleColon) {
    if (headParts.length !== 8) return [];
    const groups = headParts.map((p) => parseInt(p, 16));
    return groups.some((g) => Number.isNaN(g)) ? [] : groups;
  }
  const missing = 8 - headParts.length - tailParts.length;
  if (missing < 0) return [];
  const allParts = [...headParts, ...Array(missing).fill("0"), ...tailParts];
  if (allParts.length !== 8) return [];
  const groups = allParts.map((p) => parseInt(p, 16));
  return groups.some((g) => Number.isNaN(g)) ? [] : groups;
}

/** Is this IPv6 address loopback/unique-local/link-local, or an IPv4-mapped
 * address (`::ffff:0:0/96`) whose unwrapped v4 form is private? Malformed
 * input fails closed. */
export function isPrivateIPv6(ip: string): boolean {
  const raw = ip.toLowerCase().split("%")[0]; // strip zone id, e.g. fe80::1%eth0
  if (raw === "::1") return true; // loopback

  const dottedMapped = raw.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (dottedMapped) return isPrivateIPv4(dottedMapped[1]);

  const groups = expandIPv6Groups(raw);
  if (groups.length !== 8) return true; // couldn't parse — fail closed

  if (
    groups[0] === 0 &&
    groups[1] === 0 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0 &&
    groups[5] === 0xffff
  ) {
    const v4 = `${(groups[6] >> 8) & 0xff}.${groups[6] & 0xff}.${(groups[7] >> 8) & 0xff}.${groups[7] & 0xff}`;
    return isPrivateIPv4(v4);
  }

  if ((groups[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((groups[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local

  return false;
}

/** Hostnames that are never legitimate crawl or probe targets. */
function isInternalHostname(hostname: string): boolean {
  return (
    hostname === "localhost" ||
    hostname === "0.0.0.0" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal") ||
    hostname.endsWith(".lan")
  );
}

/** Synchronous, DNS-free guard for crawl targets. See the header note for
 * why this one does not resolve: it is a cheap filter against literal
 * private addresses and internal hostnames, not a rebinding defence. */
export function isSafeOutboundUrl(urlStr: string): boolean {
  let url: URL;
  try {
    url = new URL(urlStr);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return false;

  const hostname = url.hostname.toLowerCase();
  if (isInternalHostname(hostname)) return false;

  // Bracketed IPv6 literal, e.g. http://[::1]/
  if (hostname.startsWith("[") && hostname.endsWith("]")) {
    return !isPrivateIPv6(hostname.slice(1, -1));
  }
  if (/^\d+\.\d+\.\d+\.\d+$/.test(hostname)) return !isPrivateIPv4(hostname);
  // A bare IPv6 literal can also appear unbracketed in URL.hostname.
  if (hostname.includes(":")) return !isPrivateIPv6(hostname);

  return true;
}

/** SSRF guard for a user-supplied `baseUrl` override.
 *
 * `baseUrl` is attacker-controlled — any authenticated owner can set it —
 * and the caller fetches it server-side. Without this guard a malicious
 * owner could point it at the cloud metadata endpoint
 * (http://169.254.169.254/latest/meta-data/...), localhost, the embedded
 * Postgres port, or any other internal service, and the server would fetch
 * it on their behalf and leak the response back through the detail/error
 * fields returned to the browser. The literal-hostname checks are a fast
 * path (defense in depth); the DNS resolution + per-address check is the
 * real guard, because it also catches DNS rebinding (a hostname that
 * resolves publicly at request-validation time but privately at fetch time
 * would slip past a hostname-only check — resolving once here and checking
 * every returned address closes that gap for this call). Only apply this to
 * a user-supplied override; hardcoded, trusted defaults do not pass through
 * it. */
export async function assertSafeOutboundUrl(urlStr: string): Promise<void> {
  let url: URL;
  try {
    url = new URL(urlStr);
  } catch {
    throw new Error("could not parse URL");
  }
  if (url.protocol !== "https:") {
    throw new Error("only https URLs are allowed");
  }

  const hostname = url.hostname.toLowerCase();
  if (isInternalHostname(hostname)) {
    throw new Error("host is not allowed");
  }

  let addresses: { address: string; family: number }[];
  try {
    addresses = await dns.promises.lookup(hostname, { all: true });
  } catch {
    throw new Error("could not resolve host");
  }
  if (addresses.length === 0) {
    throw new Error("could not resolve host");
  }
  for (const { address, family } of addresses) {
    const isPrivate = family === 6 ? isPrivateIPv6(address) : isPrivateIPv4(address);
    if (isPrivate) {
      throw new Error("host resolves to a disallowed address");
    }
  }
}
