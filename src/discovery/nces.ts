/** Autonomous school discovery from the federal IPEDS directory (NCES).
 *
 * The Urban Institute API mirrors the directory but ships EMPTY website
 * columns in every vintage (verified 2016-2022), so we use the official
 * IPEDS HD file instead: public data, one small zip, includes WEBADDR for
 * every US institution. Downloaded once and cached under .data/nces/.
 *
 * High-school discovery via the CCD directory file is a follow-up (its
 * download URLs change per release year); HS lists arrive via CSV import
 * meanwhile. */
import { createWriteStream, existsSync, mkdirSync, readFileSync } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";

const execFileAsync = promisify(execFile);

const DATA_DIR = path.join(process.cwd(), ".data/nces");
const HD_YEAR = 2023;
const HD_ZIP_URL = `https://nces.ed.gov/ipeds/datacenter/data/HD${HD_YEAR}.zip`;
const HD_CSV = path.join(DATA_DIR, `hd${HD_YEAR}.csv`);

export interface DiscoveredSchool {
  name: string;
  city: string | null;
  state: string;
  websiteUrl: string;
  ncesId: string;
}

/** One IPEDS institution, unfiltered. `websiteUrl` may be null and
 * `excluded` may be true — discoverColleges() drops those, but the feed
 * engine needs to SEE them: a league roster naming a cosmetology school
 * should be matched and rejected on the spot, not silently dropped and
 * re-researched from scratch on the next sweep. */
export interface IpedsRecord {
  name: string;
  /** IPEDS ships an IALIAS column of pipe-separated alternate names
   * ("Virginia Tech", "Georgia Tech", "Purdue Fort Wayne"). League rosters
   * publish exactly these colloquial names, so aliases are what make the
   * feed→IPEDS match work at all. */
  aliases: string[];
  city: string | null;
  state: string;
  websiteUrl: string | null;
  ncesId: string;
  /** Institution type we never sell to, or not a degree-granting 2yr/4yr. */
  excluded: boolean;
  /** 0 = public 4yr, 1 = private nonprofit 4yr, 2 = public 2yr, 3 = other. */
  rank: number;
  /** Office of Postsecondary Education ID. The last two digits are the
   * BRANCH NUMBER: `00` is the main campus, `01`+ are branches reporting
   * under it. This is the only reliable main-vs-branch signal in the file —
   * institution names are not, since "at"/hyphen conventions differ per
   * system ("Kent State University at Kent" is a main campus; "University of
   * Michigan-Dearborn" is independent). */
  opeid: string | null;
  /** OPEFLAG 2 = reported under a parent's OPEID. Catches the handful of
   * branches that share their parent's OPEID outright rather than taking a
   * suffix. */
  opeflag: number | null;
}

function splitCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"';
        i++;
      } else if (ch === '"') inQuotes = false;
      else current += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ",") {
      cells.push(current);
      current = "";
    } else current += ch;
  }
  cells.push(current);
  return cells.map((c) => c.trim());
}

async function ensureHdFile(): Promise<void> {
  if (existsSync(HD_CSV)) return;
  mkdirSync(DATA_DIR, { recursive: true });
  const zipPath = path.join(DATA_DIR, `HD${HD_YEAR}.zip`);

  const res = await fetch(HD_ZIP_URL, {
    headers: { "User-Agent": "PaperclipBot/0.1 (bizdev research; data import)" },
    signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok) throw new Error(`IPEDS download failed: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  await new Promise<void>((resolve, reject) => {
    const out = createWriteStream(zipPath);
    out.on("error", reject);
    out.on("finish", () => resolve());
    out.end(buf);
  });
  await execFileAsync("unzip", ["-o", "-LL", zipPath, "-d", DATA_DIR]);
  if (!existsSync(HD_CSV)) {
    throw new Error(`IPEDS zip extracted but ${HD_CSV} not found`);
  }
}

function normalizeUrl(raw: string): string | null {
  if (!raw) return null;
  const cleaned = raw.replace(/^https?:\/\//i, "").replace(/\/$/, "");
  if (!cleaned || cleaned.length < 4 || !cleaned.includes(".")) return null;
  try {
    return new URL(`https://${cleaned}`).toString();
  } catch {
    return null;
  }
}

/** Institutions that will never buy sim-racing rigs — filtered BEFORE any
 * crawl time is spent. (First TX run wasted crawls on seminaries, district
 * admin offices, and nursing schools.) */
const EXCLUDE_NAME =
  /seminar|theolog|divinity|bible|rabbinical|yeshiva|beauty|cosmetolog|barber|nail|esthetic|massage|mortuary|funeral|chiroprac|acupunctur|nursing|health profession|health science|medical branch|school of medicine|central office|district office|system office|career institute|welding/i;

/** Every US institution in the IPEDS directory, unfiltered and every state.
 * Parsed once per process — the HD file is ~6k rows and both callers want
 * it whole. discoverColleges() filters this down; the feed engine uses it
 * as the name→UNITID lookup that turns a bare roster string into a real
 * institution with a state and a website. */
let ipedsCache: IpedsRecord[] | null = null;

export async function loadIpedsRows(): Promise<IpedsRecord[]> {
  if (ipedsCache) return ipedsCache;
  await ensureHdFile();
  // IPEDS HD is latin1-encoded; a few institution names have accents.
  // Strip the UTF-8 BOM that precedes the first header column.
  const text = readFileSync(HD_CSV, "latin1").replace(/^﻿|^\xEF\xBB\xBF/, "");
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  const headers = splitCsvLine(lines[0]).map((h) => h.toLowerCase());
  const col = (name: string) => headers.indexOf(name);
  const iName = col("instnm");
  const iAlias = col("ialias");
  const iCity = col("city");
  const iState = col("stabbr");
  const iWeb = col("webaddr");
  const iId = col("unitid");
  const iLevel = col("iclevel");
  const iSector = col("sector");
  const iDeg = col("deggrant");
  const iOpeid = col("opeid");
  const iOpeflag = col("opeflag");
  if ([iName, iCity, iState, iWeb, iId].some((i) => i < 0)) {
    throw new Error("IPEDS HD columns not found — file format changed?");
  }

  const out: IpedsRecord[] = [];
  for (const line of lines.slice(1)) {
    const cells = splitCsvLine(line);
    const name = cells[iName];
    if (!name) continue;

    const level = iLevel >= 0 ? Number(cells[iLevel]) : 1;
    // 1 = 4-year, 2 = 2-year; 3 = <2-year trade programs — out.
    const badLevel = level !== 1 && level !== 2;
    const nonDegree = iDeg >= 0 && cells[iDeg] === "0";

    // Rank: public 4yr (sector 1) → private nonprofit 4yr (2) → public 2yr
    // (4) → everything else. Esports programs concentrate at the top.
    const sector = iSector >= 0 ? Number(cells[iSector]) : 9;

    out.push({
      name,
      aliases:
        iAlias >= 0
          ? (cells[iAlias] ?? "")
              .split("|")
              .map((a) => a.trim())
              .filter(Boolean)
          : [],
      city: cells[iCity] || null,
      state: (cells[iState] ?? "").toUpperCase(),
      websiteUrl: normalizeUrl(cells[iWeb] ?? ""),
      ncesId: cells[iId],
      excluded: EXCLUDE_NAME.test(name) || badLevel || nonDegree,
      rank: sector === 1 ? 0 : sector === 2 ? 1 : sector === 4 ? 2 : 3,
      opeid: iOpeid >= 0 ? (cells[iOpeid] ?? "").trim() || null : null,
      opeflag: iOpeflag >= 0 && cells[iOpeflag] !== "" ? Number(cells[iOpeflag]) : null,
    });
  }
  ipedsCache = out;
  return out;
}

/** Colleges in a state worth researching, best candidates first.
 * Filters: has website; degree-granting 2yr/4yr (ICLEVEL 1|2); not an
 * excluded institution type. Orders publics + 4-years first — that's where
 * esports programs live. */
export async function discoverColleges(state: string): Promise<DiscoveredSchool[]> {
  const wanted = state.toUpperCase();
  const rows = (await loadIpedsRows())
    .filter((r) => r.state === wanted && !r.excluded && r.websiteUrl !== null)
    .sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name));

  return rows.map((r) => ({
    name: r.name,
    city: r.city,
    state: r.state,
    websiteUrl: r.websiteUrl as string,
    ncesId: r.ncesId,
  }));
}
