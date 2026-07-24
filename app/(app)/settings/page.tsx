import { redirect } from "next/navigation";

/** Bare /settings was a 404 — every nav link points at a section, but a
 * hand-typed or bookmarked /settings should land somewhere sensible. */
export default function SettingsIndex() {
  redirect("/settings/branding");
}
