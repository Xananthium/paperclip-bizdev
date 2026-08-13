"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { describeConnectError } from "@/lib/connect-error";

export function SmtpForm() {
  const router = useRouter();
  const [form, setForm] = useState({
    fromEmail: "",
    fromName: "",
    host: "",
    port: 587,
    secure: false,
    user: "",
    pass: "",
    imapHost: "",
    imapPort: 993,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await fetch("/api/connections", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        provider: "smtp",
        fromEmail: form.fromEmail,
        fromName: form.fromName || undefined,
        host: form.host,
        port: Number(form.port),
        secure: form.secure,
        user: form.user,
        pass: form.pass,
        imap: form.imapHost
          ? { host: form.imapHost, port: Number(form.imapPort), secure: true }
          : undefined,
      }),
    });
    setBusy(false);
    if (res.ok) {
      router.refresh();
    } else {
      const data = await res.json().catch(() => ({}));
      setError(describeConnectError(data));
      router.refresh();
    }
  }

  const input = "mt-1 w-full rounded-md border border-edge px-3 py-2 text-sm";
  const field = "mb-3 block text-sm font-medium";

  return (
    <form onSubmit={submit} className="max-w-md rounded-xl border border-edge bg-surface p-5">
      <h3 className="mb-4 font-medium">Add SMTP connection</h3>
      <label className={field}>
        From email
        <input className={input} type="email" required value={form.fromEmail}
          onChange={(e) => setForm({ ...form, fromEmail: e.target.value })} />
      </label>
      <label className={field}>
        From name
        <input className={input} value={form.fromName}
          onChange={(e) => setForm({ ...form, fromName: e.target.value })} />
      </label>
      <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
        <label className={`${field} col-span-2`}>
          SMTP host
          <input className={input} required value={form.host}
            onChange={(e) => setForm({ ...form, host: e.target.value })}
            placeholder="smtp.mail.yahoo.com" />
        </label>
        <label className={field}>
          Port
          <input className={input} type="number" required value={form.port}
            onChange={(e) => setForm({ ...form, port: Number(e.target.value) })} />
        </label>
      </div>
      <label className="mb-3 flex items-center gap-2 text-sm">
        <input type="checkbox" checked={form.secure}
          onChange={(e) => setForm({ ...form, secure: e.target.checked })} />
        TLS from start (port 465)
      </label>
      <label className={field}>
        Username
        <input className={input} required value={form.user}
          onChange={(e) => setForm({ ...form, user: e.target.value })} />
      </label>
      <label className={field}>
        Password / app password
        <input className={input} type="password" required value={form.pass}
          onChange={(e) => setForm({ ...form, pass: e.target.value })} />
      </label>
      <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
        <label className={`${field} col-span-2`}>
          IMAP host (optional, for reply tracking)
          <input className={input} value={form.imapHost}
            onChange={(e) => setForm({ ...form, imapHost: e.target.value })}
            placeholder="imap.mail.yahoo.com" />
        </label>
        <label className={field}>
          IMAP port
          <input className={input} type="number" value={form.imapPort}
            onChange={(e) => setForm({ ...form, imapPort: Number(e.target.value) })} />
        </label>
      </div>
      {error && <p className="mb-3 text-sm text-danger">{error}</p>}
      <button type="submit" disabled={busy}
        className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
        {busy ? "Testing…" : "Connect"}
      </button>
    </form>
  );
}
