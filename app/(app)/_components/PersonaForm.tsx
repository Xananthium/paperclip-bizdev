"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { PersonaProfile } from "@/db/schema/personas";

export interface PersonaCardData {
  id: string;
  key: string;
  name: string;
  roleTitle: string | null;
  laneKey: string | null;
  tier: "primary" | "secondary";
  grouping: string | null;
  goals: string | null;
  challenges: string | null;
  howWeHelp: string | null;
  profile: PersonaProfile | null;
  titleKeywords: string[];
}

const input =
  "w-full rounded-md border border-edge bg-raised/40 px-2 py-1.5 text-sm";
const label = "block text-xs font-medium text-muted";

/** The structured buyer-profile sections, in card display order. `list`
 * fields edit as comma-separated text and render as chips. */
const PROFILE_FIELDS: { key: keyof PersonaProfile; label: string; list: boolean }[] = [
  { key: "ageRange", label: "Age", list: false },
  { key: "education", label: "Education", list: false },
  { key: "industry", label: "Industry", list: false },
  { key: "reportsTo", label: "Reports to", list: false },
  { key: "socialNetworks", label: "Social networks", list: true },
  { key: "preferredChannels", label: "Preferred communication", list: true },
  { key: "measuredBy", label: "Their job is measured by", list: true },
  { key: "responsibilities", label: "Job responsibilities", list: true },
  { key: "goals", label: "Goals / objectives", list: true },
  { key: "challenges", label: "Biggest challenges", list: true },
  { key: "toolsNeeded", label: "Tools they need", list: true },
  { key: "infoSources", label: "They gain information by", list: true },
  { key: "quote", label: "Representative quote", list: false },
  { key: "jobsToBeDone", label: "Jobs to be done", list: true },
  { key: "purchaseTriggers", label: "Purchase triggers", list: true },
  { key: "objections", label: "Likely objections (with responses)", list: true },
  { key: "positioning", label: "Positioning (value proposition)", list: false },
  { key: "messagingHeadline", label: "Headline that resonates", list: false },
  { key: "bestCta", label: "Best call to action", list: false },
  { key: "successExperience", label: "Success experience", list: false },
];

type FormState = Partial<PersonaCardData> & {
  titleKeywordsText?: string;
  profileText?: Partial<Record<keyof PersonaProfile, string>>;
};

function profileTextFrom(profile: PersonaProfile | null | undefined) {
  const out: Partial<Record<keyof PersonaProfile, string>> = {};
  for (const f of PROFILE_FIELDS) {
    const v = profile?.[f.key];
    // List fields edit one-per-line: items regularly contain commas
    // ("Track campaign budgets, timelines, and deliverables").
    out[f.key] = Array.isArray(v) ? v.join("\n") : (v ?? "");
  }
  return out;
}

function profileFrom(form: FormState): PersonaProfile | null {
  const text = form.profileText ?? profileTextFrom(form.profile);
  const profile: Record<string, unknown> = {};
  let any = false;
  for (const f of PROFILE_FIELDS) {
    const raw = (text[f.key] ?? "").trim();
    if (!raw) continue;
    any = true;
    profile[f.key] = f.list
      ? raw.split("\n").map((s) => s.trim()).filter(Boolean).slice(0, 20)
      : raw;
  }
  return any ? (profile as PersonaProfile) : null;
}

function PersonaFields({
  value,
  onChange,
}: {
  value: FormState;
  onChange: (next: FormState) => void;
}) {
  const profileText = value.profileText ?? profileTextFrom(value.profile);
  function setProfile(key: keyof PersonaProfile, v: string) {
    onChange({ ...value, profileText: { ...profileText, [key]: v } });
  }
  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
      <div>
        <span className={label}>Persona name</span>
        <input
          className={input}
          value={value.name ?? ""}
          onChange={(e) => onChange({ ...value, name: e.target.value })}
          placeholder="Megan Mitchell — Marketing Manager"
        />
      </div>
      <div>
        <span className={label}>Representative titles</span>
        <input
          className={input}
          value={value.roleTitle ?? ""}
          onChange={(e) => onChange({ ...value, roleTitle: e.target.value })}
          placeholder="Marketing Manager · Head of Marketing"
        />
      </div>
      <div>
        <span className={label}>Group (section this persona appears under)</span>
        <input
          className={input}
          value={value.grouping ?? ""}
          onChange={(e) => onChange({ ...value, grouping: e.target.value || null })}
          placeholder="B2B buyers"
        />
      </div>
      <div>
        <span className={label}>Tier</span>
        <select
          className={input}
          value={value.tier ?? "primary"}
          onChange={(e) => onChange({ ...value, tier: e.target.value as "primary" | "secondary" })}
        >
          <option value="primary">Primary (economic buyer / champion)</option>
          <option value="secondary">Secondary (influencer / approver)</option>
        </select>
      </div>
      <div className="md:col-span-2">
        <span className={label}>How we help</span>
        <textarea
          className={`${input} min-h-16`}
          value={value.howWeHelp ?? ""}
          onChange={(e) => onChange({ ...value, howWeHelp: e.target.value })}
        />
      </div>
      {PROFILE_FIELDS.map((f) => (
        <div key={f.key} className={f.list ? "md:col-span-2" : undefined}>
          <span className={label}>
            {f.label}
            {f.list ? " (one per line)" : ""}
          </span>
          {f.list ? (
            <textarea
              className={`${input} min-h-16`}
              value={profileText[f.key] ?? ""}
              onChange={(e) => setProfile(f.key, e.target.value)}
            />
          ) : (
            <input
              className={input}
              value={profileText[f.key] ?? ""}
              onChange={(e) => setProfile(f.key, e.target.value)}
            />
          )}
        </div>
      ))}
      <div className="md:col-span-2">
        <span className={label}>Title keywords (comma-separated — auto-matches contacts by job title)</span>
        <input
          className={input}
          value={value.titleKeywordsText ?? (value.titleKeywords ?? []).join(", ")}
          onChange={(e) => onChange({ ...value, titleKeywordsText: e.target.value })}
          placeholder="marketing manager, head of marketing, cmo"
        />
      </div>
    </div>
  );
}

function keywordsFrom(v: { titleKeywordsText?: string; titleKeywords?: string[] }): string[] {
  const text = v.titleKeywordsText;
  const list = text !== undefined ? text.split(",") : (v.titleKeywords ?? []);
  return list.map((k) => k.trim().toLowerCase()).filter((k) => k.length >= 2).slice(0, 20);
}

function payloadFrom(form: FormState, base?: PersonaCardData) {
  return {
    name: form.name?.trim() || base?.name,
    roleTitle: form.roleTitle || null,
    tier: form.tier ?? base?.tier ?? "primary",
    grouping: form.grouping?.trim() || null,
    goals: form.goals ?? base?.goals ?? null,
    challenges: form.challenges ?? base?.challenges ?? null,
    howWeHelp: form.howWeHelp || null,
    profile: profileFrom(form),
    titleKeywords: keywordsFrom(form),
  };
}

export function NewPersonaButton() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<FormState>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create() {
    if (!form.name?.trim()) {
      setError("A persona needs a name.");
      return;
    }
    setBusy(true);
    setError(null);
    const key = form.name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 60);
    const res = await fetch("/api/crm/personas", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key, ...payloadFrom(form) }),
    });
    setBusy(false);
    if (res.ok) {
      setOpen(false);
      setForm({});
      router.refresh();
    } else {
      const data = await res.json().catch(() => ({}));
      setError(data.detail ?? "Couldn't create that persona.");
    }
  }

  return (
    <div className="w-full md:w-auto">
      <button
        onClick={() => setOpen((v) => !v)}
        className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white"
      >
        {open ? "Close" : "New persona"}
      </button>
      {open && (
        <div className="mt-4 w-full rounded-xl border border-edge bg-surface p-4 md:min-w-[560px]">
          <PersonaFields value={form} onChange={setForm} />
          {error && <p className="mt-2 text-xs text-danger">{error}</p>}
          <button
            onClick={create}
            disabled={busy}
            className="mt-3 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            {busy ? "Creating…" : "Create persona"}
          </button>
        </div>
      )}
    </div>
  );
}

export function PersonaCard({
  persona,
  matchedContacts,
  chipClassName,
  canEdit,
}: {
  persona: PersonaCardData;
  matchedContacts: number;
  chipClassName: string;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<FormState>(persona);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/crm/personas/${persona.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payloadFrom(form, persona)),
    });
    setBusy(false);
    if (res.ok) {
      setEditing(false);
      router.refresh();
    } else {
      setError("Couldn't save.");
    }
  }

  async function remove() {
    if (!confirm(`Delete persona "${persona.name}"? Matched contacts go back to unassigned.`)) return;
    setBusy(true);
    const res = await fetch(`/api/crm/personas/${persona.id}`, { method: "DELETE" });
    setBusy(false);
    if (res.ok) router.refresh();
    else setError("Couldn't delete.");
  }

  const initials = persona.name
    .split(/\s+/)
    .map((w) => w[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

  const profile = persona.profile;

  return (
    <div className="rounded-xl border border-edge bg-surface p-5">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className={`flex h-11 w-11 items-center justify-center rounded-full text-sm font-bold ${chipClassName}`}>
            {initials}
          </div>
          <div>
            <div className="font-semibold">{persona.name}</div>
            {persona.roleTitle && <div className="text-xs text-muted">{persona.roleTitle}</div>}
          </div>
        </div>
        <div className="flex items-center gap-2">
          {persona.grouping && (
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${chipClassName}`}>
              {persona.grouping}
            </span>
          )}
          <span className="rounded-full bg-raised px-2 py-0.5 text-[11px] text-muted">
            {persona.tier}
          </span>
        </div>
      </div>

      {!editing ? (
        <>
          <dl className="space-y-2 text-sm">
            {/* Flat prose fields render only when the structured profile
                doesn't already carry that section. */}
            {persona.goals && !profile?.goals?.length && (
              <div>
                <dt className="text-xs font-medium text-muted">Goals</dt>
                <dd className="text-ink/85">{persona.goals}</dd>
              </div>
            )}
            {persona.challenges && !profile?.challenges?.length && (
              <div>
                <dt className="text-xs font-medium text-muted">Challenges</dt>
                <dd className="text-ink/85">{persona.challenges}</dd>
              </div>
            )}
            {persona.howWeHelp && (
              <div>
                <dt className="text-xs font-medium text-muted">How we help</dt>
                <dd className="text-ink/85">{persona.howWeHelp}</dd>
              </div>
            )}
            {profile &&
              PROFILE_FIELDS.map((f) => {
                const v = profile[f.key];
                if (!v || (Array.isArray(v) && v.length === 0)) return null;
                return (
                  <div key={f.key}>
                    <dt className="text-xs font-medium text-muted">{f.label}</dt>
                    <dd className="text-ink/85">{Array.isArray(v) ? v.join(", ") : v}</dd>
                  </div>
                );
              })}
          </dl>
          {persona.titleKeywords.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-1">
              {persona.titleKeywords.map((kw) => (
                <span key={kw} className="rounded-full bg-raised px-2 py-0.5 text-[11px] text-muted">
                  {kw}
                </span>
              ))}
            </div>
          )}
          <div className="mt-3 flex items-center justify-between text-xs">
            <span className="text-muted">
              {matchedContacts} matched contact{matchedContacts === 1 ? "" : "s"}
            </span>
            {canEdit && (
              <span className="flex gap-3">
                <button className="text-primary-hi hover:underline" onClick={() => setEditing(true)}>
                  Edit
                </button>
                <button className="text-muted hover:text-danger" disabled={busy} onClick={remove}>
                  Delete
                </button>
              </span>
            )}
          </div>
        </>
      ) : (
        <>
          <PersonaFields value={form} onChange={setForm} />
          {error && <p className="mt-2 text-xs text-danger">{error}</p>}
          <div className="mt-3 flex gap-2">
            <button
              onClick={save}
              disabled={busy}
              className="rounded-lg bg-primary px-4 py-1.5 text-sm font-semibold text-white disabled:opacity-50"
            >
              {busy ? "Saving…" : "Save"}
            </button>
            <button
              onClick={() => {
                setEditing(false);
                setForm(persona);
              }}
              className="rounded-lg border border-edge px-4 py-1.5 text-sm text-muted"
            >
              Cancel
            </button>
          </div>
        </>
      )}
    </div>
  );
}
