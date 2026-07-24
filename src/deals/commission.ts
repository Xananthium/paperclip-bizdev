/** Pure commission math. No DB imports, no side effects. */

/** Commission earned, in cents, on a payment of `amountCents` at
 * `rateBps` basis points (10000 bps = 100%). Rounds to the nearest cent. */
export function commissionEarnedCents(amountCents: number, rateBps: number): number {
  return Math.round((amountCents * rateBps) / 10000);
}

export interface CollectionForCommission {
  amountCents: number;
  commissionRateSnapshotBps: number | null;
  commissionPaidCents: number;
}

export interface DealCommissionSummary {
  collectedCents: number;
  earnedCents: number;
  paidCents: number;
  balanceCents: number;
}

/** Rolls up all collections on a deal into a single commission summary.
 *
 * Each collection's `amountCents` is ALREADY net of tax/shipping/passthrough
 * exclusions — those are recorded separately on the collection row purely
 * for reporting/audit purposes and are never read here. Commission is
 * earned on `amountCents` alone; a collection's snapshot rate (locked in
 * when the payment was recorded) is used when present, falling back to the
 * tenant's current default rate otherwise. */
export function dealCommissionSummary(
  collections: CollectionForCommission[],
  fallbackRateBps: number,
): DealCommissionSummary {
  let collectedCents = 0;
  let earnedCents = 0;
  let paidCents = 0;

  for (const collection of collections) {
    collectedCents += collection.amountCents;
    const rateBps = collection.commissionRateSnapshotBps ?? fallbackRateBps;
    earnedCents += commissionEarnedCents(collection.amountCents, rateBps);
    paidCents += collection.commissionPaidCents;
  }

  return {
    collectedCents,
    earnedCents,
    paidCents,
    balanceCents: earnedCents - paidCents,
  };
}
