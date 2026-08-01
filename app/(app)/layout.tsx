import Link from "next/link";
import { redirect } from "next/navigation";
import { getAuth } from "@/auth/session";
import { DEFAULT_PRODUCT_NAME } from "@/branding";
import { buyerIntentEnabled } from "@/entitlements";
import { CommandBar } from "./_components/CommandBar";
import { SidebarDrawer } from "./_components/SidebarDrawer";

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const auth = await getAuth();
  if (!auth) redirect("/login");

  const productName = auth.tenant.branding.productName ?? DEFAULT_PRODUCT_NAME;

  // White-label: tenant theme tokens override the Apex Dark defaults.
  const themeOverrides = auth.tenant.branding.theme ?? {};
  const themeCss = Object.entries(themeOverrides)
    .filter(([k, v]) => /^[a-z-]+$/.test(k) && /^[#a-zA-Z0-9(),.% -]+$/.test(v))
    .map(([k, v]) => `--${k}: ${v};`)
    .join(" ");

  const nav = [
    { href: "/dashboard", label: "Dashboard" },
    { href: "/activity", label: "Activity" },
    { href: "/leads", label: "Leads" },
    { href: "/deals", label: "Deals" },
    { href: "/catalog", label: "Catalog" },
    { href: "/events", label: "Race events" },
    { href: "/commission", label: "Commission" },
    // Approvals is a tab of Outreach, not a second top-level section — one
    // route, one place to find it. The /approvals route and every existing
    // link to it (dashboard tile included) still work.
    { href: "/outreach", label: "Outreach" },
    { href: "/gaps", label: "Needs research" },
    { href: "/registrations", label: "Accounts" },
    // Paid add-on: the section only exists for an entitled tenant. Sits next
    // to Accounts because it answers a question about accounts, not about
    // the outreach queue.
    ...(buyerIntentEnabled(auth.tenant.settings)
      ? [{ href: "/intent", label: "Buyer intent" }]
      : []),
    // The calibration loop: which evidence/sources/tiers actually convert.
    { href: "/insights", label: "Insights" },
    { href: "/settings/branding", label: "Settings" },
  ];

  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      {themeCss && <style>{`:root { ${themeCss} }`}</style>}
      <SidebarDrawer
        nav={nav}
        productName={productName}
        tenantName={auth.tenant.name}
        userEmail={auth.user.email}
      />
      <aside className="hidden w-56 flex-col border-r border-edge bg-surface p-4 md:flex">
        <div className="mb-8">
          <span className="flex items-center gap-2 text-lg font-bold text-primary-hi">
            <span
              aria-hidden="true"
              className="glow-primary flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-primary text-xs font-bold text-white"
            >
              {productName.charAt(0).toUpperCase()}
            </span>
            {productName}
          </span>
          <div className="text-xs text-muted">{auth.tenant.name}</div>
        </div>
        <nav className="flex flex-col gap-1">
          {nav.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="rounded-md px-3 py-2 text-sm text-ink/85 hover:bg-raised"
            >
              {item.label}
            </Link>
          ))}
        </nav>
        <div className="mt-auto pt-8 text-xs text-muted/70">
          {auth.user.email}
          <form action="/api/auth/logout" method="post">
            <button className="mt-1 text-muted underline" type="submit">
              Sign out
            </button>
          </form>
        </div>
      </aside>
      <main className="flex-1 p-4 pb-20 md:p-8 md:pb-8">{children}</main>
      <CommandBar />
    </div>
  );
}
