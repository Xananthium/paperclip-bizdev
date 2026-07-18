import type { AIAdapter } from "./types";
import { needleAdapter } from "./needle";
import { noopAdapter } from "./noop";

const adaptersById = new Map<string, AIAdapter>();

export function registerAIAdapter(adapter: AIAdapter): void {
  adaptersById.set(adapter.id, adapter);
}

export function requireAIAdapter(id: string): AIAdapter {
  const adapter = adaptersById.get(id);
  if (!adapter) throw new Error(`Unknown AI adapter: ${id}`);
  return adapter;
}

export function listAIAdapters(): AIAdapter[] {
  return Array.from(adaptersById.values());
}

/** Routing adapter for a tenant — falls back to noop (deterministic-only
 * pipeline) if the configured adapter is unknown. */
export function getRoutingAdapter(routingAdapterId: string | undefined): AIAdapter {
  return adaptersById.get(routingAdapterId ?? "needle") ?? noopAdapter;
}

registerAIAdapter(needleAdapter);
registerAIAdapter(noopAdapter);
