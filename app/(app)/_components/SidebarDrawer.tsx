"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

interface NavItem {
  href: string;
  label: string;
}

/** Mobile-only top bar + off-canvas drawer duplicating the desktop sidebar
 * (app/(app)/layout.tsx's `<aside>`) nav/branding/sign-out content. Rendered
 * alongside — not instead of — the desktop `<aside>`, which stays
 * `hidden md:flex` and pixel-identical to before. This component and
 * everything it renders is `md:hidden` so it never appears at md+. */
export function SidebarDrawer({
  nav,
  productName,
  tenantName,
  userEmail,
}: {
  nav: NavItem[];
  productName: string;
  tenantName: string;
  userEmail: string;
}) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [open]);

  return (
    <>
      <div className="flex items-center justify-between border-b border-edge bg-surface p-4 md:hidden">
        <span className="flex items-center gap-2 text-lg font-bold text-primary-hi">
          <span
            aria-hidden="true"
            className="glow-primary flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-primary text-xs font-bold text-white"
          >
            {productName.charAt(0).toUpperCase()}
          </span>
          {productName}
        </span>
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-expanded={open}
          aria-controls="mobile-nav-drawer"
          aria-label="Open navigation menu"
          className="rounded-md border border-edge p-2 text-ink/85 hover:bg-raised"
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2">
            <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 6h16.5M3.75 12h16.5M3.75 18h16.5" />
          </svg>
        </button>
      </div>

      {open && (
        <div
          className="fixed inset-0 z-40 bg-black/60 md:hidden"
          onClick={() => setOpen(false)}
          aria-hidden="true"
        />
      )}

      <aside
        id="mobile-nav-drawer"
        role="dialog"
        aria-modal="true"
        aria-hidden={!open}
        inert={!open}
        className={`fixed inset-y-0 left-0 z-[45] flex w-64 max-w-[80vw] transform flex-col border-r border-edge bg-surface p-4 shadow-2xl transition-transform duration-300 ease-in-out md:hidden ${
          open ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="mb-8 flex items-start justify-between">
          <div>
            <span className="flex items-center gap-2 text-lg font-bold text-primary-hi">
              <span
                aria-hidden="true"
                className="glow-primary flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-primary text-xs font-bold text-white"
              >
                {productName.charAt(0).toUpperCase()}
              </span>
              {productName}
            </span>
            <div className="text-xs text-muted">{tenantName}</div>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label="Close navigation menu"
            className="rounded-md border border-edge p-1.5 text-ink/85 hover:bg-raised"
          >
            <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
        <nav className="flex flex-col gap-1">
          {nav.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setOpen(false)}
              className="min-h-11 rounded-md px-3 py-3 text-sm text-ink/85 hover:bg-raised"
            >
              {item.label}
            </Link>
          ))}
        </nav>
        <div className="mt-auto pt-8 text-xs text-muted/70">
          {userEmail}
          <form action="/api/auth/logout" method="post">
            <button className="mt-1 text-muted underline" type="submit">
              Sign out
            </button>
          </form>
        </div>
      </aside>
    </>
  );
}
