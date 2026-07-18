import Link from "next/link";
import { redirect } from "next/navigation";
import { getAuth } from "@/auth/session";

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const auth = await getAuth();
  if (!auth) redirect("/login");

  const productName = auth.tenant.branding.productName ?? "Paperclip";

  const nav = [
    { href: "/dashboard", label: "Dashboard" },
    { href: "/leads", label: "Leads" },
    { href: "/approvals", label: "Approvals" },
    { href: "/settings/branding", label: "Settings" },
  ];

  return (
    <div className="flex min-h-screen">
      <aside className="flex w-56 flex-col border-r border-zinc-200 bg-white p-4">
        <div className="mb-8">
          <span className="text-lg font-bold text-indigo-600">📎 {productName}</span>
          <div className="text-xs text-zinc-500">{auth.tenant.name}</div>
        </div>
        <nav className="flex flex-col gap-1">
          {nav.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="rounded-md px-3 py-2 text-sm text-zinc-700 hover:bg-zinc-100"
            >
              {item.label}
            </Link>
          ))}
        </nav>
        <div className="mt-auto pt-8 text-xs text-zinc-400">
          {auth.user.email}
          <form action="/api/auth/logout" method="post">
            <button className="mt-1 text-zinc-500 underline" type="submit">
              Sign out
            </button>
          </form>
        </div>
      </aside>
      <main className="flex-1 p-8">{children}</main>
    </div>
  );
}
