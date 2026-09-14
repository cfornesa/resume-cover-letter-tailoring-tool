import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import type { ProviderCredentialOptions, Provider } from "@workspace/api-zod";

export type CredentialMetadata = {
  id: string; provider: Provider; options: ProviderCredentialOptions;
  label?: string; createdAt: string; updatedAt: string;
};
type StoredCredential = CredentialMetadata & { ownerId: string; ciphertext: string; iv: string; tag: string };

export interface CredentialRepository {
  list(ownerId: string): Promise<StoredCredential[]>;
  create(value: StoredCredential): Promise<void>;
  update(ownerId: string, id: string, value: Partial<StoredCredential>): Promise<StoredCredential | undefined>;
  delete(ownerId: string, id: string): Promise<boolean>;
  get(ownerId: string, id: string): Promise<StoredCredential | undefined>;
}

export type CredentialCrypto = {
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
  if (!secret || secret.length < 32) throw new Error("Credential encryption is not configured");
  const key = createHash("sha256").update(secret, "utf8").digest();
  return {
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

export class ProviderCredentialService {
  constructor(private readonly repository: CredentialRepository, private readonly crypto: CredentialCrypto) {}
  async list(ownerId: string) {
    return (await this.repository.list(ownerId)).map(publicMetadata);
  }
  async create(ownerId: string, input: { provider: Provider; apiKey: string; options: ProviderCredentialOptions; label?: string }) {
    const now = new Date().toISOString();
    const encrypted = this.crypto.encrypt(input.apiKey);
    const value: StoredCredential = { id: randomBytes(16).toString("hex"), ownerId, provider: input.provider, options: input.options, ...(input.label ? { label: input.label } : {}), createdAt: now, updatedAt: now, ...encrypted };
    await this.repository.create(value);
    return publicMetadata(value);
  }
  async update(ownerId: string, id: string, input: { apiKey?: string; options?: ProviderCredentialOptions; label?: string }) {
    const { apiKey, ...safeInput } = input;
    const patch: Partial<StoredCredential> = { ...safeInput, updatedAt: new Date().toISOString() };
    if (apiKey !== undefined) Object.assign(patch, this.crypto.encrypt(apiKey));
    const updated = await this.repository.update(ownerId, id, patch);
    if (!updated) return undefined;
    return publicMetadata(updated);
  }
  delete(ownerId: string, id: string) { return this.repository.delete(ownerId, id); }
  async reveal(ownerId: string, id: string) {
    const value = await this.repository.get(ownerId, id);
    return value ? this.crypto.decrypt(value) : undefined;
  }
}
