/** The SSRF guard. Security-critical and, until this file, untested.
 *
 * It decides whether the server will fetch a URL that a user supplied
 * (settings base URL) or that arrived in a data import (a school website).
 * The `pages` table had accumulated rows for localhost and 127.0.0.1, which
 * is what a missing guard looks like from the outside.
 *
 * Everything malformed must FAIL CLOSED — an address we cannot parse is
 * treated as private, never waved through.
 */
import { describe, expect, it } from "vitest";
import { isPrivateIPv4, isPrivateIPv6, isSafeOutboundUrl } from "@/lib/outbound-url";

describe("isPrivateIPv4", () => {
  it.each([
    ["127.0.0.1", "loopback"],
    ["10.1.2.3", "10/8"],
    ["172.16.0.1", "172.16/12 low"],
    ["172.31.255.254", "172.16/12 high"],
    ["192.168.1.1", "192.168/16"],
    ["169.254.169.254", "cloud metadata"],
    ["0.0.0.0", "0/8"],
    ["100.64.0.1", "CGNAT"],
    ["239.1.1.1", "multicast"],
    ["255.255.255.255", "broadcast"],
  ])("blocks %s (%s)", (ip) => {
    expect(isPrivateIPv4(ip)).toBe(true);
  });

  it.each(["8.8.8.8", "1.1.1.1", "172.15.0.1", "172.32.0.1", "192.167.0.1"])(
    "allows public %s",
    (ip) => {
      expect(isPrivateIPv4(ip)).toBe(false);
    },
  );

  it.each(["", "1.2.3", "1.2.3.4.5", "999.1.1.1", "a.b.c.d", "1.2.3.-1"])(
    "fails closed on malformed %s",
    (ip) => {
      expect(isPrivateIPv4(ip)).toBe(true);
    },
  );
});

describe("isPrivateIPv6", () => {
  it.each([
    ["::1", "loopback"],
    ["fc00::1", "unique local"],
    ["fd12:3456::1", "unique local"],
    ["fe80::1", "link local"],
    ["fe80::1%eth0", "link local with zone id"],
    ["::ffff:10.0.0.1", "v4-mapped private, dotted"],
    ["::ffff:127.0.0.1", "v4-mapped loopback"],
    ["::ffff:a00:1", "v4-mapped private, hex"],
  ])("blocks %s (%s)", (ip) => {
    expect(isPrivateIPv6(ip)).toBe(true);
  });

  it.each(["2001:4860:4860::8888", "2606:4700:4700::1111"])("allows public %s", (ip) => {
    expect(isPrivateIPv6(ip)).toBe(false);
  });

  it.each(["", "not-an-address", "gggg::1", "1:2:3:4:5:6:7", "::ffff:999.1.1.1"])(
    "fails closed on malformed %s",
    (ip) => {
      expect(isPrivateIPv6(ip)).toBe(true);
    },
  );
});

describe("isSafeOutboundUrl — the crawl-target guard", () => {
  it.each([
    "http://localhost/",
    "https://localhost:3200/",
    "http://127.0.0.1/",
    "http://0.0.0.0/",
    "http://169.254.169.254/latest/meta-data/",
    "http://192.168.0.1/admin",
    "http://[::1]/",
    "https://db.internal/",
    "https://printer.local/",
    "https://box.lan/",
  ])("blocks %s", (url) => {
    expect(isSafeOutboundUrl(url)).toBe(false);
  });

  it.each([
    "https://emich.edu/",
    "http://example.edu/staff",
    "https://emueagles.com/staff-directory",
    "https://8.8.8.8/",
  ])("allows %s", (url) => {
    expect(isSafeOutboundUrl(url)).toBe(true);
  });

  it("rejects non-http schemes outright", () => {
    expect(isSafeOutboundUrl("file:///etc/passwd")).toBe(false);
    expect(isSafeOutboundUrl("ftp://example.edu/")).toBe(false);
    expect(isSafeOutboundUrl("javascript:alert(1)")).toBe(false);
  });

  it("rejects an unparseable URL rather than assuming it is fine", () => {
    expect(isSafeOutboundUrl("not a url")).toBe(false);
    expect(isSafeOutboundUrl("")).toBe(false);
  });
});
