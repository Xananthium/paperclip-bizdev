import Link from "next/link";

/** Outreach is one job — write it, approve it, watch what comes back — so
 * its parts live together rather than being scattered between a top-level
 * page and two Settings tabs. Approvals is listed here too even though it
 * keeps its own sidebar entry: it is the middle step of this flow, and a
 * person working the queue should be able to reach the templates that
 * produced it without going hunting in Settings. */
const TABS = [
  { href: "/outreach", label: "Messages" },
  { href: "/outreach/compose", label: "New email" },
  { href: "/outreach/batch", label: "Batch" },
  { href: "/approvals", label: "Approvals" },
  { href: "/outreach/templates", label: "Templates" },
  { href: "/outreach/settings", label: "Settings" },
];

export function OutreachNav({ active }: { active: string }) {
  return (
    <div className="mb-6 flex gap-4 overflow-x-auto text-sm">
      {TABS.map((tab) =>
        tab.href === active ? (
          <span key={tab.href} className="whitespace-nowrap font-medium text-primary-hi">
            {tab.label}
          </span>
        ) : (
          <Link
            key={tab.href}
            href={tab.href}
            className="whitespace-nowrap text-muted hover:underline"
          >
            {tab.label}
          </Link>
        ),
      )}
    </div>
  );
}
