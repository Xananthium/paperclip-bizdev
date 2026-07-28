import { redirect } from "next/navigation";

/** Templates moved under Outreach, where the rest of the emailing lives. */
export default function MovedTemplatesPage() {
  redirect("/outreach/templates");
}
