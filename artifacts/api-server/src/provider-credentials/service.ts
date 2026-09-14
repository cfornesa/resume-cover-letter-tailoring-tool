import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import type { ProviderCredentialOptions, Provider } from "@workspace/api-zod";

export type CredentialMetadata = {
  id: string; provider: Provider; options: ProviderCredentialOptions;
  label?: string; createdAt: string; updatedAt: string;
};
export type CredentialEncryptionStatus = "active" | "needs_recovery";
export type StoredCredential = CredentialMetadata & {
  ownerId: string;
  ciphertext: string;
  iv: string;
  tag: string;
  encryptionVersion?: number;
  encryptionStatus?: CredentialEncryptionStatus;
};

export interface CredentialRepository {
  list(ownerId: string): Promise<StoredCredential[]>;
  listAll?: () => Promise<StoredCredential[]>;
  create(value: StoredCredential): Promise<void>;
  update(ownerId: string, id: string, value: Partial<StoredCredential>): Promise<StoredCredential | undefined>;
  delete(ownerId: string, id: string): Promise<boolean>;
  get(ownerId: string, id: string): Promise<StoredCredential | undefined>;
}

export type CredentialCrypto = {
  version?: number;
  encrypt(value: string): { ciphertext: string; iv: string; tag: string };
  decrypt(value: Pick<StoredCredential, "ciphertext" | "iv" | "tag">): string;
};

function publicMetadata(value: StoredCredential): CredentialMetadata {
  return {
    id: value.id,
    provider: value.provider,
    options: value.options,
    ...(value.label ? { label: value.label } : {}),
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
  };
}

export function sessionCrypto(secret = process.env.SESSION_SECRET): CredentialCrypto {
  return sessionCryptoVersioned(secret, 1);
}

export function sessionCryptoVersioned(
  secret = process.env.SESSION_SECRET,
  version = 1,
): CredentialCrypto {
  if (!secret || secret.length < 32) throw new Error("Credential encryption is not configured");
  if (!Number.isSafeInteger(version) || version < 1) {
    throw new Error("Credential encryption version is not configured");
  }
  const key = createHash("sha256").update(secret, "utf8").digest();
  return {
    version,
    encrypt(value) {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
      return { ciphertext: ciphertext.toString("base64"), iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64") };
    },
    decrypt(value) {
      try {
        const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(value.iv, "base64"));
        decipher.setAuthTag(Buffer.from(value.tag, "base64"));
        return Buffer.concat([decipher.update(Buffer.from(value.ciphertext, "base64")), decipher.final()]).toString("utf8");
      } catch { throw new Error("Credential decryption failed"); }
    },
  };
}

export class CredentialRecoveryError extends Error {
  constructor() {
    super("This saved provider credential could not be restored. Enter the API key again.");
    this.name = "CredentialRecoveryError";
  }
}

export type CredentialRotationReport = {
  scanned: number;
  rotated: number;
  skipped: number;
  failed: number;
};

function cryptoVersion(crypto: CredentialCrypto): number {
  return crypto.version ?? 1;
}

export class ProviderCredentialService {
  constructor(
    private readonly repository: CredentialRepository,
    private readonly crypto: CredentialCrypto,
    private readonly transition: { previousCrypto?: CredentialCrypto } = {},
  ) {}
  async list(ownerId: string) {
    return (await this.repository.list(ownerId)).map(publicMetadata);
  }
  async create(ownerId: string, input: { provider: Provider; apiKey: string; options: ProviderCredentialOptions; label?: string }) {
    const now = new Date().toISOString();
    const encrypted = this.crypto.encrypt(input.apiKey);
    const value: StoredCredential = { id: randomBytes(16).toString("hex"), ownerId, provider: input.provider, options: input.options, ...(input.label ? { label: input.label } : {}), createdAt: now, updatedAt: now, encryptionVersion: cryptoVersion(this.crypto), encryptionStatus: "active", ...encrypted };
    await this.repository.create(value);
    return publicMetadata(value);
  }
  async update(ownerId: string, id: string, input: { apiKey?: string; options?: ProviderCredentialOptions; label?: string }) {
    const { apiKey, ...safeInput } = input;
    const patch: Partial<StoredCredential> = { ...safeInput, updatedAt: new Date().toISOString() };
    if (apiKey !== undefined) Object.assign(patch, this.crypto.encrypt(apiKey), {
      encryptionVersion: cryptoVersion(this.crypto),
      encryptionStatus: "active",
    });
    const updated = await this.repository.update(ownerId, id, patch);
    if (!updated) return undefined;
    return publicMetadata(updated);
  }
  delete(ownerId: string, id: string) { return this.repository.delete(ownerId, id); }
  async reveal(ownerId: string, id: string) {
    return this.revealWithRecovery(ownerId, id);
  }

  private async decryptAndUpgrade(value: StoredCredential): Promise<string> {
    const currentVersion = cryptoVersion(this.crypto);
    const previous = this.transition.previousCrypto;
    const candidates: CredentialCrypto[] = [];
    if (value.encryptionVersion === undefined || value.encryptionVersion === currentVersion) {
      candidates.push(this.crypto);
    }
    if (
      previous &&
      (value.encryptionVersion === undefined ||
        value.encryptionVersion === cryptoVersion(previous))
    ) {
      candidates.push(previous);
    }
    if (candidates.length === 0) {
      candidates.push(this.crypto);
      if (previous) candidates.push(previous);
    }

    for (const candidate of candidates) {
      let plaintext: string;
      try {
        plaintext = candidate.decrypt(value);
      } catch {
        // Try the next configured key without exposing ciphertext or plaintext.
        continue;
      }
      if (candidate !== this.crypto || value.encryptionVersion !== currentVersion) {
        const updated = await this.repository.update(value.ownerId, value.id, {
          ...this.crypto.encrypt(plaintext),
          encryptionVersion: currentVersion,
          encryptionStatus: "active",
          updatedAt: new Date().toISOString(),
        });
        if (!updated) throw new Error("Credential disappeared during recovery");
      }
      return plaintext;
    }

    await this.repository.update(value.ownerId, value.id, {
      encryptionStatus: "needs_recovery",
      updatedAt: new Date().toISOString(),
    });
    throw new CredentialRecoveryError();
  }

  async revealWithRecovery(ownerId: string, id: string): Promise<string | undefined> {
    const value = await this.repository.get(ownerId, id);
    return value ? this.decryptAndUpgrade(value) : undefined;
  }

  async rotateEncryption(): Promise<CredentialRotationReport> {
    if (!this.repository.listAll) {
      throw new Error("Credential rotation is not configured");
    }
    const records = await this.repository.listAll();
    const report: CredentialRotationReport = {
      scanned: records.length,
      rotated: 0,
      skipped: 0,
      failed: 0,
    };
    const currentVersion = cryptoVersion(this.crypto);

    for (const record of records) {
      if (
        record.encryptionVersion === currentVersion &&
        record.encryptionStatus !== "needs_recovery"
      ) {
        report.skipped += 1;
        continue;
      }
      try {
        const plaintext = await this.decryptAndUpgrade(record);
        if (plaintext) report.rotated += 1;
      } catch (error) {
        if (error instanceof CredentialRecoveryError) {
          report.failed += 1;
          continue;
        }
        throw error;
      }
    }
    return report;
  }
}
