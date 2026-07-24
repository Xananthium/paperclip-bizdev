import { describe, expect, it } from "vitest";
import { validateStageMove, type DealStageCheckInput } from "@/deals/transitions";

function baseDeal(overrides: Partial<DealStageCheckInput> = {}): DealStageCheckInput {
  return {
    stage: "discovery",
    dealValueCents: 0,
    primaryContactId: null,
    lossReason: null,
    ...overrides,
  };
}

describe("validateStageMove — closed_won terminal rule", () => {
  it("rejects ANY move out of closed_won, even a well-populated candidate", () => {
    const deal = baseDeal({
      stage: "closed_won",
      dealValueCents: 500_000,
      primaryContactId: "contact-1",
      lossReason: null,
    });

    for (const toStage of ["qualified", "closed_lost", "target", "closed_won"] as const) {
      const result = validateStageMove(deal, toStage);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.missing.join(" ")).toMatch(/terminal/i);
      }
    }
  });
});

describe("validateStageMove — proposal_pilot / contract_review gate", () => {
  for (const toStage of ["proposal_pilot", "contract_review"] as const) {
    it(`rejects a move to ${toStage} missing dealValueCents`, () => {
      const deal = baseDeal({ dealValueCents: 0, primaryContactId: "contact-1" });
      const result = validateStageMove(deal, toStage);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.missing).toContain("deal value greater than $0");
      }
    });

    it(`rejects a move to ${toStage} missing primaryContactId`, () => {
      const deal = baseDeal({ dealValueCents: 100_000, primaryContactId: null });
      const result = validateStageMove(deal, toStage);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.missing).toContain("a primary contact");
      }
    });

    it(`reports both missing fields at once for ${toStage} when neither is set`, () => {
      const deal = baseDeal({ dealValueCents: 0, primaryContactId: null });
      const result = validateStageMove(deal, toStage);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.missing).toHaveLength(2);
      }
    });

    it(`allows a fully-populated move to ${toStage}`, () => {
      const deal = baseDeal({ dealValueCents: 100_000, primaryContactId: "contact-1" });
      const result = validateStageMove(deal, toStage);
      expect(result).toEqual({ ok: true });
    });
  }
});

describe("validateStageMove — closed_won gate", () => {
  it("rejects a move to closed_won missing dealValueCents", () => {
    const deal = baseDeal({ dealValueCents: 0 });
    const result = validateStageMove(deal, "closed_won");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.missing).toContain("deal value greater than $0");
    }
  });

  it("allows a move to closed_won when dealValueCents is set", () => {
    const deal = baseDeal({ dealValueCents: 250_000 });
    const result = validateStageMove(deal, "closed_won");
    expect(result).toEqual({ ok: true });
  });
});

describe("validateStageMove — closed_lost gate", () => {
  it("rejects a move to closed_lost missing lossReason", () => {
    const deal = baseDeal({ lossReason: null });
    const result = validateStageMove(deal, "closed_lost");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.missing).toContain("a loss reason");
    }
  });

  it("allows a move to closed_lost when lossReason is set", () => {
    const deal = baseDeal({ lossReason: "no_budget" });
    const result = validateStageMove(deal, "closed_lost");
    expect(result).toEqual({ ok: true });
  });
});

describe("validateStageMove — ungated stages", () => {
  it("always allows a move to an ungated stage, regardless of deal state", () => {
    const emptyDeal = baseDeal();
    for (const toStage of ["qualified", "discovery", "stakeholder_map", "program_design", "budget_procurement", "target"] as const) {
      expect(validateStageMove(emptyDeal, toStage)).toEqual({ ok: true });
    }
  });
});
