import Link from "next/link";

const TABS = [
  { href: "/settings/branding", label: "Branding" },
  { href: "/settings/discovery", label: "Discovery" },
  { href: "/settings/email", label: "Email connections" },
  { href: "/settings/templates", label: "Templates" },
  { href: "/settings/integrations", label: "Integrations" },
  { href: "/settings/ai", label: "AI" },
];

export function SettingsNav({ active }: { active: string }) {
  return (
    <div className="mb-6 flex gap-4 text-sm">
      {TABS.map((tab) =>
        tab.href === active ? (
          <span key={tab.href} className="font-medium text-primary-hi">
            {tab.label}
          </span>
        ) : (
          <Link key={tab.href} href={tab.href} className="text-muted hover:underline">
            {tab.label}
          </Link>
        ),
      )}
    </div>
  );
}
