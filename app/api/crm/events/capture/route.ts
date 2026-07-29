import { NextResponse } from "next/server";
import { z } from "zod";
import { withAuth } from "@/auth/api";
import { fetchPage } from "@/crawler/fetch";
import { captureFromHtml, parseEventFromText, type CapturedEvent } from "@/discovery/event-capture";

/** Read an event out of a link or a pasted block, and hand it back UNSAVED.
 *
 * Nothing here writes to the database. The operator gets a filled-in form to
 * check and correct, then submits it through the ordinary POST /api/crm/events
 * — so every event still passes the same validation and the same duplicate
 * rule, whether it was typed or captured.
 *
 * `maxAgeMs: 0` is deliberate on two counts: JC is capturing a page he is
 * looking at right now, and the DOM (needed for sponsor sections) is only
 * available on a fresh fetch — the page cache stores text, not HTML. */
const captureSchema = z
  .object({
    url: z.string().url().max(500).optional(),
    text: z.string().max(20_000).optional(),
  })
  .refine((v) => Boolean(v.url || v.text), "give a url or some text");

export const POST = withAuth(async (req) => {
  const parsed = captureSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }
  const { url, text } = parsed.data;

  if (!url) {
    const captured: CapturedEvent = parseEventFromText(text ?? "");
    return NextResponse.json({ captured });
  }

  const fetched = await fetchPage(url, { maxAgeMs: 0, withHtml: true });
  if (!fetched.html) {
    // Say which wall we hit — "couldn't read it" sends someone to check the
    // wrong thing. A blocked page is still workable by pasting the text.
    const reason =
      fetched.failure === "disallowed"
        ? "That address isn't one we can fetch."
        : fetched.failure === "blocked"
          ? "The site refused our request. Copy the page text and paste it instead."
          : fetched.statusCode >= 400
            ? `The site returned ${fetched.statusCode}. Check the link, or paste the text instead.`
            : "Couldn't load that page. Paste the text instead.";
    return NextResponse.json({ error: "fetch_failed", reason }, { status: 200 });
  }

  const captured = captureFromHtml(fetched.html, url);
  return NextResponse.json({ captured });
});
