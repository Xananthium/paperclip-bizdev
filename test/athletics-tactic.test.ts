/** The athletics-domain tactic's three guardrails.
 *
 * This is the one place in the system that crawls a host nobody entered
 * into the CRM, so the rules that decide WHICH host and WHICH addresses are
 * the safety story. Each is pinned here with the real-world case that
 * motivated it.
 */
import { describe, expect, it } from "vitest";
import {
  emailBelongsToSchool,
  isVendorRoot,
  rankAthleticsHosts,
  registrableDomain,
} from "@/crawler/athletics";

const link = (url: string, label = "") => ({ url, label });

describe("registrableDomain", () => {
  it("reduces a host to its registrable domain", () => {
    expect(registrableDomain("www.emueagles.com")).toBe("emueagles.com");
    expect(registrableDomain("athletics.ferris.edu")).toBe("ferris.edu");
    expect(registrableDomain("emich.edu")).toBe("emich.edu");
  });
});

describe("guardrail 2 — vendor roots are never crawled", () => {
  it.each(["sidearmsports.com", "www.prestosports.com", "cdn.bsnsports.com"])(
    "rejects %s",
    (host) => {
      expect(isVendorRoot(host)).toBe(true);
    },
  );

  it("allows a school's own athletics host", () => {
    expect(isVendorRoot("emueagles.com")).toBe(false);
    expect(isVendorRoot("mgoblue.com")).toBe(false);
  });
});

describe("guardrail 1 — provenance: hosts come from the school's own links", () => {
  it("finds the athletics host among ordinary navigation links", () => {
    const hosts = rankAthleticsHosts(
      [
        link("https://emich.edu/admissions"),
        link("https://facebook.com/emich"),
        link("https://emueagles.com/staff-directory", "Athletics"),
      ],
      "emich.edu",
    );
    expect(hosts).toEqual(["emueagles.com"]);
  });

  it("never returns the school's own domain — the athletics site is elsewhere", () => {
    const hosts = rankAthleticsHosts(
      [link("https://emich.edu/athletics", "Athletics")],
      "emich.edu",
    );
    expect(hosts).toEqual([]);
  });

  it("never returns a vendor root even when it looks athletic", () => {
    const hosts = rankAthleticsHosts(
      [link("https://sidearmsports.com/sports/staff", "Athletics")],
      "emich.edu",
    );
    expect(hosts).toEqual([]);
  });

  it("never nominates a noise host that happens to start with go", () => {
    // Measured against real stored links: the `^go…` convention matched
    // google.com and goo.gl before this filter existed, and Taylor
    // University's athletics host resolved to google.com.
    const hosts = rankAthleticsHosts(
      [
        link("https://google.com/search", "Athletics"),
        link("https://goo.gl/abc", "Sports"),
        link("https://taylortrojans.com/", "Athletics"),
      ],
      "taylor.edu",
    );
    expect(hosts).toEqual(["taylortrojans.com"]);
  });

  it("rejects .edu and .gov candidates — an athletics site is a .com", () => {
    const hosts = rankAthleticsHosts(
      [
        link("https://athletics.otherschool.edu/", "Athletics"),
        link("https://goldwaterscholarship.gov/", "Scholarship"),
      ],
      "taylor.edu",
    );
    expect(hosts).toEqual([]);
  });

  it("ignores off-domain links that are not athletics at all", () => {
    const hosts = rankAthleticsHosts(
      [link("https://facebook.com/x"), link("https://twitter.com/x"), link("https://x.com/y")],
      "emich.edu",
    );
    expect(hosts).toEqual([]);
  });

  it("prefers the host the school links to most when scores tie", () => {
    const hosts = rankAthleticsHosts(
      [
        link("https://gobulldogs.com/a", "Athletics"),
        link("https://gobulldogs.com/b", "Athletics"),
        link("https://gohawks.com/c", "Athletics"),
      ],
      "ferris.edu",
      1,
    );
    expect(hosts).toEqual(["gobulldogs.com"]);
  });

  it("skips malformed and non-http links rather than throwing", () => {
    expect(() =>
      rankAthleticsHosts([link("not a url"), link("javascript:void(0)")], "x.edu"),
    ).not.toThrow();
    expect(rankAthleticsHosts([link("not a url")], "x.edu")).toEqual([]);
  });

  it("returns at most the requested number of candidates", () => {
    const links = Array.from({ length: 10 }, (_, i) =>
      link(`https://goteam${i}.com/x`, "Athletics"),
    );
    expect(rankAthleticsHosts(links, "x.edu", 2)).toHaveLength(2);
  });
});

describe("guardrail 3 — an address must belong to this school", () => {
  it("accepts a school address published on the athletics host", () => {
    // The real Eastern Michigan case: emueagles.com lists @emich.edu staff.
    expect(emailBelongsToSchool("alex.ryan@emich.edu", "emich.edu", "emueagles.com")).toBe(true);
  });

  it("accepts an address on the athletics host itself", () => {
    expect(emailBelongsToSchool("coach@emueagles.com", "emich.edu", "emueagles.com")).toBe(true);
  });

  it("rejects a platform vendor's address", () => {
    expect(emailBelongsToSchool("support@sidearmsports.com", "emich.edu", "emueagles.com")).toBe(
      false,
    );
  });

  it("rejects another school's address appearing on a shared page", () => {
    expect(emailBelongsToSchool("coach@umich.edu", "emich.edu", "emueagles.com")).toBe(false);
  });

  it("accepts a subdomain of the school", () => {
    expect(emailBelongsToSchool("c@mail.emich.edu", "emich.edu", "emueagles.com")).toBe(true);
  });

  it("rejects malformed input rather than guessing", () => {
    expect(emailBelongsToSchool("not-an-email", "emich.edu", "emueagles.com")).toBe(false);
    expect(emailBelongsToSchool("", "emich.edu", "emueagles.com")).toBe(false);
  });
});
