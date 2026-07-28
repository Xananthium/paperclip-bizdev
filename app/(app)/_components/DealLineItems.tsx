"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { formatCents } from "@/lib/format";
import { COMBO_DISCOUNT_CENTS } from "@/deals/line-items";

export interface CatalogProduct {
  id: string;
  sku: string;
  name: string;
  kind: string;
  listPriceCents: number;
  priceNote: string | null;
  includes: string[];
}

export interface QuoteLine {
  id: string;
  sku: string | null;
  name: string;
  kind: string;
  quantity: number;
  unitPriceCents: number;
}

const KIND_LABELS: Record<string, string> = {
  sim_bundle: "Sim bundle",
  computer_bundle: "Computer",
  service: "Service",
  championship: "Championship",
  accessory: "Accessory",
  discount: "Discount",
};

export function DealLineItems({
  dealId,
  items,
  products,
  comboEarned,
}: {
  dealId: string;
  items: QuoteLine[];
  products: CatalogProduct[];
  comboEarned: boolean;
}) {
  const router = useRouter();
  const [productId, setProductId] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selected = products.find((p) => p.id === productId) ?? null;
  const comboProduct = products.find((p) => p.sku === "COMBO_DISCOUNT") ?? null;

  async function post(body: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/crm/deals/${dealId}/line-items`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    setBusy(false);
    if (res.ok) {
      setProductId("");
      setQuantity("1");
      router.refresh();
    } else {
      setError("Couldn't add that line.");
    }
  }

  async function addLine(e: React.FormEvent) {
    e.preventDefault();
    if (!productId) {
      setError("Pick something from the catalog.");
      return;
    }
    const qty = parseInt(quantity, 10);
    if (!Number.isFinite(qty) || qty < 1) {
      setError("Quantity must be at least 1.");
      return;
    }
    await post({ productId, quantity: qty });
  }

  async function removeLine(itemId: string) {
    setBusy(true);
    const res = await fetch(`/api/crm/deals/${dealId}/line-items/${itemId}`, {
      method: "DELETE",
    });
    setBusy(false);
    if (res.ok) router.refresh();
    else setError("Couldn't remove that line.");
  }

  const input = "rounded-md border border-edge px-3 py-2 text-sm";

  return (
    <div className="mb-6 overflow-hidden rounded-xl border border-edge bg-surface">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[620px] text-sm">
          <thead className="bg-raised/40 text-left text-muted">
            <tr>
              <th className="px-4 py-2">Item</th>
              <th className="px-4 py-2">Type</th>
              <th className="px-4 py-2 text-right">Qty</th>
              <th className="px-4 py-2 text-right">Unit</th>
              <th className="px-4 py-2 text-right">Line</th>
              <th className="px-4 py-2" />
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.id} className="border-t border-edge/60 first:border-t-0">
                <td className="px-4 py-2">{item.name}</td>
                <td className="px-4 py-2 text-muted">{KIND_LABELS[item.kind] ?? item.kind}</td>
                <td className="px-4 py-2 text-right">{item.quantity}</td>
                <td className="px-4 py-2 text-right">{formatCents(item.unitPriceCents)}</td>
                <td
                  className={`px-4 py-2 text-right font-semibold ${
                    item.kind === "discount" ? "text-teal" : ""
                  }`}
                >
                  {formatCents(item.quantity * item.unitPriceCents)}
                </td>
                <td className="px-4 py-2 text-right">
                  <button
                    onClick={() => removeLine(item.id)}
                    disabled={busy}
                    className="text-xs text-muted hover:text-danger disabled:opacity-50"
                  >
                    Remove
                  </button>
                </td>
              </tr>
            ))}
            {items.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-muted/70">
                  Nothing quoted yet — add a bundle below.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {comboEarned && comboProduct && (
        <div className="flex flex-wrap items-center gap-3 border-t border-edge/60 bg-teal/10 px-4 py-3 text-sm">
          <span className="text-teal">
            This quote earns the sim + computer bundle bonus ({formatCents(-COMBO_DISCOUNT_CENTS)}).
          </span>
          <button
            onClick={() => post({ productId: comboProduct.id, quantity: 1 })}
            disabled={busy}
            className="rounded-md border border-teal/50 px-3 py-1 text-xs font-semibold text-teal hover:bg-teal/15 disabled:opacity-50"
          >
            Apply $200 off
          </button>
        </div>
      )}

      <form
        onSubmit={addLine}
        className="flex flex-col gap-3 border-t border-edge/60 p-4 md:flex-row md:items-end"
      >
        <label className="flex flex-1 flex-col gap-1 text-xs text-muted">
          Catalog
          <select
            className={`${input} w-full`}
            value={productId}
            onChange={(e) => setProductId(e.target.value)}
          >
            <option value="">Select a bundle or service…</option>
            {products
              .filter((p) => p.kind !== "discount")
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} — {p.listPriceCents === 0 ? "quote" : formatCents(p.listPriceCents)}
                </option>
              ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted">
          Qty
          <input
            className={`${input} w-full md:w-20`}
            type="number"
            min="1"
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
          />
        </label>
        <button
          type="submit"
          disabled={busy}
          className="rounded-md bg-primary px-5 py-2 text-sm font-semibold text-white hover:bg-primary-hi disabled:opacity-50"
        >
          {busy ? "Adding…" : "Add to quote"}
        </button>
      </form>

      {selected && (
        <div className="border-t border-edge/60 px-4 pb-4 text-xs text-muted">
          <span className="text-ink/70">Includes:</span> {selected.includes.join(" · ")}
          {selected.priceNote && <span className="ml-2 text-amber">{selected.priceNote}</span>}
        </div>
      )}
      {error && <div className="px-4 pb-4 text-sm text-danger">{error}</div>}
    </div>
  );
}
