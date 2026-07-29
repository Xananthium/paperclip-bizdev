/** Greeting-name resolution for draft emails — see the "mangled salutations"
 * fix: a scraped contact "name" is frequently a job title or department
 * ("Office Manager", "Health Professions"), not a person. Greeting those
 * verbatim ("Hi Office,") reads as broken, so the resolver must prefer a
 * false negative (fall back to the neutral "there") over a wrong guess. */
import { describe, expect, it, vi } from "vitest";

vi.mock("@/db/client", () => ({ db: {}, sql: {} }));

import { resolveGreetingName } from "@/pipeline/steps/shared";
// Both now live in the template layer, which has no database import.
import { buildSenderSignoff, nameAgreesWithEmail } from "@/templates/slots";

describe("resolveGreetingName", () => {
  it("falls back to null (neutral greeting) for titles/departments scraped as the name", () => {
    // Real examples that were live in the crm-demo instance.
    expect(resolveGreetingName("Health Professions")).toBeNull();
    expect(resolveGreetingName("Office Manager")).toBeNull();
    expect(resolveGreetingName("President Cody Morelock")).toBeNull();
    expect(resolveGreetingName("Contact Us Via")).toBeNull();
  });

  it("extracts a genuine first name", () => {
    expect(resolveGreetingName("Christopher Abbott")).toBe("Christopher");
    expect(resolveGreetingName("Becky Repka")).toBe("Becky");
    expect(resolveGreetingName("Brad Cunningham (Technology Director)")).toBe("Brad");
  });

  it("rejects other common title/department first tokens", () => {
    for (const name of [
      "Director of Admissions",
      "Admissions Office",
      "Athletic Director",
      "Dean of Students",
      "Front Desk",
      "Info Desk",
      "Faculty Directory",
      "Superintendent Jane Smith",
      "IT Department",
      "STEM Coordinator",
    ]) {
      expect(resolveGreetingName(name)).toBeNull();
    }
  });

  it("rejects ALL-CAPS or oddly-cased first tokens rather than guessing", () => {
    expect(resolveGreetingName("HEALTH PROFESSIONS")).toBeNull();
    expect(resolveGreetingName("mcSMITH Jones")).toBeNull();
  });

  it("returns null for empty or missing names", () => {
    expect(resolveGreetingName(null)).toBeNull();
    expect(resolveGreetingName(undefined)).toBeNull();
    expect(resolveGreetingName("")).toBeNull();
    expect(resolveGreetingName("   ")).toBeNull();
  });

  it("strips trailing punctuation from a real first name", () => {
    expect(resolveGreetingName("Maria, Esports Coach")).toBe("Maria");
  });
});

describe("buildSenderSignoff", () => {
  it("collapses to a single line when the org name already contains the product name", () => {
    // The crm-demo tenant: no connected inbox, so sender name falls back to
    // the tenant name "CRM Demo" and the product is "CRM" — must not read
    // "CRM Demo\nCRM".
    expect(buildSenderSignoff("CRM Demo", "CRM")).toBe("CRM Demo");
  });

  it("collapses when the values are identical", () => {
    expect(buildSenderSignoff("Acme", "Acme")).toBe("Acme");
    expect(buildSenderSignoff("acme", "ACME")).toBe("acme");
  });

  it("keeps both lines for a genuinely distinct human sender + product", () => {
    expect(buildSenderSignoff("Mal", "Paperclip")).toBe("Mal\nPaperclip");
  });

  it("prefers the longer/more-specific value when one contains the other", () => {
    expect(buildSenderSignoff("Paperclip", "Paperclip CRM")).toBe("Paperclip CRM");
  });
});

describe("resolveGreetingName — the real drafts that shipped 'Hi Content,'", () => {
  /** Every one of these was a live draft's contact name. The old rule only
   * checked the FIRST token against the denylist, so a card that swallowed
   * a job title or a location produced a greeting addressed to a noun. */
  it.each([
    ["Content Canvas Baker", "three tokens — a card, not a name"],
    ["Business Manager", "second token is the giveaway"],
    ["Varsity Team", "second token is the giveaway"],
    ["Second Floor", "a location"],
    ["Athletics Department", "a department"],
    ["Head Coach", "a role"],
  ])("falls back to a neutral greeting for %s (%s)", (name) => {
    expect(resolveGreetingName(name)).toBeNull();
  });

  it.each([
    ["Myra Lumpkinmlumpkin", "Myra"],
    ["Paul Dykshoorn", "Paul"],
    ["Rowan Fricker", "Rowan"],
    ["Brad Cunningham (Technology Director)", "Brad"],
    ["Maria, Esports Coach", "Maria"],
  ])("still greets a real person: %s -> %s", (name, expected) => {
    expect(resolveGreetingName(name)).toBe(expected);
  });
});

describe("nameAgreesWithEmail — the name may belong to someone else", () => {
  /** Real draft: "Rowan Fricker" was scraped next to gfric@uis.edu. The
   * surname agrees, the first name does not — greeting "Hi Rowan," would
   * have addressed the wrong person BY NAME, which is worse than "Hi there". */
  it("rejects a first name contradicted by an initial+surname address", () => {
    expect(nameAgreesWithEmail("Rowan", "Fricker", "gfric@uis.edu")).toBe(false);
    expect(resolveGreetingName("Rowan Fricker", "gfric@uis.edu")).toBeNull();
  });

  it("accepts when the initial agrees", () => {
    expect(nameAgreesWithEmail("Myra", "Lumpkin", "mlumpkin@kettering.edu")).toBe(true);
    expect(resolveGreetingName("Myra Lumpkin", "mlumpkin@kettering.edu")).toBe("Myra");
  });

  it("accepts when the first name appears in the address", () => {
    expect(nameAgreesWithEmail("Paul", "Dykshoorn", "paul.dykshoorn@x.edu")).toBe(true);
  });

  it("stays out of the way when the address shape says nothing", () => {
    // Surname-first, surname+initial, and opaque IDs are all inconclusive —
    // this rule rejects a wrong greeting, it does not try to prove a right one.
    expect(nameAgreesWithEmail("Bryan", "Earl", "earlb@umich.edu")).toBe(true);
    expect(nameAgreesWithEmail("Marcie", "Taylor", "mjtaylor@anderson.edu")).toBe(true);
    expect(nameAgreesWithEmail("Tom", "Jones", "tjones232@kent.edu")).toBe(true);
    expect(nameAgreesWithEmail("Any", "Body", "bb4184@wayne.edu")).toBe(true);
  });

  it("is unaffected when there is no email to check against", () => {
    expect(resolveGreetingName("Paul Dykshoorn")).toBe("Paul");
  });
});
