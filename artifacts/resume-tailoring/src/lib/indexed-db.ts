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
import { JobDescriptionSchema } from "@workspace/api-zod";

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
  updatedAt: string;
  /**
   * Monotonically increases for each successful draft write. The revision and
   * timestamp let open tabs identify a newer snapshot even when writes happen
   * within the same millisecond.
   */
  revision: number;
}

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
export type UpdateResumeInput = Partial<Pick<Resume, "profileId" | "rawText" | "source">>;

export type CreateJobDescriptionInput = Omit<JobDescription, "id" | "createdAt">;
export type UpdateJobDescriptionInput = Partial<
  Pick<JobDescription, "jdText" | "parsedResult">
>;

export type CreateGenerationInput = Omit<Generation, "id" | "createdAt">;
export type UpdateGenerationInput = Partial<
  Pick<Generation, "type" | "content" | "atsReport">
>;

export type WorkspaceDraftInput = Partial<
  Omit<
    WorkspaceDraft,
    "id" | "updatedAt" | "revision" | "profileId" | "resumeId" | "jdId"
  >
> & {
  profileId?: string | null;
  resumeId?: string | null;
  jdId?: string | null;
};

export interface WorkspaceDraftSaveOptions {
  expectedUpdatedAt?: string;
  expectedRevision?: number;
}

export type WorkspaceDraftListener = (draft: WorkspaceDraft) => void;

export class WorkspaceDraftConflictError extends Error {
  readonly currentDraft: WorkspaceDraft;

  constructor(currentDraft: WorkspaceDraft) {
    super("The workspace draft was changed in another browser tab.");
    this.name = "WorkspaceDraftConflictError";
    this.currentDraft = currentDraft;
  }
}

export type LocalStorageErrorKind =
  | "quota"
  | "blocked"
  | "unavailable"
  | "temporary";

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
  updateProfile(id: string, input: UpdateProfileInput): Promise<Profile>;
  deleteProfile(id: string): Promise<void>;

  createResume(input: CreateResumeInput): Promise<Resume>;
  getResume(id: string): Promise<Resume | undefined>;
  listResumes(profileId?: string): Promise<Resume[]>;
  updateResume(id: string, input: UpdateResumeInput): Promise<Resume>;
  deleteResume(id: string): Promise<void>;

  createJobDescription(input: CreateJobDescriptionInput): Promise<JobDescription>;
  getJobDescription(id: string): Promise<JobDescription | undefined>;
  listJobDescriptions(): Promise<JobDescription[]>;
  updateJobDescription(
    id: string,
    input: UpdateJobDescriptionInput,
  ): Promise<JobDescription>;
  deleteJobDescription(id: string): Promise<void>;

  createGeneration(input: CreateGenerationInput): Promise<Generation>;
  getGeneration(id: string): Promise<Generation | undefined>;
  listGenerations(filters?: {
    profileId?: string;
    jdId?: string;
  }): Promise<Generation[]>;
  updateGeneration(id: string, input: UpdateGenerationInput): Promise<Generation>;
  deleteGeneration(id: string): Promise<void>;
  restoreGeneration(generation: Generation): Promise<Generation>;

  getWorkspaceDraft(): Promise<WorkspaceDraft | undefined>;
  saveWorkspaceDraft(
    input: WorkspaceDraftInput,
    options?: WorkspaceDraftSaveOptions,
  ): Promise<WorkspaceDraft>;
  subscribeToWorkspaceDraft(listener: WorkspaceDraftListener): () => void;
  deleteWorkspaceDraft(): Promise<void>;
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

function sortByCreatedAt<T extends { createdAt: string }>(records: T[]): T[] {
  return records.sort((left, right) =>
    right.createdAt.localeCompare(left.createdAt),
  );
}

function sortByUpdatedAt<T extends { updatedAt: string }>(records: T[]): T[] {
  return records.sort((left, right) =>
    right.updatedAt.localeCompare(left.updatedAt),
  );
}

function normalizeWorkspaceDraft(draft: WorkspaceDraft): WorkspaceDraft {
  const normalized = { ...draft };
  Object.defineProperty(normalized, "revision", {
    configurable: true,
    enumerable: false,
    value: draft.revision ?? 0,
    writable: true,
  });
  return normalized;
}

export function createLocalStore(options: LocalStoreOptions = {}): LocalStore {
  const databaseName = options.databaseName ?? LOCAL_DATABASE_NAME;
  const now = options.now ?? defaultNow;
  const idFactory = options.idFactory ?? defaultIdFactory;
  let databasePromise: Promise<IDBDatabase> | undefined;

  const getDatabase = () => {
    databasePromise ??= openDatabase(
      getIndexedDbFactory(options.indexedDB),
      databaseName,
    );
    return databasePromise;
  };

  const draftListeners = new Set<WorkspaceDraftListener>();
  const draftChannelName = `${databaseName}:workspace-draft`;
  const draftStorageSignalKey = `${draftChannelName}:updated`;
  let draftChannel: BroadcastChannel | undefined;
  let storageListenerAttached = false;
  const draftSignalValue = (draft: WorkspaceDraft) =>
    `${draft.revision}:${draft.updatedAt}`;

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

  const deleteRecord = async (storeName: StoreName, id: string) => {
    const database = await getDatabase();
    await runTransaction(database, storeName, "readwrite", (transaction) => {
      transaction.objectStore(storeName).delete(id);
    });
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

  const createProfile = async (input: CreateProfileInput): Promise<Profile> => {
    const timestamp = now();
    const profile: Profile = {
      ...input,
      id: idFactory(),
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    await putRecord(LOCAL_STORE_NAMES.profiles, profile);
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
  ): Promise<Profile> => {
    const existing = await getProfile(id);
    if (!existing) {
      throw new Error(`Profile "${id}" was not found.`);
    }
    const profile: Profile = {
      ...existing,
      ...input,
      id: existing.id,
      createdAt: existing.createdAt,
      updatedAt: now(),
    };
    await putRecord(LOCAL_STORE_NAMES.profiles, profile);
    return profile;
  };

  const deleteProfile = async (id: string): Promise<void> => {
    const existing = await getProfile(id);
    if (!existing) return;

    const [resumes, generations, database] = await Promise.all([
      getIndexRecords(LOCAL_STORE_NAMES.resumes, "profileId", id),
      getIndexRecords(LOCAL_STORE_NAMES.generations, "profileId", id),
      getDatabase(),
    ]);
    await runTransaction(
      database,
      [
        LOCAL_STORE_NAMES.profiles,
        LOCAL_STORE_NAMES.resumes,
        LOCAL_STORE_NAMES.generations,
      ],
      "readwrite",
      (transaction) => {
        transaction.objectStore(LOCAL_STORE_NAMES.profiles).delete(id);
        for (const resume of resumes) {
          transaction.objectStore(LOCAL_STORE_NAMES.resumes).delete(resume.id);
        }
        for (const generation of generations) {
          transaction
            .objectStore(LOCAL_STORE_NAMES.generations)
            .delete(generation.id);
        }
      },
    );
  };

  const createResume = async (input: CreateResumeInput): Promise<Resume> => {
    if (!(await getProfile(input.profileId))) {
      throw new Error(`Profile "${input.profileId}" was not found.`);
    }
    const resume: Resume = {
      ...input,
      id: idFactory(),
      createdAt: now(),
    };
    await putRecord(LOCAL_STORE_NAMES.resumes, resume);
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
  ): Promise<Resume> => {
    const existing = await getResume(id);
    if (!existing) {
      throw new Error(`Resume "${id}" was not found.`);
    }
    if (input.profileId && !(await getProfile(input.profileId))) {
      throw new Error(`Profile "${input.profileId}" was not found.`);
    }
    const resume: Resume = {
      ...existing,
      ...input,
      id: existing.id,
      createdAt: existing.createdAt,
    };
    await putRecord(LOCAL_STORE_NAMES.resumes, resume);
    return resume;
  };

  const deleteResume = (id: string) =>
    deleteRecord(LOCAL_STORE_NAMES.resumes, id);

  const createJobDescription = async (
    input: CreateJobDescriptionInput,
  ): Promise<JobDescription> => {
    const validatedInput = JobDescriptionSchema.omit({
      id: true,
      createdAt: true,
    }).parse(input);
    const jobDescription: JobDescription = {
      ...validatedInput,
      id: idFactory(),
      createdAt: now(),
    };
    await putRecord(LOCAL_STORE_NAMES.jdHistory, jobDescription);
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
  ): Promise<JobDescription> => {
    const existing = await getJobDescription(id);
    if (!existing) {
      throw new Error(`Job description "${id}" was not found.`);
    }
    const validatedInput = JobDescriptionSchema.partial()
      .pick({ jdText: true, parsedResult: true })
      .parse(input);
    const jobDescription: JobDescription = {
      ...existing,
      ...validatedInput,
      id: existing.id,
      createdAt: existing.createdAt,
    };
    JobDescriptionSchema.parse(jobDescription);
    await putRecord(LOCAL_STORE_NAMES.jdHistory, jobDescription);
    return jobDescription;
  };

  const deleteJobDescription = async (id: string): Promise<void> => {
    const existing = await getJobDescription(id);
    if (!existing) return;

    const [generations, database] = await Promise.all([
      getIndexRecords(LOCAL_STORE_NAMES.generations, "jdId", id),
      getDatabase(),
    ]);
    await runTransaction(
      database,
      [LOCAL_STORE_NAMES.jdHistory, LOCAL_STORE_NAMES.generations],
      "readwrite",
      (transaction) => {
        transaction.objectStore(LOCAL_STORE_NAMES.jdHistory).delete(id);
        for (const generation of generations) {
          transaction
            .objectStore(LOCAL_STORE_NAMES.generations)
            .delete(generation.id);
        }
      },
    );
  };

  const createGeneration = async (
    input: CreateGenerationInput,
  ): Promise<Generation> => {
    const [profile, jobDescription] = await Promise.all([
      getProfile(input.profileId),
      getJobDescription(input.jdId),
    ]);
    if (!profile) {
      throw new Error(`Profile "${input.profileId}" was not found.`);
    }
    if (!jobDescription) {
      throw new Error(`Job description "${input.jdId}" was not found.`);
    }
    const generation: Generation = {
      ...input,
      id: idFactory(),
      createdAt: now(),
    };
    await putRecord(LOCAL_STORE_NAMES.generations, generation);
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
  ): Promise<Generation> => {
    const existing = await getGeneration(id);
    if (!existing) {
      throw new Error(`Generation "${id}" was not found.`);
    }
    const generation: Generation = {
      ...existing,
      ...input,
      id: existing.id,
      profileId: existing.profileId,
      jdId: existing.jdId,
      createdAt: existing.createdAt,
    };
    await putRecord(LOCAL_STORE_NAMES.generations, generation);
    return generation;
  };

  const deleteGeneration = (id: string) =>
    deleteRecord(LOCAL_STORE_NAMES.generations, id);

  const restoreGeneration = async (generation: Generation): Promise<Generation> => {
    await putRecord(LOCAL_STORE_NAMES.generations, generation);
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
      const transaction = database.transaction(
        LOCAL_STORE_NAMES.drafts,
        "readwrite",
      );
      const store = transaction.objectStore(LOCAL_STORE_NAMES.drafts);
      const request = store.get("active");

      const rejectOnce = (error: unknown) => {
        if (!settled) {
          settled = true;
          reject(error);
        }
      };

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
    deleteGeneration,
    restoreGeneration,
    getWorkspaceDraft,
    saveWorkspaceDraft,
    subscribeToWorkspaceDraft,
    deleteWorkspaceDraft,
  };
}

function transactionRequest<T>(
  database: IDBDatabase,
  storeName: StoreName,
  mode: IDBTransactionMode,
  operation: (transaction: IDBTransaction) => IDBRequest<T>,
): IDBRequest<T> {
  const transaction = database.transaction(storeName, mode);
  const request = operation(transaction);
  transaction.onerror = () => {
    // The request's error handler reports the useful error to the caller.
  };
  return request;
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
  deleteGeneration,
  restoreGeneration,
  getWorkspaceDraft,
  saveWorkspaceDraft,
  subscribeToWorkspaceDraft,
  deleteWorkspaceDraft,
} = localStore;

export type {
  AtsReport,
  GenerationType,
  ParsedJobDescription,
  ResumeSource,
};