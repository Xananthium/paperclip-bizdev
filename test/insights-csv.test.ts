/** CSV serialization: RFC 4180 quoting + spreadsheet formula-injection
 * guard, and honest formatting (null → empty cell, never 0%). */
import { describe, expect, it } from "vitest";
import { envelopeToCsv } from "../src/insights/csv";
import type { RunEnvelope } from "../src/insights/types";

function envelope(rows: RunEnvelope["rows"]): RunEnvelope {
  return {
    schema_version: 1,
    as_of: "2026-08-14T12:00:00.000Z",
    timezone: "America/New_York",
    range: { start: "2026-07-01", end: "2026-07-31" },
    comparison_range: null,
    source: "live",
    metric_versions: { unique_reply_rate: 1 },
    columns: [
      { key: "state", kind: "dimension", label: "State" },
      { key: "unique_reply_rate", kind: "measure", label: "Reply rate (people)", format: "percent" },
      { key: "won_value", kind: "measure", label: "Won value", format: "currency_cents" },
    ],
    rows,
    row_count: rows.length,
    truncated: false,
    warnings: [],
  };
}

describe("envelopeToCsv", () => {
  it("renders headers, percent and currency formats", () => {
    const csv = envelopeToCsv(
      envelope([
        {
          dims: { state: "PA" },
          measures: {
            unique_reply_rate: { value: 0.1234, numerator: 12, denominator: 97 },
            won_value: { value: 1250050 },
          },
        },
      ]),
    );
    const [header, row] = csv.trim().split("\r\n");
    expect(header).toBe("State,Reply rate (people),Won value");
    expect(row).toBe("PA,12.34%,12500.50");
  });

  it("renders null values as empty cells, never 0%", () => {
    const csv = envelopeToCsv(
      envelope([
        {
          dims: { state: "IL" },
          measures: {
            unique_reply_rate: { value: null, numerator: 0, denominator: 0 },
            won_value: { value: null },
          },
        },
      ]),
    );
    expect(csv.trim().split("\r\n")[1]).toBe("IL,,");
  });

  it("guards formula injection and quotes per RFC 4180", () => {
    const csv = envelopeToCsv(
      envelope([
        {
          dims: { state: '=HYPERLINK("http://evil")' },
          measures: {
            unique_reply_rate: { value: 1 },
            won_value: { value: 0 },
          },
        },
        {
          dims: { state: 'has "quotes", commas' },
          measures: {
            unique_reply_rate: { value: 0.5 },
            won_value: { value: 100 },
          },
        },
      ]),
    );
    const lines = csv.trim().split("\r\n");
    expect(lines[1].startsWith(`"'=HYPERLINK`)).toBe(true);
    expect(lines[2]).toContain('"has ""quotes"", commas"');
  });
});
