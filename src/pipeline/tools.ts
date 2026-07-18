/** Tool specs offered to the AI router at pipeline decision points.
 * Every tool has a zod schema — a returned call must name an offered tool
 * AND pass argument validation, or the deterministic fallback runs. */
import { z } from "zod";
import type { ToolSpec } from "@/adapters/ai/types";

export const enrichmentToolSchemas = {
  crawl_staff_directory: z.object({
    path_hint: z.string().optional(),
  }),
  crawl_athletics_pages: z.object({}),
  recrawl_with_sitemap: z.object({}),
  mark_exhausted: z.object({}),
} as const;

export type EnrichmentToolName = keyof typeof enrichmentToolSchemas;

export const enrichmentToolSpecs: ToolSpec[] = [
  {
    name: "crawl_staff_directory",
    description:
      "Fetch the school's staff or faculty directory pages to find contact names, titles and emails. Use when no contacts have been found yet and the staff directory has not been crawled.",
    parameters: {
      type: "object",
      properties: {
        path_hint: {
          type: "string",
          description: "Optional URL path likely to hold the directory, e.g. /staff or /directory",
        },
      },
    },
  },
  {
    name: "crawl_athletics_pages",
    description:
      "Fetch the school's athletics and activities pages to find coach and program contacts. Use when the staff directory yielded nothing.",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "recrawl_with_sitemap",
    description:
      "Re-crawl the site starting from its sitemap to reach pages missed by link-following. Use when few pages were crawled.",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "mark_exhausted",
    description:
      "Give up on finding contacts for this school. Use when directory, athletics and sitemap crawls have all been tried.",
    parameters: { type: "object", properties: {} },
  },
];

/** Deterministic fallback priority when the router can't be consulted or
 * returns something invalid: try each enrichment route once, in order. */
export const ENRICHMENT_FALLBACK_ORDER: EnrichmentToolName[] = [
  "crawl_staff_directory",
  "crawl_athletics_pages",
  "recrawl_with_sitemap",
  "mark_exhausted",
];
