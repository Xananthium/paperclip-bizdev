import Link from "next/link";
import { redirect } from "next/navigation";
import { getAuth } from "@/auth/session";
import { CommandBar } from "./_components/CommandBar";

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const auth = await getAuth();
  if (!auth) redirect("/login");

  const productName = auth.tenant.branding.productName ?? "Paperclip";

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
    { href: "/approvals", label: "Approvals" },
    { href: "/settings/branding", label: "Settings" },
  ];

  return (
    <div className="flex min-h-screen">
      {themeCss && <style>{`:root { ${themeCss} }`}</style>}
      <aside className="flex w-56 flex-col border-r border-edge bg-surface p-4">
        <div className="mb-8">
          <span className="text-lg font-bold text-primary-hi">📎 {productName}</span>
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
      <main className="flex-1 p-8">{children}</main>
      <CommandBar />
    </div>
  );
}
