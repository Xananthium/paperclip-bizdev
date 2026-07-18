import type { EmailProvider, EmailProviderType } from "./types";
import { smtpProvider } from "./smtp";
import { gmailOauthProvider } from "./gmail-oauth";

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
