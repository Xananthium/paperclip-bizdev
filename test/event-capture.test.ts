import { describe, it, expect } from "vitest";
import {
  captureFromHtml,
  flattenJsonLd,
  mergeSponsors,
  parseDatesFromText,
  parseEventFromText,
  parseEventJsonLd,
  parsePresentedBy,
  parseSponsorSections,
  trimSiteName,
  toDateOnly,
} from "../src/discovery/event-capture";
import { extractPage } from "../src/crawler/extract";

describe("toDateOnly", () => {
  it("takes the date literally instead of routing through Date()", () => {
    // An evening event on the 15th in a US timezone. Parsing this into a
    // Date and formatting it back is what shifts the day.
    expect(toDateOnly("2026-08-15T21:30:00-05:00")).toBe("2026-08-15");
    expect(toDateOnly("2026-08-15")).toBe("2026-08-15");
  });

  it("returns null rather than guessing", () => {
    expect(toDateOnly("next Saturday")).toBeNull();
    expect(toDateOnly(undefined)).toBeNull();
    expect(toDateOnly("2026-13-40")).toBeNull();
  });
});

describe("parseDatesFromText", () => {
  // Pinned so these never start failing as real time passes them.
  const TODAY = new Date("2026-07-01T12:00:00Z");

  it("reads a written date", () => {
    expect(parseDatesFromText("Gates open August 15, 2026 at 9am", TODAY)).toEqual({
      start: "2026-08-15",
      end: null,
      stale: false,
    });
  });

  it("reads a multi-day range", () => {
    expect(parseDatesFromText("Aug 15-17, 2026", TODAY)).toEqual({
      start: "2026-08-15",
      end: "2026-08-17",
      stale: false,
    });
  });

  it("reads slashed and ISO dates", () => {
    expect(parseDatesFromText("Race day 8/15/2026", TODAY).start).toBe("2026-08-15");
    expect(parseDatesFromText("starts 2026-08-15", TODAY).start).toBe("2026-08-15");
  });

  it("refuses a date with no year rather than inventing one", () => {
    expect(parseDatesFromText("See you August 15 at the track", TODAY).start).toBeNull();
  });

  it("skips a stale date and takes the soonest upcoming one", () => {
    // Road America's calendar handed back 2020-01-13 on the first real run —
    // a date from somewhere else on the page, sitting in the form looking
    // like an answer.
    const text = "© 2020-01-13 archived results. Next up August 15, 2026. Also Sep 20, 2026.";
    expect(parseDatesFromText(text, TODAY)).toEqual({
      start: "2026-08-15",
      end: null,
      stale: false,
    });
  });

  it("flags a date when every one on the page has already passed", () => {
    const result = parseDatesFromText("Results from August 15, 2019", TODAY);
    expect(result.start).toBe("2019-08-15");
    expect(result.stale).toBe(true);
  });
});

describe("trimSiteName", () => {
  it("drops the site's own name from a title", () => {
    expect(trimSiteName("Events - Road America", "roadamerica")).toBe("Events");
    expect(trimSiteName("Kart Nationals | WWT Raceway", "WWT Raceway")).toBe("Kart Nationals");
  });

  it("keeps a real name that merely contains a hyphen", () => {
    // Nothing here is the site's name, so the hyphen belongs to the event.
    expect(trimSiteName("Summer Shootout - Round 3", "roadamerica")).toBe(
      "Summer Shootout - Round 3",
    );
  });

  it("does not empty a title that is only the site name", () => {
    expect(trimSiteName("Road America", "roadamerica")).toBe("Road America");
  });
});

describe("parseEventJsonLd", () => {
  const block = {
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "WebSite", name: "World Wide Technology Raceway" },
      {
        "@type": "SportsEvent",
        name: "Gateway Kart Nationals",
        startDate: "2026-08-15T09:00:00-05:00",
        endDate: "2026-08-17T18:00:00-05:00",
        url: "https://example.org/kart-nationals",
        location: {
          "@type": "Place",
          name: "World Wide Technology Raceway",
          address: {
            "@type": "PostalAddress",
            addressLocality: "Madison",
            addressRegion: "IL",
          },
        },
        organizer: { "@type": "Organization", name: "Midwest Karting Club" },
        sponsor: [
          { "@type": "Organization", name: "Apex Motorsports", url: "https://apexmotors.example" },
          "Trackside Tire",
        ],
      },
    ],
  };

  it("finds an Event nested inside @graph", () => {
    expect(flattenJsonLd([block]).length).toBeGreaterThan(2);
    const event = parseEventJsonLd([block]);
    expect(event).not.toBeNull();
    expect(event!.name).toBe("Gateway Kart Nationals");
    expect(event!.eventDate).toBe("2026-08-15");
    expect(event!.endDate).toBe("2026-08-17");
    expect(event!.venue).toBe("World Wide Technology Raceway");
    expect(event!.city).toBe("Madison");
    expect(event!.state).toBe("IL");
    expect(event!.organizer).toBe("Midwest Karting Club");
  });

  it("reads sponsors as objects and as bare strings", () => {
    const event = parseEventJsonLd([block])!;
    expect(event.sponsors.map((s) => s.name)).toEqual(["Apex Motorsports", "Trackside Tire"]);
    expect(event.sponsors[0].url).toBe("https://apexmotors.example");
    expect(event.sponsors[1].url).toBeNull();
  });

  it("does not report a single-day event as a range", () => {
    const oneDay = parseEventJsonLd([
      { "@type": "Event", name: "Test Day", startDate: "2026-08-15", endDate: "2026-08-15" },
    ])!;
    expect(oneDay.endDate).toBeNull();
  });

  it("returns null when the page has no Event", () => {
    expect(parseEventJsonLd([{ "@type": "Organization", name: "A track" }])).toBeNull();
  });

  it("survives a self-referential graph", () => {
    const a: Record<string, unknown> = { "@type": "Event", name: "Loop", startDate: "2026-01-02" };
    a.self = a;
    expect(parseEventJsonLd([a])!.name).toBe("Loop");
  });
});

describe("extractPage keeps JSON-LD", () => {
  it("reads ld+json even though scripts are stripped for text", () => {
    const html = `<html><head><title>T</title>
      <script type="application/ld+json">{"@type":"Event","name":"Kept"}</script>
      <script>var tracking = 1;</script></head><body><p>hello</p></body></html>`;
    const page = extractPage(html, "https://example.org/");
    expect(page.jsonLd).toHaveLength(1);
    expect(page.text).toBe("hello");
    expect(page.text).not.toContain("tracking");
  });

  it("skips an unparseable block instead of losing the page", () => {
    const html = `<html><head>
      <script type="application/ld+json">{ this is not json }</script>
      <script type="application/ld+json">{"@type":"Event","name":"Good"}</script>
      </head><body>body</body></html>`;
    const page = extractPage(html, "https://example.org/");
    expect(page.jsonLd).toHaveLength(1);
    expect(parseEventJsonLd(page.jsonLd)!.name).toBe("Good");
  });
});

describe("parseSponsorSections", () => {
  const html = `<html><body>
    <nav><a href="/home">Home</a><a href="/tickets">Tickets</a></nav>
    <section>
      <h2>Our Sponsors</h2>
      <ul>
        <li><a href="https://apexmotors.example"><img alt="Apex Motorsports"></a></li>
        <li><a href="https://tracksidetire.example">Trackside Tire</a></li>
        <li><a href="https://facebook.com/apex">Facebook</a></li>
        <li><a href="/sponsors">Read more</a></li>
        <li><img alt="Bell Helmets"></li>
      </ul>
    </section>
    <footer><a href="/contact">Contact</a></footer>
  </body></html>`;

  it("reads the sponsor block and nothing else on the page", () => {
    const names = parseSponsorSections(html, "https://example.org/e").map((s) => s.name);
    expect(names).toContain("Apex Motorsports");
    expect(names).toContain("Trackside Tire");
    expect(names).toContain("Bell Helmets"); // logo with no link
    expect(names).not.toContain("Home");
    expect(names).not.toContain("Tickets");
    expect(names).not.toContain("Contact");
  });

  it("drops social links and page furniture", () => {
    const names = parseSponsorSections(html, "https://example.org/e").map((s) => s.name);
    // "Read more" as a sponsor is exactly the mistake that put more@baker.edu
    // into the send queue.
    expect(names).not.toContain("Read more");
    expect(names).not.toContain("Facebook");
  });

  it("keeps the sponsor's own URL, which is what makes it researchable", () => {
    const apex = parseSponsorSections(html, "https://example.org/e").find(
      (s) => s.name === "Apex Motorsports",
    )!;
    expect(apex.url).toBe("https://apexmotors.example/");
    const bell = parseSponsorSections(html, "https://example.org/e").find(
      (s) => s.name === "Bell Helmets",
    )!;
    expect(bell.url).toBeNull();
  });

  it("ignores a container that swallowed the whole page", () => {
    const links = Array.from({ length: 200 }, (_, i) => `<a href="/p${i}">Link ${i}</a>`).join("");
    const wide = `<body class="sponsor-page">${links}</body>`;
    expect(parseSponsorSections(wide, "https://example.org/")).toHaveLength(0);
  });
});

describe("parsePresentedBy", () => {
  it("catches the one-sponsor prose case", () => {
    expect(parsePresentedBy("The Summer Shootout, presented by Apex Motorsports.")).toEqual([
      { name: "Apex Motorsports", url: null, via: "text" },
    ]);
  });

  it("reads it the way a flyer writes it", () => {
    // Title case is how it appears on every real poster; a case-sensitive
    // pattern found nothing in the first live paste test.
    expect(parsePresentedBy("Presented by Apex Motorsports")[0]?.name).toBe("Apex Motorsports");
  });

  it("does not treat a lowercase phrase as a company", () => {
    expect(parsePresentedBy("Presented by the track officials")).toEqual([]);
  });
});

describe("parseEventFromText", () => {
  it("reads a pasted post", () => {
    const captured = parseEventFromText(
      `Gateway Kart Nationals\nAugust 15-17, 2026\nWorld Wide Technology Raceway, Madison, IL\nEntries: entries@midwestkarting.example\nhttps://example.org/kart`,
    );
    expect(captured.name).toBe("Gateway Kart Nationals");
    expect(captured.eventDate).toBe("2026-08-15");
    expect(captured.endDate).toBe("2026-08-17");
    expect(captured.state).toBe("IL");
    expect(captured.contactEmail).toBe("entries@midwestkarting.example");
    expect(captured.url).toBe("https://example.org/kart");
    expect(captured.via).toBe("text");
  });

  it("warns instead of guessing when there is no date", () => {
    const captured = parseEventFromText("Track day soon at the raceway");
    expect(captured.eventDate).toBeNull();
    expect(captured.warnings.join(" ")).toMatch(/date/i);
  });
});

describe("captureFromHtml", () => {
  it("prefers JSON-LD and still merges sponsors found in the markup", () => {
    const html = `<html><head><title>Kart Nationals | WWTR</title>
      <script type="application/ld+json">{"@type":"Event","name":"Gateway Kart Nationals",
        "startDate":"2026-08-15","sponsor":{"@type":"Organization","name":"Apex Motorsports"}}</script>
      </head><body>
      <h2>Partners</h2><div><a href="https://tracksidetire.example">Trackside Tire</a></div>
      </body></html>`;
    const captured = captureFromHtml(html, "https://example.org/kart");
    expect(captured.via).toBe("jsonld");
    expect(captured.name).toBe("Gateway Kart Nationals");
    expect(captured.sponsors.map((s) => s.name).sort()).toEqual([
      "Apex Motorsports",
      "Trackside Tire",
    ]);
  });

  it("falls back to the page when there is no JSON-LD", () => {
    const html = `<html><head><title>Summer Shootout | Speedway</title>
      <meta property="og:site_name" content="Speedway"></head><body>
      <p>Join us August 15, 2026 in Madison, IL.</p>
      <h3>Sponsors</h3><div><a href="https://apexmotors.example">Apex Motorsports</a></div>
      </body></html>`;
    const captured = captureFromHtml(html, "https://example.org/s");
    expect(captured.via).toBe("page");
    // The site name after the separator is not part of the event name.
    expect(captured.name).toBe("Summer Shootout");
    expect(captured.eventDate).toBe("2026-08-15");
    expect(captured.state).toBe("IL");
    expect(captured.sponsors.map((s) => s.name)).toEqual(["Apex Motorsports"]);
  });

  it("says so when a page lists no sponsors", () => {
    const captured = captureFromHtml(
      `<html><head><title>Test Day</title></head><body><p>August 15, 2026</p></body></html>`,
      "https://example.org/t",
    );
    expect(captured.sponsors).toHaveLength(0);
    expect(captured.warnings.join(" ")).toMatch(/no sponsors/i);
  });
});

describe("mergeSponsors", () => {
  it("de-duplicates by name and keeps the link", () => {
    const merged = mergeSponsors(
      [{ name: "Apex Motorsports", url: null, via: "jsonld" }],
      [{ name: "apex motorsports", url: "https://apexmotors.example", via: "section" }],
    );
    expect(merged).toHaveLength(1);
    expect(merged[0].url).toBe("https://apexmotors.example");
  });
});

describe("grouped logos in one anchor", () => {
  it("keeps both names but drops the link neither one owns", () => {
    // WWT Raceway's sponsor carousel wraps two logos in a single <a>.
    // Handing both that href gave Sherwin Williams the cancer centre's
    // domain — Stage 4 would then research the wrong company.
    const html = `<body><h2>Sponsors</h2><div>
      <a href="https://siteman.example">
        <img alt="Sherwin Williams logo"><img alt="Siteman Cancer Center logo">
      </a></div></body>`;
    const found = parseSponsorSections(html, "https://track.example/");
    expect(found.map((s) => s.name).sort()).toEqual([
      "Sherwin Williams",
      "Siteman Cancer Center",
    ]);
    expect(found.every((s) => s.url === null)).toBe(true);
  });

  it("still links a lone logo to its sponsor", () => {
    const html = `<body><h2>Sponsors</h2><div>
      <a href="https://pepsi.example"><img alt="Pepsi Logo"></a></div></body>`;
    const found = parseSponsorSections(html, "https://track.example/");
    expect(found).toEqual([{ name: "Pepsi", url: "https://pepsi.example/", via: "section" }]);
  });
});
