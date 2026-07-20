# Sim Racing in US Schools — Prospect Sources & Buyer-Intent Signals

**Status: SALVAGED FROM AN INCOMPLETE RUN. Read the provenance note before acting on anything here.**

---

## Provenance & completeness warning

This document was **not** produced by a finished research run. It was reconstructed by hand from the
on-disk journal of a `deep-research` workflow that was killed mid-flight on 2026-07-18.

| Fact | Value |
| --- | --- |
| Workflow | `wf_4c7a104d-d9f` |
| Journal | `~/.claude/projects/-Users-mal/fec03bbb-.../subagents/workflows/wf_4c7a104d-d9f/journal.jsonl` |
| Agents started | 201 |
| Agents that returned | 118 |
| Agents killed before returning | 83 |
| Phases completed | Scope, Search, Fetch+Extract |
| Phase partially completed | **Verify** |
| Phase never run | **Synthesize** (no report was ever generated) |

**What was actually recovered from the journal:**

- 1 scope record (research question + 5 search angles)
- 30 search results (URL + title + relevance snippet)
- 46 claim-extraction records covering **25 distinct source URLs** — **212 claims total**
- 66 adversarial-verifier verdicts covering **25 distinct claims**

**What this means for trust:**

- **25 of 212 claims (11.8%) received any verification at all. 187 claims (88.2%) are UNVERIFIED.**
- Verification also stopped unevenly. The verifier used a 3-voter quorum (≥2 refutations kill a
  claim). Of the 25 verified claims: 18 got a full 3/3 quorum, 5 got only 2 votes, 2 got only 1 vote.
- Verification reached only **6 source URLs** — all of them collegiate-league sources. **Every
  high-school claim, every buyer-intent/funding claim, and every "ruled out" claim in this document
  is UNVERIFIED.** The killed agents were disproportionately the ones assigned to those.
- Exactly **1 claim was refuted** (3/3) and has been dropped from the tiers below; it is recorded in
  the *Refuted* section so it is not re-derived.

**Join method.** Verdicts key by agent, not by claim ID. However, each verifier agent's prompt
(`agent-<id>.jsonl`, first user message) embeds the verbatim claim text under a
`## Claim under review` heading. **All 25 voted claims matched an extracted claim string exactly, so
the verdict→claim join is exact, not fuzzy — join confidence is HIGH.** Source URLs were recovered
the same way, from the `**URL:**` line in each extractor agent's prompt; all 46 extraction records
resolved to a URL.

**Labelling used throughout:**

- `[VERIFIED 3/3]` — full quorum, survived adversarial review
- `[VERIFIED 2/3]` / `[VERIFIED 1/3]` — partial quorum; verification was cut short, treat as weaker
- `[UNVERIFIED]` — **no verifier ever saw this claim.** It is a single extractor's reading of a
  single page. Do not cite it as fact.

---

## Research question (from the scope record)

> Which US colleges/universities and high schools currently have sim racing programs or compete in
> organized sim racing leagues, and where are the published school lists? [...] For each
> league/program: name, level (HS vs college), where the member-school/team list is published (URL),
> roughly how many schools, and whether the roster is scrapeable/machine-readable. Also find schools
> that have publicly ANNOUNCED upcoming sim racing programs in the last ~18 months [...] End with:
> the 3 best sources to build a prospect seed list for a company selling sim racing rigs/programs to
> schools, and any published buyer-intent signals (RFPs, bond measures, Perkins/CTE grant awards
> naming simulators).

---

# Tier 1 — Scrapeable / near-scrapeable rosters

These are the sources that can actually seed a prospect list today. This tier carries most of the
run's verification effort, so it is the most trustworthy section of the document.

## 1.1 NACE Member Directory — the one genuinely machine-readable roster

**Source:** https://www.nacesports.org/school-directory (redirects to `/member-directory`) — primary,
page last published 2026-07-17.

- `[VERIFIED 2/3]` NACE (National Association of Collegiate Esports) is the primary membership
  association for varsity collegiate esports in North America; the Member Directory currently lists
  **183 member colleges/universities** (per the directory API's `total` field).
- `[VERIFIED 3/3]` **The directory is machine-readable and scrapeable.** It is an Airtable-backed
  Softr app whose records endpoint returns unauthenticated JSON, paginated 100 records/page:
  `POST https://www.nacesports.org/v1/datasource/applications/b621ffad-ae23-48b9-93b4-30be8adcb516/pages/a8b294d3-9386-4404-b34c-8b3af24ac1a7/blocks/75fec894-9ac5-4700-82c2-3d1f0cf53d25/datasources/cb71c92b-1d7b-46a6-992b-8370391c3b61/records`
  Fields include Display Name / Institution Name, **Game(s)**, City/State/Country, Athl Assc, Athl
  Conf, Program Bio, Admissions Site.
- `[VERIFIED 2/3]` Pagination caveat: going beyond the first 100 records requires replicating the
  site's exact request payload — a plain `offset` parameter is ignored.
- `[VERIFIED 2/3]` **iRacing is a filterable game title.** At least **13 named member colleges** list
  iRacing as a competed title in the API data: Durham College, St. Clair College, Fisher College,
  University of Delaware, Ferris State University, Kilgore College, Highland Community College,
  Northeast State Community College, American Baptist College, Kettering University, Kent State
  University, Keiser University – Sarasota, University of South Florida. Additional iRacing schools
  (Ball State University, Brewton-Parker Christian University) are visible in the rendered directory
  but were not in the 100-record API sample — so the true figure is ~13–15+ of 183. The only other
  racing-adjacent titles are Mario Kart (8 schools) and Rocket League (widely listed).
- `[UNVERIFIED]` The UI is filterable by game title, state/province, country, athletic association
  and athletic conference, has list + map views, and exposes a per-school **"Contact Program"** link.
- `[UNVERIFIED]` Collegiate only — no high schools. Includes Canadian and Puerto Rican institutions
  (Durham College and St. Clair College in Ontario, Bow Valley College in Calgary, Atlantic
  University in Guaynabo PR), so a US-only list requires country filtering.

> **This is the single best Tier 1 asset: a real JSON API, filterable to the exact title, with a
> contact link per school.**

## 1.2 eNASCAR College iRacing Series — scale is verified; the roster is NOT where you'd expect

**Sources:**
- https://pcl.gg/blogs/enascar/2025-26-enascar-college-iracing-series-sunset-splash-time-attack-results — primary, 2026-04-13
- https://pcl.gg/pages/enascar — primary, undated (references Aug 2025–Apr 2026 season)
- https://www.iracing.com/2025-26-enascar-college-iracing-series-clash-on-the-beach-time-attack-results/ — primary, 2025-10-13
- https://www.iracing.com/category/news/community-event-news/enascar-college-iracing-series/ — primary, most recent article 2026-05-24

**Scale — the headline number:**

- `[VERIFIED 3/3]` **Across the 2025-26 season, 330 different colleges/universities were represented
  by 549 different students.** (source: pcl.gg Sunset Splash results, 2026-04-13)
- `[VERIFIED 1/3]` The same ~330-school figure is independently stated in the iRacing.com news
  archive. *Only one voter reached this before the run died.*
- `[VERIFIED 3/3]` **Participation covers 48 US states plus Washington D.C.**, and eight Canadian
  provinces — a nationwide prospect base, not a regional one.
- `[VERIFIED 3/3]` The series is a **collegiate-level competition (not high school)**, operated by
  iRacing in partnership with PlayVS College League, open to US and Canadian institutions, and
  **confirmed for the 2026-27 academic year with $60,000 in scholarships.**

**Where the schools are actually named:**

- `[VERIFIED 3/3]` **The `pcl.gg/pages/enascar` official page does NOT publish a member-school or
  team roster.** Participation is *driver*-registration based (individual Google Form + in-game Time
  Attack qualifying), so no school-level signup roster is exposed at that URL.
- `[VERIFIED 3/3]` **`pcl.gg`'s eNASCAR blog is a live published source of participating-school
  names** — but as narrative per-event results posts, not a machine-readable roster.
- `[VERIFIED 3/3]` Likewise `iracing.com` results articles name schools per event.
- `[VERIFIED 3/3]` **The series publishes its qualifier roster — Top 120 drivers with school
  affiliations — as a public Google Sheets spreadsheet, making that school list
  machine-readable/scrapeable.** *(This is the highest-value unexploited lead in the whole run: the
  extractor did not capture the sheet URL. Recovering it is the obvious next action.)*
- `[UNVERIFIED]` The operational hub for registration/team info is given as
  `playflycollege.gg/pages/enascar` in the iRacing archive, rather than on iracing.com itself.

**Named schools recovered (all `[VERIFIED 3/3]` unless noted):**

From pcl.gg Sunset Splash (2026-04-13) — UNC Charlotte (10 qualified drivers), Belmont Abbey College
(7), University of Northwestern Ohio (5), Sacramento State, Arizona State, Ohio State, UConn, Cal
State Fullerton, University of Maine at Machias, University of Calgary. `[UNVERIFIED]` addition from
the same post: University of Michigan, Purdue University — 22 schools were named in that single
article.

From iracing.com Clash on the Beach (2025-10-13) — California State University Fullerton, UNC
Charlotte, University of Northwestern Ohio (8 qualified drivers, most in the field), Saddleback
College, Converse University, Sacramento State, University of Wisconsin–Madison, University of Maine
at Machias, Horry Georgetown Technical College, University of Michigan, Pasco-Hernando State College,
Belmont Abbey.

`[UNVERIFIED]` From spring-2026 iRacing articles — University of Calgary and Cal State Fullerton won
the 2025-26 title and the season-ending Sunset Splash respectively; Old Dominion University appears
as an event namesake.

**Season structure (useful for scrape cadence):**

- `[UNVERIFIED]` Six tournaments per season, Aug 2025 → Apr 2026 (Queen City Crown … Sunset Splash),
  each a Time Attack qualification window followed by two weeks of racing. Sunset Splash was the
  sixth and final, 31 Mar – 9 Apr 2026 at Homestead-Miami, ~200 eligible collegiate iRacers;
  competitors ran 170,000+ laps across all six Time Attacks.
- `[UNVERIFIED]` $60,000 total scholarship pool; per-tournament $3,000 (1st) down to $300 (6th);
  season championship bonuses $10,000 / $5,000 / $3,000.
- `[UNVERIFIED]` 2026-27 format announced 2026-05-24, expanding to include IMSA content with two new
  tournaments — the program is growing, not winding down.

### ⚠ Unresolved contradiction inside Tier 1: 330 vs ~250 schools

Two mutually inconsistent school counts for the *same* 2025-26 season both survived adversarial
verification at full 3/3 quorum:

| Count | Source | Verdict |
| --- | --- | --- |
| **330 schools / 549 students** | pcl.gg Sunset Splash, 2026-04-13 (season-end) | `[VERIFIED 3/3]` |
| **~250 schools / ~400 students** | iracing.com Clash on the Beach, 2025-10-13 (season start) | `[VERIFIED 3/3]` |

The most likely reconciliation is that these are cumulative counts at different points in the season
(~250 after the first tournament in October, 330 by the April finale) — but **no verifier ever
reconciled them, and the ~250 claim explicitly says "since the start of the season."** Use 330 as the
season-end figure and flag the discrepancy if it is used externally.

## 1.3 PlayVS as a platform-level prospect pool

**Source:** https://esportsadvocate.net/2025/06/nascar-iracing-and-playvs-renew-collegiate-sim-racing-partnership/ — secondary, 2025-06-26.

- `[UNVERIFIED]` Since 2022 the eNASCAR College iRacing Series has engaged nearly 5,000 students from
  **more than 300 U.S. colleges**.
- `[UNVERIFIED]` **PlayVS's April 2025 acquisitions of Playfly College Esports and Generation Esports
  give it a scholastic-to-collegiate pipeline of 5,500+ K-12 institutions and 900 colleges across
  North America** — the only source in the run that spans both HS and college prospect pools.
- `[UNVERIFIED]` Students may compete from dorm rooms, campus facilities *or home setups* — i.e.
  dedicated campus rigs are optional, not required, for participation. **This is a negative
  buyer-intent signal and should be weighed against the rest of Tier 1.**

> Note the whole of 1.3 is unverified. The 5,500 K-12 / 900 college figure is the most commercially
> attractive number in the entire journal and is also one of the least substantiated. Verify before
> using.

---

# Tier 2 — Partial rosters / schools named in prose

## 2.1 ECAC — sim racing as a non-core title

**Source:** https://collegeesportsnews.org/2024/08/09/breaking-down-the-four-major-collegiate-leagues/ — **blog**, 2024-08-09. *(Low source quality; entirely unverified.)*

- `[UNVERIFIED]` The ECAC (Eastern Collegiate Athletic Conference) has a direct partnership with
  iRacing and offers **"Sim Racing" as one of its ~21 competitive titles** — an additional, non-core
  title. ECAC member colleges are therefore prospective sim racing schools.
- `[UNVERIFIED]` ECAC's ~21 titles is nearly double Playfly's 11, making it the broadest-catalog
  collegiate league.
- `[UNVERIFIED]` Playfly College Esports is partnered with the eNASCAR College iRacing Series.
- `[UNVERIFIED]` As of Aug 2024 the four major collegiate esports leagues are NACE, Playfly College
  Esports, ECAC and NECC.
- `[UNVERIFIED]` **The article publishes no member-school counts or roster locations for any of the
  four leagues**, so it is a pointer only — ECAC's own directory would have to be found separately.
  *(No agent in this run ever located an ECAC member directory URL. Open gap.)*

## 2.2 iRacing / PCL results articles as a rolling school-name feed

Covered in 1.2 — repeated here as the Tier 2 pattern: per-event HTML results posts on `pcl.gg/blogs/enascar`
and `iracing.com` reliably name schools alongside drivers, published ~6× per season. Scrapeable in
practice, but as prose tables rather than a roster endpoint. `[VERIFIED 3/3]`

## 2.3 Individual named college programs (anecdotal, one source each)

- `[UNVERIFIED]` **Auburn University** — "Auburn iRacing", 33 members as of April 2025; won the GTP
  class of the iRacing 12 Hours of Sebring on 2025-03-22. Grew from a single shared Logitech wheel
  into a competitive org over ~3 years; two alumni now work at JR Motorsports and General Motors.
  Notably the article does *not* mention the eNASCAR College Series — suggesting a population of
  campus iRacing clubs that exist **outside** any league roster.
  Source: https://eng.auburn.edu/news/2025/04/auburn-iracing-team-wins-crown-jewel-endurance-event (primary, 2025-04-22)
- `[UNVERIFIED]` **University of Iowa** (Fall 2022 & 2023-24 champion), **Saddleback College** (Spring
  2023 champion), **Cal State Fullerton** (teams champion).
  Source: https://en.wikipedia.org/wiki/ENASCAR_College_iRacing_Series (secondary, last edited 2026-04-15)
- `[UNVERIFIED]` The Wikipedia article does not publish or link a member-school roster; the
  competitive field is limited to ~40 drivers qualifying from a top-120 time trial, and the
  authoritative source is `enascar.com/college-iracing-series`.

## 2.4 Historical baseline (2022 launch)

**Source:** https://speedwaymedia.com/2022/02/15/nascar-and-nace-starleague-bring-sim-racing-to-college-campuses-nationwide/ — secondary, 2022-02-15. All `[UNVERIFIED]`.

- NASCAR and NACE Starleague (CSL Esports) launched the eNASCAR College iRacing Series in Feb 2022.
- Open to students at **more than 500 colleges and universities**, 10,000+ students eligible — via
  NACE Starleague's membership footprint, meaning that org's member roster was the de facto school
  list.
- Registration ran through `enascar.com` and `cslesports.com`; the article itself publishes no list.
- $50,000 annual eNASCAR Scholarship Fund at launch.

> **Naming caution.** "NACE Starleague" (2022, CSL Esports/Playfly) and today's "PlayVS College
> League" are the same lineage, and both are distinct from **NACE the membership association**
> (`nacesports.org`) whose directory is the Tier 1.1 asset. The brief's Tier 1 listed "NACE
> Starleague" as a roster source; the journal shows the operator brand changed and the *roster* lives
> with NACE-the-association, not with the league brand.

---

# Tier 3 — Buyer intent, no roster attached

Nothing in this tier was verified. Every claim below is a single extractor's reading.

## 3.1 CECC / Init Esports — 2026-27 launch, colleges being invited now

**Sources:**
- https://www.collegiatesmg.com/news/init-esports-partners-with-csmg-to-become-the-official-sim-racing-partner-of-the-cecc — primary, 2026-05-07
- https://www.gtmotorsports.org/init-esports-named-official-sim-racing-partner-of-the-cecc-for-2026-2027/ — secondary, 2026-05-06

- `[UNVERIFIED]` Init Esports partnered with Collegiate Sports Management Group (CSMG) to become the
  **official sim racing partner of the Collegiate Esports Commissioners Cup (CECC)**, announced
  2026-05-06.
- `[UNVERIFIED]` Structured competition **begins in the 2026-2027 academic year**, championships May
  2027; online races and nationwide qualifiers; separate male and female categories.
- `[UNVERIFIED]` **No member-school roster exists yet.** Registration had not opened; colleges "are
  encouraged to begin assembling their sim racing teams now" so they are ready when registration
  opens "in coming weeks."
- `[UNVERIFIED]` CECC is billed as the nation's largest collegiate esports championship event; its
  existing participating-school base across all titles is the pool sim racing teams will be drawn
  from. CSMG/CECC leadership frames this as the *first* structured collegiate sim racing pathway for
  its members, implying no prior CECC racing title.
- `[UNVERIFIED]` The release names no schools, gives no school count, specifies no sim racing title
  (not even iRacing), and links no roster.

> **This is the single strongest timing signal in the run:** a national body telling colleges to
> stand up sim racing teams *before* registration opens. That is the buying window. It is also
> entirely unverified.

## 3.2 Perkins CTE — the federal funding channel

**Sources:** https://gameplan.com/news/a-comprehensive-guide-to-grants-and-funds-for-esports-programs — **blog**; two extractions disagree on its date (one reads 2025-12-04 "updated", the other 2026-07-02 published; metadata is inconsistent). All `[UNVERIFIED]`.

- **Federal Perkins CTE funding provides over $1.4 billion annually and can support equipment
  purchases** for career/technical education programs — the main federal channel a school could use
  to fund sim racing hardware.
- Other streams named: Title I–IV, IDEA, ESSER (largely expired), BIE, Epic MegaGrants, NACE
  scholarships, and the California Regional K-16 Education Collaboratives program ($250M).
- Claimed talking point: esports programs recover attendance-based funding, with schools recapturing
  $20,000+ in ADA money.
- **The guide names no specific schools or districts and contains no mention of sim racing,
  simulators, RFPs or bond measures.** It is a map of funding mechanisms, not a prospect list.

## 3.3 NJ DOE Esports Industry Career Exploration Grant

**Source:** https://www.nj.gov/education/grants/opportunities/2025/25-AG49-G06_NGO.shtml — primary, FY2025 NGO. All `[UNVERIFIED]`.

- Competitive grant, **up to $50,000 per award from a $250,000 pool, 5 anticipated awards**,
  applications due 2025-02-13.
- **Eligibility is grades 5-8 only** — NJ LEAs that are sending districts to comprehensive or County
  Vocational School Districts with approved CTE programs. **This is a middle-school program, not high
  school and not collegiate.** (The brief's framing of this as a school-level esports grant is
  correct but the grade band is narrower than "school" implies.)
- Tied to approved CTE pathways: Computer Programmer, Game and Interactive Media Design (CIP
  50.0411), Marketing, Meeting and Event Planning, Radio/TV Broadcasting. **Racing simulators and
  motorsports pathways are not named** as eligible expenses or focus areas.
- Project period 2025-05-01 → 2026-06-30 — awarded districts are actively spending during that
  window.
- **The page publishes no awardee list**, so it is not itself a scrapeable school list; awardees
  would need a separate NJ DOE award announcement.
- Stated goals are absenteeism/engagement-driven — the framing districts use to justify esports
  purchases with public funds.

## 3.4 Region 10 ESC / Equalis Group purchasing co-op RFP

**Source:** https://equalisgroup.org/wp-content/uploads/2021/05/RFP-Region-10-Esports-Original-RFP.pdf — primary, 2021-01-29. All `[UNVERIFIED]`.

- ESC Region 10 (Richardson, TX) issued **RFP #R10-1112, "Academic and Competitive Esports Gaming
  Solutions"**, published 2021-01-29, proposals due 2021-03-04.
- The resulting Master Agreement is a **nationwide cooperative purchasing contract** via Equalis
  Group, usable by school districts, private K-12 schools and higher-ed institutions across the US —
  **a vendor on it can sell to schools nationally without new solicitations.**
- Region 10 estimated **$10M+ in annual purchasing volume by year three**.
- Three-year base term plus four one-year renewals — **the vehicle can remain active to roughly
  2028**, so it is still a usable channel in 2026.
- Scope covers turnkey program buildouts: program creation, arena/space design, curriculum, hardware,
  software, event management — a fit for selling rigs *as programs*.
- **Two critical caveats.** (a) The words "simulator", "racing" and "driving" appear **zero times** in
  the 63-page document; racing rigs qualify only under catch-all hardware/services language.
  (b) It dates from **2021 — well outside the ~18-month recency window** the research question asked
  for. It is a channel, not a fresh intent signal.

## 3.5 RFP SchoolWatch — monitoring service, not a signal

**Source:** https://rfpschoolwatch.com/bid-opportunities.php. All `[UNVERIFIED]`.

- Paid bid-notification service monitoring K-12, higher-ed and government bids/RFQs; claims coverage
  of a $200B procurement market; vendor accounts support unlimited custom keywords.
- Pricing **$795–$2,095** (from the site's embedded schema.org data).
- **The public page lists only sample keyword categories, not live bids** — not scrapeable for
  concrete intent.
- **A keyword scan of the full page returned zero matches for "esport", "simulat", "racing",
  "motorsport", "gaming" and "perkins".** The closest listed category is "Instructional Games". It
  provides no direct evidence that school sim-racing RFPs exist.

---

# Ruled out — do not re-research

Recorded so these dead ends are not paid for twice. **Note the confidence labels carefully — some of
these exclusions are themselves unverified, and one was actively refuted.**

## R.1 NECC — runs no racing titles `[UNVERIFIED]`

**Source:** https://necc.gg/pages/membership — primary, references the 2025-26 season.

- NECC's core weekly title lineup is Valorant, Marvel Rivals, Super Smash Bros Ultimate Crews,
  Rainbow Six, CS2, Rocket League, League of Legends, Overwatch 2. **No iRacing, no F1, no Forza.**
  Rocket League (Wednesdays) is the only vehicle-based game.
- The membership page publishes **no member-school list, directory or school count** — not scrapeable
  either way.
- Pricing, as a budget benchmark for what collegiate programs pay for league participation: 2025-26
  full year **$800 one title / $1,500 all titles**; single semester **$550 / $900**.
- Corroborated (also `[UNVERIFIED]`) by the College Esports News blog: NECC runs 7 core titles with no
  racing title identified.

## R.2 Collegiate Racing Series (CRS) — real cars, not sim ⚠ PARTIALLY REFUTED

**Sources:** https://drivecrs.com/, https://drivecrs.com/about/, https://raceteam.wiki/series/collegiate-racing-series

**What holds:**

- `[UNVERIFIED]` CRS is a **real-world wheel-to-wheel collegiate motorsports competition, not a sim
  racing league** — its B Series runs physical race cars under Balance of Performance rules. It
  should be excluded from a sim racing *league* inventory despite surfacing in sim racing searches.
  Physical venues: Miami Homestead, Atlanta Motorsports Park, Autobahn Raceway, NOLA Motorsports
  Park. Plans to lease ND Miata race cars to schools starting 2026. Inaugural race weekend Aug 1-2 at
  Michelin Raceway Road Atlanta.
- `[VERIFIED 3/3]` The **CRS About page** specifically does not publish a member-school or team
  roster; it only states broad eligibility.
- `[UNVERIFIED]` The raceteam.wiki listing is a real-world road-course series index, not sim racing —
  a false positive. It claims 1,076 collegiate racing teams (Virginia Tech, Clemson, Georgia Tech,
  Purdue, Rice, Texas A&M-San Antonio), but entries like "Bitcoin Racing USA" suggest auto-generated
  or loosely curated data. That extraction was rated **source quality: unreliable**.
- `[UNVERIFIED]` CRS registration runs through the **GarageID** platform (`garageid.com/series/12/...`),
  not a public membership directory.

**What was REFUTED — and why the brief's "CRS publishes no roster" framing is wrong:**

> **`[REFUTED 3/3]`** — "CRS publishes no member-school or team roster on its About page, so it cannot
> serve as a scrapeable school list."

All three verifiers agreed the *narrow* observation about the About page is accurate but the
*conclusion* is false. Counter-evidence they produced:

- The **CRS homepage** (https://drivecrs.com/) publishes a named list of participating universities:
  Clemson, Purdue, Tulane, Texas A&M, Embry-Riddle, Georgia Tech, University of Miami, FIU,
  University of Washington, University of Georgia — plus "many more universities continuing to join."
- **https://raceteam.wiki/series/collegiate-racing-series** shows "500 of 1,076 teams" as list-based
  HTML with per-team pages, officially linked from drivecrs.com.
- **CRS's own Substack** (https://drivecrs.substack.com/p/college-racing-is-go-in-2026-are) names
  **"61 teams… 61 schools in various stages of building their first motorsports programs."**
- The About page navigation includes a **"Competition Schools"** link.

**Net position:** exclude CRS as a *sim racing league*, but **do not** record it as having no roster.
Its 61 schools "building their first motorsports programs" is arguably a live buyer-intent signal for
driver-training rigs, and its lists are scrapeable. Treat CRS as a Tier 3 adjacency, not a dead end.

**Also refuted (2 of 3 voters), same source:**

> **`[REFUTED-LEANING 1/3 kept, but heavily qualified]`** — "CRS runs a quarterly sim racing
> championship open to all students." One voter refuted; the claim technically survives quorum, but
> read the qualifier: the "happens every quarter" quote sits under the **JUNIOR PROGRAM** section
> (karting, ages 6+), not the collegiate section. CRS's own Sept 2025 announcement describes the 2025
> CRS Simracing Championship as a **single five-race Nov 9 – Dec 14 series open to anyone**, with no
> student or collegiate eligibility restriction. Do not describe it as a collegiate sim racing league.

## R.3 Sim Race Michigan — publishes no roster `[UNVERIFIED]`

**Source:** https://simracemich.org/ — primary, 2025 (footer copyright only).

- HS-level sim racing series **launched in 2025 by SUPERLAP**, a commercial sim racing facility at
  27723 South Woodward Avenue, Berkley, Michigan — a venue partner, not a district or state athletic
  association.
- **Publishes no member-school roster, no school count, and names no game titles** (not even
  iRacing). Schools are only invited to connect via a contact form. Not scrapeable.
- Scope is **high school only and Michigan only**; no collegiate program, CTE/grant funding or
  national league affiliation is mentioned.
- Its 2025 launch framing does mark it as a recently announced program actively recruiting high
  schools — so it belongs in the prospect narrative even though it yields no list.

## R.4 HSEL — extraction failed

**Source:** https://help.highschoolesportsleague.com/hc/en-us/sections/360007305152-Game-Rules

The extractor returned **zero claims** and rated the source **"unreliable"** (fetch failed, paywalled
or irrelevant). A search snippet claims HSEL has 3,500+ partnered schools and publishes supported
titles in its game-rules section, but **nothing was ever extracted or verified.** This is an open
lead, not a ruled-out one.

---

# Known gap — high school

**No scholastic organization found in this run publishes a school-level sim racing roster.** Every HS
finding below is `[UNVERIFIED]`.

- **Init Esports National HS & College Sim Racing Showdown** (Sept 30 – Oct 1, 2025) —
  https://www.initesports.gg/post/the-usa-national-sim-racing-highschool-and-college-showdown
  (primary, 2025-08-13). First national scholastic sim racing showdown on iRacing; HS division
  Sept 30 in Toyota GR86s at Charlotte Roval, college division Oct 1 in GT3 at Road Atlanta.
  **Entry was free open registration by individual students, not institutional/school-team
  membership**, and no participating schools or colleges are listed. Doubles as a Team USA / Esports
  Olympics talent-scouting pipeline. **Explicitly marketed as requiring no sim racing rig — only a
  PC — which is a direct negative buyer-intent signal for rig vendors.**
- **Vanta High School iRacing League** — https://app.vanta.gg/leagues/Vanta-HS-iRacing (primary;
  season began 2025-01-21, registration through 2025-03-30, weekly Tuesday 4:30 PM local matches,
  free to enter). The clearest true HS-level school-vs-school sim racing league found in the run.
  **The league page publishes no member-school roster.** Team enrollment happens through iRacing's
  own league system (search "Vanta iRacing League" on iRacing.com) — **so iRacing's league directory
  is a candidate machine-readable source for participating HS teams. Nobody in this run checked it.**
  *This league was not in the original tiering brief and is a genuine new lead.*
- **Fulton iRacing League / G. Ray Bodley High School, Fulton NY** —
  https://oswegocountytoday.com/news/fulton/fulton-iracing-league-continues-to-grow-includes-36-communities-19-states-and-canada/
  (secondary, **2022-12-09 — outside the recency window**). The strongest single HS *hardware* buyer
  evidence in the run: the school runs **four complete racing simulator stations with plans to expand
  to at least seven**, students build the simulators themselves, and the program is integrated into
  STEM/CTE coursework (Graphic Arts/Digital Media Design, Sports Broadcasting, Business Management).
  Participation tripled year-over-year with all slots and sponsorships filled. The league itself is
  run by the **City of Fulton Parks and Recreation Department** in partnership with the Fulton City
  School District — claimed first municipal iRacing league in the US — and had grown to 36
  communities across 19 states plus Canada with 91 drivers. **Only one school is named; no roster.**
  A replicable city/district model rather than membership in a national scholastic league.
- **PlayVS** is the only entity found with a claimed K-12 footprint (5,500+ institutions, see 1.3),
  but no racing-specific HS roster was located.
- **NASEF** — named in the research question and in the search angles, but **no NASEF source was ever
  fetched or extracted.** Completely unexplored.

---

# Recommended next actions (from the gaps, not from the data)

1. **Recover the eNASCAR Top-120 qualifier Google Sheet URL.** `[VERIFIED 3/3]` that it exists and is
   machine-readable with school affiliations; the URL itself was never captured. Highest value per
   unit of effort.
2. **Scrape the NACE directory JSON API** filtered to iRacing (Tier 1.1) — ~13-15 schools of 183,
   each with a Contact Program link. This is ready to execute today.
3. **Check the iRacing.com league directory for Vanta HS iRacing teams** — the only identified route
   to a high-school-level school list.
4. **Re-run verification on Tier 3 and the HS gap.** Those agents were the ones killed. Nothing about
   Perkins, NJ DOE, Region 10, CECC or any HS finding has been adversarially checked.
5. **Reconcile 330 vs ~250** before either number is used externally.
6. **Find an ECAC member directory URL** — never located in this run.
7. **Re-fetch HSEL game rules** — the extraction failed outright.

---

*Reconstructed 2026-07-20 from `wf_4c7a104d-d9f/journal.jsonl`. 212 claims recovered; 25 verified
(1 refuted, dropped); 187 unverified. No new research was performed — no page was fetched, no search
was run. Every URL and figure above traces to a record in that journal.*
