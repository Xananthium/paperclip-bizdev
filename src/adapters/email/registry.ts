import type { EmailProvider, EmailProviderType } from "./types";
import { smtpProvider } from "./smtp";
import { gmailOauthProvider } from "./gmail-oauth";
import { microsoftOauthProvider } from "./microsoft-oauth";

const providersByType = new Map<string, EmailProvider>();

export function registerEmailProvider(provider: EmailProvider): void {
  providersByType.set(provider.type, provider);
}

export function requireEmailProvider(type: EmailProviderType | string): EmailProvider {
  const provider = providersByType.get(type);
  if (!provider) throw new Error(`Unknown email provider: ${type}`);
  return provider;
}

export function listEmailProviders(): EmailProvider[] {
  return Array.from(providersByType.values());
}

registerEmailProvider(smtpProvider);
registerEmailProvider(gmailOauthProvider);
// Registered even though the OAuth routes may be unconfigured: a
// microsoft_oauth connection row with no registered provider makes
// requireEmailProvider throw OUTSIDE the try/catch in reply-poller.ts,
// killing the whole poll loop for every tenant.
registerEmailProvider(microsoftOauthProvider);
