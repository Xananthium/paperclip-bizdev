import { redirect } from "next/navigation";
import { and, asc, eq } from "drizzle-orm";
import { getAuth } from "@/auth/session";
import { db } from "@/db/client";
import { products } from "@/db/schema";
import { formatCents } from "@/lib/format";

export const dynamic = "force-dynamic";

const KIND_LABELS: Record<string, string> = {
  sim_bundle: "Sim bundle",
  computer_bundle: "Computer",
  service: "Service",
  championship: "Championship",
  accessory: "Accessory",
  discount: "Bonus",
};

const KIND_STYLES: Record<string, string> = {
  sim_bundle: "bg-primary/15 text-primary-hi",
  computer_bundle: "bg-teal/20 text-teal",
  service: "bg-amber/15 text-amber",
  championship: "bg-magenta/15 text-magenta",
  accessory: "bg-raised text-ink/70",
  discount: "bg-teal/20 text-teal",
};

export default async function CatalogPage() {
  const auth = await getAuth();
  if (!auth) redirect("/login");

  const rows = await db
    .select()
    .from(products)
    .where(and(eq(products.tenantId, auth.tenant.id), eq(products.active, true)))
    .orderBy(asc(products.sortOrder), asc(products.name));

  return (
    <div className="max-w-5xl">
      <div className="mb-6">
        <h1 className="text-2xl font-semibold">Catalog</h1>
        <p className="text-sm text-muted">
          What we sell. Prices are list — every quote snapshots the price it was written at, so
          re-pricing here never rewrites a deal already quoted.
        </p>
      </div>

      {rows.length === 0 && (
        <p className="rounded-xl border border-edge bg-surface p-8 text-center text-muted/70">
          No products yet. Run <code>pnpm tsx scripts/seed-catalog.ts</code>.
        </p>
      )}

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {rows.map((product) => (
          <div
            key={product.id}
            className="flex flex-col rounded-xl border border-edge bg-surface p-4"
          >
            <div className="mb-2 flex items-start justify-between gap-2">
              <h2 className="font-semibold text-ink">{product.name}</h2>
              <span
                className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] ${
                  KIND_STYLES[product.kind] ?? "bg-raised text-ink/70"
                }`}
              >
                {KIND_LABELS[product.kind] ?? product.kind}
              </span>
            </div>

            <div className="mb-3">
              <span
                className={`text-2xl font-bold ${
                  product.listPriceCents < 0 ? "text-teal" : "text-primary-hi"
                }`}
              >
                {product.listPriceCents === 0 ? "Quote" : formatCents(product.listPriceCents)}
              </span>
              {product.priceNote && (
                <span className="ml-2 text-xs text-amber">{product.priceNote}</span>
              )}
            </div>

            {product.includes.length > 0 && (
              <ul className="mb-3 space-y-1 text-sm text-ink/85">
                {product.includes.map((line) => (
                  <li key={line} className="border-t border-edge/60 pt-1 first:border-t-0 first:pt-0">
                    {line}
                  </li>
                ))}
              </ul>
            )}

            {product.notes && (
              <p className="mt-auto pt-2 text-xs text-muted/80">{product.notes}</p>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
