import { getPack } from "@/pipeline/steps/shared";
import { ACCOUNT_TYPES, type AccountType } from "@/db/schema";
import type { PackConfig } from "@/db/schema/packs";

/** Pack-driven UI vocabulary for the account entity. Serializable so server
 * pages can hand it straight to client components as a prop. */
export interface AccountVocab {
  /** Singular, capitalized: "School" | "Client" | "Merchant". */
  noun: string;
  nounLower: string;
  /** Options for the add-account type picker; first entry is the default. */
  typeOptions: { value: AccountType; label: string }[];
  /** True when the pack left the vocabulary alone — the education verticals.
   * Gates education-specific prose (athletics sites, coaches). */
  education: boolean;
}

const EDUCATION_TYPES: AccountVocab["typeOptions"] = [
  { value: "high_school", label: "High school" },
  { value: "college", label: "College" },
];

export function vocabFromConfig(config: PackConfig): AccountVocab {
  const noun = config.accountNoun?.trim() || "School";
  const packTypes = (config.accountTypes ?? [])
    .filter((t): t is { value: AccountType; label: string } =>
      (ACCOUNT_TYPES as string[]).includes(t.value) && typeof t.label === "string",
    );
  return {
    noun,
    nounLower: noun.toLowerCase(),
    typeOptions: packTypes.length > 0 ? packTypes : EDUCATION_TYPES,
    education: !config.accountNoun,
  };
}

export async function getAccountVocab(): Promise<AccountVocab> {
  const pack = await getPack();
  return vocabFromConfig((pack.config ?? {}) as PackConfig);
}

export function accountTypeLabel(vocab: AccountVocab, type: AccountType): string {
  return vocab.typeOptions.find((option) => option.value === type)?.label ?? vocab.typeOptions[0]?.label ?? type;
}
