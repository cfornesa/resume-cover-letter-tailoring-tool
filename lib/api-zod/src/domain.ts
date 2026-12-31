import { z } from "zod";

/**
 * These schemas are the runtime boundary shared by the browser, API routes,
 * storage adapters, and provider adapters. Keep provider-specific payloads
 * outside this module; adapters normalize them into these shapes.
 */

export const ProviderSchema = z.enum([
  "openai",
  "anthropic",
  "gemini",
  "mistral",
  "opencode-go",
]);
export type Provider = z.infer<typeof ProviderSchema>;

export const ResumeSourceSchema = z.enum(["upload", "paste"]);
export type ResumeSource = z.infer<typeof ResumeSourceSchema>;

export const GenerationTypeSchema = z.enum(["resume", "coverLetter"]);
export type GenerationType = z.infer<typeof GenerationTypeSchema>;

export const TimestampSchema = z.string().datetime({ offset: true });
export const RecordIdSchema = z.string().trim().min(1).max(200);
export const NonEmptyTextSchema = z.string().trim().min(1);
export const KeywordSchema = z.string().trim().min(1).max(200);
export const MAX_RESUME_TEXT_LENGTH = 100_000;
export const ResumeTextSchema = NonEmptyTextSchema.max(MAX_RESUME_TEXT_LENGTH);
export const RecordLabelSchema = z.string().trim().max(200).optional();

/**
 * Resume text is kept readable rather than flattened into one paragraph:
 * line breaks carry structure for headings and bullets, while tabs, trailing
 * spaces, and excessive blank lines are safe to normalize.
 */
export function normalizeResumeText(value: string): string {
  return value
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[^\S\n]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export const ResumePasteInputSchema = z
  .object({
    profileId: RecordIdSchema.optional(),
    label: RecordLabelSchema,
    rawText: z.string().transform(normalizeResumeText).pipe(ResumeTextSchema),
  })
  .strict();
export type ResumePasteInput = z.infer<typeof ResumePasteInputSchema>;

const WorkHistoryEntrySchema = z
  .object({
    company: NonEmptyTextSchema.max(200),
    title: NonEmptyTextSchema.max(200),
    startDate: NonEmptyTextSchema.max(40).optional(),
    endDate: NonEmptyTextSchema.max(40).nullable().optional(),
    current: z.boolean().optional(),
    description: z.string().trim().max(5000).optional(),
    bullets: z.array(NonEmptyTextSchema.max(1000)).max(50).default([]),
  })
  .strict();
export type WorkHistoryEntry = z.infer<typeof WorkHistoryEntrySchema>;

const EducationEntrySchema = z
  .object({
    institution: NonEmptyTextSchema.max(200),
    degree: NonEmptyTextSchema.max(200),
    field: z.string().trim().max(200).optional(),
    startDate: z.string().trim().max(40).optional(),
    endDate: z.string().trim().max(40).optional(),
    details: z.string().trim().max(3000).optional(),
  })
  .strict();
export type EducationEntry = z.infer<typeof EducationEntrySchema>;

export const PersonaSchema = z
  .object({
    id: RecordIdSchema,
    name: NonEmptyTextSchema.max(200),
    skills: z.array(KeywordSchema).max(200),
    workHistory: z.array(WorkHistoryEntrySchema).max(100),
    achievements: z.array(NonEmptyTextSchema.max(1000)).max(100),
    education: z.array(EducationEntrySchema).max(50),
    createdAt: TimestampSchema,
    updatedAt: TimestampSchema,
  })
  .strict();
export type Persona = z.infer<typeof PersonaSchema>;

/**
 * Profile is retained as a wire-compatible alias while the product uses
 * Persona terminology. Existing browser records and provider requests still
 * carry profileId/profile until their storage migration can be completed.
 */
export const ProfileSchema = PersonaSchema;
export type Profile = Persona;

export const ResumeSchema = z
  .object({
    id: RecordIdSchema,
    profileId: RecordIdSchema.optional(),
    label: RecordLabelSchema,
    rawText: ResumeTextSchema,
    /**
     * Optional serialized rich source content. rawText remains the normalized
     * visible-text representation used by parsing, search, and providers.
     */
    richText: z.string().max(MAX_RESUME_TEXT_LENGTH).optional(),
    source: ResumeSourceSchema,
    createdAt: TimestampSchema,
  })
  .strict();
export type Resume = z.infer<typeof ResumeSchema>;

export const ParsedJobDescriptionSchema = z
  .object({
    company: z.string().max(200).optional(),
    roleTitle: z.string().max(200).optional(),
    requiredKeywords: z.array(KeywordSchema).max(500),
    preferredKeywords: z.array(KeywordSchema).max(500),
    industry: NonEmptyTextSchema.max(200),
    seniorityLevel: NonEmptyTextSchema.max(100),
  })
  .strict();
export type ParsedJobDescription = z.infer<typeof ParsedJobDescriptionSchema>;

export const JobDescriptionSchema = z
  .object({
    id: RecordIdSchema,
    label: RecordLabelSchema,
    jdText: NonEmptyTextSchema.max(100_000),
    /**
     * Optional serialized rich source content. jdText remains the normalized
     * visible-text representation used by parsing, search, and providers.
     */
    richText: z.string().max(100_000).optional(),
    parsedResult: ParsedJobDescriptionSchema,
    createdAt: TimestampSchema,
  })
  .strict();
export type JobDescription = z.infer<typeof JobDescriptionSchema>;

export const AtsReportSchema = z
  .object({
    matchScore: z.number().int().min(0).max(100),
    missingCritical: z.array(KeywordSchema).max(500),
    missingPreferred: z.array(KeywordSchema).max(500),
    inferredIndustryGaps: z.array(KeywordSchema).max(500),
  })
  .strict();
export type AtsReport = z.infer<typeof AtsReportSchema>;

export const ProviderSettingsSchema = z
  .object({
    provider: ProviderSchema,
    apiKey: NonEmptyTextSchema.max(1000),
    baseUrl: z.string().url().max(2000).optional(),
    model: z.string().trim().min(1).max(200).optional(),
    organization: z.string().trim().min(1).max(200).optional(),
  })
  .strict();
export type ProviderSettings = z.infer<typeof ProviderSettingsSchema>;

export const ProviderRequestOptionsSchema = z
  .object({
    baseUrl: z.string().url().max(2000).optional(),
    model: z.string().trim().min(1).max(200).optional(),
    organization: z.string().trim().min(1).max(200).optional(),
  })
  .strict();
export type ProviderRequestOptions = z.infer<
  typeof ProviderRequestOptionsSchema
>;

export const ProviderClientIdSchema = z.string().regex(
  /^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$/,
  "Invalid client id",
);
export const ProviderCredentialOptionsSchema = ProviderRequestOptionsSchema;
export type ProviderCredentialOptions = z.infer<typeof ProviderCredentialOptionsSchema>;
export const ProviderCredentialCreateSchema = z.object({
  provider: ProviderSchema,
  apiKey: NonEmptyTextSchema.max(1000),
  options: ProviderCredentialOptionsSchema.default({}),
  label: z.string().trim().min(1).max(200).optional(),
}).strict();
export const ProviderCredentialUpdateSchema = z.object({
  apiKey: NonEmptyTextSchema.max(1000).optional(),
  options: ProviderCredentialOptionsSchema.optional(),
  label: z.string().trim().min(1).max(200).optional(),
}).strict().refine((v) => Object.keys(v).length > 0);
export const ProviderCredentialMetadataSchema = z.object({
  id: RecordIdSchema,
  provider: ProviderSchema,
  options: ProviderCredentialOptionsSchema,
  label: z.string().max(200).optional(),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
}).strict();
export const ProviderCredentialListSchema = z.array(ProviderCredentialMetadataSchema);

export const GenerationOptionsSchema = z
  .object({
    tone: z.string().trim().min(1).max(100).optional(),
    format: z.enum(["markdown", "plainText"]).optional(),
  })
  .strict();
export type GenerationOptions = z.infer<typeof GenerationOptionsSchema>;

export const GenerationSchema = z
  .object({
    id: RecordIdSchema,
    profileId: RecordIdSchema.optional(),
    jdId: RecordIdSchema,
    type: GenerationTypeSchema,
    content: NonEmptyTextSchema.max(100_000),
    atsReport: AtsReportSchema.optional(),
    createdAt: TimestampSchema,
  })
  .strict();
export type Generation = z.infer<typeof GenerationSchema>;

export const ParseJobDescriptionRequestSchema = z
  .object({
    jdText: NonEmptyTextSchema.max(100_000),
    provider: ProviderSchema,
    apiKey: NonEmptyTextSchema.max(1000),
    ...ProviderRequestOptionsSchema.shape,
  })
  .strict();
export type ParseJobDescriptionRequest = z.infer<
  typeof ParseJobDescriptionRequestSchema
>;

export const GenerateRequestSchema = z
  .object({
    type: GenerationTypeSchema,
    profile: ProfileSchema.nullable().optional(),
    resumeText: NonEmptyTextSchema.max(100_000),
    parsedJD: ParsedJobDescriptionSchema,
    provider: ProviderSchema,
    apiKey: NonEmptyTextSchema.max(1000),
    options: GenerationOptionsSchema.optional(),
    ...ProviderRequestOptionsSchema.shape,
  })
  .strict();
export type GenerateRequest = z.infer<typeof GenerateRequestSchema>;

export const LocalGeneratePrepareRequestSchema = z
  .object({
    type: GenerationTypeSchema,
    profile: ProfileSchema.nullable().optional(),
    resumeText: NonEmptyTextSchema.max(100_000),
    parsedJD: ParsedJobDescriptionSchema,
    options: GenerationOptionsSchema.optional(),
  })
  .strict();
export type LocalGeneratePrepareRequest = z.infer<
  typeof LocalGeneratePrepareRequestSchema
>;

export const LocalGeneratePrepareResponseSchema = z
  .object({
    messages: z
      .array(
        z
          .object({
            role: z.enum(["system", "user"]),
            content: NonEmptyTextSchema,
          })
          .strict(),
      )
      .length(2),
  })
  .strict();
export type LocalGeneratePrepareResponse = z.infer<
  typeof LocalGeneratePrepareResponseSchema
>;

export const LocalGenerateValidateRequestSchema = z
  .object({
    type: GenerationTypeSchema,
    resumeText: NonEmptyTextSchema.max(100_000),
    parsedJD: ParsedJobDescriptionSchema,
    completion: z.record(z.string(), z.unknown()),
  })
  .strict();
export type LocalGenerateValidateRequest = z.infer<
  typeof LocalGenerateValidateRequestSchema
>;

export const AtsCheckRequestSchema = z
  .object({
    generatedContent: NonEmptyTextSchema.max(100_000),
    parsedJD: ParsedJobDescriptionSchema,
    provider: ProviderSchema,
    apiKey: NonEmptyTextSchema.max(1000),
    ...ProviderRequestOptionsSchema.shape,
  })
  .strict();
export type AtsCheckRequest = z.infer<typeof AtsCheckRequestSchema>;

/**
 * Development-only provider fixture requests intentionally have no provider
 * credentials. They are kept separate from live provider request schemas so a
 * fixture opt-in can never accidentally turn into a credential-bearing call.
 */
export const ProviderFixtureModeSchema = z.enum([
  "success",
  "retryable-error",
  "configuration-error",
  "refused",
  "timeout",
  "rate-limited",
  "slow",
  "malformed-response",
]);
export type ProviderFixtureMode = z.infer<typeof ProviderFixtureModeSchema>;

/**
 * Keep fixture operation names in the shared runtime contract so browser
 * callers and the API route table cannot quietly drift to different paths.
 */
export const ProviderFixtureOperationSchema = z.enum([
  "parse-jd",
  "generate",
  "ats-check",
]);
export type ProviderFixtureOperation = z.infer<
  typeof ProviderFixtureOperationSchema
>;

export const ProviderFixtureParseRequestSchema = z
  .object({
    jdText: NonEmptyTextSchema.max(100_000),
    fixtureMode: ProviderFixtureModeSchema,
  })
  .strict();
export type ProviderFixtureParseRequest = z.infer<
  typeof ProviderFixtureParseRequestSchema
>;

export const ProviderFixtureGenerateRequestSchema = z
  .object({
    type: GenerationTypeSchema,
    profile: ProfileSchema.nullable().optional(),
    resumeText: NonEmptyTextSchema.max(100_000),
    parsedJD: ParsedJobDescriptionSchema,
    fixtureMode: ProviderFixtureModeSchema,
  })
  .strict();
export type ProviderFixtureGenerateRequest = z.infer<
  typeof ProviderFixtureGenerateRequestSchema
>;

export const ProviderFixtureAtsCheckRequestSchema = z
  .object({
    generatedContent: NonEmptyTextSchema.max(100_000),
    parsedJD: ParsedJobDescriptionSchema,
    fixtureMode: ProviderFixtureModeSchema,
  })
  .strict();
export type ProviderFixtureAtsCheckRequest = z.infer<
  typeof ProviderFixtureAtsCheckRequestSchema
>;

export const GeneratedContentSchema = z
  .object({
    type: GenerationTypeSchema,
    content: NonEmptyTextSchema.max(100_000),
  })
  .strict();
export type GeneratedContent = z.infer<typeof GeneratedContentSchema>;

export const ProviderErrorCodeSchema = z.enum([
  "configuration_error",
  "timeout",
  "rate_limited",
  "upstream_error",
  "malformed_response",
  "refused",
]);
export type ProviderErrorCode = z.infer<typeof ProviderErrorCodeSchema>;

/**
 * These messages are the only provider failure details safe to expose across
 * the API boundary. Keep this map canonical so server responses and browser
 * feedback accept the same public wording.
 */
export const PROVIDER_ERROR_MESSAGES = {
  configuration_error: "Provider configuration is invalid.",
  timeout: "The provider request timed out.",
  rate_limited: "The provider is rate limited.",
  upstream_error: "The provider request failed.",
  malformed_response: "The provider returned an invalid response.",
  refused: "The provider refused the request.",
} as const satisfies Record<ProviderErrorCode, string>;

export type ProviderErrorMessage =
  (typeof PROVIDER_ERROR_MESSAGES)[ProviderErrorCode];

/**
 * Provider errors intentionally contain no raw upstream body, prompt,
 * response, stack, or credential. This is the adapter-to-route boundary.
 */
export const ProviderErrorSchema = z
  .object({
    code: ProviderErrorCodeSchema,
    message: NonEmptyTextSchema.max(300),
    provider: ProviderSchema,
    retryable: z.boolean(),
  })
  .strict();
export type ProviderError = z.infer<typeof ProviderErrorSchema>;

export const SafeErrorCodeSchema = z.enum([
  "validation_error",
  "provider_error",
  "configuration_error",
  "not_found",
  "internal_error",
]);
export type SafeErrorCode = z.infer<typeof SafeErrorCodeSchema>;

export const SafeErrorSchema = z
  .object({
    code: SafeErrorCodeSchema,
    message: NonEmptyTextSchema.max(300),
    requestId: RecordIdSchema.optional(),
  })
  .strict();
export type SafeError = z.infer<typeof SafeErrorSchema>;

export const SafeErrorResponseSchema = z
  .object({
    error: SafeErrorSchema,
  })
  .strict();
export type SafeErrorResponse = z.infer<typeof SafeErrorResponseSchema>;

// Normalized provider outputs are aliases so adapters and routes use the same
// validator without inventing operation-specific response shapes.
export const ParseJobDescriptionResponseSchema = ParsedJobDescriptionSchema;
export const GenerateResponseSchema = GeneratedContentSchema;
export const AtsCheckResponseSchema = AtsReportSchema;
export const ProviderParseResponseSchema = ParseJobDescriptionResponseSchema;
export const ProviderGenerationResponseSchema = GenerateResponseSchema;
export const ProviderAtsResponseSchema = AtsCheckResponseSchema;

export type ParseJobDescriptionResponse = ParsedJobDescription;
export type GenerateResponse = GeneratedContent;
export type AtsCheckResponse = AtsReport;
export type ProviderParseResponse = ParsedJobDescription;
export type ProviderGenerationResponse = GeneratedContent;
export type ProviderAtsResponse = AtsReport;
