/** Rolls deal/collection activity into a school's active protection window.
 * This is a DB-touching side-effect helper (unlike the pure modules
 * alongside it) — it's the caller's job to invoke this AFTER the primary
 * write (deal stage change, collection recorded) has already succeeded.
 *
 * Never throws — mirrors src/activity/emit.ts's never-throw convention,
 * since this is a side-effect roll-up, not the primary write. */
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db/client";
import { protectedAccounts } from "@/db/schema";
import { protectionExpiresAt } from "./dates";

export async function rollProtectionActivity(
  tenantId: string,
  schoolId: string,
  now: Date = new Date(),
): Promise<void> {
  try {
    const [active] = await db
      .select()
      .from(protectedAccounts)
      .where(
        and(
          eq(protectedAccounts.tenantId, tenantId),
          eq(protectedAccounts.schoolId, schoolId),
          inArray(protectedAccounts.status, ["pending_review", "accepted"]),
        ),
      );

    if (!active) return;

    const expiresAt = protectionExpiresAt(active.registeredAt, now);

    await db
      .update(protectedAccounts)
      .set({
        lastActivityAt: now,
        protectionExpiresAt: expiresAt,
        updatedAt: now,
      })
      .where(eq(protectedAccounts.id, active.id));
  } catch (err) {
    console.error("[roll-protection] failed:", err);
  }
}
