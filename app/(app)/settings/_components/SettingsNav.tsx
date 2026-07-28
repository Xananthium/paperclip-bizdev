import Link from "next/link";

/** Outreach (templates + the drafting threshold) moved to its own
 * top-level section — it is a job people do, not a setting they visit once. */
const TABS = [
  { href: "/settings/branding", label: "Branding" },
  { href: "/settings/discovery", label: "Discovery" },
  { href: "/settings/email", label: "Email connections" },
  // "Integrations" tab hidden for the customer demo (links to the internal
  // agent-system integration surface, which the demo tenant can't use).
  // Restore by re-adding: { href: "/settings/integrations", label: "Integrations" },
  { href: "/settings/ai", label: "AI" },
  { href: "/settings/commission", label: "Commission" },
];

export function SettingsNav({ active }: { active: string }) {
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
