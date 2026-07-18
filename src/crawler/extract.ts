/** HTML → text + link extraction (cheerio). */
import * as cheerio from "cheerio";

export interface ExtractedPage {
  title: string;
  text: string;
  links: { url: string; label: string }[];
  mailtos: { email: string; context: string }[];
}

const MAX_TEXT_CHARS = 200_000;

export function extractPage(html: string, baseUrl: string): ExtractedPage {
  const $ = cheerio.load(html);
  $("script, style, noscript, svg, iframe").remove();

  const title = $("title").first().text().trim();

  const links: { url: string; label: string }[] = [];
  const mailtos: { email: string; context: string }[] = [];

  $("a[href]").each((_, el) => {
    const href = $(el).attr("href")?.trim();
    if (!href) return;
    const label = $(el).text().replace(/\s+/g, " ").trim();
    if (href.toLowerCase().startsWith("mailto:")) {
      const email = href.slice(7).split("?")[0].trim().toLowerCase();
      if (email.includes("@")) {
        // Context: the surrounding block's text helps name/title matching.
        const context = $(el)
          .closest("li, tr, td, p, div")
          .first()
          .text()
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 300);
        mailtos.push({ email, context });
      }
      return;
    }
    try {
      const abs = new URL(href, baseUrl);
      if (abs.protocol === "http:" || abs.protocol === "https:") {
        abs.hash = "";
        links.push({ url: abs.toString(), label });
      }
    } catch {
      // ignore malformed URLs
    }
  });

  const text = $("body").text().replace(/\s+/g, " ").trim().slice(0, MAX_TEXT_CHARS);

  return { title, text, links, mailtos };
}

/** De-obfuscate common "name [at] domain [dot] tld" patterns in page text. */
export function findObfuscatedEmails(text: string): string[] {
  const out = new Set<string>();
  const re =
    /([a-z0-9._%+-]+)\s*(?:\[at\]|\(at\)|\bat\b|@)\s*([a-z0-9.-]+)\s*(?:\[dot\]|\(dot\)|\bdot\b|\.)\s*(edu|org|com|net|us|k12[.\w]*)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const email = `${m[1]}@${m[2].replace(/\s+/g, "")}.${m[3]}`.toLowerCase();
    if (/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email)) out.add(email);
  }
  return Array.from(out);
}
