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

// Descriptions are deliberately terse: the 26M Needle router degrades to []
// when tool descriptions run long (verified empirically). Keep them to one
// crisp sentence.
export const enrichmentToolSpecs: ToolSpec[] = [
  {
    name: "crawl_staff_directory",
    description:
      "Fetch the school staff or faculty directory pages to find contact names, titles and emails.",
    parameters: {
      type: "object",
      properties: {
        path_hint: { type: "string" },
      },
    },
  },
  {
    name: "crawl_athletics_pages",
    description:
      "Fetch the school athletics and activities pages to find coach and program contacts.",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "recrawl_with_sitemap",
    description: "Re-crawl the site starting from its sitemap.",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "mark_exhausted",
    description: "Give up on finding contacts for this school.",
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
