import type {
  AtsReport,
  Generation,
  GenerationType,
  JobDescription,
  ParsedJobDescription,
  Profile,
  Resume,
  ResumeSource,
} from "@workspace/api-zod";
import {
  AtsReportSchema,
  GenerationTypeSchema,
  GenerationSchema,
  JobDescriptionSchema,
  RecordIdSchema,
  RecordLabelSchema,
  ProfileSchema,
  ResumeSchema,
  TimestampSchema,
} from "@workspace/api-zod";
import { z } from "zod";
import {
  isRichDocument,
  sanitizeRichDocument,
} from "@/lib/rich-document";

export const LOCAL_DATABASE_NAME = "draftline-local";
export const LOCAL_DATABASE_VERSION = 1;

export const LOCAL_STORE_NAMES = {
  profiles: "profiles",
  resumes: "resumes",
  jdHistory: "jdHistory",
  generations: "generations",
  drafts: "drafts",
} as const;

type StoreName = (typeof LOCAL_STORE_NAMES)[keyof typeof LOCAL_STORE_NAMES];

export interface WorkspaceDraft {
  id: "active";
  profileId?: string;
  resumeId?: string;
  jdId?: string;
  resumeText: string;
  jobDescriptionText: string;
  resumeRichText?: string;
  jobDescriptionRichText?: string;
  updatedAt: string;
  /**
   * Monotonically increases for each successful draft write. The revision and
   * timestamp let open tabs identify a newer snapshot even when writes happen
   * within the same millisecond.
   */
  revision: number;
}

export interface WorkspaceSnapshot {
  draft?: WorkspaceDraft;
  profile?: Profile;
  resume?: Resume;
  jobDescription?: JobDescription;
  generations: Generation[];
}

export const WORKSPACE_BACKUP_FORMAT = "draftline-workspace-backup";
export const WORKSPACE_BACKUP_VERSION = 1;
export const WORKSPACE_BACKUP_IMPORTED_EVENT =
  "draftline-workspace-backup-imported";

const WorkspaceDraftSchema = z
  .object({
    id: z.literal("active"),
    profileId: RecordIdSchema.optional(),
    resumeId: RecordIdSchema.optional(),
    jdId: RecordIdSchema.optional(),
    resumeText: z.string().max(100_000),
    jobDescriptionText: z.string().max(100_000),
    resumeRichText: z.string().max(100_000).optional(),
    jobDescriptionRichText: z.string().max(100_000).optional(),
    updatedAt: TimestampSchema,
    revision: z.number().int().nonnegative(),
  })
  .strict();

export const WorkspaceBackupSchema = z
  .object({
    format: z.literal(WORKSPACE_BACKUP_FORMAT),
    version: z.literal(WORKSPACE_BACKUP_VERSION),
    exportedAt: TimestampSchema,
    profiles: z.array(ProfileSchema),
    resumes: z.array(ResumeSchema),
    jobDescriptions: z.array(JobDescriptionSchema),
    generations: z.array(GenerationSchema),
    draft: WorkspaceDraftSchema.optional(),
  })
  .strict();

export type WorkspaceBackup = z.infer<typeof WorkspaceBackupSchema>;

type StoreRecordMap = {
  profiles: Profile;
  resumes: Resume;
  jdHistory: JobDescription;
  generations: Generation;
  drafts: WorkspaceDraft;
};

export type CreateProfileInput = Omit<Profile, "id" | "createdAt" | "updatedAt">;
export type UpdateProfileInput = Partial<CreateProfileInput>;

export type CreateResumeInput = Omit<Resume, "id" | "createdAt">;
export type UpdateResumeInput = Partial<Pick<Resume, "rawText" | "source">> & {
  richText?: string | null;
  profileId?: string | null;
  label?: string;
};

export type CreateJobDescriptionInput = Omit<JobDescription, "id" | "createdAt">;
export type UpdateJobDescriptionInput = Partial<
  Pick<JobDescription, "jdText" | "parsedResult" | "label" | "richText">
>;

export type CreateGenerationInput = Omit<Generation, "id" | "createdAt">;
export type UpdateGenerationInput = Partial<
  Pick<Generation, "type" | "content" | "atsReport">
>;

export type WorkspaceDraftInput = Partial<
  Omit<
    WorkspaceDraft,
    | "id"
    | "updatedAt"
    | "revision"
    | "profileId"
    | "resumeId"
    | "jdId"
    | "resumeRichText"
    | "jobDescriptionRichText"
  >
> & {
  profileId?: string | null;
  resumeId?: string | null;
  jdId?: string | null;
  resumeRichText?: string | null;
  jobDescriptionRichText?: string | null;
};

function normalizeRichText(value: string | null | undefined): string | undefined {
  if (!value || !isRichDocument(value)) return undefined;
  return sanitizeRichDocument(value);
}

export interface WorkspaceDraftSaveOptions {
  expectedUpdatedAt?: string;
  expectedRevision?: number;
}

export type WorkspaceDraftListener = (draft: WorkspaceDraft) => void;

/**
 * Library persistence is coordinated across open tabs for profiles, saved
 * resumes, job descriptions, and generated results. The active workspace
 * draft has its own subscription because it also carries text-edit conflicts.
 */
export type LibraryRecordType =
  | "profile"
  | "resume"
  | "jobDescription"
  | "generation";
export type LibraryRecord = Profile | Resume | JobDescription | Generation;
export type LibraryChangeOperation = "created" | "updated" | "deleted";
export interface LibraryChange {
  type: "library-record-changed";
  recordType: LibraryRecordType;
  operation: LibraryChangeOperation;
  id: string;
  record?: LibraryRecord;
}
export type LibraryListener = (change: LibraryChange) => void;

export interface LibraryRecordSaveOptions {
  /**
   * The complete record last seen by the caller. A mismatch means another
   * tab committed a change, so the write is rejected rather than lost.
   */
  expectedRecord?: LibraryRecord;
}

export class WorkspaceDraftConflictError extends Error {
  readonly currentDraft: WorkspaceDraft;

  constructor(currentDraft: WorkspaceDraft) {
    super("The workspace draft was changed in another browser tab.");
    this.name = "WorkspaceDraftConflictError";
    this.currentDraft = currentDraft;
  }
}

export class LibraryRecordConflictError extends Error {
  readonly currentRecord?: LibraryRecord;

  constructor(currentRecord?: LibraryRecord) {
    super("This saved item was changed in another browser tab.");
    this.name = "LibraryRecordConflictError";
    this.currentRecord = currentRecord;
  }
}

export class LibraryRecordNotFoundError extends Error {
  constructor() {
    super("This saved item no longer exists.");
    this.name = "LibraryRecordNotFoundError";
  }
}

export type GenerationRestoreSource = "profile" | "jobDescription";

export class GenerationSourceMissingError extends Error {
  readonly missingSources: GenerationRestoreSource[];

  constructor(missingSources: GenerationRestoreSource[]) {
    const sourceLabel =
      missingSources.length > 1
        ? "profile and job description"
        : missingSources[0] === "profile"
          ? "profile"
          : "job description";
    super(
      `The generated result could not be restored because its ${sourceLabel} no longer exists.`,
    );
    this.name = "GenerationSourceMissingError";
    this.missingSources = missingSources;
  }
}

export class WorkspaceBackupValidationError extends Error {
  constructor() {
    super("The workspace backup is invalid or incomplete.");
    this.name = "WorkspaceBackupValidationError";
  }
}

export type LocalStorageErrorKind =
  | "quota"
  | "blocked"
  | "unavailable"
  | "temporary";
const localStorageErrorKinds = new Set<LocalStorageErrorKind>([
  "quota",
  "blocked",
  "unavailable",
  "temporary",
]);

export const PENDING_ATS_RECOVERY_STORAGE_KEY =
  "draftline-pending-ats-recovery";
export const RICH_DRAFT_LAST_SAVED_STORAGE_KEY =
  "draftline-rich-draft-last-saved";
export const RICH_DRAFT_SAVE_FAILURE_STORAGE_KEY =
  "draftline-rich-draft-save-failures";
const RICH_DRAFT_LAST_SAVED_CHANNEL_NAME =
  "draftline-rich-draft-last-saved-updates";
const RICH_DRAFT_LAST_SAVED_SIGNAL_KEY =
  `${RICH_DRAFT_LAST_SAVED_CHANNEL_NAME}:signal`;
const RICH_DRAFT_AUTOSAVE_CLEANUP_RETRY_DELAY_MS = 250;
const RICH_DRAFT_AUTOSAVE_CLEANUP_MAX_AUTOMATED_RETRIES = 4;

export interface PendingAtsRecovery {
  generationId: string;
  type: GenerationType;
  report: AtsReport;
  storageErrorKind: LocalStorageErrorKind;
}

export interface RichDraftLastSavedChange {
  generationId: string;
  lastSavedAt?: string;
}

export type RichDraftLastSavedListener = (
  change: RichDraftLastSavedChange,
) => void;

const localStorageErrorMessages: Record<LocalStorageErrorKind, string> = {
  quota: "Browser storage is full.",
  blocked: "Browser storage is blocked.",
  unavailable: "Browser storage is unavailable.",
  temporary: "Browser storage could not be updated.",
};

/**
 * Storage failures are intentionally reduced to a small, user-safe set of
 * categories. Browser exception messages can contain implementation details
 * and vary between browsers, so callers should use `kind` instead.
 */
export class LocalStorageError extends Error {
  readonly kind: LocalStorageErrorKind;

  constructor(kind: LocalStorageErrorKind) {
    super(localStorageErrorMessages[kind]);
    this.name = "LocalStorageError";
    this.kind = kind;
  }
}

function errorName(error: unknown): string | undefined {
  return typeof error === "object" &&
    error !== null &&
    "name" in error &&
    typeof (error as { name?: unknown }).name === "string"
    ? (error as { name: string }).name
    : undefined;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message.toLowerCase() : "";
}

function errorCode(error: unknown): number | undefined {
  return typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof (error as { code?: unknown }).code === "number"
    ? (error as { code: number }).code
    : undefined;
}

export function getLocalStorageErrorKind(
  error: unknown,
): LocalStorageErrorKind {
  if (error instanceof LocalStorageError) return error.kind;

  const name = errorName(error);
  const message = errorMessage(error);
  const code = errorCode(error);
  if (
    name === "QuotaExceededError" ||
    name === "QuotaError" ||
    code === 22 ||
    code === 1014 ||
    message.includes("quota") ||
    message.includes("storage is full")
  ) {
    return "quota";
  }
  if (
    name === "SecurityError" ||
    name === "NotAllowedError" ||
    message.includes("blocked") ||
    message.includes("storage access")
  ) {
    return "blocked";
  }
  if (
    name === "NotSupportedError" ||
    message.includes("indexeddb is unavailable") ||
    message.includes("storage is unavailable")
  ) {
    return "unavailable";
  }
  return "temporary";
}

function asLocalStorageError(error: unknown): LocalStorageError {
  if (error instanceof LocalStorageError) return error;
  return new LocalStorageError(getLocalStorageErrorKind(error));
}

function browserRecoveryStorage(): Storage | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    return window.sessionStorage;
  } catch {
    try {
      return window.localStorage;
    } catch {
      return undefined;
    }
  }
}

function browserPersistentStorage(): Storage | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    return window.localStorage;
  } catch {
    return browserRecoveryStorage();
  }
}

/**
 * ATS provider responses can arrive after the generated record already exists,
 * leaving only the metadata write to recover. Keep that short-lived recovery
 * outside IndexedDB so a failed IndexedDB write does not erase the retry on a
 * page refresh. The record intentionally contains no resume or job-description
 * text.
 */
export function savePendingAtsRecovery(
  recovery: PendingAtsRecovery,
): boolean {
  const storage = browserRecoveryStorage();
  if (!storage) return false;
  try {
    storage.setItem(PENDING_ATS_RECOVERY_STORAGE_KEY, JSON.stringify(recovery));
    return true;
  } catch {
    return false;
  }
}

export function getPendingAtsRecovery(): PendingAtsRecovery | undefined {
  const storage = browserRecoveryStorage();
  if (!storage) return undefined;
  try {
    const raw = storage.getItem(PENDING_ATS_RECOVERY_STORAGE_KEY);
    if (!raw) return undefined;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return undefined;
    const candidate = parsed as Record<string, unknown>;
    if (
      typeof candidate.generationId !== "string" ||
      !candidate.generationId.trim() ||
      !GenerationTypeSchema.safeParse(candidate.type).success ||
      typeof candidate.storageErrorKind !== "string" ||
      !localStorageErrorKinds.has(
        candidate.storageErrorKind as LocalStorageErrorKind,
      )
    ) {
      return undefined;
    }
    const report = AtsReportSchema.safeParse(candidate.report);
    if (!report.success) return undefined;
    return {
      generationId: candidate.generationId,
      type: candidate.type as GenerationType,
      report: report.data,
      storageErrorKind: candidate.storageErrorKind as LocalStorageErrorKind,
    };
  } catch {
    return undefined;
  }
}

export function clearPendingAtsRecovery(): void {
  const storage = browserRecoveryStorage();
  if (!storage) return;
  try {
    storage.removeItem(PENDING_ATS_RECOVERY_STORAGE_KEY);
  } catch {
    // A blocked cleanup must not prevent the in-memory recovery from clearing.
  }
}

function getRichDraftLastSavedTimes(): Record<string, string> {
  const storage = browserPersistentStorage();
  if (!storage) return {};
  try {
    const raw = storage.getItem(RICH_DRAFT_LAST_SAVED_STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return {};
    return Object.fromEntries(
      Object.entries(parsed).filter(
        ([generationId, lastSavedAt]) =>
          RecordIdSchema.safeParse(generationId).success &&
          TimestampSchema.safeParse(lastSavedAt).success,
      ),
    );
  } catch {
    return {};
  }
}

function setRichDraftLastSavedTimes(times: Record<string, string>): boolean {
  const storage = browserPersistentStorage();
  if (!storage) return false;
  try {
    if (Object.keys(times).length === 0) {
      storage.removeItem(RICH_DRAFT_LAST_SAVED_STORAGE_KEY);
    } else {
      storage.setItem(
        RICH_DRAFT_LAST_SAVED_STORAGE_KEY,
        JSON.stringify(times),
      );
    }
    return true;
  } catch {
    // A blocked metadata write must not replace the actual save error.
    return false;
  }
}

const richDraftLastSavedListeners = new Set<RichDraftLastSavedListener>();
let richDraftLastSavedChannel: BroadcastChannel | undefined;
let richDraftLastSavedStorageListenerAttached = false;
let richDraftLastSavedSignalCounter = 0;

function parseRichDraftLastSavedChange(
  value: unknown,
): RichDraftLastSavedChange | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const candidate = value as Record<string, unknown>;
  if (!RecordIdSchema.safeParse(candidate.generationId).success) {
    return undefined;
  }
  if (
    candidate.lastSavedAt !== undefined &&
    !TimestampSchema.safeParse(candidate.lastSavedAt).success
  ) {
    return undefined;
  }
  return {
    generationId: candidate.generationId as string,
    ...(candidate.lastSavedAt !== undefined
      ? { lastSavedAt: candidate.lastSavedAt as string }
      : {}),
  };
}

function notifyRichDraftLastSavedListeners(
  change: RichDraftLastSavedChange,
): void {
  for (const listener of richDraftLastSavedListeners) listener(change);
}

function getRichDraftLastSavedChannel(): BroadcastChannel | undefined {
  if (
    !richDraftLastSavedChannel &&
    typeof window !== "undefined" &&
    typeof BroadcastChannel !== "undefined"
  ) {
    richDraftLastSavedChannel = new BroadcastChannel(
      RICH_DRAFT_LAST_SAVED_CHANNEL_NAME,
    );
    richDraftLastSavedChannel.onmessage = (event: MessageEvent<unknown>) => {
      const change = parseRichDraftLastSavedChange(event.data);
      if (change) notifyRichDraftLastSavedListeners(change);
    };
  }
  return richDraftLastSavedChannel;
}

const handleRichDraftLastSavedStorageSignal = (event: StorageEvent): void => {
  if (
    event.key !== RICH_DRAFT_LAST_SAVED_SIGNAL_KEY ||
    !event.newValue
  ) {
    return;
  }
  try {
    const change = parseRichDraftLastSavedChange(JSON.parse(event.newValue));
    if (change) notifyRichDraftLastSavedListeners(change);
  } catch {
    // A malformed cross-tab signal must not affect the active editor.
  }
};

export function subscribeToRichDraftLastSaved(
  listener: RichDraftLastSavedListener,
): () => void {
  richDraftLastSavedListeners.add(listener);
  getRichDraftLastSavedChannel();
  if (
    !richDraftLastSavedStorageListenerAttached &&
    typeof window !== "undefined"
  ) {
    window.addEventListener(
      "storage",
      handleRichDraftLastSavedStorageSignal,
    );
    richDraftLastSavedStorageListenerAttached = true;
  }
  return () => {
    richDraftLastSavedListeners.delete(listener);
    if (
      richDraftLastSavedListeners.size === 0 &&
      richDraftLastSavedStorageListenerAttached &&
      typeof window !== "undefined"
    ) {
      window.removeEventListener(
        "storage",
        handleRichDraftLastSavedStorageSignal,
      );
      richDraftLastSavedStorageListenerAttached = false;
    }
    if (richDraftLastSavedListeners.size === 0 && richDraftLastSavedChannel) {
      richDraftLastSavedChannel.close();
      richDraftLastSavedChannel = undefined;
    }
  };
}

function publishRichDraftLastSavedChange(
  change: RichDraftLastSavedChange,
): void {
  const channel = getRichDraftLastSavedChannel();
  if (channel) {
    channel.postMessage(change);
    return;
  }
  if (typeof window === "undefined") return;
  try {
    richDraftLastSavedSignalCounter += 1;
    window.localStorage.setItem(
      RICH_DRAFT_LAST_SAVED_SIGNAL_KEY,
      JSON.stringify({
        ...change,
        signal: richDraftLastSavedSignalCounter,
      }),
    );
  } catch {
    // The metadata write already succeeded; a blocked fallback signal is safe
    // to ignore because it must not turn a successful save into a failure.
  }
}

export function getRichDraftLastSavedAt(
  generationId: string,
): string | undefined {
  return getRichDraftLastSavedTimes()[generationId];
}

export function setRichDraftLastSavedAt(
  generationId: string,
  lastSavedAt: string,
): boolean {
  const times = getRichDraftLastSavedTimes();
  times[generationId] = lastSavedAt;
  const saved = setRichDraftLastSavedTimes(times);
  if (saved) {
    publishRichDraftLastSavedChange({ generationId, lastSavedAt });
  }
  return saved;
}

export function clearRichDraftLastSavedAt(generationId: string): void {
  const times = getRichDraftLastSavedTimes();
  delete times[generationId];
  if (setRichDraftLastSavedTimes(times)) {
    publishRichDraftLastSavedChange({ generationId });
  }
}

function getRichDraftSaveFailures(): Map<string, string | undefined> {
  const storage = browserRecoveryStorage();
  if (!storage) return new Map();
  try {
    const raw = storage.getItem(RICH_DRAFT_SAVE_FAILURE_STORAGE_KEY);
    if (!raw) return new Map();
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return new Map(
        parsed
          .filter((id): id is string => typeof id === "string")
          .map((id) => [id, undefined]),
      );
    }
    if (typeof parsed !== "object" || parsed === null) return new Map();
    return new Map(
      Object.entries(parsed).flatMap(([id, failedAt]) =>
        RecordIdSchema.safeParse(id).success &&
        TimestampSchema.safeParse(failedAt).success
          ? [[id, failedAt as string]]
          : [],
      ),
    );
  } catch {
    return new Map();
  }
}

function setRichDraftSaveFailures(
  failures: Map<string, string | undefined>,
): boolean {
  const storage = browserRecoveryStorage();
  if (!storage) return false;
  try {
    if (failures.size === 0) {
      storage.removeItem(RICH_DRAFT_SAVE_FAILURE_STORAGE_KEY);
    } else {
      storage.setItem(
        RICH_DRAFT_SAVE_FAILURE_STORAGE_KEY,
        JSON.stringify(
          Object.fromEntries(
            [...failures].map(([id, failedAt]) => [
              id,
              failedAt ?? new Date().toISOString(),
            ]),
          ),
        ),
      );
    }
    return true;
  } catch {
    // A blocked recovery write must not replace the actual save error.
    return false;
  }
}

export function hasRichDraftSaveFailure(generationId: string): boolean {
  return getRichDraftSaveFailures().has(generationId);
}

export function getRichDraftSaveFailureAt(
  generationId: string,
): string | undefined {
  return getRichDraftSaveFailures().get(generationId);
}

export function markRichDraftSaveFailure(
  generationId: string,
  failedAt = new Date().toISOString(),
): void {
  const failures = getRichDraftSaveFailures();
  failures.set(generationId, failedAt);
  setRichDraftSaveFailures(failures);
}

export function clearRichDraftSaveFailure(generationId: string): void {
  const failures = getRichDraftSaveFailures();
  failures.delete(generationId);
  setRichDraftSaveFailures(failures);
}

const pendingRichDraftAutosaveCleanups = new Set<string>();
let richDraftAutosaveCleanupRetryTimer:
  | ReturnType<typeof setTimeout>
  | undefined;
let richDraftAutosaveCleanupRetryCount = 0;

function clearRichDraftAutosaveCleanupRetryTimer(): void {
  if (richDraftAutosaveCleanupRetryTimer === undefined) return;
  clearTimeout(richDraftAutosaveCleanupRetryTimer);
  richDraftAutosaveCleanupRetryTimer = undefined;
}

function resetRichDraftAutosaveCleanupRetryState(): void {
  richDraftAutosaveCleanupRetryCount = 0;
  clearRichDraftAutosaveCleanupRetryTimer();
}

function attemptRichDraftAutosaveMetadataCleanup(generationId: string): boolean {
  const clearedLastSavedAt = (() => {
    const times = getRichDraftLastSavedTimes();
    delete times[generationId];
    const saved = setRichDraftLastSavedTimes(times);
    if (saved) {
      publishRichDraftLastSavedChange({ generationId });
    }
    return saved;
  })();
  const clearedSaveFailure = (() => {
    const failures = getRichDraftSaveFailures();
    failures.delete(generationId);
    return setRichDraftSaveFailures(failures);
  })();
  return clearedLastSavedAt && clearedSaveFailure;
}

function retryPendingRichDraftAutosaveCleanups(): void {
  clearRichDraftAutosaveCleanupRetryTimer();
  richDraftAutosaveCleanupRetryTimer = undefined;
  for (const generationId of pendingRichDraftAutosaveCleanups) {
    if (attemptRichDraftAutosaveMetadataCleanup(generationId)) {
      pendingRichDraftAutosaveCleanups.delete(generationId);
    }
  }
  if (pendingRichDraftAutosaveCleanups.size > 0) {
    richDraftAutosaveCleanupRetryCount += 1;
    scheduleRichDraftAutosaveCleanupRetry();
  } else {
    resetRichDraftAutosaveCleanupRetryState();
  }
}

function scheduleRichDraftAutosaveCleanupRetry(): void {
  if (
    richDraftAutosaveCleanupRetryTimer !== undefined ||
    pendingRichDraftAutosaveCleanups.size === 0 ||
    typeof window === "undefined"
  ) {
    return;
  }
  if (
    richDraftAutosaveCleanupRetryCount >=
    RICH_DRAFT_AUTOSAVE_CLEANUP_MAX_AUTOMATED_RETRIES
  ) {
    return;
  }
  const delay =
    RICH_DRAFT_AUTOSAVE_CLEANUP_RETRY_DELAY_MS *
    2 ** (richDraftAutosaveCleanupRetryCount - 1);
  richDraftAutosaveCleanupRetryTimer = setTimeout(
    retryPendingRichDraftAutosaveCleanups,
    delay,
  );
}

export function clearRichDraftAutosaveMetadata(generationId: string): void {
  if (attemptRichDraftAutosaveMetadataCleanup(generationId)) {
    pendingRichDraftAutosaveCleanups.delete(generationId);
    if (pendingRichDraftAutosaveCleanups.size === 0) {
      resetRichDraftAutosaveCleanupRetryState();
    }
    return;
  }
  pendingRichDraftAutosaveCleanups.add(generationId);
  richDraftAutosaveCleanupRetryCount += 1;
  scheduleRichDraftAutosaveCleanupRetry();
}

export function retryRichDraftAutosaveMetadataCleanup(): void {
  if (pendingRichDraftAutosaveCleanups.size === 0) return;
  retryPendingRichDraftAutosaveCleanups();
}

export interface LocalStoreOptions {
  indexedDB?: IDBFactory;
  databaseName?: string;
  now?: () => string;
  idFactory?: () => string;
}

export interface LocalStore {
  createProfile(input: CreateProfileInput): Promise<Profile>;
  getProfile(id: string): Promise<Profile | undefined>;
  listProfiles(): Promise<Profile[]>;
  updateProfile(
    id: string,
    input: UpdateProfileInput,
    options?: LibraryRecordSaveOptions,
  ): Promise<Profile>;
  deleteProfile(id: string, options?: LibraryRecordSaveOptions): Promise<void>;

  createResume(input: CreateResumeInput): Promise<Resume>;
  getResume(id: string): Promise<Resume | undefined>;
  listResumes(profileId?: string): Promise<Resume[]>;
  updateResume(
    id: string,
    input: UpdateResumeInput,
    options?: LibraryRecordSaveOptions,
  ): Promise<Resume>;
  deleteResume(id: string, options?: LibraryRecordSaveOptions): Promise<void>;

  createJobDescription(input: CreateJobDescriptionInput): Promise<JobDescription>;
  getJobDescription(id: string): Promise<JobDescription | undefined>;
  listJobDescriptions(): Promise<JobDescription[]>;
  updateJobDescription(
    id: string,
    input: UpdateJobDescriptionInput,
    options?: LibraryRecordSaveOptions,
  ): Promise<JobDescription>;
  deleteJobDescription(
    id: string,
    options?: LibraryRecordSaveOptions,
  ): Promise<void>;

  createGeneration(input: CreateGenerationInput): Promise<Generation>;
  getGeneration(id: string): Promise<Generation | undefined>;
  listGenerations(filters?: {
    profileId?: string;
    jdId?: string;
  }): Promise<Generation[]>;
  updateGeneration(
    id: string,
    input: UpdateGenerationInput,
    options?: LibraryRecordSaveOptions,
  ): Promise<Generation>;
  invalidateAtsReports(
    profileId: string,
    jdId: string,
  ): Promise<Generation[]>;
  deleteGeneration(
    id: string,
    options?: LibraryRecordSaveOptions,
  ): Promise<void>;
  restoreGeneration(
    generation: Generation,
    options?: LibraryRecordSaveOptions,
  ): Promise<Generation>;

  getWorkspaceDraft(): Promise<WorkspaceDraft | undefined>;
  getWorkspaceSnapshot(): Promise<WorkspaceSnapshot>;
  saveWorkspaceDraft(
    input: WorkspaceDraftInput,
    options?: WorkspaceDraftSaveOptions,
  ): Promise<WorkspaceDraft>;
  subscribeToWorkspaceDraft(listener: WorkspaceDraftListener): () => void;
  subscribeToLibrary(listener: LibraryListener): () => void;
  deleteWorkspaceDraft(): Promise<void>;
  exportWorkspaceBackup(): Promise<WorkspaceBackup>;
  importWorkspaceBackup(input: unknown): Promise<void>;
}

const defaultNow = () => new Date().toISOString();

function defaultIdFactory(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }

  throw new Error("This browser does not support secure local record IDs.");
}

function getIndexedDbFactory(factory?: IDBFactory): IDBFactory {
  const browserIndexedDb =
    factory ??
    (typeof indexedDB === "undefined" ? undefined : indexedDB);

  if (!browserIndexedDb) {
    throw new LocalStorageError("unavailable");
  }

  return browserIndexedDb;
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(asLocalStorageError(request.error));
  });
}

function openDatabase(
  factory: IDBFactory,
  databaseName: string,
): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(databaseName, LOCAL_DATABASE_VERSION);

    request.onupgradeneeded = () => {
      const database = request.result;
      const createStore = (name: StoreName) => {
        if (!database.objectStoreNames.contains(name)) {
          database.createObjectStore(name, { keyPath: "id" });
        }
      };

      createStore(LOCAL_STORE_NAMES.profiles);
      createStore(LOCAL_STORE_NAMES.resumes);
      createStore(LOCAL_STORE_NAMES.jdHistory);
      createStore(LOCAL_STORE_NAMES.generations);
      createStore(LOCAL_STORE_NAMES.drafts);

      const resumes = request.transaction?.objectStore(
        LOCAL_STORE_NAMES.resumes,
      );
      if (resumes && !resumes.indexNames.contains("profileId")) {
        resumes.createIndex("profileId", "profileId", { unique: false });
      }

      const generations = request.transaction?.objectStore(
        LOCAL_STORE_NAMES.generations,
      );
      if (generations) {
        if (!generations.indexNames.contains("profileId")) {
          generations.createIndex("profileId", "profileId", { unique: false });
        }
        if (!generations.indexNames.contains("jdId")) {
          generations.createIndex("jdId", "jdId", { unique: false });
        }
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(asLocalStorageError(request.error));
    request.onblocked = () =>
      reject(new LocalStorageError("blocked"));
  });
}

function runTransaction<T>(
  database: IDBDatabase,
  storeNames: StoreName | StoreName[],
  mode: IDBTransactionMode,
  operation: (transaction: IDBTransaction) => T,
): Promise<T> {
  return new Promise((resolve, reject) => {
    let result: T;
    let transaction: IDBTransaction;

    try {
      transaction = database.transaction(storeNames, mode);
      result = operation(transaction);
    } catch (error) {
      reject(asLocalStorageError(error));
      return;
    }

    transaction.oncomplete = () => resolve(result);
    transaction.onerror = () =>
      reject(asLocalStorageError(transaction.error));
    transaction.onabort = () =>
      reject(asLocalStorageError(transaction.error));
  });
}

function sortByCreatedAt<T extends { createdAt: string; id: string }>(
  records: T[],
): T[] {
  return records.sort(
    (left, right) =>
      right.createdAt.localeCompare(left.createdAt) ||
      right.id.localeCompare(left.id),
  );
}

function sortByUpdatedAt<T extends { updatedAt: string }>(records: T[]): T[] {
  return records.sort((left, right) =>
    right.updatedAt.localeCompare(left.updatedAt),
  );
}

function recordsMatch(left: LibraryRecord, right: LibraryRecord): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function normalizeRecordLabel(label: string | undefined): string | undefined {
  const normalized = RecordLabelSchema.parse(label);
  return normalized && normalized.length > 0 ? normalized : undefined;
}

function normalizeWorkspaceDraft(draft: WorkspaceDraft): WorkspaceDraft {
  const resumeRichText = normalizeRichText(draft.resumeRichText);
  const jobDescriptionRichText = normalizeRichText(
    draft.jobDescriptionRichText,
  );
  const normalized = {
    ...draft,
    ...(resumeRichText ? { resumeRichText } : { resumeRichText: undefined }),
    ...(jobDescriptionRichText
      ? { jobDescriptionRichText }
      : { jobDescriptionRichText: undefined }),
  };
  Object.defineProperty(normalized, "revision", {
    configurable: true,
    enumerable: false,
    value: draft.revision ?? 0,
    writable: true,
  });
  return normalized;
}

function hasDuplicateIds(records: Array<{ id: string }>): boolean {
  return new Set(records.map((record) => record.id)).size !== records.length;
}

export function parseWorkspaceBackup(input: unknown): WorkspaceBackup {
  const parsed = WorkspaceBackupSchema.safeParse(input);
  if (!parsed.success) throw new WorkspaceBackupValidationError();

  const backup = parsed.data;
  if (
    hasDuplicateIds(backup.profiles) ||
    hasDuplicateIds(backup.resumes) ||
    hasDuplicateIds(backup.jobDescriptions) ||
    hasDuplicateIds(backup.generations)
  ) {
    throw new WorkspaceBackupValidationError();
  }

  const profileIds = new Set(backup.profiles.map((profile) => profile.id));
  const resumeIds = new Set(backup.resumes.map((resume) => resume.id));
  const jobDescriptionIds = new Set(
    backup.jobDescriptions.map((jobDescription) => jobDescription.id),
  );

  if (
    backup.resumes.some(
      (resume) => resume.profileId && !profileIds.has(resume.profileId),
    ) ||
    backup.generations.some(
      (generation) =>
        (generation.profileId && !profileIds.has(generation.profileId)) ||
        !jobDescriptionIds.has(generation.jdId),
    ) ||
    (backup.draft?.profileId && !profileIds.has(backup.draft.profileId)) ||
    (backup.draft?.resumeId && !resumeIds.has(backup.draft.resumeId)) ||
    (backup.draft?.jdId && !jobDescriptionIds.has(backup.draft.jdId))
  ) {
    throw new WorkspaceBackupValidationError();
  }

  return {
    ...backup,
    resumes: backup.resumes.map((resume) => {
      const richText = normalizeRichText(resume.richText);
      return {
        ...resume,
        ...(richText ? { richText } : { richText: undefined }),
      };
    }),
    jobDescriptions: backup.jobDescriptions.map((jobDescription) => {
      const richText = normalizeRichText(jobDescription.richText);
      return {
        ...jobDescription,
        ...(richText ? { richText } : { richText: undefined }),
      };
    }),
    ...(backup.draft
      ? { draft: normalizeWorkspaceDraft(backup.draft) }
      : {}),
  };
}

export function createLocalStore(options: LocalStoreOptions = {}): LocalStore {
  const databaseName = options.databaseName ?? LOCAL_DATABASE_NAME;
  const now = options.now ?? defaultNow;
  const idFactory = options.idFactory ?? defaultIdFactory;
  let databasePromise: Promise<IDBDatabase> | undefined;

  const getDatabase = () => {
    if (!databasePromise) {
      databasePromise = openDatabase(
        getIndexedDbFactory(options.indexedDB),
        databaseName,
      ).catch((error) => {
        // A browser can temporarily reject an open while storage is blocked
        // or unavailable. Do not cache that failure forever: a later retry
        // should be able to observe a newly available storage policy.
        databasePromise = undefined;
        throw error;
      });
    }
    return databasePromise;
  };

  const draftListeners = new Set<WorkspaceDraftListener>();
  const draftChannelName = `${databaseName}:workspace-draft`;
  const draftStorageSignalKey = `${draftChannelName}:updated`;
  let draftChannel: BroadcastChannel | undefined;
  let storageListenerAttached = false;
  const draftSignalValue = (draft: WorkspaceDraft) =>
    `${draft.revision}:${draft.updatedAt}`;

  const libraryListeners = new Set<LibraryListener>();
  const libraryChannelName = `${databaseName}:library`;
  const libraryStorageSignalKey = `${libraryChannelName}:updated`;
  let libraryChannel: BroadcastChannel | undefined;
  let libraryStorageListenerAttached = false;
  let librarySignalCounter = 0;

  /**
   * IndexedDB does not notify other tabs when a record changes. Broadcast the
   * committed snapshot (with a storage-event fallback) so each workspace can
   * compare it with its local edits. App-level writes also provide the last
   * seen revision, which turns a stale tab write into an explicit conflict
   * instead of silently replacing newer text.
   */
  const notifyDraftListeners = (draft: WorkspaceDraft) => {
    for (const listener of draftListeners) listener(draft);
  };

  const getDraftChannel = () => {
    if (
      !draftChannel &&
      typeof window !== "undefined" &&
      typeof BroadcastChannel !== "undefined"
    ) {
      draftChannel = new BroadcastChannel(draftChannelName);
      draftChannel.onmessage = (event: MessageEvent<unknown>) => {
        const data = event.data;
        if (
          typeof data === "object" &&
          data !== null &&
          "type" in data &&
          data.type === "workspace-draft-updated" &&
          "draft" in data &&
          data.draft &&
          typeof data.draft === "object"
        ) {
          notifyDraftListeners(data.draft as WorkspaceDraft);
        }
      };
    }
    return draftChannel;
  };

  const handleStorageSignal = (event: StorageEvent) => {
    if (event.key !== draftStorageSignalKey || !event.newValue) return;
    void getWorkspaceDraft().then((draft) => {
      if (draft && draftSignalValue(draft) === event.newValue) {
        notifyDraftListeners(draft);
      }
    });
  };

  const subscribeToWorkspaceDraft = (listener: WorkspaceDraftListener) => {
    draftListeners.add(listener);
    getDraftChannel();
    if (!storageListenerAttached && typeof window !== "undefined") {
      window.addEventListener("storage", handleStorageSignal);
      storageListenerAttached = true;
    }
    return () => {
      draftListeners.delete(listener);
      if (
        draftListeners.size === 0 &&
        storageListenerAttached &&
        typeof window !== "undefined"
      ) {
        window.removeEventListener("storage", handleStorageSignal);
        storageListenerAttached = false;
      }
      if (draftListeners.size === 0 && draftChannel) {
        draftChannel.close();
        draftChannel = undefined;
      }
    };
  };

  const getLibraryChannel = () => {
    if (
      !libraryChannel &&
      typeof window !== "undefined" &&
      typeof BroadcastChannel !== "undefined"
    ) {
      libraryChannel = new BroadcastChannel(libraryChannelName);
      libraryChannel.onmessage = (event: MessageEvent<unknown>) => {
        const change = event.data;
        if (
          typeof change === "object" &&
          change !== null &&
          "type" in change &&
          change.type === "library-record-changed" &&
          "recordType" in change &&
          "operation" in change &&
          "id" in change &&
          typeof change.recordType === "string" &&
          typeof change.operation === "string" &&
          typeof change.id === "string"
        ) {
          for (const listener of libraryListeners) {
            listener(change as LibraryChange);
          }
        }
      };
    }
    return libraryChannel;
  };

  const getLibraryRecord = async (
    recordType: LibraryRecordType,
    id: string,
  ): Promise<LibraryRecord | undefined> => {
    if (recordType === "profile") return getProfile(id);
    if (recordType === "resume") return getResume(id);
    if (recordType === "jobDescription") return getJobDescription(id);
    return getGeneration(id);
  };

  const handleLibraryStorageSignal = (event: StorageEvent) => {
    if (event.key !== libraryStorageSignalKey || !event.newValue) return;
    let change: LibraryChange;
    try {
      change = JSON.parse(event.newValue) as LibraryChange;
    } catch {
      return;
    }
    if (
      change?.type !== "library-record-changed" ||
      typeof change.recordType !== "string" ||
      typeof change.operation !== "string" ||
      typeof change.id !== "string"
    ) {
      return;
    }
    if (change.operation === "deleted") {
      for (const listener of libraryListeners) listener(change);
      return;
    }
    void getLibraryRecord(change.recordType, change.id).then((record) => {
      if (!record) return;
      for (const listener of libraryListeners) {
        listener({ ...change, record });
      }
    });
  };

  const subscribeToLibrary = (listener: LibraryListener) => {
    libraryListeners.add(listener);
    getLibraryChannel();
    if (!libraryStorageListenerAttached && typeof window !== "undefined") {
      window.addEventListener("storage", handleLibraryStorageSignal);
      libraryStorageListenerAttached = true;
    }
    return () => {
      libraryListeners.delete(listener);
      if (
        libraryListeners.size === 0 &&
        libraryStorageListenerAttached &&
        typeof window !== "undefined"
      ) {
        window.removeEventListener("storage", handleLibraryStorageSignal);
        libraryStorageListenerAttached = false;
      }
      if (libraryListeners.size === 0 && libraryChannel) {
        libraryChannel.close();
        libraryChannel = undefined;
      }
    };
  };

  const publishLibraryChange = (change: LibraryChange) => {
    const channel = getLibraryChannel();
    if (channel) {
      channel.postMessage(change);
      return;
    }
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(
        libraryStorageSignalKey,
        JSON.stringify({ ...change, signal: ++librarySignalCounter }),
      );
    } catch {
      // A blocked fallback must not make a successful IndexedDB write fail.
    }
  };

  const getRecord = async <Name extends StoreName>(
    storeName: Name,
    id: string,
  ): Promise<StoreRecordMap[Name] | undefined> => {
    const database = await getDatabase();
    return requestResult(
      transactionRequest(
        database,
        storeName,
        "readonly",
        (transaction) => transaction.objectStore(storeName).get(id),
      ),
    ) as Promise<StoreRecordMap[Name] | undefined>;
  };

  const putRecord = async <Name extends StoreName>(
    storeName: Name,
    record: StoreRecordMap[Name],
  ): Promise<void> => {
    const database = await getDatabase();
    await runTransaction(database, storeName, "readwrite", (transaction) => {
      transaction.objectStore(storeName).put(record);
    });
  };

  const deleteRecord = async (
    storeName: StoreName,
    id: string,
    options?: LibraryRecordSaveOptions,
  ) => {
    const database = await getDatabase();
    let conflict: LibraryRecordConflictError | undefined;
    await runTransaction(database, storeName, "readwrite", (transaction) => {
      const store = transaction.objectStore(storeName);
      const request = store.get(id);
      request.onsuccess = () => {
        const existing = request.result as LibraryRecord | undefined;
        if (
          options?.expectedRecord &&
          (!existing || !recordsMatch(existing, options.expectedRecord))
        ) {
          conflict = new LibraryRecordConflictError(existing);
          return;
        }
        store.delete(id);
      };
      return undefined;
    });
    if (conflict) throw conflict;
  };

  const updateRecord = async <Name extends StoreName>(
    storeName: Name,
    id: string,
    options: LibraryRecordSaveOptions | undefined,
    build: (existing: StoreRecordMap[Name]) => StoreRecordMap[Name],
  ): Promise<StoreRecordMap[Name]> => {
    const database = await getDatabase();
    let updated: StoreRecordMap[Name] | undefined;
    let failure: Error | undefined;
    await runTransaction(database, storeName, "readwrite", (transaction) => {
      const store = transaction.objectStore(storeName);
      const request = store.get(id);
      request.onsuccess = () => {
        const existing = request.result as StoreRecordMap[Name] | undefined;
        if (!existing) {
          failure = new LibraryRecordNotFoundError();
          return;
        }
        if (
          options?.expectedRecord &&
          !recordsMatch(existing as LibraryRecord, options.expectedRecord)
        ) {
          failure = new LibraryRecordConflictError(existing as LibraryRecord);
          return;
        }
        updated = build(existing);
        store.put(updated);
      };
      return undefined;
    });
    if (failure) throw failure;
    if (!updated) throw new LocalStorageError("temporary");
    return updated;
  };

  const getAllRecords = async <Name extends StoreName>(
    storeName: Name,
  ): Promise<StoreRecordMap[Name][]> => {
    const database = await getDatabase();
    const request = transactionRequest(
      database,
      storeName,
      "readonly",
      (transaction) => transaction.objectStore(storeName).getAll(),
    );
    return (await requestResult(request)) as StoreRecordMap[Name][];
  };

  const getIndexRecords = async <Name extends StoreName>(
    storeName: Name,
    indexName: string,
    value: string,
  ): Promise<StoreRecordMap[Name][]> => {
    const database = await getDatabase();
    const request = transactionRequest(
      database,
      storeName,
      "readonly",
      (transaction) =>
        transaction.objectStore(storeName).index(indexName).getAll(value),
    );
    return (await requestResult(request)) as StoreRecordMap[Name][];
  };

  const getWorkspaceSnapshot = (): Promise<WorkspaceSnapshot> => {
    return new Promise((resolve, reject) => {
      let draft: WorkspaceDraft | undefined;
      let profile: Profile | undefined;
      let resume: Resume | undefined;
      let jobDescription: JobDescription | undefined;
      let generations: Generation[] = [];
      let transaction: IDBTransaction;

      try {
        const databasePromise = getDatabase();
        void databasePromise.then((database) => {
          transaction = database.transaction(
            [
              LOCAL_STORE_NAMES.drafts,
              LOCAL_STORE_NAMES.profiles,
              LOCAL_STORE_NAMES.resumes,
              LOCAL_STORE_NAMES.jdHistory,
              LOCAL_STORE_NAMES.generations,
            ],
            "readonly",
          );

          const draftRequest = transaction
            .objectStore(LOCAL_STORE_NAMES.drafts)
            .get("active");
          draftRequest.onsuccess = () => {
            const storedDraft = draftRequest.result as WorkspaceDraft | undefined;
            draft = storedDraft ? normalizeWorkspaceDraft(storedDraft) : undefined;
            if (!draft) return;

            if (draft.profileId) {
              const request = transaction
                .objectStore(LOCAL_STORE_NAMES.profiles)
                .get(draft.profileId);
              request.onsuccess = () => {
                profile = request.result as Profile | undefined;
              };
            }
            if (draft.resumeId) {
              const request = transaction
                .objectStore(LOCAL_STORE_NAMES.resumes)
                .get(draft.resumeId);
              request.onsuccess = () => {
                resume = request.result as Resume | undefined;
              };
            }
            if (draft.jdId) {
              const request = transaction
                .objectStore(LOCAL_STORE_NAMES.jdHistory)
                .get(draft.jdId);
              request.onsuccess = () => {
                jobDescription = request.result as JobDescription | undefined;
              };
            }
            if (draft.jdId) {
              const generationStore = transaction.objectStore(
                LOCAL_STORE_NAMES.generations,
              );
              const request = draft.profileId
                ? generationStore.index("profileId").getAll(draft.profileId)
                : generationStore.getAll();
              request.onsuccess = () => {
                generations = (request.result as Generation[]).filter(
                  (generation) => generation.jdId === draft?.jdId,
                );
                generations = sortByCreatedAt(generations);
              };
            }
          };
          transaction.oncomplete = () => {
            resolve({
              draft,
              profile,
              resume,
              jobDescription,
              generations,
            });
          };
          transaction.onerror = () =>
            reject(asLocalStorageError(transaction.error));
          transaction.onabort = () =>
            reject(asLocalStorageError(transaction.error));
        }).catch((error: unknown) => reject(asLocalStorageError(error)));
      } catch (error) {
        reject(asLocalStorageError(error));
      }
    });
  };

  const createProfile = async (input: CreateProfileInput): Promise<Profile> => {
    const timestamp = now();
    const profile: Profile = {
      ...input,
      id: idFactory(),
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    await putRecord(LOCAL_STORE_NAMES.profiles, profile);
    publishLibraryChange({
      type: "library-record-changed",
      recordType: "profile",
      operation: "created",
      id: profile.id,
      record: profile,
    });
    return profile;
  };

  const getProfile = (id: string) =>
    getRecord(LOCAL_STORE_NAMES.profiles, id) as Promise<Profile | undefined>;

  const listProfiles = async () =>
    sortByUpdatedAt(
      await getAllRecords(LOCAL_STORE_NAMES.profiles),
    ) as Profile[];

  const updateProfile = async (
    id: string,
    input: UpdateProfileInput,
    options?: LibraryRecordSaveOptions,
  ): Promise<Profile> => {
    const profile = await updateRecord(
      LOCAL_STORE_NAMES.profiles,
      id,
      options,
      (existing) => ({
        ...existing,
        ...input,
        id: existing.id,
        createdAt: existing.createdAt,
        updatedAt: now(),
      }),
    );
    publishLibraryChange({
      type: "library-record-changed",
      recordType: "profile",
      operation: "updated",
      id: profile.id,
      record: profile,
    });
    return profile;
  };

  const deleteProfile = async (
    id: string,
    options?: LibraryRecordSaveOptions,
  ): Promise<void> => {
    const existing = await getProfile(id);
    if (!existing) {
      if (options?.expectedRecord) throw new LibraryRecordConflictError();
      return;
    }
    if (
      options?.expectedRecord &&
      !recordsMatch(existing, options.expectedRecord)
    ) {
      throw new LibraryRecordConflictError(existing);
    }

    const [resumes, generations, database] = await Promise.all([
      getIndexRecords(LOCAL_STORE_NAMES.resumes, "profileId", id),
      getIndexRecords(LOCAL_STORE_NAMES.generations, "profileId", id),
      getDatabase(),
    ]);
    let conflict: LibraryRecordConflictError | undefined;
    await runTransaction(
      database,
      [
        LOCAL_STORE_NAMES.profiles,
        LOCAL_STORE_NAMES.resumes,
        LOCAL_STORE_NAMES.generations,
      ],
      "readwrite",
      (transaction) => {
        const removeRecords = () => {
          transaction.objectStore(LOCAL_STORE_NAMES.profiles).delete(id);
          for (const resume of resumes) {
            transaction.objectStore(LOCAL_STORE_NAMES.resumes).delete(resume.id);
          }
          for (const generation of generations) {
            transaction
              .objectStore(LOCAL_STORE_NAMES.generations)
              .delete(generation.id);
          }
        };
        if (!options?.expectedRecord) {
          removeRecords();
          return;
        }
        const request = transaction
          .objectStore(LOCAL_STORE_NAMES.profiles)
          .get(id);
        request.onsuccess = () => {
          const current = request.result as Profile | undefined;
          if (!current || !recordsMatch(current, options.expectedRecord!)) {
            conflict = new LibraryRecordConflictError(current);
            return;
          }
          removeRecords();
        };
      },
    );
    if (conflict) throw conflict;
    publishLibraryChange({
      type: "library-record-changed",
      recordType: "profile",
      operation: "deleted",
      id,
    });
    for (const resume of resumes) {
      publishLibraryChange({
        type: "library-record-changed",
        recordType: "resume",
        operation: "deleted",
        id: resume.id,
      });
    }
    for (const generation of generations) {
      clearRichDraftAutosaveMetadata(generation.id);
      publishLibraryChange({
        type: "library-record-changed",
        recordType: "generation",
        operation: "deleted",
        id: generation.id,
      });
    }
  };

  const createResume = async (input: CreateResumeInput): Promise<Resume> => {
    if (input.profileId && !(await getProfile(input.profileId))) {
      throw new Error(`Profile "${input.profileId}" was not found.`);
    }
    const { label, ...resumeInput } = input;
    const resume = ResumeSchema.parse({
      ...resumeInput,
      ...(normalizeRichText(input.richText)
        ? { richText: normalizeRichText(input.richText) }
        : {}),
      ...(normalizeRecordLabel(label)
        ? { label: normalizeRecordLabel(label) }
        : {}),
      id: idFactory(),
      createdAt: now(),
    }) as Resume;
    await putRecord(LOCAL_STORE_NAMES.resumes, resume);
    publishLibraryChange({
      type: "library-record-changed",
      recordType: "resume",
      operation: "created",
      id: resume.id,
      record: resume,
    });
    return resume;
  };

  const getResume = (id: string) =>
    getRecord(LOCAL_STORE_NAMES.resumes, id) as Promise<Resume | undefined>;

  const listResumes = async (profileId?: string) => {
    const resumes = profileId
      ? await getIndexRecords(LOCAL_STORE_NAMES.resumes, "profileId", profileId)
      : await getAllRecords(LOCAL_STORE_NAMES.resumes);
    return sortByCreatedAt(resumes) as Resume[];
  };

  const updateResume = async (
    id: string,
    input: UpdateResumeInput,
    options?: LibraryRecordSaveOptions,
  ): Promise<Resume> => {
    const existing = await getResume(id);
    if (!existing) throw new Error(`Resume "${id}" was not found.`);
    if (input.profileId && !(await getProfile(input.profileId))) {
      throw new Error(`Profile "${input.profileId}" was not found.`);
    }
    const resume = await updateRecord(
      LOCAL_STORE_NAMES.resumes,
      id,
      options,
      (current) => {
        const { profileId, label, richText, ...rest } = input;
        const currentWithoutLabel =
          label === undefined
            ? current
            : Object.fromEntries(
                Object.entries(current).filter(([key]) => key !== "label"),
              );
        const updated = {
          ...currentWithoutLabel,
          ...rest,
          ...(richText === null
            ? { richText: undefined }
            : richText !== undefined
              ? normalizeRichText(richText)
                ? { richText: normalizeRichText(richText) }
                : { richText: undefined }
              : {}),
          ...(label !== undefined
            ? normalizeRecordLabel(label)
              ? { label: normalizeRecordLabel(label) }
              : { label: undefined }
            : {}),
          ...(profileId === null
            ? { profileId: undefined }
            : profileId
              ? { profileId }
              : {}),
          id: current.id,
          createdAt: current.createdAt,
        };
        return ResumeSchema.parse(updated) as Resume;
      },
    );
    publishLibraryChange({
      type: "library-record-changed",
      recordType: "resume",
      operation: "updated",
      id: resume.id,
      record: resume,
    });
    return resume;
  };

  const deleteResume = async (
    id: string,
    options?: LibraryRecordSaveOptions,
  ) => {
    const existing = await getResume(id);
    if (!existing) {
      if (options?.expectedRecord) throw new LibraryRecordConflictError();
      return;
    }
    await deleteRecord(LOCAL_STORE_NAMES.resumes, id, options);
    publishLibraryChange({
      type: "library-record-changed",
      recordType: "resume",
      operation: "deleted",
      id,
    });
  };

  const createJobDescription = async (
    input: CreateJobDescriptionInput,
  ): Promise<JobDescription> => {
    const validatedInput = JobDescriptionSchema.omit({
      id: true,
      createdAt: true,
    }).parse(input);
    const { label, richText, ...jobInput } = validatedInput;
    const normalizedLabel = normalizeRecordLabel(label);
    const jobDescription: JobDescription = {
      ...jobInput,
      ...(normalizeRichText(richText)
        ? { richText: normalizeRichText(richText) }
        : {}),
      ...(normalizedLabel ? { label: normalizedLabel } : {}),
      id: idFactory(),
      createdAt: now(),
    };
    await putRecord(LOCAL_STORE_NAMES.jdHistory, jobDescription);
    publishLibraryChange({
      type: "library-record-changed",
      recordType: "jobDescription",
      operation: "created",
      id: jobDescription.id,
      record: jobDescription,
    });
    return jobDescription;
  };

  const getJobDescription = (id: string) =>
    getRecord(LOCAL_STORE_NAMES.jdHistory, id) as Promise<
      JobDescription | undefined
    >;

  const listJobDescriptions = async () =>
    sortByCreatedAt(
      await getAllRecords(LOCAL_STORE_NAMES.jdHistory),
    ) as JobDescription[];

  const updateJobDescription = async (
    id: string,
    input: UpdateJobDescriptionInput,
    options?: LibraryRecordSaveOptions,
  ): Promise<JobDescription> => {
    const validatedInput = JobDescriptionSchema.partial()
      .pick({ jdText: true, parsedResult: true, label: true, richText: true })
      .parse(input);
    const normalizedRichText =
      "richText" in input ? normalizeRichText(input.richText) : undefined;
    const normalizedInput = {
      ...validatedInput,
      ...("richText" in input
        ? normalizedRichText
          ? { richText: normalizedRichText }
          : { richText: undefined }
        : {}),
      ...(validatedInput.label !== undefined
        ? normalizeRecordLabel(validatedInput.label)
          ? { label: normalizeRecordLabel(validatedInput.label) }
          : { label: undefined }
        : {}),
    };
    const jobDescription = await updateRecord(
      LOCAL_STORE_NAMES.jdHistory,
      id,
      options,
      (existing) => {
        const currentWithoutLabel =
          normalizedInput.label === undefined
            ? existing
            : (Object.fromEntries(
                Object.entries(existing).filter(([key]) => key !== "label"),
              ) as JobDescription);
        const updated: JobDescription = {
          ...currentWithoutLabel,
          ...normalizedInput,
          id: existing.id,
          createdAt: existing.createdAt,
        };
        JobDescriptionSchema.parse(updated);
        return updated;
      },
    );
    publishLibraryChange({
      type: "library-record-changed",
      recordType: "jobDescription",
      operation: "updated",
      id: jobDescription.id,
      record: jobDescription,
    });
    return jobDescription;
  };

  const deleteJobDescription = async (
    id: string,
    options?: LibraryRecordSaveOptions,
  ): Promise<void> => {
    const existing = await getJobDescription(id);
    if (!existing) {
      if (options?.expectedRecord) throw new LibraryRecordConflictError();
      return;
    }
    if (
      options?.expectedRecord &&
      !recordsMatch(existing, options.expectedRecord)
    ) {
      throw new LibraryRecordConflictError(existing);
    }

    const [generations, database] = await Promise.all([
      getIndexRecords(LOCAL_STORE_NAMES.generations, "jdId", id),
      getDatabase(),
    ]);
    let conflict: LibraryRecordConflictError | undefined;
    await runTransaction(
      database,
      [LOCAL_STORE_NAMES.jdHistory, LOCAL_STORE_NAMES.generations],
      "readwrite",
      (transaction) => {
        const removeRecords = () => {
          transaction.objectStore(LOCAL_STORE_NAMES.jdHistory).delete(id);
          for (const generation of generations) {
            transaction
              .objectStore(LOCAL_STORE_NAMES.generations)
              .delete(generation.id);
          }
        };
        if (!options?.expectedRecord) {
          removeRecords();
          return;
        }
        const request = transaction
          .objectStore(LOCAL_STORE_NAMES.jdHistory)
          .get(id);
        request.onsuccess = () => {
          const current = request.result as JobDescription | undefined;
          if (!current || !recordsMatch(current, options.expectedRecord!)) {
            conflict = new LibraryRecordConflictError(current);
            return;
          }
          removeRecords();
        };
      },
    );
    if (conflict) throw conflict;
    publishLibraryChange({
      type: "library-record-changed",
      recordType: "jobDescription",
      operation: "deleted",
      id,
    });
    for (const generation of generations) {
      clearRichDraftAutosaveMetadata(generation.id);
      publishLibraryChange({
        type: "library-record-changed",
        recordType: "generation",
        operation: "deleted",
        id: generation.id,
      });
    }
  };

  const createGeneration = async (
    input: CreateGenerationInput,
  ): Promise<Generation> => {
    const [profile, jobDescription] = await Promise.all([
      input.profileId ? getProfile(input.profileId) : undefined,
      getJobDescription(input.jdId),
    ]);
    if (input.profileId && !profile) {
      throw new Error(`Profile "${input.profileId}" was not found.`);
    }
    if (!jobDescription) {
      throw new Error(`Job description "${input.jdId}" was not found.`);
    }
    const generation: Generation = {
      ...input,
      ...(input.profileId ? { profileId: input.profileId } : {}),
      id: idFactory(),
      createdAt: now(),
    };
    await putRecord(LOCAL_STORE_NAMES.generations, generation);
    publishLibraryChange({
      type: "library-record-changed",
      recordType: "generation",
      operation: "created",
      id: generation.id,
      record: generation,
    });
    return generation;
  };

  const getGeneration = (id: string) =>
    getRecord(LOCAL_STORE_NAMES.generations, id) as Promise<
      Generation | undefined
    >;

  const listGenerations = async (filters?: {
    profileId?: string;
    jdId?: string;
  }) => {
    let generations: Generation[];
    if (filters?.profileId) {
      generations = (await getIndexRecords(
        LOCAL_STORE_NAMES.generations,
        "profileId",
        filters.profileId,
      )) as Generation[];
    } else if (filters?.jdId) {
      generations = (await getIndexRecords(
        LOCAL_STORE_NAMES.generations,
        "jdId",
        filters.jdId,
      )) as Generation[];
    } else {
      generations = (await getAllRecords(
        LOCAL_STORE_NAMES.generations,
      )) as Generation[];
    }
    if (filters?.profileId && filters?.jdId) {
      generations = generations.filter(
        (generation) => generation.jdId === filters.jdId,
      );
    }
    return sortByCreatedAt(generations);
  };

  const updateGeneration = async (
    id: string,
    input: UpdateGenerationInput,
    options?: LibraryRecordSaveOptions,
  ): Promise<Generation> => {
    const generation = await updateRecord(
      LOCAL_STORE_NAMES.generations,
      id,
      options,
      (existing) => {
        const updated = {
          ...existing,
          ...input,
          id: existing.id,
          profileId: existing.profileId,
          jdId: existing.jdId,
          createdAt: existing.createdAt,
        };
        if (
          (input.content !== undefined && input.content !== existing.content) ||
          ("atsReport" in input && input.atsReport === undefined)
        ) {
          delete updated.atsReport;
        }
        return updated;
      },
    );
    publishLibraryChange({
      type: "library-record-changed",
      recordType: "generation",
      operation: "updated",
      id: generation.id,
      record: generation,
    });
    return generation;
  };

  const invalidateAtsReports = async (
    profileId: string,
    jdId: string,
  ): Promise<Generation[]> => {
    const candidates = await listGenerations({ profileId, jdId });
    const invalidated: Generation[] = [];
    for (const candidate of candidates) {
      if (!candidate.atsReport) continue;
      invalidated.push(
        await updateGeneration(
          candidate.id,
          { atsReport: undefined },
          { expectedRecord: candidate },
        ),
      );
    }
    return invalidated;
  };

  const deleteGeneration = async (
    id: string,
    options?: LibraryRecordSaveOptions,
  ) => {
    const existing = await getGeneration(id);
    if (!existing) {
      if (options?.expectedRecord) throw new LibraryRecordConflictError();
      return;
    }
    await deleteRecord(LOCAL_STORE_NAMES.generations, id, options);
    clearRichDraftAutosaveMetadata(id);
    publishLibraryChange({
      type: "library-record-changed",
      recordType: "generation",
      operation: "deleted",
      id,
    });
  };

  const restoreGeneration = async (
    generation: Generation,
    options?: LibraryRecordSaveOptions,
  ): Promise<Generation> => {
    const database = await getDatabase();
    let existing: Generation | undefined;
    let restored = false;
    let failure: Error | undefined;
    await runTransaction(
      database,
      [
        LOCAL_STORE_NAMES.generations,
        LOCAL_STORE_NAMES.profiles,
        LOCAL_STORE_NAMES.jdHistory,
      ],
      "readwrite",
      (transaction) => {
        const generationStore = transaction.objectStore(
          LOCAL_STORE_NAMES.generations,
        );
        const profileStore = transaction.objectStore(LOCAL_STORE_NAMES.profiles);
        const jobDescriptionStore = transaction.objectStore(
          LOCAL_STORE_NAMES.jdHistory,
        );
        const generationRequest = generationStore.get(generation.id);
        const profileRequest = generation.profileId
          ? profileStore.get(generation.profileId)
          : undefined;
        const jobDescriptionRequest = jobDescriptionStore.get(generation.jdId);
        let completedRequests = 0;
        let currentProfile: Profile | undefined;
        let currentJobDescription: JobDescription | undefined;
        const expectedRequests = profileRequest ? 3 : 2;

        const finishRestore = () => {
          completedRequests += 1;
          if (completedRequests !== expectedRequests) return;

          existing = generationRequest.result as Generation | undefined;
          currentProfile = profileRequest?.result as Profile | undefined;
          currentJobDescription =
            jobDescriptionRequest.result as JobDescription | undefined;

          if (
            options?.expectedRecord &&
            (!existing || !recordsMatch(existing, options.expectedRecord))
          ) {
            failure = new LibraryRecordConflictError(existing);
            return;
          }

          const missingSources: GenerationRestoreSource[] = [];
          if (generation.profileId && !currentProfile) {
            missingSources.push("profile");
          }
          if (!currentJobDescription) missingSources.push("jobDescription");
          if (missingSources.length > 0) {
            failure = new GenerationSourceMissingError(missingSources);
            return;
          }

          generationStore.put(generation);
          restored = true;
        };

        generationRequest.onsuccess = finishRestore;
        if (profileRequest) profileRequest.onsuccess = finishRestore;
        jobDescriptionRequest.onsuccess = finishRestore;
      },
    );
    if (failure) throw failure;
    if (!restored) throw new LocalStorageError("temporary");
    publishLibraryChange({
      type: "library-record-changed",
      recordType: "generation",
      operation: existing ? "updated" : "created",
      id: generation.id,
      record: generation,
    });
    return generation;
  };

  const getWorkspaceDraft = async () => {
    const draft = (await getRecord(
      LOCAL_STORE_NAMES.drafts,
      "active",
    )) as WorkspaceDraft | undefined;
    return draft
      ? normalizeWorkspaceDraft(draft)
      : undefined;
  };

  const writeWorkspaceDraft = async (
    input: WorkspaceDraftInput,
    options: WorkspaceDraftSaveOptions = {},
  ): Promise<WorkspaceDraft> => {
    const database = await getDatabase();
    return new Promise((resolve, reject) => {
      let draft: WorkspaceDraft | undefined;
      let settled = false;

      const rejectOnce = (error: unknown) => {
        if (!settled) {
          settled = true;
          reject(error);
        }
      };

      let transaction: IDBTransaction;
      try {
        transaction = database.transaction(
          LOCAL_STORE_NAMES.drafts,
          "readwrite",
        );
      } catch (error) {
        rejectOnce(asLocalStorageError(error));
        return;
      }

      const store = transaction.objectStore(LOCAL_STORE_NAMES.drafts);
      const request = store.get("active");

      request.onsuccess = () => {
        const existing = request.result as WorkspaceDraft | undefined;
        const existingDraft = existing
          ? { ...existing, revision: existing.revision ?? 0 }
          : undefined;
        if (
          (options.expectedUpdatedAt !== undefined &&
            existingDraft?.updatedAt !== options.expectedUpdatedAt) ||
          (options.expectedRevision !== undefined &&
            existingDraft?.revision !== options.expectedRevision)
        ) {
          rejectOnce(
            new WorkspaceDraftConflictError(
              existingDraft ?? {
                id: "active",
                resumeText: "",
                jobDescriptionText: "",
                updatedAt: "",
                revision: 0,
              },
            ),
          );
          return;
        }
        draft = {
          id: "active",
          resumeText: input.resumeText ?? existingDraft?.resumeText ?? "",
          jobDescriptionText:
            input.jobDescriptionText ??
            existingDraft?.jobDescriptionText ??
            "",
          ...(input.resumeRichText !== undefined
            ? input.resumeRichText
              ? { resumeRichText: normalizeRichText(input.resumeRichText) }
              : {}
            : existingDraft?.resumeRichText
              ? { resumeRichText: existingDraft.resumeRichText }
              : {}),
          ...(input.jobDescriptionRichText !== undefined
            ? input.jobDescriptionRichText
              ? {
                  jobDescriptionRichText: normalizeRichText(
                    input.jobDescriptionRichText,
                  ),
                }
              : {}
            : existingDraft?.jobDescriptionRichText
              ? { jobDescriptionRichText: existingDraft.jobDescriptionRichText }
              : {}),
          updatedAt: now(),
          revision: (existingDraft?.revision ?? 0) + 1,
        };
        for (const key of ["profileId", "resumeId", "jdId"] as const) {
          if (key in input) {
            if (input[key]) draft[key] = input[key];
            else delete draft[key];
          } else if (existingDraft?.[key]) {
            draft[key] = existingDraft[key];
          }
        }
        store.put(draft);
      };
      request.onerror = () => {
        rejectOnce(asLocalStorageError(request.error));
        transaction.abort();
      };
      transaction.oncomplete = () => {
        if (draft) {
          settled = true;
          getDraftChannel()?.postMessage({
            type: "workspace-draft-updated",
            draft,
          });
          if (!getDraftChannel() && typeof window !== "undefined") {
            try {
              window.localStorage.setItem(
                draftStorageSignalKey,
                draftSignalValue(draft),
              );
            } catch {
              // BroadcastChannel is preferred; a blocked localStorage
              // fallback must not make a successful IndexedDB write fail.
            }
          }
          resolve(draft);
        } else {
          rejectOnce(new LocalStorageError("temporary"));
        }
      };
      transaction.onerror = () =>
        rejectOnce(asLocalStorageError(transaction.error));
      transaction.onabort = () =>
        rejectOnce(asLocalStorageError(transaction.error));
    });
  };

  let draftSaveQueue: Promise<void> = Promise.resolve();
  const saveWorkspaceDraft = (
    input: WorkspaceDraftInput,
    options?: WorkspaceDraftSaveOptions,
  ): Promise<WorkspaceDraft> => {
    const save = draftSaveQueue.then(() => writeWorkspaceDraft(input, options));
    draftSaveQueue = save.then(
      () => undefined,
      () => undefined,
    );
    return save;
  };

  const deleteWorkspaceDraft = () =>
    deleteRecord(LOCAL_STORE_NAMES.drafts, "active");

  const exportWorkspaceBackup = async (): Promise<WorkspaceBackup> => {
    const [profiles, resumes, jobDescriptions, generations, draft] =
      await Promise.all([
        getAllRecords(LOCAL_STORE_NAMES.profiles),
        getAllRecords(LOCAL_STORE_NAMES.resumes),
        getAllRecords(LOCAL_STORE_NAMES.jdHistory),
        getAllRecords(LOCAL_STORE_NAMES.generations),
        getWorkspaceDraft(),
      ]);

    return WorkspaceBackupSchema.parse({
      format: WORKSPACE_BACKUP_FORMAT,
      version: WORKSPACE_BACKUP_VERSION,
      exportedAt: now(),
      profiles,
      resumes,
      jobDescriptions,
      generations,
      ...(draft ? { draft: { ...draft, revision: draft.revision } } : {}),
    });
  };

  const importWorkspaceBackup = async (input: unknown): Promise<void> => {
    const backup = parseWorkspaceBackup(input);
    const [
      previousProfiles,
      previousResumes,
      previousJobDescriptions,
      previousGenerations,
    ] = await Promise.all([
      getAllRecords(LOCAL_STORE_NAMES.profiles),
      getAllRecords(LOCAL_STORE_NAMES.resumes),
      getAllRecords(LOCAL_STORE_NAMES.jdHistory),
      getAllRecords(LOCAL_STORE_NAMES.generations),
    ]);
    const database = await getDatabase();
    await runTransaction(
      database,
      [
        LOCAL_STORE_NAMES.profiles,
        LOCAL_STORE_NAMES.resumes,
        LOCAL_STORE_NAMES.jdHistory,
        LOCAL_STORE_NAMES.generations,
        LOCAL_STORE_NAMES.drafts,
      ],
      "readwrite",
      (transaction) => {
        const stores = [
          LOCAL_STORE_NAMES.profiles,
          LOCAL_STORE_NAMES.resumes,
          LOCAL_STORE_NAMES.jdHistory,
          LOCAL_STORE_NAMES.generations,
          LOCAL_STORE_NAMES.drafts,
        ].map((storeName) => transaction.objectStore(storeName));
        for (const store of stores) store.clear();
        for (const profile of backup.profiles) {
          transaction.objectStore(LOCAL_STORE_NAMES.profiles).put(profile);
        }
        for (const resume of backup.resumes) {
          transaction.objectStore(LOCAL_STORE_NAMES.resumes).put(resume);
        }
        for (const jobDescription of backup.jobDescriptions) {
          transaction
            .objectStore(LOCAL_STORE_NAMES.jdHistory)
            .put(jobDescription);
        }
        for (const generation of backup.generations) {
          transaction
            .objectStore(LOCAL_STORE_NAMES.generations)
            .put(generation);
        }
        if (backup.draft) {
          transaction
            .objectStore(LOCAL_STORE_NAMES.drafts)
            .put({ ...backup.draft, revision: backup.draft.revision });
        }
      },
    );

    const importedGenerationIds = new Set(
      backup.generations.map((generation) => generation.id),
    );
    for (const generation of previousGenerations as Generation[]) {
      if (!importedGenerationIds.has(generation.id)) {
        clearRichDraftAutosaveMetadata(generation.id);
      }
    }

    const publishImportedRecords = <Record extends LibraryRecord>(
      recordType: LibraryRecordType,
      previous: Record[],
      next: Record[],
    ) => {
      const previousById = new Map(previous.map((record) => [record.id, record]));
      const nextIds = new Set(next.map((record) => record.id));
      for (const record of previous) {
        if (!nextIds.has(record.id)) {
          publishLibraryChange({
            type: "library-record-changed",
            recordType,
            operation: "deleted",
            id: record.id,
          });
        }
      }
      for (const record of next) {
        publishLibraryChange({
          type: "library-record-changed",
          recordType,
          operation: previousById.has(record.id) ? "updated" : "created",
          id: record.id,
          record,
        });
      }
    };

    publishImportedRecords("profile", previousProfiles as Profile[], backup.profiles);
    publishImportedRecords("resume", previousResumes as Resume[], backup.resumes);
    publishImportedRecords(
      "jobDescription",
      previousJobDescriptions as JobDescription[],
      backup.jobDescriptions,
    );
    publishImportedRecords(
      "generation",
      previousGenerations as Generation[],
      backup.generations,
    );

    if (backup.draft) {
      const draft = normalizeWorkspaceDraft({
        ...backup.draft,
        revision: backup.draft.revision,
      });
      notifyDraftListeners(draft);
      getDraftChannel()?.postMessage({
        type: "workspace-draft-updated",
        draft,
      });
      if (!getDraftChannel() && typeof window !== "undefined") {
        try {
          window.localStorage.setItem(
            draftStorageSignalKey,
            draftSignalValue(draft),
          );
        } catch {
          // BroadcastChannel is preferred; a blocked fallback must not make a
          // successful import fail.
        }
      }
    }
  };

  return {
    createProfile,
    getProfile,
    listProfiles,
    updateProfile,
    deleteProfile,
    createResume,
    getResume,
    listResumes,
    updateResume,
    deleteResume,
    createJobDescription,
    getJobDescription,
    listJobDescriptions,
    updateJobDescription,
    deleteJobDescription,
    createGeneration,
    getGeneration,
    listGenerations,
    updateGeneration,
    invalidateAtsReports,
    deleteGeneration,
    restoreGeneration,
    getWorkspaceDraft,
    getWorkspaceSnapshot,
    saveWorkspaceDraft,
    subscribeToWorkspaceDraft,
    subscribeToLibrary,
    deleteWorkspaceDraft,
    exportWorkspaceBackup,
    importWorkspaceBackup,
  };
}

function transactionRequest<T>(
  database: IDBDatabase,
  storeName: StoreName,
  mode: IDBTransactionMode,
  operation: (transaction: IDBTransaction) => IDBRequest<T>,
): IDBRequest<T> {
  try {
    const transaction = database.transaction(storeName, mode);
    const request = operation(transaction);
    transaction.onerror = () => {
      // The request's error handler reports the useful error to the caller.
    };
    return request;
  } catch (error) {
    throw asLocalStorageError(error);
  }
}

export const localStore = createLocalStore();

export const {
  createProfile,
  getProfile,
  listProfiles,
  updateProfile,
  deleteProfile,
  createResume,
  getResume,
  listResumes,
  updateResume,
  deleteResume,
  createJobDescription,
  getJobDescription,
  listJobDescriptions,
  updateJobDescription,
  deleteJobDescription,
  createGeneration,
  getGeneration,
  listGenerations,
  updateGeneration,
  invalidateAtsReports,
  deleteGeneration,
  restoreGeneration,
  getWorkspaceDraft,
  getWorkspaceSnapshot,
  saveWorkspaceDraft,
  subscribeToWorkspaceDraft,
  subscribeToLibrary,
  deleteWorkspaceDraft,
  exportWorkspaceBackup,
  importWorkspaceBackup,
} = localStore;

export type {
  AtsReport,
  GenerationType,
  ParsedJobDescription,
  ResumeSource,
};