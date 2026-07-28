/** Sitemap parsing — the function `recrawl_with_sitemap` always claimed to
 * have. Parsing is pure, so this is the cheapest high-value test here.
 *
 * A sitemap is attacker-influenced input: every site we crawl controls its
 * own. So the caps are behaviour, not decoration, and are tested as such.
 */
import { describe, expect, it } from "vitest";
import { parseSitemap, rankSitemapUrls, sitemapsFromRobots } from "@/crawler/sitemap";

const urlset = (locs: string[]) =>
  `<?xml version="1.0" encoding="UTF-8"?>
   <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
     ${locs.map((l) => `<url><loc>${l}</loc></url>`).join("\n")}
   </urlset>`;

const sitemapindex = (locs: string[]) =>
  `<?xml version="1.0" encoding="UTF-8"?>
   <sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
     ${locs.map((l) => `<sitemap><loc>${l}</loc></sitemap>`).join("\n")}
   </sitemapindex>`;

describe("parseSitemap", () => {
  it("reads a plain urlset", () => {
    const out = parseSitemap(urlset(["https://x.edu/a", "https://x.edu/staff"]));
    expect(out.urls).toEqual(["https://x.edu/a", "https://x.edu/staff"]);
    expect(out.sitemaps).toEqual([]);
  });

  it("reads a sitemap index separately from page URLs", () => {
    const out = parseSitemap(sitemapindex(["https://x.edu/sitemap-1.xml"]));
    expect(out.sitemaps).toEqual(["https://x.edu/sitemap-1.xml"]);
    expect(out.urls).toEqual([]);
  });

  it("returns empty lists for malformed XML instead of throwing", () => {
    expect(parseSitemap("<urlset><url><loc>oops")).toEqual({
      urls: expect.any(Array),
      sitemaps: [],
    });
    expect(parseSitemap("not xml at all")).toEqual({ urls: [], sitemaps: [] });
    expect(parseSitemap("")).toEqual({ urls: [], sitemaps: [] });
  });

  it("caps a huge urlset at 5,000 URLs", () => {
    const many = Array.from({ length: 6000 }, (_, i) => `https://x.edu/p${i}`);
    expect(parseSitemap(urlset(many)).urls).toHaveLength(5000);
  });

  it("caps a huge index at 5 sitemaps", () => {
    const many = Array.from({ length: 40 }, (_, i) => `https://x.edu/s${i}.xml`);
    expect(parseSitemap(sitemapindex(many)).sitemaps).toHaveLength(5);
  });

  it("ignores whitespace around a loc", () => {
    expect(parseSitemap(urlset(["\n  https://x.edu/staff  \n"])).urls).toEqual([
      "https://x.edu/staff",
    ]);
  });
});

describe("sitemapsFromRobots", () => {
  it("pulls Sitemap: directives, case-insensitively", () => {
    const robots = "User-agent: *\nDisallow: /private\nSitemap: https://x.edu/sitemap.xml\nsitemap: https://x.edu/news.xml";
    expect(sitemapsFromRobots(robots)).toEqual([
      "https://x.edu/sitemap.xml",
      "https://x.edu/news.xml",
    ]);
  });

  it("returns nothing for null or a robots.txt with no directive", () => {
    expect(sitemapsFromRobots(null)).toEqual([]);
    expect(sitemapsFromRobots("User-agent: *\nDisallow:")).toEqual([]);
  });
});

describe("rankSitemapUrls", () => {
  it("puts a staff directory ahead of an athletics page ahead of noise", () => {
    const ranked = rankSitemapUrls([
      "https://x.edu/news/2026/spring",
      "https://x.edu/athletics/teams",
      "https://x.edu/about/staff-directory",
    ]);
    expect(ranked[0]).toBe("https://x.edu/about/staff-directory");
    expect(ranked).not.toContain("https://x.edu/news/2026/spring");
  });

  it("drops everything that matches no pattern rather than returning filler", () => {
    expect(rankSitemapUrls(["https://x.edu/a", "https://x.edu/b"])).toEqual([]);
  });

  it("respects the limit", () => {
    const many = Array.from({ length: 50 }, (_, i) => `https://x.edu/staff/${i}`);
    expect(rankSitemapUrls(many, 10)).toHaveLength(10);
  });
});
