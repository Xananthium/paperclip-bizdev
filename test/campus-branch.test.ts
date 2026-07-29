/** Main campus vs branch, from the federal OPEID.
 *
 * Every OPEID below is the real value from IPEDS HD2023 for that
 * institution. The Kent State family is the case that motivated this: seven
 * regional campuses were queued for outreach alongside the main campus, and
 * the main campus is named "Kent State University at Kent" — so the obvious
 * name heuristic gets it exactly wrong.
 */
import { describe, expect, it } from "vitest";
import {
  isBranchCampus,
  linkBranchesToParents,
  opeidBranchSuffix,
  opeidFamily,
} from "@/discovery/campus";

/** Real OPEIDs, HD2023. */
const KENT_MAIN = "00305100";
const KENT_REGIONALS = {
  Geauga: "00305101",
  Stark: "00305102",
  Tuscarawas: "00305103",
  Trumbull: "00305104",
  Ashtabula: "00305105",
  "East Liverpool": "00305106",
  Salem: "00305107",
};

describe("opeid parsing", () => {
  it("splits an OPEID into family and branch number", () => {
    expect(opeidFamily(KENT_MAIN)).toBe("003051");
    expect(opeidBranchSuffix(KENT_MAIN)).toBe("00");
    expect(opeidFamily(KENT_REGIONALS.Tuscarawas)).toBe("003051");
    expect(opeidBranchSuffix(KENT_REGIONALS.Tuscarawas)).toBe("03");
  });

  it("returns null for anything that is not an 8-digit OPEID", () => {
    for (const bad of ["", null, undefined, "0030510", "003051000", "abcdefgh", "  "]) {
      expect(opeidFamily(bad)).toBeNull();
      expect(opeidBranchSuffix(bad)).toBeNull();
    }
  });
});

describe("isBranchCampus", () => {
  it("does NOT flag the Kent State main campus, despite its name", () => {
    // "Kent State University at Kent" — the name says "at", the OPEID says main.
    expect(isBranchCampus(KENT_MAIN, 1)).toBe(false);
  });

  it.each(Object.entries(KENT_REGIONALS))("flags Kent State at %s", (_name, opeid) => {
    expect(isBranchCampus(opeid, 1)).toBe(true);
  });

  it.each([
    ["University of Michigan-Dearborn", "00232600"],
    ["University of Michigan-Flint", "00232700"],
    ["Ohio State University-Main Campus", "00309000"],
    ["North Carolina State University at Raleigh", "00297200"],
  ])("does not flag %s — hyphen or 'at' in the name, but its own …00", (_n, opeid) => {
    expect(isBranchCampus(opeid, 1)).toBe(false);
  });

  it("flags a branch that shares its parent's OPEID via OPEFLAG 2", () => {
    // Indiana Institute of Technology's College of Professional Studies
    // carries the parent's number outright, so the suffix rule misses it.
    expect(isBranchCampus("00180500", 2)).toBe(true);
  });

  it("treats an unknown OPEID as a main campus", () => {
    // Unknown must not suppress outreach: a missed duplicate costs less than
    // a silently dropped prospect.
    expect(isBranchCampus(null, null)).toBe(false);
    expect(isBranchCampus("", 1)).toBe(false);
  });
});

describe("linkBranchesToParents", () => {
  const rows = [
    { id: "main", opeid: KENT_MAIN, opeflag: 1 },
    { id: "tusc", opeid: KENT_REGIONALS.Tuscarawas, opeflag: 1 },
    { id: "stark", opeid: KENT_REGIONALS.Stark, opeflag: 1 },
    { id: "elsewhere", opeid: "00232600", opeflag: 1 },
  ];

  it("points each branch at the main campus in its family", () => {
    const linked = linkBranchesToParents(rows);
    const byId = Object.fromEntries(linked.map((l) => [l.row.id, l]));
    expect(byId.main).toMatchObject({ isBranch: false, parentId: null });
    expect(byId.tusc).toMatchObject({ isBranch: true, parentId: "main" });
    expect(byId.stark).toMatchObject({ isBranch: true, parentId: "main" });
    expect(byId.elsewhere).toMatchObject({ isBranch: false, parentId: null });
  });

  it("still marks a branch whose parent is absent, with no parent link", () => {
    const linked = linkBranchesToParents([{ id: "orphan", opeid: KENT_REGIONALS.Salem, opeflag: 1 }]);
    // Inventing a parent would be worse than admitting we do not have one.
    expect(linked[0]).toMatchObject({ isBranch: true, parentId: null });
  });

  it("never links a main campus to another main campus", () => {
    const linked = linkBranchesToParents([
      { id: "a", opeid: "00305100", opeflag: 1 },
      { id: "b", opeid: "00305100", opeflag: 1 },
    ]);
    expect(linked.every((l) => l.parentId === null)).toBe(true);
  });
});
