import { eq, and } from "drizzle-orm";
import { db, providerCredentialsTable, type ProviderCredentialRow } from "@workspace/db";
import type { CredentialRepository, StoredCredential } from "./service";

function requireDb() { if (!db) throw new Error("Credential storage is not configured"); return db; }
function map(row: ProviderCredentialRow) {
  const metadata = row.metadata as { label?: unknown } | null;
  return { id: row.id, ownerId: row.ownerId, provider: row.provider as any, options: row.options as any,
    ciphertext: row.ciphertext, iv: row.iv, tag: row.tag,
    encryptionVersion: row.encryptionVersion,
    encryptionStatus: row.encryptionStatus as StoredCredential["encryptionStatus"],
    ...(typeof metadata?.label === "string" ? { label: metadata.label } : {}),
    createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(),
  };
}
export const databaseCredentialRepository: CredentialRepository = {
  async list(ownerId) { return (await requireDb().select().from(providerCredentialsTable).where(eq(providerCredentialsTable.ownerId, ownerId))).map(map) as any; },
  async listAll() { return (await requireDb().select().from(providerCredentialsTable)).map(map) as any; },
  async create(value) {
    await requireDb().insert(providerCredentialsTable).values({
      id: value.id,
      ownerId: value.ownerId,
      provider: value.provider,
      options: value.options,
      metadata: value.label ? { label: value.label } : {},
      ciphertext: value.ciphertext,
      iv: value.iv,
      tag: value.tag,
      encryptionVersion: value.encryptionVersion ?? 1,
      encryptionStatus: value.encryptionStatus ?? "active",
      createdAt: new Date(value.createdAt),
      updatedAt: new Date(value.updatedAt),
    });
  },
  async get(ownerId, id) { const rows = await requireDb().select().from(providerCredentialsTable).where(and(eq(providerCredentialsTable.ownerId, ownerId), eq(providerCredentialsTable.id, id))); return rows[0] ? map(rows[0]) as any : undefined; },
  async update(ownerId, id, value) {
    const rows = await requireDb().update(providerCredentialsTable).set({
      ...(value.options ? { options: value.options } : {}),
      ...(value.ciphertext ? { ciphertext: value.ciphertext } : {}),
      ...(value.iv ? { iv: value.iv } : {}),
      ...(value.tag ? { tag: value.tag } : {}),
      ...(value.encryptionVersion !== undefined ? { encryptionVersion: value.encryptionVersion } : {}),
      ...(value.encryptionStatus !== undefined ? { encryptionStatus: value.encryptionStatus } : {}),
      ...(value.updatedAt ? { updatedAt: new Date(value.updatedAt) } : {}),
      ...(value.label !== undefined ? { metadata: { label: value.label } } : {}),
    }).where(and(eq(providerCredentialsTable.ownerId, ownerId), eq(providerCredentialsTable.id, id))).returning();
    return rows[0] ? map(rows[0]) as any : undefined;
  },
  async delete(ownerId, id) { const rows = await requireDb().delete(providerCredentialsTable).where(and(eq(providerCredentialsTable.ownerId, ownerId), eq(providerCredentialsTable.id, id))).returning({ id: providerCredentialsTable.id }); return rows.length > 0; },
};