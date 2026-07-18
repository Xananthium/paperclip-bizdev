/** Re-export the AES-256-GCM helpers for non-email secrets (integrations
 * configs). Single implementation lives in the email adapter module. */
export { encryptCredentials, decryptCredentials } from "@/adapters/email/crypto";
