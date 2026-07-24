import { NextResponse } from "next/server";
import { and, asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db/client";
import { protectedAccounts, schools, users, type ProtectedAccountStatus } from "@/db/schema";
import { withAuth } from "@/auth/api";
import { emitActivity } from "@/activity/emit";
import { reviewDueAt, protectionExpiresAt } from "@/deals/dates";

const PROTECTED_ACCOUNT_STATUS_VALUES = [
  "pending_review",
  "accepted",
  "rejected",
  "expired",
] as const satisfies readonly ProtectedAccountStatus[];

const ACTIVE_STATUSES = ["pending_review", "accepted"] as const satisfies readonly ProtectedAccountStatus[];

const createRegistrationSchema = z.object({
  schoolId: z.string().uuid(),
});

/** Safely pulls a Postgres error `code` (e.g. "23505" for unique_violation)
 * out of a caught `unknown`. Checks the top-level `.code` first — the shape
 * a raw `postgres` driver error has — then falls back to `.cause.code`,
 * which is where drizzle-orm@0.45.2's postgres-js adapter nests the real
 * Postgres error when it wraps an insert failure in its own error object.
 * Returns null if neither shape matches. */
function extractPgErrorCode(err: unknown): string | null {
  if (err && typeof err === "object" && "code" in err && typeof err.code === "string") {
    return err.code;
  }
  if (
    err &&
    typeof err === "object" &&
    "cause" in err &&
    err.cause &&
    typeof err.cause === "object" &&
    "code" in err.cause &&
    typeof err.cause.code === "string"
  ) {
    return err.cause.code;
  }
  return null;
}

/** The single active (pending_review or accepted) row for a (tenant,
 * school) pair, joined to the owning user's name/email — the partial unique
 * index guarantees there is at most one, so this is what backs the 409
 * DUPLICATE_ACTIVE_OPPORTUNITY response whether the conflict was caught by
 * the pre-check below or by the unique-violation backstop on insert. */
async function findActiveRegistration(tenantId: string, schoolId: string) {
  const [existing] = await db
    .select({
      protectedByUserId: protectedAccounts.protectedByUserId,
      protectedByName: users.name,
      protectedByEmail: users.email,
      status: protectedAccounts.status,
      registeredAt: protectedAccounts.registeredAt,
      protectionExpiresAt: protectedAccounts.protectionExpiresAt,
    })
    .from(protectedAccounts)
    .innerJoin(users, eq(protectedAccounts.protectedByUserId, users.id))
    .where(
      and(
        eq(protectedAccounts.tenantId, tenantId),
        eq(protectedAccounts.schoolId, schoolId),
        inArray(protectedAccounts.status, ACTIVE_STATUSES),
      ),
    );
  return existing ?? null;
}

/** List protected-account registrations for the tenant, joined to the
 * school name and the registering user's name/email. Optional `?status=`
 * filter, sorted by review-due date so overdue-first ordering is cheap for
 * callers that don't need the fuller three-section grouping the UI uses. */
export const GET = withAuth(async (req, auth) => {
  const url = new URL(req.url);
  const statusParam = url.searchParams.get("status");

  if (statusParam && !PROTECTED_ACCOUNT_STATUS_VALUES.includes(statusParam as ProtectedAccountStatus)) {
    return NextResponse.json({ error: "invalid_status" }, { status: 400 });
  }

  const conditions = [eq(protectedAccounts.tenantId, auth.tenant.id)];
  if (statusParam) {
    conditions.push(eq(protectedAccounts.status, statusParam as ProtectedAccountStatus));
  }

  const rows = await db
    .select({
      id: protectedAccounts.id,
      schoolId: protectedAccounts.schoolId,
      schoolName: schools.name,
      protectedByUserId: protectedAccounts.protectedByUserId,
      protectedByName: users.name,
      protectedByEmail: users.email,
      status: protectedAccounts.status,
      registeredAt: protectedAccounts.registeredAt,
      reviewDueAt: protectedAccounts.reviewDueAt,
      decidedAt: protectedAccounts.decidedAt,
      decidedByUserId: protectedAccounts.decidedByUserId,
      rejectReason: protectedAccounts.rejectReason,
      protectionExpiresAt: protectedAccounts.protectionExpiresAt,
      createdAt: protectedAccounts.createdAt,
    })
    .from(protectedAccounts)
    .innerJoin(schools, eq(protectedAccounts.schoolId, schools.id))
    .innerJoin(users, eq(protectedAccounts.protectedByUserId, users.id))
    .where(and(...conditions))
    .orderBy(asc(protectedAccounts.reviewDueAt));

  return NextResponse.json({ registrations: rows });
});

/** Register a claim on a school. Race-safe: a pre-check catches the common
 * case with a friendly 409, and the partial unique index
 * (protected_accounts_tenant_school_active_ux) is the backstop for the rare
 * concurrent double-submit — its unique-violation is caught below and
 * turned into the SAME 409 shape rather than a 500. */
export const POST = withAuth(async (req, auth) => {
  const parsed = createRegistrationSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }
  const { schoolId } = parsed.data;

  const [school] = await db
    .select({ id: schools.id })
    .from(schools)
    .where(and(eq(schools.id, schoolId), eq(schools.tenantId, auth.tenant.id)));
  if (!school) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const existingActive = await findActiveRegistration(auth.tenant.id, schoolId);
  if (existingActive) {
    return NextResponse.json(
      { error: "DUPLICATE_ACTIVE_OPPORTUNITY", existing: existingActive },
      { status: 409 },
    );
  }

  const now = new Date();
  try {
    const [registration] = await db
      .insert(protectedAccounts)
      .values({
        tenantId: auth.tenant.id,
        schoolId,
        protectedByUserId: auth.user.id,
        status: "pending_review",
        registeredAt: now,
        reviewDueAt: reviewDueAt(now),
        protectionExpiresAt: protectionExpiresAt(now, null),
      })
      .returning();

    await emitActivity(auth.tenant.id, "account_registered", "Account registered for protection review.", {
      schoolId,
      meta: { registrationId: registration.id },
    });

    return NextResponse.json({ registration });
  } catch (err) {
    // 23505 = unique_violation. This is the partial unique index catching a
    // concurrent registration that slipped past the pre-check above.
    if (extractPgErrorCode(err) === "23505") {
      const existing = await findActiveRegistration(auth.tenant.id, schoolId);
      return NextResponse.json(
        { error: "DUPLICATE_ACTIVE_OPPORTUNITY", existing },
        { status: 409 },
      );
    }
    throw err;
  }
});
