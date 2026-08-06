/** SSRF egress guard — the P0 gate before any customer handoff. A generated
 * bundle runs on a customer's box; crawler targets, feed URLs, a custom
 * OVERPASS_URL, integration base URLs, and SMTP/IMAP hosts are all
 * attacker-influencable values. Every one must be refused when it points
 * inside the box's own network (localhost, RFC1918, link-local, cloud
 * metadata) — otherwise "add an integration" becomes a port-scanner. */
import { afterEach, describe, expect, it } from "vitest";
import {
  BlockedUrlError,
  assertPublicHost,
  assertPublicUrl,
  ipIsPrivate,
} from "@/lib/net-guard";

afterEach(() => {
  delete process.env.ALLOW_PRIVATE_EGRESS;
});

describe("ipIsPrivate", () => {
  const privates = [
    "127.0.0.1",
    "127.255.255.254",
    "10.0.0.5",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.1",
    "169.254.169.254", // AWS/GCP metadata
    "100.64.0.1", // CGNAT
    "0.0.0.0",
    "224.0.0.1", // multicast
    "255.255.255.255",
    "::1",
    "::",
    "fc00::1",
    "fd12:3456::1",
    "fe80::1",
    "::ffff:127.0.0.1", // v4-mapped loopback
    "::ffff:192.168.0.10",
  ];
  for (const ip of privates) {
    it(`treats ${ip} as private`, () => {
      expect(ipIsPrivate(ip)).toBe(true);
    });
  }

  const publics = ["8.8.8.8", "93.184.216.34", "172.32.0.1", "172.15.0.1", "2606:4700::1111", "::ffff:8.8.8.8"];
  for (const ip of publics) {
    it(`treats ${ip} as public`, () => {
      expect(ipIsPrivate(ip)).toBe(false);
    });
  }

  it("treats a non-IP as unsafe", () => {
    expect(ipIsPrivate("not-an-ip")).toBe(true);
  });
});

describe("assertPublicUrl", () => {
  it("rejects non-http(s) protocols", async () => {
    await expect(assertPublicUrl("file:///etc/passwd")).rejects.toThrow(BlockedUrlError);
    await expect(assertPublicUrl("gopher://example.com")).rejects.toThrow(/bad_protocol/);
  });

  it("rejects unparseable URLs", async () => {
    await expect(assertPublicUrl("not a url")).rejects.toThrow(/invalid_url/);
  });

  it("rejects private IP literals in the host", async () => {
    await expect(assertPublicUrl("http://127.0.0.1:8080/admin")).rejects.toThrow(/private_ip/);
    await expect(assertPublicUrl("http://169.254.169.254/latest/meta-data/")).rejects.toThrow(
      /private_ip/,
    );
    await expect(assertPublicUrl("http://[::1]/")).rejects.toThrow(/private_ip/);
  });

  it("rejects localhost and .internal hostnames without a DNS roundtrip", async () => {
    await expect(assertPublicUrl("http://localhost:3000")).rejects.toThrow(/blocked_hostname/);
    await expect(assertPublicUrl("http://foo.localhost/")).rejects.toThrow(/blocked_hostname/);
    await expect(assertPublicUrl("http://metadata.google.internal/computeMetadata/v1/")).rejects.toThrow(
      /blocked_hostname/,
    );
  });

  it("allows public IP literals", async () => {
    await expect(assertPublicUrl("https://8.8.8.8/")).resolves.toBeInstanceOf(URL);
  });

  it("honors the ALLOW_PRIVATE_EGRESS escape hatch", async () => {
    process.env.ALLOW_PRIVATE_EGRESS = "1";
    await expect(assertPublicUrl("http://127.0.0.1:5432/")).resolves.toBeInstanceOf(URL);
  });
});

describe("assertPublicHost (SMTP/IMAP hosts)", () => {
  it("rejects a private relay host by IP literal", async () => {
    await expect(assertPublicHost("192.168.1.25")).rejects.toThrow(/private_ip/);
  });

  it("rejects bracketed IPv6 loopback", async () => {
    await expect(assertPublicHost("[::1]")).rejects.toThrow(/private_ip/);
  });

  it("allows private relays when explicitly opted in", async () => {
    process.env.ALLOW_PRIVATE_EGRESS = "1";
    await expect(assertPublicHost("192.168.1.25")).resolves.toBeUndefined();
  });
});
