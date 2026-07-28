import { redirect } from "next/navigation";

/** Outreach settings moved out of Settings and under Outreach. */
export default function MovedOutreachSettingsPage() {
  redirect("/outreach/settings");
}
