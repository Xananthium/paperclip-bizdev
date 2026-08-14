/** Shared chrome for the Insights area: sub-nav tabs, freshness stamp, and
 * the Definitions side panel (metric descriptions in place — never buried
 * in help docs). */
import Link from "next/link";

const TABS = [
  { href: "/insights", label: "Overview" },
  { href: "/insights/outreach", label: "Outreach" },
  { href: "/insights/research", label: "Research & evidence" },
  { href: "/insights/pipeline", label: "Funnel & pipeline" },
  { href: "/insights/deliverability", label: "Deliverability" },
  { href: "/insights/dashboards", label: "Dashboards" },
  { href: "/insights/reports", label: "Reports" },
  { href: "/insights/explore", label: "Explore" },
  { href: "/insights/scheduled", label: "Scheduled" },
  { href: "/insights/metrics", label: "Metrics" },
  { href: "/insights/health", label: "Data health" },
];

export function InsightsNav({ active }: { active: string }) {
  return (
    <nav className="mb-6 flex flex-wrap gap-1 border-b border-edge pb-2" aria-label="Insights sections">
      {TABS.map((t) => (
        <Link
          key={t.href}
          href={t.href}
          aria-current={active === t.href ? "page" : undefined}
          className={
            active === t.href
              ? "rounded-md bg-raised px-3 py-1.5 text-sm font-medium text-ink"
              : "rounded-md px-3 py-1.5 text-sm text-muted hover:bg-raised/60"
          }
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}

export function AsOf({ timezone }: { timezone?: string }) {
  const now = new Date();
  const label = now.toLocaleString("en-US", {
    timeZone: timezone,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  return (
    <span className="text-xs text-muted/70">
      as of {label}
      {timezone ? ` (${timezone})` : ""}
    </span>
  );
}

export function Widget({
  question,
  children,
  drillHref,
  drillLabel,
  className,
}: {
  /** Every widget has a NAMED question — decision before decoration. */
  question: string;
  children: React.ReactNode;
  drillHref?: string;
  drillLabel?: string;
  className?: string;
}) {
  return (
    <section className={`rounded-xl border border-edge bg-surface p-4 ${className ?? ""}`}>
      <div className="mb-3 flex items-baseline justify-between gap-2">
        <h2 className="text-sm font-medium text-ink">{question}</h2>
        {drillHref && (
          <Link href={drillHref} className="shrink-0 text-xs text-muted underline hover:text-ink">
            {drillLabel ?? "See records"}
          </Link>
        )}
      </div>
      {children}
    </section>
  );
}

export function WidgetError({ error }: { error: string }) {
  return <p className="py-4 text-center text-sm text-warning">{error}</p>;
}

export function Definitions({
  items,
}: {
  items: { key: string; label: string; description: string }[];
}) {
  if (!items.length) return null;
  return (
    <details className="mt-8 rounded-xl border border-edge bg-surface p-4 text-sm">
      <summary className="cursor-pointer font-medium">Definitions — what these numbers mean</summary>
      <dl className="mt-3 flex flex-col gap-3">
        {items.map((d) => (
          <div key={d.key}>
            <dt className="font-medium text-ink">{d.label}</dt>
            <dd className="text-muted">{d.description}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}
