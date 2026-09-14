// Export your models here. Add one export per file.
// Storage implementations should use these shared contracts at their
// browser-facing boundary rather than defining a second record shape.
export type {
  AtsReport,
  Generation,
  JobDescription,
  ParsedJobDescription,
  Profile,
  Resume,
} from "@workspace/api-zod";
import { integer, jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core";

export const providerCredentialsTable = pgTable("provider_credentials", {
  id: text("id").primaryKey(),
  ownerId: text("owner_id").notNull(),
  provider: text("provider").notNull(),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
  options: jsonb("options").$type<Record<string, unknown>>().notNull().default({}),
  ciphertext: text("ciphertext").notNull(),
  iv: text("iv").notNull(),
  tag: text("tag").notNull(),
  encryptionVersion: integer("encryption_version").notNull().default(1),
  encryptionStatus: text("encryption_status").notNull().default("active"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
export type ProviderCredentialRow = typeof providerCredentialsTable.$inferSelect;
export type NewProviderCredentialRow = typeof providerCredentialsTable.$inferInsert;
//
// Each model/table should ideally be split into different files.
// Each model/table should define a Drizzle table, insert schema, and types:
//
//   import { pgTable, text, serial } from "drizzle-orm/pg-core";
//   import { createInsertSchema } from "drizzle-zod";
//   import { z } from "zod/v4";
//
//   export const postsTable = pgTable("posts", {
//     id: serial("id").primaryKey(),
//     title: text("title").notNull(),
//   });
//
//   export const insertPostSchema = createInsertSchema(postsTable).omit({ id: true });
//   export type InsertPost = z.infer<typeof insertPostSchema>;
//   export type Post = typeof postsTable.$inferSelect;
