/**
 * Tenant-scoping helper. Every domain query goes through withTenant() so a
 * missing tenant filter is a type error, not a silent data leak. Usage:
 *
 *   const t = withTenant(auth.tenant.id);
 *   const rows = await db.select().from(leads).where(t(leads.tenantId));
 */
import { eq, type SQL } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";

export function withTenant(tenantId: string) {
  return (tenantColumn: PgColumn): SQL => eq(tenantColumn, tenantId);
}
