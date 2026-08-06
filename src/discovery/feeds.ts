/** Autonomous school discovery from collegiate sim-racing league feeds.
 *
 * The crawler can research a school you name; it cannot go FIND one. These
 * leagues publish their rosters at machine-readable endpoints and republish
 * every season, so reading them on a schedule turns discovery into a
 * standing subscription rather than a manual list.
 *
 * Same shape as nces.ts: fetch → cache under .data/ → parse → filter →
 * rank. The difference is trust. IPEDS is a stable federal file; these are
 * three unowned third-party endpoints with no SLA, no error contract, and
 * at least one hard server-side cap. So every reader returns a HEALTH
 * STATUS alongside its rows, and the cardinal rule is:
 *
 *   A run that finds nothing because a parser broke MUST be
 *   distinguishable from a run that genuinely found nothing new.
 *
 * That is why no reader is allowed to return `ok` with zero schools. Zero
 * is either `empty-expected` (a specific, named, verified-legitimate case)
 * or it is `broken`. Silence is always treated as failure. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import * as cheerio from "cheerio";
import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { schools, type EvaluationVerdict } from "@/db/schema";
import { enqueueJob } from "@/worker/queue";
import { USER_AGENT } from "@/crawler/robots";
import { acquireDomainSlot } from "@/crawler/rate-limit";
import { fetchPublic } from "@/lib/net-guard";
import { loadIpedsRows, type IpedsRecord } from "./nces";
import {
  normalizeInstitutionName,
  recheckInMonths,
  recordVerdict,
  rejectPermanently,
  shouldEvaluate,
  type VerdictInput,
} from "./registry";

const DATA_DIR = path.join(process.cwd(), ".data/feeds");

/** Feed hosts are APIs we have vetted by hand, not crawl targets, so they
 * skip the robots/domains round-trip — but they still queue behind the
 * shared per-domain gate so a sweep never hammers one host. */
const FEED_DELAY_MS = 2000;
const FETCH_TIMEOUT_MS = 30_000;

/* ------------------------------------------------------------------ *
 * Blocklist
 * ------------------------------------------------------------------ */

/** Hosts that look like good discovery sources and are not. Each entry is
 * a refusal someone already researched; the reason travels with the entry
 * so the same host does not get re-proposed every quarter. */
const BLOCKED_HOSTS = new Map<string, string>([
  /** esportsfed.org 301s to moonbet.co, a gambling site. It reads like a
   * plausible collegiate-esports source and WILL be suggested again.
   *
   * essef.org is a DIFFERENT and legitimate host. Do not conflate them. */
  ["esportsfed.org", "it redirects to moonbet.co, a gambling site"],

  /** raceteam.wiki advertises "1,076 college racing teams" and is SEO
   * filler, not a roster. It is the US college directory relabeled: every
   * institution gets a generated page asserting it fields a team.
   *
   * Verified: Alverno College — a small Catholic women's college with no
   * motorsports program of any kind — has a page calling it "a club racing
   * team competing in Collegiate Racing Series". That claim is fabricated,
   * and so, by construction, are the other 1,075.
   *
   * Ingesting it would inject ~1,076 false positives straight into lead
   * scoring, and because the names are real institutions the damage would
   * be invisible in aggregate counts. The 1,076 figure is seductive next to
   * CRS's real 8-to-61; that is exactly why the refusal lives in code. */
  ["raceteam.wiki", "its 1,076 'teams' are synthetic SEO filler, not a real roster"],
]);

export function assertHostAllowed(url: string): string {
  const host = new URL(url).hostname.toLowerCase();
  const reason = BLOCKED_HOSTS.get(host) ?? BLOCKED_HOSTS.get(host.replace(/^www\./, ""));
  if (reason) {
    throw new Error(`feeds: refusing to fetch blocked host ${host} — ${reason}`);
  }
  return host;
}

/* ------------------------------------------------------------------ *
 * Health
 * ------------------------------------------------------------------ */

/** - `ok`             parsed cleanly, shape as expected, found institutions.
 *  - `empty-expected` parsed cleanly, legitimately zero. Only ever returned
 *                     for a specific verified case (a league running a
 *                     "Testing Season" with null standings). Not an alert.
 *  - `degraded`       usable data, but knowingly incomplete or below the
 *                     expected floor. Acted on, but never reported as a
 *                     total. NACE is permanently degraded by design.
 *  - `broken`         could not fetch, could not parse, or the shape
 *                     violated its contract. Zero rows here means "we do
 *                     not know", never "nothing new". Alert on this. */
export type FeedHealth = "ok" | "empty-expected" | "degraded" | "broken";

/** What the source is actually asserting about the institution.
 *
 *  - `competes`         it is on a league roster — it already races.
 *  - `building_program` it is standing a motorsports program up from zero.
 *
 * These are different buying situations, not degrees of the same one. A
 * school already competing has equipment, a budget line and an incumbent
 * supplier; a school BUILDING a program is mid-decision on all three. The
 * second is the stronger signal, so it must not be flattened into the
 * first by the cross-source union. */
export type FeedSignal = "competes" | "building_program";

export interface FeedSchool {
  /** Institution name exactly as the feed published it. */
  name: string;
  /** normalizeInstitutionName(name) — the cross-source identity key. */
  nameKey: string;
  /** Two-letter code. Only NACE ships one directly; the racing leagues
   * publish bare team names, so state arrives via the IPEDS match. */
  state: string | null;
  /** Which reader produced this row, e.g. "cil:College Cup". */
  source: string;
  /** Defaults to `competes` when a reader does not say — every roster
   * reader is by definition a roster of schools that already race. */
  signal?: FeedSignal;
}

/** A number a source states about ITSELF ("61 schools, as of today").
 *
 * Tracked separately from the rows because it is not a fact, it is a
 * claim with a timestamp — and the movement is the signal. 61 → 74 means
 * thirteen more schools started building programs; that is worth a sales
 * conversation on the day it happens, and it is invisible if we only ever
 * store the current value. */
export interface FeedCounter {
  /** What is being counted, in plain words. */
  label: string;
  value: number;
  /** Last value we persisted, or null the first time we ever saw one. */
  previous: number | null;
  /** True only on the run where the value actually moved. Never true on
   * first sighting — a first sighting is a baseline, not a change. */
  changed: boolean;
  /** The sentence it came from, so a human can sanity-check the number
   * without opening the post. */
  quote: string;
  /** Post the claim was made in, and when it was published. */
  sourceUrl: string;
  observedAt: string | null;
}

export interface FeedResult {
  source: string;
  health: FeedHealth;
  /** Distinct institutions, deduped by nameKey within this source. */
  schools: FeedSchool[];
  /** Raw entries seen before dedupe — the gap vs schools.length is the
   * within-source duplicate rate (eNASCAR lists drivers, not schools). */
  rowsSeen: number;
  /** What the source CLAIMS exists, when it says. Present and larger than
   * schools.length means we are knowingly missing institutions. */
  reportedTotal?: number;
  /** Required whenever health !== "ok". Says what went wrong or what is
   * missing, in terms a human reading an alert can act on. */
  message?: string;
  /** A self-reported figure this source restates over time. Only the CRS
   * Substack ships one today. `counter.changed` is the alertable bit. */
  counter?: FeedCounter;
  /** sha256 of the raw response body. No feed here supports conditional
   * requests (the Google Sheet sends neither ETag nor Last-Modified), so
   * change detection is "did this hash move since last run". */
  contentHash: string;
  fetchedAt: Date;
  /** True when the network failed and this is last run's cached body. */
  fromCache: boolean;
}

/* ------------------------------------------------------------------ *
 * Fetch + cache
 * ------------------------------------------------------------------ */

export interface RawFetch {
  body: string;
  contentHash: string;
  fromCache: boolean;
  /** Set when the network attempt failed, whether or not cache saved us. */
  error?: string;
  /** Lower-cased response headers from the LIVE fetch. Empty when the body
   * came from cache — a cached body has no fresh headers, and pretending
   * otherwise would let a stale `x-wp-total` read as a current count. */
  headers: Record<string, string>;
}

function cachePath(key: string, ext: string): string {
  return path.join(DATA_DIR, `${key}.${ext}`);
}

function hashOf(body: string): string {
  return createHash("sha256").update(body).digest("hex");
}

/** Fetch a feed, caching the raw body under .data/feeds/.
 *
 * Unlike the crawler's page cache this is NOT a TTL cache — a feed sweep
 * always goes to the network, because the whole point is noticing change.
 * The cache is a fallback: if the host is down we would rather re-parse
 * yesterday's body (and say so, loudly, via `degraded`) than report zero
 * schools and let a downstream job conclude the leagues emptied out. */
export async function fetchFeed(
  key: string,
  url: string,
  init: RequestInit,
  ext: string,
): Promise<RawFetch> {
  assertHostAllowed(url);
  const host = new URL(url).hostname.toLowerCase();
  await acquireDomainSlot(host, FEED_DELAY_MS);
  mkdirSync(DATA_DIR, { recursive: true });
  const file = cachePath(key, ext);

  try {
    // The Sheet redirects to a signed googleusercontent.com URL whose token
    // expires; fetchPublic follows redirects itself, re-checking every hop.
    const { redirect: _redirect, ...restInit } = init;
    const res = await fetchPublic(url, {
      ...restInit,
      headers: { "User-Agent": USER_AGENT, ...(init.headers ?? {}) },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    // Status alone is never the verdict — the CIL proxy returns 500 with a
    // leaked internal error and 200 with null data — but a non-2xx body is
    // not worth parsing either.
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const body = await res.text();
    if (!body.trim()) throw new Error("empty response body");
    writeFileSync(file, body, "utf8");
    const headers: Record<string, string> = {};
    res.headers.forEach((value, name) => {
      headers[name.toLowerCase()] = value;
    });
    return { body, contentHash: hashOf(body), fromCache: false, headers };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    if (existsSync(file)) {
      const body = readFileSync(file, "utf8");
      return { body, contentHash: hashOf(body), fromCache: true, error, headers: {} };
    }
    return { body: "", contentHash: "", fromCache: false, error, headers: {} };
  }
}

/* ------------------------------------------------------------------ *
 * CSV
 * ------------------------------------------------------------------ */

/** RFC 4180 parser over the WHOLE document, not line by line.
 *
 * This is load-bearing. The eNASCAR sheet's header row contains embedded
 * newlines inside quoted fields ("Queen City\nCrown"), so splitting on
 * newlines first yields 172 "lines" for 167 real rows and silently
 * corrupts the header — which is exactly how earlier counts came out
 * wrong. nces.ts's splitCsvLine is fine for its own line-oriented file;
 * this one has to handle a quoted newline, so it must consume the text as
 * a single stream. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  const src = text.replace(/^﻿/, "");

  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += ch;
      continue;
    }
    if (ch === '"') inQuotes = true;
    else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\r") {
      // swallow; \n handles the break
    } else if (ch === "\n") {
      row.push(field);
      field = "";
      rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  rows.push(row);

  // Drop trailing blank rows produced by a final newline / padding commas.
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

/* ------------------------------------------------------------------ *
 * Source 1 — eNASCAR College iRacing (published Google Sheet, CSV)
 * ------------------------------------------------------------------ */

const ENASCAR_URL =
  "https://docs.google.com/spreadsheets/d/e/2PACX-1vTPHoUYEk1pR-iHf6hxm4sqfb4YgqOVxqlUZfUMXsiQBfIN6T5cIt9J2N4BbSoQeM2dwBSkx3bsUwFX/pub?output=csv";

/** The sheet is editor-controlled: the main tab labels the column
 * "School Name" while tabs gid=1437022119 and gid=166626086 use "School".
 * Both are accepted; NEITHER being present is a broken parser, not an
 * empty league. */
const ENASCAR_NAME_COLUMNS = ["school name", "school"];

/** Observed 123 distinct schools across 167 data rows. A collapse well
 * below this means the sheet was restructured, not that the league shrank
 * by two thirds mid-season. */
const ENASCAR_MIN_SCHOOLS = 80;

export async function readEnascar(): Promise<FeedResult> {
  const source = "enascar";
  const fetchedAt = new Date();
  const raw = await fetchFeed("enascar", ENASCAR_URL, {}, "csv");

  if (!raw.body) {
    return {
      source,
      health: "broken",
      schools: [],
      rowsSeen: 0,
      contentHash: "",
      fetchedAt,
      fromCache: false,
      message: `eNASCAR sheet unreachable and no cached copy: ${raw.error}`,
    };
  }

  const rows = parseCsv(raw.body);
  if (rows.length < 2) {
    return {
      source,
      health: "broken",
      schools: [],
      rowsSeen: 0,
      contentHash: raw.contentHash,
      fetchedAt,
      fromCache: raw.fromCache,
      message: `eNASCAR sheet parsed to ${rows.length} row(s) — expected a header plus data`,
    };
  }

  const header = rows[0].map((h) => h.trim().toLowerCase().replace(/\s+/g, " "));
  const idx = ENASCAR_NAME_COLUMNS.map((c) => header.indexOf(c)).find((i) => i >= 0);
  if (idx === undefined) {
    // LOUD. A renamed column must never look like an empty league.
    return {
      source,
      health: "broken",
      schools: [],
      rowsSeen: rows.length - 1,
      contentHash: raw.contentHash,
      fetchedAt,
      fromCache: raw.fromCache,
      message:
        `eNASCAR sheet has no school column — looked for ${ENASCAR_NAME_COLUMNS.join("/")}, ` +
        `header is [${header.join(" | ")}]. The sheet was restructured; the reader needs updating.`,
    };
  }

  const seen = new Map<string, FeedSchool>();
  let rowsSeen = 0;
  for (const row of rows.slice(1)) {
    const name = (row[idx] ?? "").trim();
    if (!name) continue;
    rowsSeen++;
    const nameKey = normalizeInstitutionName(name);
    if (!nameKey || seen.has(nameKey)) continue;
    seen.set(nameKey, { name, nameKey, state: null, source });
  }

  const schools = [...seen.values()];
  if (schools.length === 0) {
    return {
      source,
      health: "broken",
      schools,
      rowsSeen,
      contentHash: raw.contentHash,
      fetchedAt,
      fromCache: raw.fromCache,
      message: `eNASCAR column "${header[idx]}" found but every cell was blank — sheet restructured?`,
    };
  }

  const low = schools.length < ENASCAR_MIN_SCHOOLS;
  return {
    source,
    health: low || raw.fromCache ? "degraded" : "ok",
    schools,
    rowsSeen,
    contentHash: raw.contentHash,
    fetchedAt,
    fromCache: raw.fromCache,
    message: raw.fromCache
      ? `eNASCAR served from cache — live fetch failed: ${raw.error}`
      : low
        ? `eNASCAR returned ${schools.length} schools, below the expected floor of ${ENASCAR_MIN_SCHOOLS}`
        : undefined,
  };
}

/* ------------------------------------------------------------------ *
 * Source 2 — Collegiate iRacing League (JSON via BuildShip proxy)
 * ------------------------------------------------------------------ */

/** The upstream scoring API 401s without this proxy, and the proxy is a
 * single unowned third-party URL with no SLA and NO ERROR CONTRACT:
 *
 *   - bogus league code  → HTTP 500 with a leaked internal handler error
 *   - genuinely no data  → HTTP 200 with {"Standings":null}
 *
 * So the status code tells us nothing and the SHAPE is the only signal.
 * There is no fallback endpoint; if this host disappears, CIL discovery
 * stops dead. That is a first-class alertable failure, not a quiet zero. */
const CIL_PROXY = "https://mdav5a.buildship.run/cil-proxyapi";

function cilUrl(leagueCode: string): string {
  const upstream = `https://api.xtremescoring.com/series/${leagueCode}/seasons/current/racestandings/Team`;
  return `${CIL_PROXY}?requesturl=${encodeURIComponent(upstream)}`;
}

/** Same proxy, the season's event schedule (dated races with tracks).
 * Verified live 2026-07-28: returns {"Events":[...]} with EventName,
 * EventDate, Track{Name, Location}, BroadcastLink, Sponsor. Consumed by
 * @/discovery/event-feeds for race-event suggestions. */
export function cilEventsUrl(leagueCode: string): string {
  const upstream = `https://api.xtremescoring.com/series/${leagueCode}/seasons/current/events`;
  return `${CIL_PROXY}?requesturl=${encodeURIComponent(upstream)}`;
}

export interface CilLeague {
  label: string;
  code: string;
  /** Teams observed at verification time. Used only as a sanity floor. */
  expectedTeams: number;
  /** True for a league verified to be legitimately empty right now — CIL
   * Short Track is mid "Testing Season" and returns null standings. Its
   * zero is `empty-expected`, not `broken`. Every other league's zero is
   * a failure. */
  expectedEmpty?: boolean;
}

export const CIL_LEAGUES: CilLeague[] = [
  { label: "College Cup", code: "e1205c82-a710-4e3d-bf77-9366e0d165b1", expectedTeams: 41 },
  { label: "Formula College", code: "88cf8397-7cee-4356-9772-e089ca60a6ac", expectedTeams: 33 },
  { label: "Sportscar", code: "f5e743b9-5382-476c-b8c6-c2be0c280263", expectedTeams: 34 },
  {
    label: "Short Track",
    code: "54cca024-033f-4b05-ad2d-ff9edccc2502",
    expectedTeams: 0,
    expectedEmpty: true,
  },
];

interface CilPayload {
  Standings?: { TeamStandings?: { Results?: { Team?: { Name?: string } }[] }[] } | null;
  Status?: string;
  /** Present only on the leaked-internal-error response. */
  error?: unknown;
  label?: string;
}

export async function readCilLeague(league: CilLeague): Promise<FeedResult> {
  const source = `cil:${league.label}`;
  const fetchedAt = new Date();
  const raw = await fetchFeed(`cil-${league.code}`, cilUrl(league.code), {}, "json");

  const fail = (message: string): FeedResult => ({
    source,
    health: "broken",
    schools: [],
    rowsSeen: 0,
    contentHash: raw.contentHash,
    fetchedAt,
    fromCache: raw.fromCache,
    message,
  });

  if (!raw.body) {
    return fail(
      `CIL proxy unreachable for ${league.label} and no cached copy: ${raw.error}. ` +
        `The proxy (${CIL_PROXY}) is unowned with no fallback — if this persists, CIL discovery is down.`,
    );
  }

  let payload: CilPayload;
  try {
    payload = JSON.parse(raw.body) as CilPayload;
  } catch {
    return fail(`CIL ${league.label}: response was not JSON (${raw.body.slice(0, 120)})`);
  }

  // `null` and scalars are valid JSON but not a payload. Grade the shape
  // violation like every other one here — never dereference and throw.
  if (payload === null || typeof payload !== "object") {
    return fail(
      `CIL ${league.label}: JSON parsed to ${payload === null ? "null" : typeof payload}, ` +
        `not an object (${raw.body.slice(0, 120)}) — the proxy is not returning a payload.`,
    );
  }

  // The leaked-error shape. Never let this read as "this league is empty".
  if (payload.error !== undefined || !("Standings" in payload)) {
    return fail(
      `CIL ${league.label}: proxy returned its internal error shape ` +
        `(${raw.body.slice(0, 160)}) — bad league code or the proxy changed.`,
    );
  }

  const standings = payload.Standings;
  if (standings === null || standings === undefined) {
    // Verified-legitimate empty (Short Track's Testing Season) vs a league
    // that should have teams and suddenly does not.
    if (league.expectedEmpty) {
      return {
        source,
        health: "empty-expected",
        schools: [],
        rowsSeen: 0,
        contentHash: raw.contentHash,
        fetchedAt,
        fromCache: raw.fromCache,
        message: `CIL ${league.label}: null standings — expected, the league is between seasons`,
      };
    }
    return fail(
      `CIL ${league.label}: null standings, but this league had ${league.expectedTeams} teams ` +
        `at verification. Either the season rolled over or the feed broke.`,
    );
  }

  const groups = standings.TeamStandings;
  if (!Array.isArray(groups)) {
    return fail(`CIL ${league.label}: Standings present but TeamStandings is not an array`);
  }

  const seen = new Map<string, FeedSchool>();
  let rowsSeen = 0;
  for (const group of groups) {
    for (const result of group.Results ?? []) {
      const name = result.Team?.Name?.trim();
      if (!name) continue;
      rowsSeen++;
      const nameKey = normalizeInstitutionName(name);
      if (!nameKey || seen.has(nameKey)) continue;
      seen.set(nameKey, { name, nameKey, state: null, source });
    }
  }

  const schools = [...seen.values()];
  if (schools.length === 0) {
    return fail(
      `CIL ${league.label}: standings object present but no team names parsed — ` +
        `the Standings.TeamStandings[].Results[].Team.Name path changed.`,
    );
  }

  // Rosters churn season to season; only a big drop is suspicious.
  const low = schools.length < Math.floor(league.expectedTeams * 0.5);
  return {
    source,
    health: low || raw.fromCache ? "degraded" : "ok",
    schools,
    rowsSeen,
    contentHash: raw.contentHash,
    fetchedAt,
    fromCache: raw.fromCache,
    message: raw.fromCache
      ? `CIL ${league.label} served from cache — live fetch failed: ${raw.error}`
      : low
        ? `CIL ${league.label}: ${schools.length} teams, less than half the ${league.expectedTeams} seen at verification`
        : undefined,
  };
}

/* ------------------------------------------------------------------ *
 * Source 3 — NACE (Softr front end over Airtable)
 * ------------------------------------------------------------------ */

const NACE_URL =
  "https://www.nacesports.org/v1/datasource/applications/b621ffad-ae23-48b9-93b4-30be8adcb516" +
  "/pages/a8b294d3-9386-4404-b34c-8b3af24ac1a7" +
  "/blocks/75fec894-9ac5-4700-82c2-3d1f0cf53d25" +
  "/datasources/cb71c92b-1d7b-46a6-992b-8370391c3b61/records";

/** Hard server-side cap. The endpoint returns 100 items while self-
 * reporting total: 183, and — this is the trap — it also reports
 * `complete: true`.
 *
 * Five pagination forms were tested (offset as int and as string, page,
 * limit, nested pagination); all five returned BYTE-IDENTICAL responses.
 * 83 institutions are simply unreachable through this endpoint.
 *
 * So this reader is PERMANENTLY `degraded` on success. That is deliberate:
 * the day someone reads a dashboard and reports "NACE has 100 members",
 * they are wrong by 45%, and the health status is what stops them. */
const NACE_CAP = 100;

interface NaceSelect {
  id?: string;
  label?: string;
}
interface NaceRecord {
  fields?: {
    "Institution Name"?: string;
    "State/Province"?: NaceSelect | string | null;
    "Game(s)"?: (NaceSelect | string)[] | null;
  };
}
interface NacePayload {
  items?: NaceRecord[];
  total?: number;
  complete?: boolean;
}

function selectLabel(value: NaceSelect | string | null | undefined): string | null {
  if (!value) return null;
  if (typeof value === "string") return value.trim() || null;
  return value.label?.trim() || null;
}

/** Only institutions whose Game(s) include iRacing. 13 of the reachable
 * 100 at verification — a FLOOR, not a total, since 83 records are behind
 * the cap and unknown. */
function playsIracing(games: (NaceSelect | string)[] | null | undefined): boolean {
  return (games ?? []).some((g) => /iracing/i.test(selectLabel(g) ?? ""));
}

export async function readNace(): Promise<FeedResult> {
  const source = "nace";
  const fetchedAt = new Date();
  const raw = await fetchFeed(
    "nace",
    NACE_URL,
    // GET, or POST without this exact content-type, returns 500.
    { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" },
    "json",
  );

  const fail = (message: string): FeedResult => ({
    source,
    health: "broken",
    schools: [],
    rowsSeen: 0,
    contentHash: raw.contentHash,
    fetchedAt,
    fromCache: raw.fromCache,
    message,
  });

  if (!raw.body) return fail(`NACE endpoint unreachable and no cached copy: ${raw.error}`);

  let payload: NacePayload;
  try {
    payload = JSON.parse(raw.body) as NacePayload;
  } catch {
    return fail(`NACE: response was not JSON (${raw.body.slice(0, 120)})`);
  }
  // `null` and scalars are valid JSON but not a payload. Grade the shape
  // violation like every other one here — never dereference and throw.
  if (payload === null || typeof payload !== "object") {
    return fail(
      `NACE: JSON parsed to ${payload === null ? "null" : typeof payload}, not an object ` +
        `(${raw.body.slice(0, 120)}) — endpoint contract changed.`,
    );
  }
  if (!Array.isArray(payload.items)) {
    return fail("NACE: payload has no items array — endpoint contract changed");
  }

  const seen = new Map<string, FeedSchool>();
  let rowsSeen = 0;
  let missingNameField = 0;
  for (const item of payload.items) {
    const fields = item.fields;
    if (!fields) continue;
    const name = fields["Institution Name"]?.trim();
    if (!name) {
      missingNameField++;
      continue;
    }
    if (!playsIracing(fields["Game(s)"])) continue;
    rowsSeen++;
    const nameKey = normalizeInstitutionName(name);
    if (!nameKey || seen.has(nameKey)) continue;
    seen.set(nameKey, {
      name,
      nameKey,
      state: selectLabel(fields["State/Province"])?.toUpperCase() ?? null,
      source,
    });
  }

  // Every record lacking the name field means the field was renamed —
  // that is a broken reader, not a league with no members.
  if (missingNameField === payload.items.length && payload.items.length > 0) {
    return fail(
      `NACE: none of ${payload.items.length} records had an "Institution Name" field — schema changed`,
    );
  }

  const schools = [...seen.values()];

  // `total` is declared `number` on the interface, but it arrives from an
  // endpoint we do not control, so trust the runtime value over the type.
  // A string, null or NaN total is no more usable than a missing one.
  const rawTotal: unknown = payload.total;
  const reportedTotal =
    typeof rawTotal === "number" && Number.isFinite(rawTotal) ? rawTotal : undefined;

  /* Completeness verdict — three distinct facts, never collapsed into one.
   *
   * NACE is a PERMANENTLY-CAPPED source: 100 records of a self-reported
   * 183. `ok` out of this reader would be a false assurance, so it must not
   * be reachable on a successful parse at all.
   *
   * The previous test was `(reportedTotal ?? 0) > items.length`. That made
   * the module's stated "NACE is never ok" property depend on a third party
   * continuing to send a field we do not control: drop `total` from the
   * response and a capped page silently graded `ok`. Absence of evidence of
   * truncation is not evidence of completeness. So a missing or non-numeric
   * total is ITSELF a form of incompleteness — we cannot confirm we received
   * everything, therefore we must not claim that we did.
   *
   *   short        the endpoint reported N of M and we are M-N short. The
   *                known cap, and the only case where we can quantify it.
   *   unverifiable the endpoint reported no usable total, so completeness
   *                cannot be checked in either direction.
   *   unconfirmed  the endpoint reports its page IS the whole set. That is
   *                the same unverified self-assurance as `complete: true`,
   *                which this reader already refuses to consult (it ships
   *                `true` while withholding 83 records); it earns no more
   *                trust for being expressed as a number. */
  const completeness: "short" | "unverifiable" | "unconfirmed" =
    reportedTotal === undefined
      ? "unverifiable"
      : reportedTotal > payload.items.length
        ? "short"
        : "unconfirmed";

  // Says WHICH non-numeric shape arrived, so an operator can tell "the
  // field went away" from "the field went weird" without opening a log.
  const totalShape = rawTotal === undefined ? "no `total` field" : `total: ${JSON.stringify(rawTotal)}`;

  const incompleteMessage =
    completeness === "short"
      ? `NACE is KNOWN-INCOMPLETE: ${payload.items.length} of ${reportedTotal} records reachable` +
        (payload.items.length >= NACE_CAP
          ? ` (hard server-side cap; all pagination forms return identical bytes). `
          : ` (SHORT of the ${NACE_CAP}-record cap — the endpoint returned fewer records than ` +
            `even the cap allows, so this is a change in the endpoint, not the known cap). `) +
        `${schools.length} iRacing institutions is a FLOOR, not a total — ` +
        `${(reportedTotal ?? 0) - payload.items.length} records were never seen.`
      : completeness === "unverifiable"
        ? `NACE completeness is UNVERIFIABLE: the endpoint returned ${payload.items.length} records ` +
          `and did not report a usable total (${totalShape}), so we cannot confirm we received ` +
          `everything. This source is capped at ${NACE_CAP} of a self-reported 183 records, and the ` +
          `absence of a total is not evidence that cap is gone. ` +
          `${schools.length} iRacing institutions is a FLOOR, not a total.`
        : `NACE completeness is UNCONFIRMED: the endpoint returned ${payload.items.length} records ` +
          `and reports that IS the total (${reportedTotal}) — an unverified self-assurance from a ` +
          `source that also sends \`complete: true\` while withholding 83 records. Nothing was ` +
          `checked against a second source, so ${schools.length} iRacing institutions is a FLOOR, ` +
          `not a total.`;

  // The cache note is additional context, not an alternative verdict: a
  // stale body is still subject to whichever completeness fact above holds.
  const message = raw.fromCache
    ? `${incompleteMessage} NACE served from cache — live fetch failed: ${raw.error}`
    : incompleteMessage;

  return {
    source,
    // Zero iRacing schools out of a full, well-formed 100-record page is a
    // plausible real answer only if the Game(s) field still parses; we
    // cannot tell those apart, so treat it as broken rather than believe it.
    //
    // Otherwise `degraded`, unconditionally. Every completeness verdict this
    // reader can reach is a form of incompleteness, so there is deliberately
    // no `ok` branch left to fall through to — the "NACE is never ok"
    // property is now structural rather than contingent on the endpoint
    // still sending `total`.
    health: schools.length === 0 ? "broken" : "degraded",
    schools,
    rowsSeen,
    reportedTotal,
    contentHash: raw.contentHash,
    fetchedAt,
    fromCache: raw.fromCache,
    message:
      schools.length === 0
        ? `NACE: parsed ${payload.items.length} records but matched 0 iRacing institutions — ` +
          `the "Game(s)" field or its labels likely changed.`
        : message,
  };
}

/* ------------------------------------------------------------------ *
 * IPEDS matching
 * ------------------------------------------------------------------ */

export interface MatchedSchool extends FeedSchool {
  /** Null when the roster name has no IPEDS counterpart — foreign schools
   * (CIL and NACE both include Canadian institutions), satellite campuses,
   * and typos all land here. */
  ipeds: IpedsRecord | null;
}

/** Institution names carry a parenthetical gloss often enough
 * ("Georgia Institute of Technology (Georgia Tech)") that stripping it
 * before normalizing is worth doing on both sides of the match. */
function stripParenthetical(name: string): string {
  return name.replace(/\s*\([^)]*\)\s*/g, " ").trim();
}

function keysFor(name: string): string[] {
  const keys = new Set<string>();
  for (const variant of [name, stripParenthetical(name)]) {
    const key = normalizeInstitutionName(variant);
    if (key) keys.add(key);
  }
  return [...keys];
}

interface IpedsIndex {
  /** Exact normalized official name (INSTNM). The strongest signal. */
  byName: Map<string, IpedsRecord[]>;
  /** Normalized IALIAS entries. Weaker — aliases are free text and a few
   * are ambiguous — so consulted only after an exact name miss. */
  byAlias: Map<string, IpedsRecord[]>;
  /** Every official-name key, for the campus-suffix prefix pass. */
  nameKeys: string[];
}

let indexCache: IpedsIndex | null = null;

async function ipedsIndex(): Promise<IpedsIndex> {
  if (indexCache) return indexCache;
  const byName = new Map<string, IpedsRecord[]>();
  const byAlias = new Map<string, IpedsRecord[]>();
  const push = (map: Map<string, IpedsRecord[]>, key: string, row: IpedsRecord) => {
    const bucket = map.get(key);
    if (bucket) bucket.push(row);
    else map.set(key, [row]);
  };

  for (const row of await loadIpedsRows()) {
    for (const key of keysFor(row.name)) push(byName, key, row);
    for (const alias of row.aliases) {
      for (const key of keysFor(alias)) {
        if (!byName.has(key)) push(byAlias, key, row);
      }
    }
  }
  indexCache = { byName, byAlias, nameKeys: [...byName.keys()] };
  return indexCache;
}

/** IPEDS suffixes an institution's campus onto the official name:
 * "Ohio State University-Main Campus", "Purdue University-Main Campus",
 * "University of Michigan-Ann Arbor". Rosters say "Ohio State University".
 *
 * So when a feed key has no exact hit, look for official names that begin
 * with it at a word boundary. Ambiguity is resolved ONLY toward an
 * explicit main/flagship campus — otherwise the match is abandoned. A
 * roster entry recorded against the wrong campus's UNITID is worse than
 * one honestly recorded as unmatched, because the wrong ncesId silently
 * poisons the dedupe key that discover-schools.ts relies on. */
function campusMatch(index: IpedsIndex, key: string): IpedsRecord[] {
  const prefix = `${key} `;
  const hits = index.nameKeys.filter((k) => k.startsWith(prefix));
  if (hits.length === 0) return [];
  if (hits.length === 1) return index.byName.get(hits[0]) ?? [];
  const main = hits.filter((k) => /\b(main campus|main)$/.test(k));
  if (main.length === 1) return index.byName.get(main[0]) ?? [];
  return [];
}

/** Attach IPEDS identity (ncesId, state, website) where we can.
 *
 * This is the same dedupe key discover-schools.ts uses downstream —
 * ncesId — so a school arriving via a league feed and the same school
 * arriving via a state IPEDS sweep collapse to one row instead of two. */
export async function matchToIpeds(schools: FeedSchool[]): Promise<MatchedSchool[]> {
  const index = await ipedsIndex();
  return schools.map((school) => {
    // Strongest signal first: exact official name, then the parenthetical-
    // stripped form, then IALIAS, then a campus-suffix prefix.
    const keys = keysFor(school.name);
    if (!keys.includes(school.nameKey)) keys.push(school.nameKey);

    let candidates: IpedsRecord[] = [];
    for (const key of keys) {
      candidates = index.byName.get(key) ?? [];
      if (candidates.length > 0) break;
    }
    if (candidates.length === 0) {
      for (const key of keys) {
        candidates = index.byAlias.get(key) ?? [];
        if (candidates.length > 0) break;
      }
    }
    if (candidates.length === 0) {
      for (const key of keys) {
        candidates = campusMatch(index, key);
        if (candidates.length > 0) break;
      }
    }
    if (candidates.length === 0) return { ...school, ipeds: null };
    const byState = school.state
      ? candidates.filter((c) => c.state === school.state)
      : candidates;
    const pool = byState.length > 0 ? byState : candidates;
    // Prefer the best-ranked (public 4yr first), matching nces.ts ordering.
    const best = [...pool].sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name))[0];
    return { ...school, ipeds: best };
  });
}

/* ------------------------------------------------------------------ *
 * Strict resolution (prose only)
 * ------------------------------------------------------------------ */

/** "U of Cincinnati" → "University of Cincinnati". Prose abbreviates in
 * ways a roster field does not. This is EXPANSION, not guessing: the
 * mapping is mechanical and one-to-one. Genuinely ambiguous shorthand
 * ("VT", "A&M") is deliberately absent — resolving those means picking a
 * campus, and picking is what we refuse to do. */
function expandProseAbbreviations(raw: string): string {
  return raw
    .replace(/^u\.?\s+of\s+/i, "University of ")
    .replace(/^univ\.?\s+of\s+/i, "University of ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Resolve a name lifted out of prose to exactly one IPEDS institution,
 * or to nothing.
 *
 * This is matchToIpeds's conservative sibling and the split is deliberate.
 * matchToIpeds is fed ROSTER FIELDS — a cell that says "Purdue" is a team
 * called Purdue, so breaking a tie toward the best-ranked campus is a
 * reasonable read of a known-good input. This function is fed ENGLISH,
 * where "Texas A&M" in a sentence genuinely does not say which of nine
 * campuses is meant, and the writer may not have known either.
 *
 * So: exact name, then alias, then a campus-suffix prefix that lands on a
 * single institution or an explicit main campus. Anything still ambiguous
 * is ABANDONED. A school we failed to name costs us one lead. A school
 * named against the wrong campus's UNITID poisons the dedupe key every
 * downstream engine shares, and does it silently. */
export interface ProseResolution {
  record: IpedsRecord | null;
  /** True when the name DID hit the federal directory but hit more than
   * one institution — "Texas A&M" spans nine campuses.
   *
   * Distinguishing this from a plain miss matters for reporting: an
   * ambiguous hit is a real school we chose not to name, while a miss is
   * usually a sponsor, a driver or a racetrack. Conflating them inflates
   * "schools we couldn't match" into a number that means nothing. */
  ambiguous: boolean;
}

async function resolveProseNameDetailed(raw: string): Promise<ProseResolution> {
  const index = await ipedsIndex();
  const name = expandProseAbbreviations(raw);
  const miss: ProseResolution = { record: null, ambiguous: false };
  if (!name) return miss;
  const keys = keysFor(name);

  for (const key of keys) {
    const hits = index.byName.get(key);
    if (hits) {
      return hits.length === 1 ? { record: hits[0], ambiguous: false } : { record: null, ambiguous: true };
    }
  }
  for (const key of keys) {
    const hits = index.byAlias.get(key);
    if (hits) {
      return hits.length === 1 ? { record: hits[0], ambiguous: false } : { record: null, ambiguous: true };
    }
  }
  for (const key of keys) {
    // campusMatch already abandons anything it cannot resolve to a single
    // institution or an explicit main campus, so reuse it verbatim — but
    // ask it first whether the prefix hit anything at all, so a multi-
    // campus abandonment is reported as ambiguity rather than a miss.
    const hits = campusMatch(index, key);
    if (hits.length === 1) return { record: hits[0], ambiguous: false };
    if (hits.length > 1) return { record: null, ambiguous: true };
    if (index.nameKeys.some((k) => k.startsWith(`${key} `))) {
      return { record: null, ambiguous: true };
    }
  }
  return miss;
}

export async function resolveProseNameStrict(raw: string): Promise<IpedsRecord | null> {
  return (await resolveProseNameDetailed(raw)).record;
}

/* ------------------------------------------------------------------ *
 * Source 4 — Collegiate Racing Series, Substack RSS
 * ------------------------------------------------------------------ */

/** CRS was once dismissed here as "real cars, not sim". That was wrong: it
 * runs a NASCAR sim-racing championship (100+ drivers), an iRacing MX-5
 * series, and lists iRacing as a member-discount partner.
 *
 * The feed returns full `content:encoded` article bodies, not excerpts, so
 * one request is the whole corpus — no per-post fetching, ever.
 *
 * Unlike every other reader here this one parses PROSE, not a roster. That
 * makes it the least reliable extractor in the module and the most
 * valuable signal in it, because what CRS writes about is schools standing
 * up motorsports programs from nothing. */
const CRS_SUBSTACK_URL = "https://drivecrs.substack.com/feed";

/** 20 items at verification, spanning Aug 2025 – Apr 2026 at ~1–4 posts a
 * month. Substack caps its RSS window, so this is a shape check: far fewer
 * means the feed changed, not that CRS stopped writing. */
const CRS_MIN_POSTS = 5;

/** Where the "N schools" figure is remembered between runs.
 *
 * Deliberately a file next to the cached bodies rather than a table: the
 * jobs schema is being edited elsewhere, and this is feed-reader state, of
 * a piece with the response cache it sits beside. */
export const CRS_COUNTER_FILE = path.join(DATA_DIR, "crs-counter.json");

interface CrsCounterState {
  value: number;
  quote: string;
  sourceUrl: string;
  observedAt: string | null;
  recordedAt: string;
}

export function readCrsCounterState(): CrsCounterState | null {
  try {
    if (!existsSync(CRS_COUNTER_FILE)) return null;
    return JSON.parse(readFileSync(CRS_COUNTER_FILE, "utf8")) as CrsCounterState;
  } catch {
    // A corrupt state file must degrade to "no baseline", never throw —
    // losing change detection for one run beats losing the whole reader.
    return null;
  }
}

interface CrsPost {
  title: string;
  link: string;
  pubDate: string | null;
  /** content:encoded, flattened to text. */
  text: string;
}

function parseRssPosts(xml: string): CrsPost[] {
  const $ = cheerio.load(xml, { xmlMode: true });
  const posts: CrsPost[] = [];
  $("item").each((_, el) => {
    const item = $(el);
    // Full body when present; description is the excerpt fallback.
    const html =
      item.find("content\\:encoded").first().text() || item.find("description").first().text();
    if (!html.trim()) return;
    const $body = cheerio.load(html);
    $body("script,style").remove();
    posts.push({
      title: item.find("title").first().text().trim(),
      link: item.find("link").first().text().trim(),
      pubDate: item.find("pubDate").first().text().trim() || null,
      text: $body.root().text().replace(/\s+/g, " ").trim(),
    });
  });
  return posts;
}

/** Sentences that could plausibly be about institutions at all. Cheap
 * pre-filter: it keeps the candidate extractor away from race reports and
 * sponsor lists, where capitalised phrases are drivers and brands. */
const SCHOOL_CONTEXT =
  /\b(school|schools|universit\w*|college\w*|campus|program\w*|team|teams|student\w*|building)\b/i;

/** A phrase must contain one of these to be taken from open prose. */
const INSTITUTION_WORD =
  /\b(universit(?:y|ies)|college|colleges|institute|polytechnic|academy|seminary)\b/i;

/** Runs of capitalised tokens, optionally joined by of/and/the/at/&. */
const CAPITALISED_RUN = /\b(?:[A-Z][\w&'’.-]*)(?:\s+(?:of|and|the|at|&)?\s*[A-Z][\w&'’.-]*)*/g;

const MAX_CANDIDATE_WORDS = 8;

interface ProseCandidate {
  text: string;
  /** True when the name came from an explicit enumeration ("...for: A, B,
   * C"). Those are high-confidence school mentions even when bare, so a
   * failure to resolve one is worth REPORTING rather than swallowing —
   * that is how "VT" and "Texas A&M" stay visible. */
  enumerated: boolean;
}

function cleanCandidate(raw: string): string {
  return raw.trim().replace(/^[^A-Za-z]+/, "").replace(/[^A-Za-z0-9.&)]+$/, "").trim();
}

/** Pull institution-shaped phrases out of an article body.
 *
 * Two passes, both scoped to sentences with school context:
 *   1. enumerations after a colon — bare names are allowed here, because
 *      the surrounding sentence is what establishes they are schools;
 *   2. open prose — a phrase must carry an institution word AND at least
 *      two tokens, so "College" alone and "Ethan Jacobs" both fall out.
 *
 * Nothing here decides an institution EXISTS. Every candidate still has to
 * survive resolveProseNameStrict, which is the actual gate. */
export function extractProseCandidates(text: string): ProseCandidate[] {
  const out: ProseCandidate[] = [];
  const seen = new Set<string>();
  const add = (raw: string, enumerated: boolean) => {
    const value = cleanCandidate(raw);
    if (!value) return;
    if (value.split(/\s+/).length > MAX_CANDIDATE_WORDS) return;
    const dedupe = `${enumerated}:${value.toLowerCase()}`;
    if (seen.has(dedupe)) return;
    seen.add(dedupe);
    out.push({ text: value, enumerated });
  };

  for (const sentence of text.split(/(?<=[.!?])\s+|\n+/)) {
    if (!SCHOOL_CONTEXT.test(sentence)) continue;

    const colon = sentence.indexOf(":");
    if (colon >= 0) {
      for (const part of sentence.slice(colon + 1).split(/,|\band\b/)) add(part, true);
    }
    for (const match of sentence.matchAll(CAPITALISED_RUN)) {
      const phrase = match[0].trim();
      if (INSTITUTION_WORD.test(phrase) && phrase.split(/\s+/).length >= 2) add(phrase, false);
    }
  }
  return out;
}

/** "61 schools", "61 Teams to be exact as of today".
 *
 * Two digits minimum: single-digit counts are almost always something
 * else ("4 students"), and CRS's figure is in the dozens. */
const CRS_COUNTER_PATTERN = /\b(\d{2,4})\s*\+?\s+(schools|teams|colleges|universities)\b/gi;

/** Sentences framing the number as programs being STOOD UP, which is the
 * claim we care about — as opposed to drivers entered in one race. */
const BUILDING_CONTEXT = /\b(building|build|stages|program|launch\w*|start\w*|to be exact)\b/i;

/** Absurd values mean the pattern caught a year, a distance or a price. */
const CRS_COUNTER_MAX = 5000;

interface CounterHit {
  value: number;
  quote: string;
  post: CrsPost;
  strong: boolean;
}

function findCounterHits(posts: CrsPost[]): CounterHit[] {
  const hits: CounterHit[] = [];
  for (const post of posts) {
    for (const sentence of post.text.split(/(?<=[.!?])\s+/)) {
      for (const match of sentence.matchAll(CRS_COUNTER_PATTERN)) {
        const value = Number(match[1]);
        if (!Number.isFinite(value) || value <= 0 || value > CRS_COUNTER_MAX) continue;
        hits.push({
          value,
          quote: sentence.trim().slice(0, 300),
          post,
          strong: BUILDING_CONTEXT.test(sentence),
        });
      }
    }
  }
  return hits;
}

/** Pick the figure to track, preferring a sentence that frames it as
 * programs being built, then the largest such value. */
function chooseCounter(posts: CrsPost[]): CounterHit | null {
  const hits = findCounterHits(posts);
  if (hits.length === 0) return null;
  const strong = hits.filter((h) => h.strong);
  const pool = strong.length > 0 ? strong : hits;
  return pool.sort((a, b) => b.value - a.value)[0];
}

export async function readCrsSubstack(): Promise<FeedResult> {
  const source = "crs:substack";
  const fetchedAt = new Date();
  const raw = await fetchFeed("crs-substack", CRS_SUBSTACK_URL, {}, "xml");

  const fail = (message: string): FeedResult => ({
    source,
    health: "broken",
    schools: [],
    rowsSeen: 0,
    contentHash: raw.contentHash,
    fetchedAt,
    fromCache: raw.fromCache,
    message,
  });

  if (!raw.body) return fail(`CRS Substack unreachable and no cached copy: ${raw.error}`);

  let posts: CrsPost[];
  try {
    posts = parseRssPosts(raw.body);
  } catch (err) {
    return fail(`CRS Substack: RSS would not parse (${err instanceof Error ? err.message : err})`);
  }
  if (posts.length === 0) {
    return fail(
      `CRS Substack: 0 <item> elements with a body — the feed stopped shipping ` +
        `content:encoded, or it is no longer RSS.`,
    );
  }

  /* -- the counter ------------------------------------------------- */

  const hit = chooseCounter(posts);
  const previousState = readCrsCounterState();
  let counter: FeedCounter | undefined;
  if (hit) {
    const previous = previousState?.value ?? null;
    counter = {
      label: "schools building motorsports programs (CRS self-reported)",
      value: hit.value,
      previous,
      // First sighting is a baseline, not news.
      changed: previous !== null && previous !== hit.value,
      quote: hit.quote,
      sourceUrl: hit.post.link,
      observedAt: hit.post.pubDate,
    };
    if (previous !== hit.value) {
      const state: CrsCounterState = {
        value: hit.value,
        quote: counter.quote,
        sourceUrl: counter.sourceUrl,
        observedAt: counter.observedAt,
        recordedAt: fetchedAt.toISOString(),
      };
      mkdirSync(DATA_DIR, { recursive: true });
      writeFileSync(CRS_COUNTER_FILE, JSON.stringify(state, null, 2), "utf8");
    }
  }

  /* -- the schools ------------------------------------------------- */

  const seen = new Map<string, FeedSchool>();
  let rowsSeen = 0;
  const abandoned = new Set<string>();

  for (const post of posts) {
    for (const candidate of extractProseCandidates(post.text)) {
      const { record: ipeds, ambiguous } = await resolveProseNameDetailed(candidate.text);
      if (!ipeds) {
        // Count ONLY genuine ambiguity — a name that reached the federal
        // directory and matched several institutions. A plain miss is
        // almost always a sponsor, a driver or a racetrack, and counting
        // those would turn this figure into noise.
        if (ambiguous) abandoned.add(candidate.text.toLowerCase());
        continue;
      }
      rowsSeen++;
      // Carry IPEDS's official name forward, not the prose fragment, so
      // the downstream matchToIpeds pass is an exact hit rather than a
      // second, weaker guess at the same string.
      const nameKey = normalizeInstitutionName(ipeds.name);
      if (!nameKey || seen.has(nameKey)) continue;
      seen.set(nameKey, {
        name: ipeds.name,
        nameKey,
        state: ipeds.state,
        source,
        signal: "building_program",
      });
    }
  }

  const schools = [...seen.values()];

  if (schools.length === 0) {
    // 20 well-formed posts that name no institution at all is far more
    // likely to be a broken extractor than a CRS that stopped mentioning
    // schools. Per the module's cardinal rule, treat silence as failure.
    return fail(
      `CRS Substack: parsed ${posts.length} posts but resolved 0 institutions — ` +
        `the prose extractor or the post format changed.`,
    );
  }

  const thinFeed = posts.length < CRS_MIN_POSTS;
  const claimed = counter?.value ?? null;

  // ALWAYS degraded on success, for the same reason NACE is: the number
  // this reader can name is a small fraction of the number CRS says
  // exists, and a dashboard that shows only the extracted count will be
  // read as a total. It is not one.
  const message = raw.fromCache
    ? `CRS Substack served from cache — live fetch failed: ${raw.error}`
    : `CRS Substack is KNOWN-INCOMPLETE: ${schools.length} institutions resolved from ` +
      `${posts.length} post bodies` +
      (claimed !== null
        ? `, against the ${claimed} CRS claims to be working with — ` +
          `the other ${claimed - schools.length} are NEVER NAMED in the feed. ` +
          `${schools.length} is a FLOOR, not a total.`
        : ` (no self-reported total found in this window).`) +
      (abandoned.size > 0
        ? ` A further ${abandoned.size} name(s) matched more than one IPEDS institution ` +
          `and were abandoned rather than assigned to a guessed campus: ` +
          `${[...abandoned].slice(0, 8).join(", ")}.`
        : "") +
      (thinFeed ? ` Only ${posts.length} posts in the feed window — expected ~20.` : "");

  return {
    source,
    health: "degraded",
    schools,
    rowsSeen,
    reportedTotal: claimed ?? undefined,
    counter,
    contentHash: raw.contentHash,
    fetchedAt,
    fromCache: raw.fromCache,
    message,
  };
}

/* ------------------------------------------------------------------ *
 * Source 5 — Collegiate Racing Series, WordPress REST API
 * ------------------------------------------------------------------ */

/** drivecrs.com runs WordPress with the REST API open, and category 7 is
 * "Teams" — one post per member school, title = institution name.
 *
 * Small (8 at verification) but structured and authoritative, which is
 * exactly the opposite trade to the Substack reader. New members show up
 * here as JSON with no prose parsing involved, and `x-wp-total` makes
 * change detection a header read. */
const CRS_WP_CATEGORY = 7;
const CRS_WP_URL =
  `https://drivecrs.com/wp-json/wp/v2/posts?categories=${CRS_WP_CATEGORY}&per_page=100`;

/** 8 member posts at verification. The category is small enough that any
 * shrink is suspicious; a growing roster is the entire point. */
const CRS_WP_MIN_POSTS = 4;

interface WpPost {
  id?: number;
  date?: string;
  title?: { rendered?: string };
}

/** WordPress renders titles HTML-escaped ("Texas A&amp;M"). */
function decodeEntities(html: string): string {
  return cheerio.load(`<span>${html}</span>`)("span").text().replace(/\s+/g, " ").trim();
}

export async function readCrsWordpress(): Promise<FeedResult> {
  const source = "crs:wordpress";
  const fetchedAt = new Date();
  const raw = await fetchFeed("crs-wp", CRS_WP_URL, {}, "json");

  const fail = (message: string): FeedResult => ({
    source,
    health: "broken",
    schools: [],
    rowsSeen: 0,
    contentHash: raw.contentHash,
    fetchedAt,
    fromCache: raw.fromCache,
    message,
  });

  if (!raw.body) return fail(`CRS WordPress API unreachable and no cached copy: ${raw.error}`);

  let payload: unknown;
  try {
    payload = JSON.parse(raw.body);
  } catch {
    return fail(`CRS WordPress: response was not JSON (${raw.body.slice(0, 120)})`);
  }
  if (!Array.isArray(payload)) {
    return fail(
      `CRS WordPress: expected a post array, got ${typeof payload} — ` +
        `the REST API is erroring or the route changed (${raw.body.slice(0, 160)}).`,
    );
  }

  const items = payload as WpPost[];
  // Served-from-cache carries no live headers, so fall back to the array.
  const headerTotal = Number(raw.headers["x-wp-total"]);
  const reportedTotal = Number.isFinite(headerTotal) ? headerTotal : undefined;

  const seen = new Map<string, FeedSchool>();
  let rowsSeen = 0;
  for (const item of items) {
    const name = decodeEntities(item.title?.rendered ?? "");
    if (!name) continue;
    rowsSeen++;
    const nameKey = normalizeInstitutionName(name);
    if (!nameKey || seen.has(nameKey)) continue;
    seen.set(nameKey, { name, nameKey, state: null, source, signal: "competes" });
  }

  const schools = [...seen.values()];
  if (schools.length === 0) {
    return fail(
      `CRS WordPress: ${items.length} post(s) in category ${CRS_WP_CATEGORY} but no usable ` +
        `titles — the "Teams" category was repurposed or the title field moved.`,
    );
  }

  // A page short of what the header claims means we are not seeing the
  // whole category; per_page=100 makes that unlikely, so say so loudly.
  const truncated = reportedTotal !== undefined && reportedTotal > items.length;
  const low = schools.length < CRS_WP_MIN_POSTS;

  return {
    source,
    health: truncated || low || raw.fromCache ? "degraded" : "ok",
    schools,
    rowsSeen,
    reportedTotal,
    contentHash: raw.contentHash,
    fetchedAt,
    fromCache: raw.fromCache,
    message: raw.fromCache
      ? `CRS WordPress served from cache — live fetch failed: ${raw.error}`
      : truncated
        ? `CRS WordPress returned ${items.length} of ${reportedTotal} posts the header reports — ` +
          `pagination is needed and this reader does not do it.`
        : low
          ? `CRS WordPress: ${schools.length} member schools, below the floor of ` +
            `${CRS_WP_MIN_POSTS} — the "Teams" category may have been restructured.`
          : undefined,
  };
}

/* ------------------------------------------------------------------ *
 * Sweep
 * ------------------------------------------------------------------ */

export interface FeedSweep {
  results: FeedResult[];
  /** Union across all sources, deduped by nameKey, IPEDS-matched. */
  schools: MatchedSchool[];
  /** Rolls up the per-source statuses. `broken` if ANY reader broke —
   * a partial sweep must never be presented as a clean one. */
  health: FeedHealth;
  /** Human-readable summary of everything that is not `ok`. */
  problems: string[];
}

/** Run one reader, converting an UNEXPECTED throw into a `broken` result for
 * that source alone.
 *
 * Readers are contracted to grade their own failures, so reaching this catch
 * is itself a defect — which is why the verdict is `broken` and the thrown
 * message is carried verbatim into the health message rather than swallowed.
 * It downgrades a crash to a diagnosable alert; it never hides one.
 *
 * The isolation is the point. A sweep is a union across unowned third-party
 * hosts, and losing every other league's already-collected rows because one
 * of them replied with something a reader did not anticipate is a far worse
 * outcome than that one source reading `broken`. */
async function runReader(source: string, read: () => Promise<FeedResult>): Promise<FeedResult> {
  try {
    return await read();
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return {
      source,
      health: "broken",
      schools: [],
      rowsSeen: 0,
      contentHash: "",
      fetchedAt: new Date(),
      fromCache: false,
      message:
        `${source}: reader threw instead of returning a verdict — ${detail}. ` +
        `That is a bug in the reader, not just an upstream outage; the rest of ` +
        `the sweep continued without this source.`,
    };
  }
}

/** Read every feed. Readers run sequentially so the shared per-domain gate
 * does its job and one league's outage cannot cascade into another's. Each
 * one is isolated: a reader that throws costs us that source, never the sweep. */
export async function readAllFeeds(): Promise<FeedSweep> {
  const results: FeedResult[] = [];
  results.push(await runReader("enascar", readEnascar));
  for (const league of CIL_LEAGUES) {
    results.push(await runReader(`cil:${league.label}`, () => readCilLeague(league)));
  }
  results.push(await runReader("nace", readNace));
  results.push(await runReader("crs:substack", readCrsSubstack));
  results.push(await runReader("crs:wordpress", readCrsWordpress));

  const union = new Map<string, FeedSchool>();
  for (const result of results) {
    for (const school of result.schools) {
      const existing = union.get(school.nameKey);
      // Keep the first sighting, but let a later source fill in a state
      // the racing leagues could not supply — and never let a roster
      // sighting downgrade a `building_program` signal to `competes`.
      // A school can be both; the stronger claim is the one worth acting
      // on, and it is the one only CRS's prose makes.
      if (!existing) union.set(school.nameKey, school);
      else {
        const merged = { ...existing };
        if (!merged.state && school.state) merged.state = school.state;
        if (school.signal === "building_program") merged.signal = "building_program";
        union.set(school.nameKey, merged);
      }
    }
  }

  const problems = results
    .filter((r) => r.health !== "ok")
    .map((r) => `[${r.health}] ${r.source}: ${r.message ?? "(no detail)"}`);

  const health: FeedHealth = results.some((r) => r.health === "broken")
    ? "broken"
    : results.some((r) => r.health === "degraded")
      ? "degraded"
      : "ok";

  return {
    results,
    schools: await matchToIpeds([...union.values()]),
    health,
    problems,
  };
}

/* ------------------------------------------------------------------ *
 * Discovery
 * ------------------------------------------------------------------ */

export interface FeedDiscovery {
  sweep: FeedSweep;
  /** Institutions the registry had already judged — the whole reason the
   * registry exists. On a daily sweep this is nearly all of them. */
  skipped: number;
  /** Newly judged this run. */
  evaluated: number;
  /** New rows written to `schools`. */
  inserted: number;
  /** Already in `schools` under the same ncesId. */
  alreadyKnown: number;
  /** Judged not worth crawling (excluded type, no website, no IPEDS row). */
  rejected: number;
  /** IDs of rows actually written to `schools`. Always EMPTY under
   * `dryRun`, because no row was written and therefore no ID exists. Use
   * `preview.schoolsToInsert` instead when previewing. */
  insertedSchoolIds: string[];
  /** Populated ONLY under `dryRun: true` — the writes that were withheld.
   * `null` on a normal (wet) run, where the writes actually happened. */
  preview: FeedDiscoveryPreview | null;
}

/** Exactly what a `dryRun` pass would have written, in the order it would
 * have written it. Mirrors the options it was called with: `crawlsToEnqueue`
 * is only populated when `enqueueCrawls` is also true, because that is the
 * only case in which a wet run would have enqueued anything. */
export interface FeedDiscoveryPreview {
  /** Rows that would be INSERTed into `schools`. */
  schoolsToInsert: Array<{
    ncesId: string;
    name: string;
    city: string | null;
    state: string | null;
    websiteUrl: string;
  }>;
  /** Rows that would be written to `evaluated_sources`. */
  verdictsToRecord: Array<{
    ncesId: string | null;
    name: string;
    state: string;
    verdict: EvaluationVerdict;
    reason: string;
    /** True when the verdict carries no recheck date — a permanent no. */
    permanent: boolean;
  }>;
  /** `crawl_site` jobs that would be enqueued. Identified by NCES ID
   * because the real dedupe key is `crawl_site:<schools.id>`, and that ID
   * is generated by the INSERT this run deliberately did not perform. */
  crawlsToEnqueue: Array<{ ncesId: string; name: string }>;
}

export interface DiscoverFromFeedsOptions {
  /** Cap on NEW institutions evaluated per run. */
  limit?: number;
  /** Gates the crawl enqueue AND NOTHING ELSE.
   *
   * This does NOT make the function read-only. With `enqueueCrawls: false`
   * (the default) a call still writes `evaluated_sources` verdicts on every
   * branch and still INSERTs new `schools` rows — it merely declines to
   * queue a crawl for them. If you want a call that touches no data, you
   * want `dryRun: true`. */
  enqueueCrawls?: boolean;
  /** Perform ZERO writes: no `schools` inserts, no `evaluated_sources`
   * verdicts, no job enqueues. The full read path still runs (feeds, IPEDS
   * matching, registry lookups, dedupe checks) and every counter is
   * populated as it would have been, with the withheld writes itemised in
   * `preview`. Off by default, so existing callers are unaffected. */
  dryRun?: boolean;
}

/** State of last resort. The registry requires a state, and the racing
 * leagues publish bare team names; anything IPEDS could not place keeps
 * this sentinel so it is still recorded (and therefore not re-evaluated
 * from scratch every single sweep). */
const UNKNOWN_STATE = "XX";

/** One full discovery pass: read the feeds, ask the registry what is
 * actually new, judge those, and insert the keepers.
 *
 * The registry check happens BEFORE any per-institution work, which is the
 * point — a daily sweep re-meets the same ~166 names every run, and the
 * expensive half is the rejects. */
export async function discoverFromFeeds(
  tenantId: string,
  options: DiscoverFromFeedsOptions = {},
): Promise<FeedDiscovery> {
  const limit = options.limit ?? 100;
  const dryRun = options.dryRun ?? false;
  const sweep = await readAllFeeds();

  const preview: FeedDiscoveryPreview = {
    schoolsToInsert: [],
    verdictsToRecord: [],
    crawlsToEnqueue: [],
  };

  const discovery: FeedDiscovery = {
    sweep,
    skipped: 0,
    evaluated: 0,
    inserted: 0,
    alreadyKnown: 0,
    rejected: 0,
    insertedSchoolIds: [],
    preview: dryRun ? preview : null,
  };

  type Identity = { ncesId: string | null; name: string; state: string };

  /** Itemise a withheld write. Never called outside `dryRun`. */
  const notePreviewVerdict = (
    identity: Identity,
    verdict: EvaluationVerdict,
    reason: string,
    recheckAfter: Date | null,
  ): void => {
    preview.verdictsToRecord.push({
      ncesId: identity.ncesId,
      name: identity.name,
      state: identity.state,
      verdict,
      reason,
      permanent: recheckAfter == null,
    });
  };

  /** The choke point for `evaluated_sources` writes. Under `dryRun` the
   * verdict is itemised and the write withheld; otherwise it goes through
   * to the registry exactly as before. */
  const putVerdict = async (identity: Identity, input: VerdictInput): Promise<void> => {
    if (dryRun) {
      notePreviewVerdict(identity, input.verdict, input.reason ?? "", input.recheckAfter ?? null);
      return;
    }
    await recordVerdict(tenantId, identity, input);
  };

  // Best candidates first, exactly as nces.ts orders them: IPEDS-matched
  // and well-ranked before unmatched roster strings.
  const ordered = [...sweep.schools].sort(
    (a, b) => (a.ipeds?.rank ?? 9) - (b.ipeds?.rank ?? 9) || a.name.localeCompare(b.name),
  );

  for (const school of ordered) {
    if (discovery.evaluated >= limit) break;

    const state = school.ipeds?.state ?? school.state ?? UNKNOWN_STATE;
    const identity = {
      ncesId: school.ipeds?.ncesId ?? null,
      name: school.ipeds?.name ?? school.name,
      state,
    };

    if (!(await shouldEvaluate(tenantId, identity))) {
      discovery.skipped++;
      continue;
    }
    discovery.evaluated++;

    // No federal directory row: foreign institution, satellite campus, or
    // a typo on the roster. Nothing to crawl. IPEDS ships a new vintage
    // yearly, so this is a TIMING verdict, not a permanent no.
    if (!school.ipeds) {
      await putVerdict(identity, {
        verdict: "rejected",
        reason: `no IPEDS match for "${school.name}" (${school.source})`,
        sourceEngine: "feed",
        recheckAfter: recheckInMonths(12),
      });
      discovery.rejected++;
      continue;
    }

    if (school.ipeds.excluded) {
      const reason = `excluded institution type (${school.ipeds.name})`;
      if (dryRun) {
        notePreviewVerdict(identity, "rejected", reason, null);
      } else {
        await rejectPermanently(tenantId, identity, reason, "feed");
      }
      discovery.rejected++;
      continue;
    }

    if (!school.ipeds.websiteUrl) {
      await putVerdict(identity, {
        verdict: "unreachable",
        reason: "IPEDS row has no website",
        sourceEngine: "feed",
        recheckAfter: recheckInMonths(12),
      });
      discovery.rejected++;
      continue;
    }

    // Same dedupe key discover-schools.ts uses, so a school found by a
    // league feed and the same school found by a state IPEDS sweep
    // collapse onto one row rather than forking.
    const [existing] = await db
      .select({ id: schools.id })
      .from(schools)
      .where(
        and(eq(schools.tenantId, tenantId), eq(schools.ncesId, school.ipeds.ncesId)),
      );

    await putVerdict(identity, {
      verdict: "qualified",
      reason:
        school.signal === "building_program"
          ? `building a motorsports program (${school.source})`
          : `on ${school.source} roster`,
      sourceEngine: "feed",
      recheckAfter: null,
    });

    if (existing) {
      discovery.alreadyKnown++;
      continue;
    }

    discovery.inserted++;

    if (dryRun) {
      preview.schoolsToInsert.push({
        ncesId: school.ipeds.ncesId,
        name: school.ipeds.name,
        city: school.ipeds.city,
        state: school.ipeds.state,
        websiteUrl: school.ipeds.websiteUrl,
      });
      // Mirror the real gate: a wet run only enqueues when asked to.
      if (options.enqueueCrawls) {
        preview.crawlsToEnqueue.push({
          ncesId: school.ipeds.ncesId,
          name: school.ipeds.name,
        });
      }
      continue;
    }

    const [inserted] = await db
      .insert(schools)
      .values({
        tenantId,
        name: school.ipeds.name,
        type: "college",
        city: school.ipeds.city,
        state: school.ipeds.state,
        websiteUrl: school.ipeds.websiteUrl,
        ncesId: school.ipeds.ncesId,
        source: "feed",
      })
      .returning();
    discovery.insertedSchoolIds.push(inserted.id);

    if (options.enqueueCrawls) {
      await enqueueJob(tenantId, "crawl_site", { schoolId: inserted.id }, {
        dedupeKey: `crawl_site:${inserted.id}`,
      });
    }
  }

  return discovery;
}
