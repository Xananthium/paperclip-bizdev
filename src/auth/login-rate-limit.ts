/**
 * In-process rate limiting for POST /api/auth/login.
 *
 * Why two counters, keyed differently:
 *
 *  - IP_* limits total attempts from one source address. This is the
 *    primary defense against the CPU/memory-exhaustion half of the
 *    problem: verifyPassword (src/auth/password.ts) runs scrypt at
 *    N=2^15 — roughly 100ms and ~32MB PER CALL — so an unthrottled public
 *    login endpoint lets an attacker wedge the process without ever
 *    guessing a password. The IP limit is deliberately generous (tens of
 *    attempts per window, not single digits) because IPs are frequently
 *    shared — NAT, offices, campus networks, the Cloudflare tunnel path
 *    itself — and one bad actor on a shared IP shouldn't lock out
 *    everyone behind it.
 *
 *  - EMAIL_* limits total attempts against one account, regardless of
 *    source IP. This is what stops a distributed / IP-cycling attacker
 *    from brute-forcing (or scrypt-DoS'ing) one known account — the IP
 *    limiter alone can be evaded just by rotating source IPs. It's
 *    tighter than the IP limit because it's scoped to a single identity,
 *    so tripping it does less collateral damage (at worst, the one
 *    account's real owner is temporarily locked out — not a whole
 *    building).
 *
 * A login attempt is rejected if EITHER counter is already at its cap.
 * The caller (app/api/auth/login/route.ts) MUST check this before the DB
 * lookup + scrypt verify, so a locked-out request never pays that cost.
 *
 * Both counters are plain Maps in process memory — sufficient for a
 * single Next.js process (no Redis, per the task requirements), but note
 * this means: limits reset on redeploy/restart, and are NOT shared across
 * instances if this ever scales horizontally.
 */

const IP_MAX_ATTEMPTS = 30;
const IP_WINDOW_MS = 15 * 60 * 1000; // 15 minutes

const EMAIL_MAX_ATTEMPTS = 8;
const EMAIL_WINDOW_MS = 15 * 60 * 1000; // 15 minutes

// Hard cap on tracked keys per map so an attacker cycling emails or spoofed
// x-forwarded-for values cannot grow these maps without bound. See
// evictIfNeeded below.
const MAX_TRACKED_KEYS = 5000;

interface WindowEntry {
  count: number;
  windowStart: number;
}

const ipAttempts = new Map<string, WindowEntry>();
const emailAttempts = new Map<string, WindowEntry>();

/** Bounds map size: sweep expired entries first, and if that isn't enough,
 * evict the oldest (Map preserves insertion order) until back under the
 * cap. Runs before every check, so a key-cycling attacker can grow the map
 * at most to MAX_TRACKED_KEYS regardless of how fast they cycle. */
function evictIfNeeded(map: Map<string, WindowEntry>, now: number, windowMs: number): void {
  if (map.size <= MAX_TRACKED_KEYS) return;

  for (const [key, entry] of map) {
    if (now - entry.windowStart > windowMs) map.delete(key);
  }
  if (map.size <= MAX_TRACKED_KEYS) return;

  const overflow = map.size - MAX_TRACKED_KEYS;
  let evicted = 0;
  for (const key of map.keys()) {
    if (evicted >= overflow) break;
    map.delete(key);
    evicted += 1;
  }
}

/**
 * Checks whether `key` is under `max` for this fixed window and, if so,
 * reserves the attempt by incrementing immediately. The check and the
 * increment happen synchronously (no `await` in between, here or in any
 * caller in this module), so concurrent requests within the same
 * event-loop turn cannot race past the cap — Node's single-threaded
 * execution makes this atomic without any lock.
 *
 * If the key is already at its cap, returns false WITHOUT incrementing or
 * extending the window — an attacker who keeps hitting a locked key can't
 * keep the lockout alive indefinitely; it still expires at the original
 * window's end.
 */
function checkAndReserve(
  map: Map<string, WindowEntry>,
  key: string,
  max: number,
  windowMs: number,
  now: number,
): boolean {
  evictIfNeeded(map, now, windowMs);

  const entry = map.get(key);
  if (!entry || now - entry.windowStart > windowMs) {
    map.set(key, { count: 1, windowStart: now });
    return true;
  }
  if (entry.count >= max) return false;
  entry.count += 1;
  return true;
}

export interface RateLimitResult {
  allowed: boolean;
}

/**
 * Call BEFORE the DB lookup / scrypt verify in the login route. Reserves
 * an attempt against both the IP and email budgets when allowed.
 *
 * `email` should be the same normalized (lower-cased) form used for the
 * user lookup, so the counter actually lines up with one account.
 */
export function checkLoginRateLimit(
  ip: string,
  email: string,
  now: number = Date.now(),
): RateLimitResult {
  const ipAllowed = checkAndReserve(ipAttempts, ip, IP_MAX_ATTEMPTS, IP_WINDOW_MS, now);
  if (!ipAllowed) return { allowed: false };

  const emailAllowed = checkAndReserve(emailAttempts, email, EMAIL_MAX_ATTEMPTS, EMAIL_WINDOW_MS, now);
  if (!emailAllowed) return { allowed: false };

  return { allowed: true };
}

/** Call on successful login to clear both counters for this identity, so a
 * legitimate user who fumbled a few attempts isn't left partway toward a
 * lockout after they actually get in. */
export function resetLoginRateLimit(ip: string, email: string): void {
  ipAttempts.delete(ip);
  emailAttempts.delete(email);
}

/**
 * Best-effort client IP for rate-limiting purposes only — this is NOT a
 * security boundary, and callers must not treat it as one.
 *
 * This app runs behind a Cloudflare tunnel for the demo, so the raw socket
 * peer (not available from the standard `Request` object anyway) would be
 * the tunnel daemon, not the visitor — we have to trust a forwarded
 * header. `cf-connecting-ip` is set by Cloudflare's edge and overwritten
 * on the way in, so it's preferred when present. `x-forwarded-for` is the
 * fallback; its client-supplied leftmost entry IS spoofable by anyone who
 * can reach this process directly (or via an untrusted proxy), so it
 * cannot be trusted the way an auth token can be. That's exactly why the
 * per-EMAIL limiter above exists as a second, IP-independent line of
 * defense: even a fully spoofed IP can't get past the email budget for a
 * fixed target account. Requests with neither header collapse into one
 * "unknown" bucket, which still bounds their worst case rather than
 * leaving them unlimited.
 */
export function getClientIp(req: Request): string {
  const cfConnectingIp = req.headers.get("cf-connecting-ip");
  if (cfConnectingIp) return cfConnectingIp.trim();

  const forwardedFor = req.headers.get("x-forwarded-for");
  if (forwardedFor) {
    const first = forwardedFor.split(",")[0]?.trim();
    if (first) return first;
  }

  return "unknown";
}

/** Test-only: clears all in-memory state so tests don't leak counters
 * across cases. Not used by production code paths. */
export function __resetLoginRateLimitForTests(): void {
  ipAttempts.clear();
  emailAttempts.clear();
}
