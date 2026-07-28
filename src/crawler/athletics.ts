/** Finding a college's athletics site, which is usually not on its domain.
 *
 * Why this exists: college athletics departments almost universally run a
 * separate site on their own `.com` (Sidearm/Presto and friends) —
 * `emich.edu` → `emueagles.com`, `umich.edu` → `mgoblue.com`. The staff
 * directory with the coaches' real addresses lives there. Our crawler
 * discarded every cross-domain link, so we never saw any of it, and the
 * accounts whose own `.edu` blocks us looked contactless when they were
 * merely one hop away.
 *
 * Three guardrails, because crawling off-domain is a real expansion of what
 * this system touches:
 *
 *   1. PROVENANCE — only a host the school's own site linked to, or that a
 *      human typed in. We never invent a host from the school's name.
 *   2. VENDOR DENYLIST — never crawl a shared platform root. Those hosts
 *      serve hundreds of schools, so contacts found there cannot be
 *      attributed to this account.
 *   3. EMAIL PROVENANCE — a discovered address is kept only if its domain
 *      belongs to the school or to the athletics host. This is what stops a
 *      vendor's support address becoming a "contact" at every school that
 *      uses that vendor.
 */

/** Shared athletics platforms. A staff directory on the school's own
 * subdomain (`emueagles.com`) is fine; the vendor's own root is not. */
const VENDOR_ROOTS = new Set([
  "sidearmsports.com",
  "prestosports.com",
  "bsnsports.com",
  "streamlinetechnologies.com",
  "neulion.com",
  "wmt.digital",
  "athletics.com",
]);

/** Third-party hosts that schools link to constantly and that are never an
 * athletics site. Without this the `go…` pattern below happily nominates
 * google.com and goo.gl — measured against real stored links, not
 * hypothesised. */
const NOISE_HOSTS = new Set([
  "google.com", "goo.gl", "googleapis.com", "gstatic.com", "youtube.com",
  "youtu.be", "facebook.com", "instagram.com", "twitter.com", "x.com",
  "linkedin.com", "tiktok.com", "flickr.com", "vimeo.com", "givecampus.com",
  "goldwaterscholarship.gov", "gofundme.com", "godaddy.com", "wordpress.com",
  "adobe.com", "microsoft.com", "apple.com", "amazon.com", "zoom.us",
  "canvaslms.com", "blackboard.com", "instructure.com", "handshake.com",
  "commonapp.org", "collegeboard.org", "nces.ed.gov",
]);

/** Hostname fragments that mark a link as the athletics site. Ordered:
 * earlier patterns score higher.
 *
 * `^go…` is the strongest real-world convention (gogophers.com,
 * goldengrizzlies.com, goearlham.com) but also the loosest, so it only
 * counts alongside the TLD and noise checks in rankAthleticsHosts. */
const ATHLETICS_HOST_HINTS = [
  /athletics?/i,
  /sports/i,
  /eagles|bulldogs|wildcats|tigers|lions|hawks|bears|knights|spartans|huskies|cougars|falcons|panthers|raiders|warriors|vikings|broncos|blazers|chargers|titans|saints|beavers|lumberjacks|sycamores|grizzlies|bluejays|crusaders|gophers|badgers|hoosiers/i,
  /^go[a-z]/i,
];

/** Athletics sites live on commercial TLDs. A `.edu` is the school itself
 * (or another school), and a `.gov` is never an athletics department. */
const PLAUSIBLE_TLDS = new Set(["com", "net", "org"]);

/** The registrable domain, approximated as the last two labels.
 *
 * Deliberately simple: every host this touches is a US `.edu`/`.com`/`.org`,
 * where last-two-labels is correct. It is wrong for multi-part suffixes like
 * `.co.uk`, which would make the check STRICTER (a mismatch), never looser —
 * so the failure mode is dropping a contact, not attributing a wrong one. */
export function registrableDomain(hostname: string): string {
  const labels = hostname.toLowerCase().replace(/^www\./, "").split(".");
  if (labels.length <= 2) return labels.join(".");
  return labels.slice(-2).join(".");
}

export function isVendorRoot(hostname: string): boolean {
  return VENDOR_ROOTS.has(registrableDomain(hostname));
}

export interface StoredLink {
  url: string;
  label?: string;
}

/** Rank athletics-host candidates out of links the school's own site
 * published. Costs no network: these links are already in `pages.links`
 * from the crawl we already ran.
 *
 * A host must be off the school's registrable domain (the athletics site is
 * by definition elsewhere), not a vendor root, and look like athletics.
 * Ties break on how often the school linked to it — a site referenced 162
 * times is the athletics site; one referenced once is a footer link. */
export function rankAthleticsHosts(
  links: StoredLink[],
  schoolDomain: string,
  limit = 2,
): string[] {
  const schoolReg = registrableDomain(schoolDomain);
  const counts = new Map<string, number>();
  const scores = new Map<string, number>();

  for (const link of links) {
    let host: string;
    try {
      const url = new URL(link.url);
      if (url.protocol !== "https:" && url.protocol !== "http:") continue;
      host = url.hostname.toLowerCase().replace(/^www\./, "");
    } catch {
      continue;
    }
    const reg = registrableDomain(host);
    if (!host || reg === schoolReg) continue;
    if (isVendorRoot(host)) continue;
    if (NOISE_HOSTS.has(reg)) continue;
    if (!PLAUSIBLE_TLDS.has(reg.split(".").at(-1) ?? "")) continue;

    let score = 0;
    const haystack = `${host} ${link.label ?? ""}`;
    ATHLETICS_HOST_HINTS.forEach((re, i) => {
      if (re.test(haystack)) score += ATHLETICS_HOST_HINTS.length - i;
    });
    if (score === 0) continue;

    counts.set(host, (counts.get(host) ?? 0) + 1);
    scores.set(host, Math.max(scores.get(host) ?? 0, score));
  }

  return [...scores.entries()]
    .sort((a, b) => {
      const byScore = b[1] - a[1];
      if (byScore !== 0) return byScore;
      return (counts.get(b[0]) ?? 0) - (counts.get(a[0]) ?? 0);
    })
    .slice(0, limit)
    .map(([host]) => host);
}

/** Is this address plausibly a person at THIS school?
 *
 * Accepts the school's own domain (the common case — `emueagles.com`
 * publishes `@emich.edu` addresses) and the athletics host itself. Rejects
 * everything else, which is what keeps a platform vendor's support address
 * from being filed as a coach at every school using that platform. */
export function emailBelongsToSchool(
  email: string,
  schoolDomain: string,
  athleticsHost: string,
): boolean {
  const at = email.lastIndexOf("@");
  if (at < 0) return false;
  const emailDomain = registrableDomain(email.slice(at + 1));
  if (!emailDomain) return false;
  if (isVendorRoot(emailDomain)) return false;
  return (
    emailDomain === registrableDomain(schoolDomain) ||
    emailDomain === registrableDomain(athleticsHost)
  );
}

/** Apply guardrail 3 to a set of DISCOVERED CONTACTS rather than to raw
 * mailto links.
 *
 * Filtering mailtos was not enough and the live run proved it: contact
 * extraction ALSO reads obfuscated addresses out of page text, and that
 * path bypassed the filter entirely. Hillsdale College was credited with a
 * referee's yahoo.com address, the conference commissioner's gmail.com, and
 * two conference employees — all sendable, all wrong.
 *
 * The second rule is the one that catches a CONFERENCE site posing as an
 * athletics site: a genuine athletics host publishes addresses on the
 * school's own domain (emueagles.com lists @emich.edu). If a host yields
 * NOT ONE address on the school's domain, it is not that school's athletics
 * site and every contact from it is rejected — including addresses on the
 * host's own domain, which is exactly how the conference staff got in. */
export function filterAthleticsContacts<T extends { email: string }>(
  discovered: T[],
  schoolDomain: string,
  athleticsHost: string,
): T[] {
  const belongs = discovered.filter((c) =>
    emailBelongsToSchool(c.email, schoolDomain, athleticsHost),
  );
  const schoolReg = registrableDomain(schoolDomain);
  const hasSchoolDomainProof = belongs.some((c) => {
    const at = c.email.lastIndexOf("@");
    return at >= 0 && registrableDomain(c.email.slice(at + 1)) === schoolReg;
  });
  return hasSchoolDomainProof ? belongs : [];
}

/** Paths where athletics platforms put their staff directory. */
export const ATHLETICS_STAFF_PATHS = [
  "/staff-directory",
  "/staff-directory/",
  "/sports/staff-directory",
  "/coaches",
  "/staff.aspx",
  "/information/directory",
];
