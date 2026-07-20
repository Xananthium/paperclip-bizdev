/** (a) RFC 4180 parsing — the eNASCAR sheet's quoted newlines.
 *
 * The sheet is editor-controlled and its header row carries embedded
 * newlines inside quoted fields. Splitting the document on "\n" before
 * parsing yields more "lines" than there are records, which is how the
 * real counts came out wrong (172 lines for 167 rows). These tests pin the
 * parser against a fixture that reproduces all three hazards at once:
 * quoted newlines, doubled ("") escaped quotes, and trailing commas. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

// feeds.ts pulls in the db client transitively. Nothing in this file goes
// near it, but importing the real one would open a connection pool.
vi.mock("@/db/client", () => ({ db: {}, sql: {} }));

import { parseCsv } from "@/discovery/feeds";

const FIXTURE = readFileSync(
  path.join(import.meta.dirname, "fixtures/enascar-sheet.csv"),
  "utf8",
);

/** Header row + 11 data rows. Counted by hand off the fixture, which is
 * the point: this number must not move when the parser changes. */
const TOTAL_ROWS = 12;
const DATA_ROWS = TOTAL_ROWS - 1;

describe("parseCsv", () => {
  it("returns one row per record, not one per newline", () => {
    const rows = parseCsv(FIXTURE);
    expect(rows).toHaveLength(TOTAL_ROWS);
  });

  it("is not fooled by newlines inside quoted fields", () => {
    // The bug this parser exists to prevent, stated as an assertion: naive
    // line-splitting sees MORE records than exist. If these two ever agree,
    // the fixture stopped reproducing the hazard.
    const naive = FIXTURE.split("\n").filter((l) => l.trim() !== "").length;
    expect(naive).toBeGreaterThan(TOTAL_ROWS);
    expect(parseCsv(FIXTURE)).toHaveLength(TOTAL_ROWS);
  });

  it("keeps a quoted newline inside the field it belongs to", () => {
    const rows = parseCsv(FIXTURE);
    // The header's second column is literally "School\nName".
    expect(rows[0][1]).toBe("School\nName");
    // And a data cell carries one too.
    const queenCity = rows.find((r) => r[1].startsWith("Queen City"));
    expect(queenCity?.[1]).toBe("Queen City\nCrown College");
  });

  it("unescapes doubled quotes", () => {
    const rows = parseCsv(FIXTURE);
    expect(rows[0][3]).toBe('Team "Nickname"');
    expect(rows[1][3]).toBe('The "Boilers"');
  });

  it("keeps commas that live inside quoted fields", () => {
    const rows = parseCsv(FIXTURE);
    const uno = rows.find((r) => r[1] === "University of Northwestern Ohio");
    expect(uno?.[3]).toBe("Racers, Inc.");
  });

  it("drops padding rows that are nothing but commas", () => {
    // The fixture ends with ",,,,," — a real artefact of published Sheets.
    // It must not count as a data row.
    const rows = parseCsv(FIXTURE);
    expect(rows.every((r) => r.some((c) => c.trim() !== ""))).toBe(true);
    expect(rows).toHaveLength(TOTAL_ROWS);
  });

  it("preserves the trailing empty field a trailing comma creates", () => {
    const rows = parseCsv(FIXTURE);
    // Every fixture row ends with a comma, so the last cell is empty.
    expect(rows[1][rows[1].length - 1]).toBe("");
  });

  it("strips a UTF-8 BOM", () => {
    expect(parseCsv("﻿a,b\n1,2")[0]).toEqual(["a", "b"]);
  });

  it("counts data rows independently of embedded newlines", () => {
    expect(parseCsv(FIXTURE).slice(1)).toHaveLength(DATA_ROWS);
  });
});
