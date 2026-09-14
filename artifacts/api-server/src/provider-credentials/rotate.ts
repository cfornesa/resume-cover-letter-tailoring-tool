import { pool } from "@workspace/db";
import {
  ProviderCredentialService,
  sessionCryptoVersioned,
} from "./service";
import { databaseCredentialRepository } from "./repository";

function requiredSecret(name: string): string {
  const value = process.env[name];
  if (!value || value.length < 32) {
    throw new Error(`${name} must be configured for credential rotation`);
  }
  return value;
}

function configuredVersion(name: string, fallback: number): number {
  const value = Number.parseInt(process.env[name] ?? String(fallback), 10);
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error(`${name} must be a positive integer`);
  }
  return value;
}

async function main(): Promise<void> {
  const currentVersion = configuredVersion(
    "PROVIDER_CREDENTIAL_ENCRYPTION_VERSION",
    2,
  );
  const previousVersion = configuredVersion(
    "PROVIDER_CREDENTIAL_PREVIOUS_VERSION",
    currentVersion - 1,
  );
  const current = sessionCryptoVersioned(
    requiredSecret("SESSION_SECRET"),
    currentVersion,
  );
  const previous = sessionCryptoVersioned(
    requiredSecret("SESSION_SECRET_PREVIOUS"),
    previousVersion,
  );
  const service = new ProviderCredentialService(
    databaseCredentialRepository,
    current,
    { previousCrypto: previous },
  );
  const report = await service.rotateEncryption();

  // Deliberately report counts only. Never print a row, ciphertext, or key.
  console.log(
    `Provider credential rotation complete: scanned=${report.scanned} rotated=${report.rotated} skipped=${report.skipped} failed=${report.failed}`,
  );
  if (report.failed > 0) process.exitCode = 1;
}

try {
  await main();
} catch {
  console.error("Provider credential rotation did not complete.");
  process.exitCode = 1;
} finally {
  await pool?.end();
}