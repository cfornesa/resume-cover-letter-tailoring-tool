import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ErrorBoundary } from '@/components/error-boundary';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import NotFound from '@/pages/not-found';
import { LibraryPage } from '@/components/library-page';
import {
  parseJobDescription,
  useHealthCheck,
  useGenerateContent,
  useCheckAts,
} from '@workspace/api-client-react';
import {
  AtsCheckRequestSchema,
  AtsReportSchema,
  GeneratedContentSchema,
  GenerateRequestSchema,
  LocalGeneratePrepareRequestSchema,
  ParsedJobDescriptionSchema,
  ProviderFixtureAtsCheckRequestSchema,
  ProviderFixtureGenerateRequestSchema,
  ProviderFixtureParseRequestSchema,
  ProviderFixtureOperationSchema,
  ParseJobDescriptionRequestSchema,
  ResumePasteInputSchema,
  type AtsReport,
  type Generation,
  type GenerationType,
  type GenerateRequest,
  type LocalGeneratePrepareRequest,
  type AtsCheckRequest,
  type ParseJobDescriptionRequest,
  type ParsedJobDescription,
  type Provider,
  type Profile,
  type Resume,
} from '@workspace/api-zod';
import {
  importResumeFile,
  ResumeImportError,
  resumeImportSuccessMessage,
} from '@/lib/resume-import';
import {
  createResume,
  createJobDescription,
  createGeneration,
  clearPendingAtsRecovery,
  clearRichDraftAutosaveMetadata,
  clearRichDraftLastSavedAt,
  clearRichDraftSaveFailure,
  deleteJobDescription,
  deleteResume,
  getGeneration,
  getRichDraftLastSavedAt,
  getRichDraftSaveFailureAt,
  hasRichDraftSaveFailure,
  getJobDescription,
  getPendingAtsRecovery,
  getResume,
  getWorkspaceSnapshot,
  exportWorkspaceBackup,
  importWorkspaceBackup,
  invalidateAtsReports,
  listJobDescriptions,
  listGenerations,
  listProfiles,
  listResumes,
  markRichDraftSaveFailure,
  retryRichDraftAutosaveMetadataCleanup,
  saveWorkspaceDraft,
  setRichDraftLastSavedAt,
  subscribeToRichDraftLastSaved,
  subscribeToLibrary,
  subscribeToWorkspaceDraft,
  updateJobDescription as updateStoredJobDescription,
  updateGeneration,
  updateResume as updateStoredResume,
  LibraryRecordConflictError,
  LibraryRecordNotFoundError,
  LocalStorageError,
  savePendingAtsRecovery,
  WorkspaceDraftConflictError,
  WorkspaceBackupValidationError,
  WORKSPACE_BACKUP_IMPORTED_EVENT,
  getLocalStorageErrorKind,
  type LocalStorageErrorKind,
  type PendingAtsRecovery,
  type WorkspaceDraft,
} from '@/lib/indexed-db';
import { ExportGateDialog } from '@/components/export-gate';
import { RichDraftEditor } from '@/components/rich-draft-editor';
import { RichSourceEditor } from '@/components/rich-source-editor';
import {
  createExportFile,
  downloadBlob,
  isExportCancelled,
  type ExportFormat,
} from '@/lib/export';
import {
  maskApiKey,
  providerProfileToForm,
  providerSettingsStore,
  type ProviderSettingsForm,
} from '@/lib/provider-settings';
import { providerCredentials } from '@/lib/provider-credentials';
import {
  getProviderOptions,
  localProviderAvailable,
  localProviderSettingsStore,
  requestLocalProviderGeneration,
} from '@/lib/local-provider';
import {
  getProviderFixtureMode,
  getProviderFixtureSettings,
  providerFixtureAvailable,
  requestProviderFixture,
  subscribeProviderFixture,
  setProviderFixtureEnabled,
  setProviderFixtureMode,
} from '@/lib/provider-fixture';
import { safeProviderErrorMessage } from '@/lib/provider-errors';
import {
  normalizeGeneratedContent,
  plainTextToEditorHtml,
  richDocumentToPlainText,
  serializeRichDocument,
} from '@/lib/rich-document';

import {
  ArrowUpRight,
  BriefcaseBusiness,
  Check,
  ChevronRight,
  CircleHelp,
  Clock3,
  Download,
  FileText,
  History,
  LayoutDashboard,
  LockKeyhole,
  Menu,
  PanelLeft,
  PenLine,
  Settings2,
  Sparkles,
  Target,
  X,
} from 'lucide-react';

import {
  Link,
  Route,
  Switch,
  useLocation,
  Router as WouterRouter,
} from 'wouter';

const providerFixtureOperation = ProviderFixtureOperationSchema.enum;

const queryClient = new QueryClient();

type StorageRecoveryCategory =
  | 'draft'
  | 'library'
  | 'resume'
  | 'jobDescription'
  | 'generation';

type StorageRecoveryAction = {
  category: StorageRecoveryCategory;
  label: string;
  retry: () => Promise<void>;
};

function generationForDraft(
  generations: Generation[],
  type: GenerationType,
  profileId: string | undefined,
  jdId: string | undefined,
  draftContent?: string,
) {
  const candidates = generations.filter(
    (generation) =>
      generation.type === type &&
      generation.profileId === profileId &&
      generation.jdId === jdId,
  );
  const normalizedDraftContent = draftContent?.trim();
  return (
    (normalizedDraftContent
      ? candidates.find(
          (generation) => generation.content.trim() === normalizedDraftContent,
        )
      : undefined) ?? candidates[0]
  );
}

function Home() {
  const [resume, setResume] = useState('');
  const [resumeRichText, setResumeRichText] = useState('');
  const [resumeSource, setResumeSource] = useState<'paste' | 'upload'>('paste');
  const [resumeId, setResumeId] = useState<string>();
  const [savedResumeText, setSavedResumeText] = useState('');
  const [savedResumeRichText, setSavedResumeRichText] = useState('');
  const [resumeLabel, setResumeLabel] = useState('');
  const [savedResumes, setSavedResumes] = useState<Resume[]>([]);
  const [selectedSavedResumeId, setSelectedSavedResumeId] = useState('');
  const [resumeSelectionConfirmation, setResumeSelectionConfirmation] =
    useState<Resume>();
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [activeProfileId, setActiveProfileId] = useState<string>();
  const [jobDescription, setJobDescription] = useState('');
  const [jobDescriptionRichText, setJobDescriptionRichText] = useState('');
  const [jobDescriptionId, setJobDescriptionId] = useState<string>();
  const [jobDescriptionLabel, setJobDescriptionLabel] = useState('');
  const [selectedSavedJobId, setSelectedSavedJobId] = useState('');
  const [parsedJobDescription, setParsedJobDescription] =
    useState<ParsedJobDescription>();
  const [jobDescriptionHistory, setJobDescriptionHistory] = useState<
    Awaited<ReturnType<typeof listJobDescriptions>>
  >([]);
  const [generations, setGenerations] = useState<Generation[]>([]);
  const [richEditorType, setRichEditorType] = useState<GenerationType>();
  const [richEditorDirtyType, setRichEditorDirtyType] =
    useState<GenerationType>();
  const [generationLastSavedAt, setGenerationLastSavedAt] = useState<
    Record<string, string>
  >({});
  const handleRichEditorDirtyChange = useCallback(
    (isDirty: boolean) => {
      setRichEditorDirtyType((current) => {
        if (isDirty) return richEditorType;
        return current === richEditorType ? undefined : current;
      });
    },
    [richEditorType],
  );
  const [generatedDrafts, setGeneratedDrafts] = useState<
    Partial<Record<GenerationType, string>>
  >({});
  const [generationFeedback, setGenerationFeedback] = useState<
    Partial<
      Record<
        GenerationType,
        { kind: 'success' | 'error'; message: string }
      >
    >
  >({});
  const [generationConflicts, setGenerationConflicts] = useState<
    Partial<Record<GenerationType, Generation>>
  >({});
  const [atsFeedback, setAtsFeedback] = useState<
    Partial<
      Record<
        GenerationType,
        { kind: 'success' | 'error'; message: string }
      >
    >
  >({});
  const [jobDescriptionFeedback, setJobDescriptionFeedback] = useState<{
    kind: 'success' | 'error';
    message: string;
  }>();
  const [draftHydrated, setDraftHydrated] = useState(false);
  const [storageError, setStorageError] =
    useState<LocalStorageErrorKind | false>(false);
  const [storageRetryLabel, setStorageRetryLabel] = useState<string>();
  const [storageRetryPending, setStorageRetryPending] = useState(false);
  const [pendingAtsRecovery, setPendingAtsRecovery] = useState<
    PendingAtsRecovery | undefined
  >(() => getPendingAtsRecovery());
  const [draftConflict, setDraftConflict] = useState<WorkspaceDraft>();
  const [resumeFeedback, setResumeFeedback] = useState<{
    kind: 'success' | 'error';
    message: string;
  }>();
  const [resumeSaving, setResumeSaving] = useState(false);
  const [resumeImporting, setResumeImporting] = useState(false);
  const [realParsePending, setRealParsePending] = useState(false);
  const [fixtureParsePending, setFixtureParsePending] = useState(false);
  const [fixtureGenerationPending, setFixtureGenerationPending] = useState<
    Partial<Record<GenerationType, boolean>>
  >({});
  const [fixtureAtsPending, setFixtureAtsPending] = useState<
    Partial<Record<GenerationType, boolean>>
  >({});
  const [providerAccess, setProviderAccess] = useState(() => {
    const settings = providerSettingsStore.load();
    const localSettings = localProviderSettingsStore.load();
    return {
      activeProfileId: settings.activeProfileId,
      hasApiKey: settings.hasApiKey,
      fixtureEnabled: Boolean(getProviderFixtureSettings()),
      localProviderEnabled: localSettings.enabled,
      localProviderReady: Boolean(
        localProviderAvailable &&
          localSettings.enabled &&
          localSettings.model.trim(),
      ),
    };
  });
  const draftHydratedRef = useRef(false);
  const resumeInteractionRef = useRef(false);
  const jobDescriptionInteractionRef = useRef(false);
  const parseAttemptRef = useRef(0);
  const parseAbortControllerRef = useRef<AbortController | undefined>(undefined);
  const providerReadyRef = useRef(false);
  const providerProfileIdRef = useRef<string | undefined>(undefined);
  const localProviderSettingsRef = useRef(
    localProviderSettingsStore.load(),
  );
  const providerRequestEpochRef = useRef(0);
  const generationAttemptRef = useRef<Record<GenerationType, number>>({
    resume: 0,
    coverLetter: 0,
  });
  const generationAbortControllerRef = useRef<
    Partial<Record<GenerationType, AbortController>>
  >({});
  const generationBaselineRef = useRef<
    Partial<Record<GenerationType, Generation>>
  >({});
  const generationRetryReplacementRef = useRef<
    Partial<Record<GenerationType, Generation>>
  >({});
  const generationsRef = useRef<Generation[]>([]);
  const generatedDraftsRef = useRef<
    Partial<Record<GenerationType, string>>
  >({});
  const generationEditedRef = useRef<
    Partial<Record<GenerationType, boolean>>
  >({});
  const atsAttemptRef = useRef<Record<GenerationType, number>>({
    resume: 0,
    coverLetter: 0,
  });
  const atsGenerationRef = useRef<
    Partial<Record<GenerationType, Generation>>
  >({});
  const atsAbortControllerRef = useRef<
    Partial<Record<GenerationType, AbortController>>
  >({});
  const latestDraftRef = useRef({
    profileId: undefined as string | undefined,
    resumeId: undefined as string | undefined,
    jdId: undefined as string | undefined,
    resumeText: '',
    jobDescriptionText: '',
    resumeRichText: '',
    jobDescriptionRichText: '',
  });
  const draftSaveTimerRef = useRef<number | null>(null);
  const draftSaveInFlightRef = useRef<Promise<void> | null>(null);
  const draftPersistenceQueueRef = useRef<Promise<void>>(Promise.resolve());
  const storageRecoveryRef = useRef<StorageRecoveryAction | undefined>(
    undefined,
  );
  const pendingAtsRecoveryRef = useRef<PendingAtsRecovery | undefined>(
    pendingAtsRecovery,
  );
  const retryPendingAtsRecoveryRef = useRef<() => Promise<void>>(() =>
    Promise.resolve(),
  );
  const storageRetryInFlightRef = useRef<Promise<void> | null>(null);
  const retryWorkspaceRestoreRef = useRef<() => Promise<void>>(() =>
    Promise.resolve(),
  );
  const retryDraftSaveRef = useRef<() => Promise<void>>(() =>
    Promise.resolve(),
  );
  const refreshLibraryRef = useRef<() => Promise<void>>(() =>
    Promise.resolve(),
  );
  const requestedDraftVersionRef = useRef(0);
  const persistedDraftVersionRef = useRef(0);
  const draftApplyVersionRef = useRef(0);
  const persistedDraftRef = useRef<WorkspaceDraft | undefined>(undefined);
  const health = useHealthCheck();
  const providerReady =
    providerAccess.hasApiKey || providerAccess.fixtureEnabled;
  const generationProviderReady =
    providerReady || providerAccess.localProviderReady;

  latestDraftRef.current = {
    profileId: activeProfileId,
    resumeId,
    jdId: jobDescriptionId,
    resumeText: resume,
    jobDescriptionText: jobDescription,
    resumeRichText,
    jobDescriptionRichText,
  };
  pendingAtsRecoveryRef.current = pendingAtsRecovery;
  generationsRef.current = generations;
  generatedDraftsRef.current = generatedDrafts;

  const resumeGenerationMutation = useGenerateContent();
  const coverLetterGenerationMutation = useGenerateContent();
  const resumeAtsMutation = useCheckAts();
  const coverLetterAtsMutation = useCheckAts();

  const revokeProviderRequests = () => {
    providerRequestEpochRef.current += 1;
    parseAttemptRef.current += 1;
    parseAbortControllerRef.current?.abort();
    parseAbortControllerRef.current = undefined;
    generationAttemptRef.current.resume += 1;
    generationAttemptRef.current.coverLetter += 1;
    generationAbortControllerRef.current.resume?.abort();
    generationAbortControllerRef.current.coverLetter?.abort();
    delete generationAbortControllerRef.current.resume;
    delete generationAbortControllerRef.current.coverLetter;
    atsAttemptRef.current.resume += 1;
    atsAttemptRef.current.coverLetter += 1;
    atsAbortControllerRef.current.resume?.abort();
    atsAbortControllerRef.current.coverLetter?.abort();
    delete atsAbortControllerRef.current.resume;
    delete atsAbortControllerRef.current.coverLetter;
    resumeGenerationMutation.reset();
    coverLetterGenerationMutation.reset();
    resumeAtsMutation.reset();
    coverLetterAtsMutation.reset();
    setRealParsePending(false);
    setFixtureParsePending(false);
    setFixtureGenerationPending({});
    setFixtureAtsPending({});
    setJobDescriptionFeedback(undefined);
    setGenerationFeedback({});
    setAtsFeedback({});
  };

  useEffect(() => {
    let cancelled = false;
    void providerCredentials
      .list()
      .then(async (credentials) => {
        if (cancelled) return;
        const next = providerSettingsStore.replaceRemoteProfiles(
          credentials.map(providerCredentials.toRemoteProfile),
        );
        if (!next.activeProfileId) return;
        try {
          const apiKey = await providerCredentials.reveal(next.activeProfileId);
          if (!cancelled) {
            providerSettingsStore.setRemoteApiKey(next.activeProfileId, apiKey);
          }
        } catch {
          // Keep the profile metadata visible, but do not mark it usable when
          // the encrypted credential cannot be restored.
        }
      })
      .catch(() => {
        // A server/storage outage must not surface an upstream response or
        // prevent the rest of the browser workspace from loading.
      });

    const refreshProviderAccess = () => {
      const settings = providerSettingsStore.load();
      const localSettings = localProviderSettingsStore.load();
      const fixtureEnabled = Boolean(getProviderFixtureSettings());
      const nextProviderReady = settings.hasApiKey || fixtureEnabled;
      const providerProfileChanged =
        providerProfileIdRef.current !== undefined &&
        providerProfileIdRef.current !== settings.activeProfileId;
      const previousLocalSettings = localProviderSettingsRef.current;
      const localProviderChanged =
        previousLocalSettings.enabled !== localSettings.enabled ||
        previousLocalSettings.baseUrl !== localSettings.baseUrl ||
        previousLocalSettings.model !== localSettings.model;
      if (
        (providerReadyRef.current && !nextProviderReady) ||
        providerProfileChanged ||
        localProviderChanged
      ) {
        // Revoke synchronously at the storage-event boundary. A late provider
        // response can otherwise settle before React runs the next effect.
        revokeProviderRequests();
      }
      providerReadyRef.current = nextProviderReady;
      providerProfileIdRef.current = settings.activeProfileId;
      localProviderSettingsRef.current = localSettings;
      setProviderAccess({
        activeProfileId: settings.activeProfileId,
        hasApiKey: settings.hasApiKey,
        fixtureEnabled,
        localProviderEnabled: localSettings.enabled,
        localProviderReady: Boolean(
          localProviderAvailable &&
            localSettings.enabled &&
            localSettings.model.trim(),
        ),
      });
    };
    refreshProviderAccess();
    const unsubscribeSettings = providerSettingsStore.subscribe(
      refreshProviderAccess,
    );
    const unsubscribeFixture = subscribeProviderFixture(refreshProviderAccess);
    const unsubscribeLocalProvider =
      localProviderSettingsStore.subscribe(refreshProviderAccess);
    return () => {
      cancelled = true;
      unsubscribeSettings();
      unsubscribeFixture();
      unsubscribeLocalProvider();
    };
  }, []);

  const retainStorageRecovery = (
    error: unknown,
    action: StorageRecoveryAction,
  ) => {
    storageRecoveryRef.current = action;
    setStorageRetryLabel(action.label);
    setStorageError(getLocalStorageErrorKind(error));
  };

  const clearStorageRecovery = (category: StorageRecoveryCategory) => {
    const action = storageRecoveryRef.current;
    if (action && action.category !== category) return;
    storageRecoveryRef.current = undefined;
    setStorageRetryLabel(undefined);
    setStorageError(false);
  };

  const retryStorageOperation = async () => {
    const inFlightRetry = storageRetryInFlightRef.current;
    if (inFlightRetry) return inFlightRetry;

    setStorageRetryPending(true);
    const retry = (async () => {
      const action = storageRecoveryRef.current;
      try {
        await (action?.retry ?? (() => retryDraftSaveRef.current()))();
      } catch {
        // The failed operation updates the recovery state with its latest error.
      }
    })();
    storageRetryInFlightRef.current = retry;
    try {
      await retry;
    } finally {
      if (storageRetryInFlightRef.current === retry) {
        storageRetryInFlightRef.current = null;
      }
      setStorageRetryPending(false);
    }
  };

  useEffect(() => {
    let mounted = true;
    let activeDraft: WorkspaceDraft | undefined;

    const refreshLibrary = async () => {
      const [nextProfiles, nextResumes, nextJobDescriptions, nextGenerations] =
        await Promise.all([
          listProfiles(),
          listResumes(),
          listJobDescriptions(),
          listGenerations(),
        ]);
      if (!mounted) return;

      setProfiles(nextProfiles);
      setJobDescriptionHistory((current) => [
        ...current,
        ...nextJobDescriptions.filter(
          (jobDescription) =>
            !current.some((item) => item.id === jobDescription.id),
        ),
      ]);
      setGenerations((current) => [
        ...current,
        ...nextGenerations.filter(
          (generation) => !current.some((item) => item.id === generation.id),
        ),
      ]);

      const profileId = activeDraft
        ? activeDraft.profileId &&
          nextProfiles.some((profile) => profile.id === activeDraft?.profileId)
          ? activeDraft.profileId
          : undefined
        : nextProfiles[0]?.id;
      setActiveProfileId((current) => current ?? profileId);
      setSavedResumes(nextResumes);
      clearStorageRecovery('library');
    };
    refreshLibraryRef.current = refreshLibrary;

    const hydrateWorkspace = async () => {
      const snapshot = await getWorkspaceSnapshot();
      if (!mounted) return;

      const hydratedProfileId = snapshot.resume
        ? snapshot.resume.profileId
        : snapshot.profile?.id;
      let hydratedDraft = snapshot.draft;
      if (
        snapshot.draft &&
        snapshot.resume &&
        snapshot.draft.profileId !== hydratedProfileId
      ) {
        try {
          hydratedDraft = await saveWorkspaceDraft(
            { profileId: hydratedProfileId ?? null },
            {
              expectedUpdatedAt: snapshot.draft.updatedAt,
              expectedRevision: snapshot.draft.revision,
            },
          );
        } catch (error) {
          hydratedDraft = {
            ...snapshot.draft,
            profileId: hydratedProfileId,
          };
          retainStorageRecovery(error, {
            category: 'draft',
            label: 'Retry draft save',
            retry: () => retryDraftSaveRef.current(),
          });
        }
      }
      activeDraft = hydratedDraft;
      persistedDraftRef.current = hydratedDraft;
      if (hydratedDraft && requestedDraftVersionRef.current === 0) {
        // The hydrated snapshot is already the committed baseline. Mark it
        // before enabling the save effect so opening a tab cannot turn the
        // initial render into a stale, unsaved write.
        persistedDraftVersionRef.current = 1;
        requestedDraftVersionRef.current = 1;
      }

      setActiveProfileId(hydratedProfileId);
      setGenerations(snapshot.generations);
      const restoredAtsRecovery = getPendingAtsRecovery();
      if (restoredAtsRecovery) {
        const recoveredGeneration = snapshot.generations.find(
          (generation) => generation.id === restoredAtsRecovery.generationId,
        );
        if (recoveredGeneration) {
          setPendingAtsRecovery(restoredAtsRecovery);
          retainStorageRecovery(
            new LocalStorageError(restoredAtsRecovery.storageErrorKind),
            {
              category: 'generation',
              label: `Retry save ${
                restoredAtsRecovery.type === 'resume'
                  ? 'resume'
                  : 'cover letter'
              } analysis`,
              retry: () => retryPendingAtsRecoveryRef.current(),
            },
          );
        } else {
          clearPendingAtsRecovery();
          setPendingAtsRecovery(undefined);
        }
      }
      setResumeId(snapshot.resume?.id);
      setSavedResumeText(snapshot.resume?.rawText ?? '');
      setSavedResumeRichText(
        snapshot.resume?.richText ?? snapshot.resume?.rawText ?? '',
      );
      setResumeLabel(snapshot.resume?.label ?? '');
      setSelectedSavedResumeId(snapshot.resume?.id ?? '');
      if (!resumeInteractionRef.current) {
        setResume(hydratedDraft?.resumeText ?? '');
        setResumeRichText(
          hydratedDraft?.resumeRichText ??
            snapshot.resume?.richText ??
            snapshot.resume?.rawText ??
            '',
        );
      }
      if (!jobDescriptionInteractionRef.current) {
        setJobDescriptionId(snapshot.jobDescription?.id);
        setJobDescription(hydratedDraft?.jobDescriptionText ?? '');
        setJobDescriptionRichText(
          hydratedDraft?.jobDescriptionRichText ??
            snapshot.jobDescription?.richText ??
            snapshot.jobDescription?.jdText ??
            '',
        );
        setJobDescriptionLabel(snapshot.jobDescription?.label ?? '');
        setSelectedSavedJobId(snapshot.jobDescription?.id ?? '');
        setParsedJobDescription(snapshot.jobDescription?.parsedResult);
      }
      const restoredResume = generationForDraft(
        snapshot.generations,
        'resume',
        hydratedDraft?.profileId,
        hydratedDraft?.jdId,
        hydratedDraft?.resumeText,
      );
      const restoredCoverLetter = generationForDraft(
        snapshot.generations,
        'coverLetter',
        hydratedDraft?.profileId,
        hydratedDraft?.jdId,
        hydratedDraft?.resumeText,
      );
      for (const [type, restored] of [
        ['resume', restoredResume],
        ['coverLetter', restoredCoverLetter],
      ] as const) {
        if (restored) {
          generationBaselineRef.current[type] = restored;
          generationEditedRef.current[type] = false;
        } else {
          delete generationBaselineRef.current[type];
          delete generationEditedRef.current[type];
        }
      }
      const restoredGenerationIds = new Set(
        snapshot.generations.map((generation) => generation.id),
      );
      setGenerationLastSavedAt(
        Object.fromEntries(
          snapshot.generations
            .filter(
              (generation) =>
                restoredGenerationIds.has(generation.id) &&
                !hasRichDraftSaveFailure(generation.id),
            )
            .flatMap((generation) => {
              const lastSavedAt = getRichDraftLastSavedAt(generation.id);
              return lastSavedAt
                ? [[generation.id, lastSavedAt] as const]
                : [];
            }),
        ),
      );
      setGeneratedDrafts({
        ...(restoredResume ? { resume: restoredResume.content } : {}),
        ...(restoredCoverLetter
          ? { coverLetter: restoredCoverLetter.content }
          : {}),
      });
      draftHydratedRef.current = true;
      setDraftHydrated(true);
      if (storageRecoveryRef.current?.category === 'draft' && snapshot.draft) {
        clearStorageRecovery('draft');
      }
      void refreshLibrary().catch((error: unknown) => {
        if (mounted) {
          retainStorageRecovery(error, {
            category: 'library',
            label: 'Retry saved library',
            retry: () => refreshLibraryRef.current(),
          });
        }
      });
    };
    retryWorkspaceRestoreRef.current = hydrateWorkspace;

    void hydrateWorkspace().catch((error: unknown) => {
      if (mounted) {
        retainStorageRecovery(error, {
          category: 'draft',
          label: 'Retry draft save',
          retry: () => retryWorkspaceRestoreRef.current(),
        });
      }
    });

    const handleWorkspaceBackupImported = () => {
      void retryWorkspaceRestoreRef.current();
    };
    window.addEventListener(
      WORKSPACE_BACKUP_IMPORTED_EVENT,
      handleWorkspaceBackupImported,
    );

    return () => {
      mounted = false;
      refreshLibraryRef.current = () => Promise.resolve();
      retryWorkspaceRestoreRef.current = () => Promise.resolve();
      window.removeEventListener(
        WORKSPACE_BACKUP_IMPORTED_EVENT,
        handleWorkspaceBackupImported,
      );
    };
  }, []);

  useEffect(() => {
    for (const type of ['resume', 'coverLetter'] as GenerationType[]) {
      const baseline = generationBaselineRef.current[type];
      if (
        baseline &&
        baseline.profileId === activeProfileId &&
        baseline.jdId === jobDescriptionId &&
        generations.some((generation) => generation.id === baseline.id)
      ) {
        continue;
      }
      const record = generationForDraft(
        generations,
        type,
        activeProfileId,
        jobDescriptionId,
        generatedDrafts[type],
      );
      if (!record) {
        delete generationBaselineRef.current[type];
        delete generationEditedRef.current[type];
        continue;
      }
      if (!baseline || baseline.id !== record.id) {
        generationBaselineRef.current[type] = record;
        generationEditedRef.current[type] = false;
      }
    }
  }, [activeProfileId, generatedDrafts, generations, jobDescriptionId]);

  useEffect(() => {
    const retryAutosaveCleanup = () => {
      retryRichDraftAutosaveMetadataCleanup();
    };
    window.addEventListener('focus', retryAutosaveCleanup);
    window.addEventListener('pageshow', retryAutosaveCleanup);
    document.addEventListener('visibilitychange', retryAutosaveCleanup);
    retryAutosaveCleanup();
    return () => {
      window.removeEventListener('focus', retryAutosaveCleanup);
      window.removeEventListener('pageshow', retryAutosaveCleanup);
      document.removeEventListener('visibilitychange', retryAutosaveCleanup);
    };
  }, []);

  useEffect(() => {
    const unsubscribe = subscribeToLibrary((change) => {
      if (change.recordType !== 'generation') return;

      const incoming = change.record as Generation | undefined;
      if (!incoming) {
        clearRichDraftAutosaveMetadata(change.id);
        setGenerationLastSavedAt((current) => {
          if (!(change.id in current)) return current;
          const next = { ...current };
          delete next[change.id];
          return next;
        });
        setGenerations((current) =>
          current.filter((generation) => generation.id !== change.id),
        );
        setGenerationConflicts((current) => {
          const next = { ...current };
          for (const type of ['resume', 'coverLetter'] as GenerationType[]) {
            if (next[type]?.id === change.id) delete next[type];
          }
          return next;
        });
        return;
      }

      setGenerations((current) => {
        const existingIndex = current.findIndex(
          (generation) => generation.id === incoming.id,
        );
        if (existingIndex === -1) return [incoming, ...current];
        const next = [...current];
        next[existingIndex] = incoming;
        return next;
      });

      const type = incoming.type;
      const currentRecord =
        generationsRef.current.find(
          (generation) => generation.id === incoming.id,
        ) ?? generationBaselineRef.current[type];
      if (!currentRecord || currentRecord.id !== incoming.id) return;

      setGenerationConflicts((current) => ({
        ...current,
        [type]: incoming,
      }));
      setGenerationFeedback((current) => ({
        ...current,
        [type]: {
          kind: 'error',
          message:
            'This saved result changed in another browser tab. Your edits are still here; review the newer version before saving.',
        },
      }));
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    let mounted = true;
    const refreshSavedResumes = () => {
      void listResumes()
        .then((nextResumes) => {
          if (!mounted) return;
          setSavedResumes(nextResumes);
          setSelectedSavedResumeId((current) =>
            nextResumes.some((resume) => resume.id === current) ? current : '',
          );
        })
        .catch(() => undefined);
    };
    refreshSavedResumes();
    const unsubscribe = subscribeToLibrary((change) => {
      if (
        change.recordType === 'resume' ||
        (change.recordType === 'profile' && change.id === activeProfileId)
      ) {
        refreshSavedResumes();
      }
    });
    return () => {
      mounted = false;
      unsubscribe();
    };
  }, [activeProfileId]);

  useEffect(() => {
    let mounted = true;
    const refreshSavedJobDescriptions = () => {
      void listJobDescriptions()
        .then((nextJobDescriptions) => {
          if (mounted) setJobDescriptionHistory(nextJobDescriptions);
        })
        .catch(() => undefined);
    };
    refreshSavedJobDescriptions();
    const unsubscribe = subscribeToLibrary((change) => {
      if (change.recordType === 'jobDescription') {
        refreshSavedJobDescriptions();
      }
    });
    return () => {
      mounted = false;
      unsubscribe();
    };
  }, []);

  const persistWorkspaceDraft = useCallback(
    (
      input: Parameters<typeof saveWorkspaceDraft>[0],
      requestedVersion = requestedDraftVersionRef.current,
    ) => {
      const save = draftPersistenceQueueRef.current
        .then(async () => {
          const currentDraft = persistedDraftRef.current;
          const currentWorkspace = latestDraftRef.current;
          const inputWithCurrentText = {
            resumeText: currentWorkspace.resumeText,
            jobDescriptionText: currentWorkspace.jobDescriptionText,
            resumeRichText: currentWorkspace.resumeRichText,
            jobDescriptionRichText: currentWorkspace.jobDescriptionRichText,
            ...(currentWorkspace.profileId
              ? { profileId: currentWorkspace.profileId }
              : {}),
            ...(currentWorkspace.resumeId
              ? { resumeId: currentWorkspace.resumeId }
              : {}),
            ...(currentWorkspace.jdId ? { jdId: currentWorkspace.jdId } : {}),
            ...input,
          };
          const saved = await saveWorkspaceDraft(inputWithCurrentText, {
            expectedUpdatedAt: currentDraft?.updatedAt,
            expectedRevision: currentDraft?.revision,
          });
          persistedDraftRef.current = saved;
          if (requestedDraftVersionRef.current <= requestedVersion) {
            persistedDraftVersionRef.current = requestedVersion;
          }
          setDraftConflict(undefined);
          clearStorageRecovery('draft');
          return saved;
        })
        .catch((error: unknown) => {
          if (error instanceof WorkspaceDraftConflictError) {
            setDraftConflict(error.currentDraft);
          } else {
            retainStorageRecovery(error, {
              category: 'draft',
              label: 'Retry draft save',
              retry: () => retryDraftSaveRef.current(),
            });
          }
          throw error;
        });
      draftPersistenceQueueRef.current = save.then(
        () => undefined,
        () => undefined,
      );
      return save;
    },
    [],
  );

  const applyDraftSnapshot = useCallback(async (draft: WorkspaceDraft) => {
    const applyVersion = draftApplyVersionRef.current + 1;
    draftApplyVersionRef.current = applyVersion;
    const [savedResume, savedJobDescription, nextGenerations] =
      await Promise.all([
        draft.resumeId ? getResume(draft.resumeId) : undefined,
        draft.jdId ? getJobDescription(draft.jdId) : undefined,
        listGenerations(),
      ]);
    if (draftApplyVersionRef.current !== applyVersion) return;

    persistedDraftRef.current = draft;
    persistedDraftVersionRef.current = 1;
    requestedDraftVersionRef.current = 1;
    resumeInteractionRef.current = false;
    jobDescriptionInteractionRef.current = false;
    const effectiveProfileId = savedResume?.profileId ?? draft.profileId;
    latestDraftRef.current = {
      profileId: effectiveProfileId,
      resumeId: savedResume?.id,
      jdId: savedJobDescription?.id,
      resumeText: draft.resumeText,
      jobDescriptionText: draft.jobDescriptionText,
      resumeRichText:
        draft.resumeRichText ?? savedResume?.richText ?? draft.resumeText,
      jobDescriptionRichText:
        draft.jobDescriptionRichText ??
        savedJobDescription?.richText ??
        draft.jobDescriptionText,
    };
    setActiveProfileId(effectiveProfileId);
    setResumeId(savedResume?.id);
    setResumeSource(savedResume?.source ?? 'paste');
    setSavedResumeText(savedResume?.rawText ?? '');
    setSavedResumeRichText(
      savedResume?.richText ?? savedResume?.rawText ?? '',
    );
    setResumeLabel(savedResume?.label ?? '');
    setResume(draft.resumeText);
    setResumeRichText(
      draft.resumeRichText ?? savedResume?.richText ?? draft.resumeText,
    );
    setJobDescriptionId(savedJobDescription?.id);
    setJobDescription(draft.jobDescriptionText);
    setJobDescriptionRichText(
      draft.jobDescriptionRichText ??
        savedJobDescription?.richText ??
        draft.jobDescriptionText,
    );
    setJobDescriptionLabel(savedJobDescription?.label ?? '');
    setSelectedSavedJobId(savedJobDescription?.id ?? '');
    setSelectedSavedResumeId(savedResume?.id ?? '');
    setParsedJobDescription(savedJobDescription?.parsedResult);
    setGenerations(nextGenerations);
    const restoredResume = generationForDraft(
      nextGenerations,
      'resume',
      effectiveProfileId,
      savedJobDescription?.id,
      draft.resumeText,
    );
    const restoredCoverLetter = generationForDraft(
      nextGenerations,
      'coverLetter',
      effectiveProfileId,
      savedJobDescription?.id,
      draft.resumeText,
    );
    for (const [type, restored] of [
      ['resume', restoredResume],
      ['coverLetter', restoredCoverLetter],
    ] as const) {
      if (restored) {
        generationBaselineRef.current[type] = restored;
        generationEditedRef.current[type] = false;
      } else {
        delete generationBaselineRef.current[type];
        delete generationEditedRef.current[type];
      }
    }
    setGeneratedDrafts({
      ...(restoredResume ? { resume: restoredResume.content } : {}),
      ...(restoredCoverLetter
        ? { coverLetter: restoredCoverLetter.content }
        : {}),
    });
    setGenerationConflicts({});
    setGenerationFeedback({});
    setAtsFeedback({});
    setDraftConflict(undefined);
    clearStorageRecovery('draft');
  }, []);

  useEffect(() => {
    if (!draftHydrated) return;

    return subscribeToWorkspaceDraft((incomingDraft) => {
      const currentDraft = persistedDraftRef.current;
      const isNewer =
        !currentDraft ||
        incomingDraft.revision > currentDraft.revision ||
        (incomingDraft.revision === currentDraft.revision &&
          incomingDraft.updatedAt > currentDraft.updatedAt);
      if (!isNewer) return;

      const hasLocalChanges =
        requestedDraftVersionRef.current >
        persistedDraftVersionRef.current;
      if (hasLocalChanges) {
        setDraftConflict(incomingDraft);
        return;
      }

      void applyDraftSnapshot(incomingDraft).catch((error: unknown) => {
        retainStorageRecovery(error, {
          category: 'draft',
          label: 'Retry draft save',
          retry: () => retryDraftSaveRef.current(),
        });
      });
    });
  }, [applyDraftSnapshot, draftHydrated]);

  useEffect(() => {
    if (!draftHydrated) return;

    return subscribeToRichDraftLastSaved((change) => {
      setGenerationLastSavedAt((current) => {
        const currentLastSavedAt = current[change.generationId];
        const failedAt = change.lastSavedAt
          ? getRichDraftSaveFailureAt(change.generationId)
          : undefined;
        if (
          change.lastSavedAt &&
          currentLastSavedAt &&
          change.lastSavedAt <= currentLastSavedAt
        ) {
          return current;
        }
        if (
          change.lastSavedAt &&
          failedAt &&
          change.lastSavedAt <= failedAt
        ) {
          return current;
        }
        if (!change.lastSavedAt) {
          if (!(change.generationId in current)) return current;
          const next = { ...current };
          delete next[change.generationId];
          return next;
        }
        return {
          ...current,
          [change.generationId]: change.lastSavedAt,
        };
      });
    });
  }, [draftHydrated]);

  const flushDraft = useCallback((): Promise<void> => {
    if (!draftHydratedRef.current) return Promise.resolve();

    if (draftSaveTimerRef.current !== null) {
      window.clearTimeout(draftSaveTimerRef.current);
      draftSaveTimerRef.current = null;
    }

    const requestedVersion = requestedDraftVersionRef.current;
    if (persistedDraftVersionRef.current >= requestedVersion) {
      return Promise.resolve();
    }

    const inFlightSave = draftSaveInFlightRef.current;
    if (inFlightSave) {
      return inFlightSave.then(() => {
        if (
          persistedDraftVersionRef.current <
          requestedDraftVersionRef.current
        ) {
          return flushDraft();
        }
        return undefined;
      });
    }

    const savePromise = persistWorkspaceDraft(
      latestDraftRef.current,
      requestedVersion,
    )
      .then(() => {
        clearStorageRecovery('draft');
      })
      .catch((error: unknown) => {
        if (!(error instanceof WorkspaceDraftConflictError)) {
          retainStorageRecovery(error, {
            category: 'draft',
            label: 'Retry draft save',
            retry: () => retryDraftSaveRef.current(),
          });
        }
        throw error;
      });

    draftSaveInFlightRef.current = savePromise;
    savePromise.then(
      () => {
        if (draftSaveInFlightRef.current === savePromise) {
          draftSaveInFlightRef.current = null;
        }
      },
      () => {
        if (draftSaveInFlightRef.current === savePromise) {
          draftSaveInFlightRef.current = null;
        }
      },
    );
    return savePromise;
  }, [persistWorkspaceDraft]);

  retryDraftSaveRef.current = flushDraft;

  useEffect(() => {
    if (!draftHydrated) return;

    if (requestedDraftVersionRef.current === 0) {
      requestedDraftVersionRef.current += 1;
    }

    if (draftSaveTimerRef.current !== null) {
      window.clearTimeout(draftSaveTimerRef.current);
    }
    draftSaveTimerRef.current = window.setTimeout(() => {
      draftSaveTimerRef.current = null;
      void flushDraft().catch(() => undefined);
    }, 150);

    return () => {
      if (draftSaveTimerRef.current !== null) {
        window.clearTimeout(draftSaveTimerRef.current);
        draftSaveTimerRef.current = null;
      }
    };
  }, [
    draftHydrated,
    flushDraft,
    jobDescription,
    jobDescriptionId,
    jobDescriptionRichText,
    resume,
    resumeRichText,
  ]);

  useEffect(() => {
    if (!draftHydrated) return;
    setGeneratedDrafts((current) => {
      const selectedResume = generationForDraft(
        generations,
        'resume',
        activeProfileId,
        jobDescriptionId,
        current.resume,
      );
      const selectedCoverLetter = generationForDraft(
        generations,
        'coverLetter',
        activeProfileId,
        jobDescriptionId,
        current.coverLetter,
      );
      const deletedResumeBaseline =
        (generationBaselineRef.current.resume ||
          atsGenerationRef.current.resume) &&
        current.resume ===
          (generationBaselineRef.current.resume ||
            atsGenerationRef.current.resume)!.content &&
        !selectedResume;
      const deletedCoverLetterBaseline =
        (generationBaselineRef.current.coverLetter ||
          atsGenerationRef.current.coverLetter) &&
        current.coverLetter ===
          (generationBaselineRef.current.coverLetter ||
            atsGenerationRef.current.coverLetter)!.content &&
        !selectedCoverLetter;
      return {
        ...(generationEditedRef.current.resume ||
        deletedResumeBaseline ||
        (generationBaselineRef.current.resume &&
          current.resume !== generationBaselineRef.current.resume.content)
          ? { resume: current.resume }
          : selectedResume
            ? { resume: selectedResume.content }
            : {}),
        ...(generationEditedRef.current.coverLetter ||
        deletedCoverLetterBaseline ||
        (generationBaselineRef.current.coverLetter &&
          current.coverLetter !==
            generationBaselineRef.current.coverLetter.content)
          ? { coverLetter: current.coverLetter }
          : selectedCoverLetter
            ? { coverLetter: selectedCoverLetter.content }
            : {}),
      };
    });
  }, [activeProfileId, draftHydrated, generations, jobDescriptionId]);

  useEffect(() => {
    const flushOnPageHide = () => {
      void flushDraft().catch(() => undefined);
    };
    const flushOnVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushOnPageHide();
      }
    };

    window.addEventListener('pagehide', flushOnPageHide);
    document.addEventListener('visibilitychange', flushOnVisibilityChange);
    return () => {
      window.removeEventListener('pagehide', flushOnPageHide);
      document.removeEventListener('visibilitychange', flushOnVisibilityChange);
    };
  }, [flushDraft]);

  useEffect(() => {
    return () => {
      void flushDraft().catch(() => undefined);
    };
  }, [flushDraft]);

  const updateResumeSource = (value: string) => {
    const visibleText = richDocumentToPlainText(value);
    resumeInteractionRef.current = true;
    setResumeRichText(value);
    setResume(visibleText);
    setResumeFeedback(undefined);
    setGeneratedDrafts({});
    setGenerationConflicts({});
    setGenerationFeedback({});
    setAtsFeedback({});
    latestDraftRef.current = {
      profileId: latestDraftRef.current.profileId,
      resumeId: latestDraftRef.current.resumeId,
      jdId: latestDraftRef.current.jdId,
      resumeText: visibleText,
      jobDescriptionText: latestDraftRef.current.jobDescriptionText,
      resumeRichText: value,
      jobDescriptionRichText: latestDraftRef.current.jobDescriptionRichText,
    };
    requestedDraftVersionRef.current += 1;
  };
  const updateJobDescriptionSource = (value: string) => {
    const visibleText = richDocumentToPlainText(value);
    jobDescriptionInteractionRef.current = true;
    setJobDescriptionRichText(value);
    setJobDescription(visibleText);
    setJobDescriptionFeedback(undefined);
    setGeneratedDrafts({});
    setGenerationConflicts({});
    setGenerationFeedback({});
    setAtsFeedback({});
    latestDraftRef.current = {
      profileId: latestDraftRef.current.profileId,
      resumeId: latestDraftRef.current.resumeId,
      jdId: latestDraftRef.current.jdId,
      resumeText: latestDraftRef.current.resumeText,
      jobDescriptionText: visibleText,
      resumeRichText: latestDraftRef.current.resumeRichText,
      jobDescriptionRichText: value,
    };
    requestedDraftVersionRef.current += 1;
  };
  const updateActiveProfile = (profileId: string) => {
    setActiveProfileId(profileId || undefined);
    setResumeId(undefined);
    setSavedResumeText('');
    setSelectedSavedResumeId('');
    setResumeFeedback(undefined);
    setGeneratedDrafts({});
    setGenerationConflicts({});
    setGenerationFeedback({});
    setAtsFeedback({});
    latestDraftRef.current = {
      profileId: profileId || undefined,
      resumeId: undefined,
      jdId: latestDraftRef.current.jdId,
      resumeText: latestDraftRef.current.resumeText,
      jobDescriptionText: latestDraftRef.current.jobDescriptionText,
      resumeRichText: latestDraftRef.current.resumeRichText,
      jobDescriptionRichText: latestDraftRef.current.jobDescriptionRichText,
    };
    requestedDraftVersionRef.current += 1;
    void persistWorkspaceDraft({
      profileId: profileId || null,
      resumeId: null,
    }).catch((error: unknown) => {
      retainStorageRecovery(error, {
        category: 'draft',
        label: 'Retry profile save',
        retry: () => retryDraftSaveRef.current(),
      });
    });
  };

  const submitJobDescription = async () => {
    const fixtureSettings = getProviderFixtureSettings();
    const providerSettings =
      providerSettingsStore.getTransientProviderRequestSettings();
    if (!providerReady) {
      setJobDescriptionFeedback({
        kind: 'error',
        message:
          'Add a provider API key in Settings before parsing this job description.',
      });
      return;
    }

    const parsedRequest = fixtureSettings
      ? ProviderFixtureParseRequestSchema.safeParse({
          jdText: jobDescription,
          ...fixtureSettings,
        })
      : ParseJobDescriptionRequestSchema.safeParse({
          jdText: jobDescription,
          ...providerSettings,
        });
    if (!parsedRequest.success) {
      setJobDescriptionFeedback({
        kind: 'error',
        message: !jobDescription.trim()
          ? 'Paste a job description before parsing.'
          : parsedRequest.error.issues[0]?.message ??
            'Add a valid job description before parsing.',
      });
      return;
    }

    const attempt = parseAttemptRef.current + 1;
    parseAttemptRef.current = attempt;
    const requestEpoch = providerRequestEpochRef.current;
    const requestProfileId = providerSettingsStore.getActiveProfileId();
    const providerRequestStillCurrent = () =>
      requestEpoch === providerRequestEpochRef.current &&
      (fixtureSettings
        ? Boolean(getProviderFixtureSettings())
        : providerSettingsStore.hasTransientProviderRequestAccess(
            requestProfileId,
          ));
    setJobDescriptionFeedback(undefined);
    const parseAbortController = new AbortController();
    parseAbortControllerRef.current = parseAbortController;
    setRealParsePending(!fixtureSettings);
    setFixtureParsePending(Boolean(fixtureSettings));

    let localSaveRetry: StorageRecoveryAction | undefined;
    try {
      const response: unknown = fixtureSettings
        ? await requestProviderFixture(
            providerFixtureOperation['parse-jd'],
            parsedRequest.data,
            parseAbortController.signal,
          )
        : await parseJobDescription(
            parsedRequest.data as ParseJobDescriptionRequest,
            { signal: parseAbortController.signal },
          );
      if (
        parseAttemptRef.current !== attempt ||
        !providerRequestStillCurrent()
      )
        return;

      const parsedResponse = ParsedJobDescriptionSchema.safeParse(response);
      if (!parsedResponse.success) {
        const validationIssues = parsedResponse.error.issues.map(
          ({ path, message, code }) => ({ path, message, code }),
        );
        console.warn("Job description parse response failed client validation", {
          operation: "parse-jd",
          validationIssues,
        });
        throw parsedResponse.error;
      }
      const normalizedResult = parsedResponse.data;
      let savedJobDescription:
        | Awaited<ReturnType<typeof createJobDescription>>
        | undefined;
      const saveParsedJobDescription = async () => {
        if (!providerRequestStillCurrent()) return;
        const saved = savedJobDescription
          ? await updateStoredJobDescription(savedJobDescription.id, {
              jdText: parsedRequest.data.jdText,
              richText: jobDescriptionRichText,
              parsedResult: normalizedResult,
                label: jobDescriptionLabel,
            })
          : jobDescriptionId
            ? await updateStoredJobDescription(jobDescriptionId, {
                jdText: parsedRequest.data.jdText,
                richText: jobDescriptionRichText,
                parsedResult: normalizedResult,
                label: jobDescriptionLabel,
              })
            : await createJobDescription({
                jdText: parsedRequest.data.jdText,
                richText: jobDescriptionRichText,
                parsedResult: normalizedResult,
                label: jobDescriptionLabel,
              });
        savedJobDescription = saved;

        if (!providerRequestStillCurrent()) return;
        setJobDescription(saved.jdText);
        setJobDescriptionRichText(saved.richText ?? saved.jdText);
        setJobDescriptionId(saved.id);
        setJobDescriptionLabel(saved.label ?? '');
        setSelectedSavedJobId(saved.id);
        setParsedJobDescription(saved.parsedResult);
        setJobDescriptionHistory((current) => [
          saved,
          ...current.filter((item) => item.id !== saved.id),
        ]);
        requestedDraftVersionRef.current += 1;
        await persistWorkspaceDraft({
          jdId: saved.id,
          jobDescriptionText: saved.jdText,
          jobDescriptionRichText: saved.richText ?? saved.jdText,
        });
        clearStorageRecovery('jobDescription');
        setJobDescriptionFeedback({
          kind: 'success',
          message: 'Job description parsed and saved in this browser.',
        });
      };
      localSaveRetry = {
        category: 'jobDescription',
        label: 'Retry job description save',
        retry: saveParsedJobDescription,
      };
      await saveParsedJobDescription();
    } catch (caught) {
      if (
        parseAttemptRef.current !== attempt ||
        !providerRequestStillCurrent()
      )
        return;
      if (localSaveRetry) {
        retainStorageRecovery(caught, localSaveRetry);
        setJobDescriptionFeedback({
          kind: 'error',
          message: 'The job description could not be saved in this browser.',
        });
        return;
      }
      setJobDescriptionFeedback({
        kind: 'error',
        message: safeProviderErrorMessage(
          caught,
          'The job description could not be parsed. Check your provider settings and try again.',
        ),
      });
    } finally {
      if (parseAttemptRef.current === attempt) {
        if (parseAbortControllerRef.current === parseAbortController) {
          parseAbortControllerRef.current = undefined;
        }
        setRealParsePending(false);
        setFixtureParsePending(false);
      }
    }
  };

  const generationRecord = (type: GenerationType) =>
    (() => {
      const baseline = generationBaselineRef.current[type];
      if (
        baseline &&
        baseline.profileId === activeProfileId &&
        baseline.jdId === jobDescriptionId
      ) {
        return baseline;
      }
      return generationForDraft(
        generations,
        type,
        activeProfileId,
        jobDescriptionId,
        generatedDrafts[type],
      );
    })();

  const retryPendingAtsRecovery = async () => {
    const pending = pendingAtsRecoveryRef.current;
    if (!pending) {
      clearStorageRecovery('generation');
      return;
    }

    const current = await getGeneration(pending.generationId);
    if (!current || current.type !== pending.type) {
      clearPendingAtsRecovery();
      setPendingAtsRecovery(undefined);
      clearStorageRecovery('generation');
      return;
    }

    const saved = await updateGeneration(
      current.id,
      { atsReport: pending.report },
      { expectedRecord: current },
    );
    generationBaselineRef.current[pending.type] = saved;
    setGenerations((currentGenerations) =>
      currentGenerations.map((item) =>
        item.id === saved.id ? saved : item,
      ),
    );
    setAtsFeedback((currentFeedback) => ({
      ...currentFeedback,
      [pending.type]: {
        kind: 'success',
        message: 'ATS analysis saved with this draft in your browser.',
      },
    }));
    clearPendingAtsRecovery();
    setPendingAtsRecovery(undefined);
    clearStorageRecovery('generation');
  };
  retryPendingAtsRecoveryRef.current = retryPendingAtsRecovery;

  const discardPendingAtsRecovery = () => {
    clearPendingAtsRecovery();
    setPendingAtsRecovery(undefined);
    clearStorageRecovery('generation');
  };

  const generate = async (type: GenerationType) => {
    const fixtureSettings = getProviderFixtureSettings();
    const localSettings = localProviderSettingsStore.load();
    const useLocalProvider =
      localProviderAvailable && localSettings.enabled;
    const providerSettings =
      providerSettingsStore.getTransientProviderRequestSettings();
    const profile = profiles.find((item) => item.id === activeProfileId);
    if (!providerReady && !useLocalProvider) {
      setGenerationFeedback((current) => ({
        ...current,
        [type]: {
          kind: 'error',
          message:
            'Add a provider API key in Settings before generating this draft.',
        },
      }));
      return;
    }
    if (useLocalProvider && !localSettings.model.trim()) {
      setGenerationFeedback((current) => ({
        ...current,
        [type]: {
          kind: 'error',
          message: 'Enter the installed Local model name in Settings before generating.',
        },
      }));
      return;
    }
    if (!jobDescriptionId || !parsedJobDescription) {
      setGenerationFeedback((current) => ({
        ...current,
        [type]: {
          kind: 'error',
          message:
            'Parse the job description before generating.',
        },
      }));
      return;
    }
    if (!resume.trim()) {
      setGenerationFeedback((current) => ({
        ...current,
        [type]: {
          kind: 'error',
          message: 'Add your resume before generating a tailored draft.',
        },
      }));
      return;
    }

    const pendingReplacement = generationRetryReplacementRef.current[type];
    if (
      pendingReplacement &&
      (pendingReplacement.profileId !== activeProfileId ||
        pendingReplacement.jdId !== jobDescriptionId)
    ) {
      delete generationRetryReplacementRef.current[type];
    }

    const parsedRequest = fixtureSettings
      ? ProviderFixtureGenerateRequestSchema.safeParse({
          type,
          profile: profile ?? null,
          resumeText: resume,
          parsedJD: parsedJobDescription,
          ...fixtureSettings,
        })
      : useLocalProvider
        ? LocalGeneratePrepareRequestSchema.safeParse({
            type,
            profile: profile ?? null,
            resumeText: resume,
            parsedJD: parsedJobDescription,
          })
      : GenerateRequestSchema.safeParse({
          type,
          profile: profile ?? null,
          resumeText: resume,
          parsedJD: parsedJobDescription,
          ...providerSettings,
        });
    if (!parsedRequest.success) {
      setGenerationFeedback((current) => ({
        ...current,
        [type]: {
          kind: 'error',
          message:
            parsedRequest.error.issues[0]?.message ??
            'Check the profile, resume, and job description before generating.',
        },
      }));
      return;
    }

    const attempt = generationAttemptRef.current[type] + 1;
    generationAttemptRef.current[type] = attempt;
    const requestEpoch = providerRequestEpochRef.current;
    const requestProviderProfileId =
      providerSettingsStore.getActiveProfileId();
    const providerRequestStillCurrent = () =>
      requestEpoch === providerRequestEpochRef.current &&
      (Boolean(fixtureSettings) ||
        (useLocalProvider
          ? localProviderSettingsStore.hasRequestAccess(localSettings)
          : providerSettingsStore.hasTransientProviderRequestAccess(
              requestProviderProfileId,
            )));
    setGenerationFeedback((current) => {
      const next = { ...current };
      delete next[type];
      return next;
    });
    setFixtureGenerationPending((current) => ({
      ...current,
      [type]: Boolean(fixtureSettings || useLocalProvider),
    }));
    const generationAbortController = fixtureSettings || useLocalProvider
      ? new AbortController()
      : undefined;
    if (generationAbortController) {
      generationAbortControllerRef.current[type] = generationAbortController;
    }
    const mutation =
      type === 'resume'
        ? resumeGenerationMutation
        : coverLetterGenerationMutation;

    let localSaveRetry: StorageRecoveryAction | undefined;
    let savedGeneration:
      | Awaited<ReturnType<typeof createGeneration>>
      | undefined;
    try {
      const response: unknown = fixtureSettings
        ? await requestProviderFixture(
            providerFixtureOperation.generate,
            parsedRequest.data,
            generationAbortController?.signal,
          )
        : useLocalProvider
          ? await requestLocalProviderGeneration(
              localSettings,
              parsedRequest.data as LocalGeneratePrepareRequest,
              generationAbortController?.signal,
            )
          : await mutation.mutateAsync({
              data: parsedRequest.data as GenerateRequest,
            });
      if (
        generationAttemptRef.current[type] !== attempt ||
        !providerRequestStillCurrent()
      )
        return;
      const normalized = GeneratedContentSchema.parse(response);
      if (normalized.type !== type) {
        throw new Error('The provider returned a different draft type.');
      }
      const normalizedContent = normalizeGeneratedContent(normalized.content, {
        type,
      });
      const retryReplacement =
        generationRetryReplacementRef.current[type];
      const shouldReplaceRetry =
        retryReplacement &&
        retryReplacement.profileId === activeProfileId &&
        retryReplacement.jdId === jobDescriptionId &&
        generationsRef.current.some(
          (generation) => generation.id === retryReplacement.id,
        );
      const saveGeneratedRecord = async () => {
        if (
          generationAttemptRef.current[type] !== attempt ||
          !providerRequestStillCurrent()
        )
          return;
        const record =
          savedGeneration ??
          (shouldReplaceRetry
            ? await updateGeneration(
                retryReplacement.id,
                { content: normalizedContent },
                { expectedRecord: retryReplacement },
              )
            : await createGeneration({
                ...(profile ? { profileId: profile.id } : {}),
                jdId: jobDescriptionId,
                type,
                content: normalizedContent,
              }));
        savedGeneration = record;
        if (
          generationAttemptRef.current[type] !== attempt ||
          !providerRequestStillCurrent()
        )
          return;
        const lastSavedAt = new Date().toISOString();
        if (!setRichDraftLastSavedAt(record.id, lastSavedAt)) {
          throw new LocalStorageError('temporary');
        }
        clearRichDraftSaveFailure(record.id);
        generationBaselineRef.current[type] = record;
        generationEditedRef.current[type] = false;
        if (
          generationAttemptRef.current[type] !== attempt ||
          !providerRequestStillCurrent()
        )
          return;
        setGenerations((current) => [
          record,
          ...current.filter((item) => item.id !== record.id),
        ]);
        setGenerationLastSavedAt((current) => ({
          ...current,
          [record.id]: lastSavedAt,
        }));
        setGeneratedDrafts((current) => ({
          ...current,
          [type]: record.content,
        }));
        setAtsFeedback((current) => {
          const next = { ...current };
          delete next[type];
          return next;
        });
        setGenerationFeedback((current) => ({
          ...current,
          [type]: {
            kind: 'success',
            message: `${type === 'resume' ? 'Tailored resume' : 'Cover letter'} saved in this browser.`,
          },
        }));
        delete generationRetryReplacementRef.current[type];
        clearStorageRecovery('generation');
      };
      localSaveRetry = {
        category: 'generation',
        label: `Retry save ${type === 'resume' ? 'tailored resume' : 'cover letter'}`,
        retry: saveGeneratedRecord,
      };
      await saveGeneratedRecord();
    } catch (caught) {
      if (
        generationAttemptRef.current[type] !== attempt ||
        !providerRequestStillCurrent()
      )
        return;
      if (localSaveRetry) {
        if (savedGeneration) {
          markRichDraftSaveFailure(savedGeneration.id);
          setGenerationLastSavedAt((current) => {
            const visibleGeneration = generationRecord(type);
            const generationId = visibleGeneration?.id ?? savedGeneration?.id;
            if (!generationId || !(generationId in current)) return current;
            const next = { ...current };
            delete next[generationId];
            return next;
          });
        }
        retainStorageRecovery(caught, localSaveRetry);
        setGenerationFeedback((current) => ({
          ...current,
          [type]: {
            kind: 'error',
            message: 'This draft could not be saved in this browser.',
          },
        }));
        return;
      }
      const retryReplacement = generationRecord(type);
      if (
        retryReplacement &&
        retryReplacement.profileId === activeProfileId &&
        retryReplacement.jdId === jobDescriptionId
      ) {
        generationRetryReplacementRef.current[type] = retryReplacement;
      }
      setGenerationFeedback((current) => ({
        ...current,
        [type]: {
          kind: 'error',
          message: safeProviderErrorMessage(
            caught,
            'This draft could not be generated. Your source inputs are still here to retry.',
          ),
        },
      }));
    } finally {
      if (
        generationAbortControllerRef.current[type] ===
        generationAbortController
      ) {
        delete generationAbortControllerRef.current[type];
      }
      setFixtureGenerationPending((current) => ({
        ...current,
        [type]: false,
      }));
    }
  };

  const analyzeAts = async (type: GenerationType) => {
    const fixtureSettings = getProviderFixtureSettings();
    const providerSettings =
      providerSettingsStore.getTransientProviderRequestSettings();
    const record = generationRecord(type);
    const storedGeneratedContent = generatedDrafts[type]?.trim();
    const generatedContent = storedGeneratedContent
      ? richDocumentToPlainText(storedGeneratedContent)
      : undefined;

    if (!providerReady) {
      setAtsFeedback((current) => ({
        ...current,
        [type]: {
          kind: 'error',
          message:
            'Add a provider API key in Settings before analyzing ATS fit.',
        },
      }));
      return;
    }
    if (!record || !storedGeneratedContent || !generatedContent || !parsedJobDescription) {
      setAtsFeedback((current) => ({
        ...current,
        [type]: {
          kind: 'error',
          message:
            'Generate and save a draft before requesting ATS analysis.',
        },
      }));
      return;
    }
    if (record.content !== storedGeneratedContent) {
      setAtsFeedback((current) => ({
        ...current,
        [type]: {
          kind: 'error',
          message: 'Save your draft edits before analyzing ATS fit.',
        },
      }));
      return;
    }

    const requestProviderProfileId =
      providerSettingsStore.getActiveProfileId();
    const parsedRequest = fixtureSettings
      ? ProviderFixtureAtsCheckRequestSchema.safeParse({
          generatedContent,
          parsedJD: parsedJobDescription,
          ...fixtureSettings,
        })
      : AtsCheckRequestSchema.safeParse({
          generatedContent,
          parsedJD: parsedJobDescription,
          ...providerSettings,
        });
    if (!parsedRequest.success) {
      setAtsFeedback((current) => ({
        ...current,
        [type]: {
          kind: 'error',
          message:
            parsedRequest.error.issues[0]?.message ??
            'Check the draft and job description before analyzing ATS fit.',
        },
      }));
      return;
    }

    const attempt = atsAttemptRef.current[type] + 1;
    atsAttemptRef.current[type] = attempt;
    const requestEpoch = providerRequestEpochRef.current;
    const providerRequestStillCurrent = () =>
      requestEpoch === providerRequestEpochRef.current &&
      (Boolean(fixtureSettings) ||
        providerSettingsStore.hasTransientProviderRequestAccess(
          requestProviderProfileId,
        ));
    atsGenerationRef.current[type] = record;
    setAtsFeedback((current) => {
      const next = { ...current };
      delete next[type];
      return next;
    });
    setFixtureAtsPending((current) => ({
      ...current,
      [type]: Boolean(fixtureSettings),
    }));
    const atsAbortController = fixtureSettings
      ? new AbortController()
      : undefined;
    if (atsAbortController) {
      atsAbortControllerRef.current[type] = atsAbortController;
    }
    const mutation =
      type === 'resume' ? resumeAtsMutation : coverLetterAtsMutation;

    let localSaveRetry: StorageRecoveryAction | undefined;
    let reportForRecovery: AtsReport | undefined;
    try {
      const response: unknown = fixtureSettings
        ? await requestProviderFixture(
            providerFixtureOperation['ats-check'],
            parsedRequest.data,
            atsAbortController?.signal,
          )
        : await mutation.mutateAsync({
            data: parsedRequest.data as AtsCheckRequest,
          });
      if (
        atsAttemptRef.current[type] !== attempt ||
        !providerRequestStillCurrent()
      )
        return;
      const report = AtsReportSchema.parse(response);
      reportForRecovery = report;
      const saveAtsReport = async () => {
        if (
          atsAttemptRef.current[type] !== attempt ||
          !providerRequestStillCurrent()
        )
          return;
        const saved = await updateGeneration(
          record.id,
          { atsReport: report },
          { expectedRecord: record },
        );
        if (
          atsAttemptRef.current[type] !== attempt ||
          !providerRequestStillCurrent()
        )
          return;
        generationBaselineRef.current[type] = saved;
        setGenerations((current) =>
          current.map((item) => (item.id === saved.id ? saved : item)),
        );
        setAtsFeedback((current) => ({
          ...current,
          [type]: {
            kind: 'success',
            message: 'ATS analysis saved with this draft in your browser.',
          },
        }));
        clearPendingAtsRecovery();
        setPendingAtsRecovery(undefined);
        clearStorageRecovery('generation');
      };
      localSaveRetry = {
        category: 'generation',
        label: `Retry save ${type === 'resume' ? 'resume' : 'cover letter'} analysis`,
        retry: saveAtsReport,
      };
      await saveAtsReport();
    } catch (caught) {
      if (
        atsAttemptRef.current[type] !== attempt ||
        !providerRequestStillCurrent()
      )
        return;
      if (caught instanceof LibraryRecordNotFoundError) {
        if (pendingAtsRecoveryRef.current?.generationId === record.id) {
          clearPendingAtsRecovery();
          pendingAtsRecoveryRef.current = undefined;
          setPendingAtsRecovery(undefined);
        }
        setAtsFeedback((current) => ({
          ...current,
          [type]: {
            kind: 'error',
            message:
              'This generated result was deleted before ATS analysis finished. Open another saved result or generate a new draft to retry.',
          },
        }));
        return;
      }
      if (caught instanceof LibraryRecordConflictError) {
        const currentRecord = caught.currentRecord;
        if (
          currentRecord &&
          'content' in currentRecord &&
          'type' in currentRecord
        ) {
          setGenerations((current) => [
            currentRecord as Generation,
            ...current.filter((item) => item.id !== currentRecord.id),
          ]);
          setGenerationConflicts((current) => ({
            ...current,
            [type]: currentRecord as Generation,
          }));
        }
        setAtsFeedback((current) => ({
          ...current,
          [type]: {
            kind: 'error',
            message:
              'This saved result changed in another browser tab. Review the latest version before saving ATS analysis again.',
          },
        }));
        return;
      }
      if (localSaveRetry) {
        if (!reportForRecovery) return;
        const pendingRecovery: PendingAtsRecovery = {
          generationId: record.id,
          type,
          report: reportForRecovery,
          storageErrorKind: getLocalStorageErrorKind(caught),
        };
        savePendingAtsRecovery(pendingRecovery);
        setPendingAtsRecovery(pendingRecovery);
        retainStorageRecovery(caught, localSaveRetry);
        setAtsFeedback((current) => ({
          ...current,
          [type]: {
            kind: 'error',
            message: 'The ATS analysis could not be saved in this browser.',
          },
        }));
        return;
      }
      setAtsFeedback((current) => ({
        ...current,
        [type]: {
          kind: 'error',
          message: safeProviderErrorMessage(
            caught,
            'ATS analysis could not be completed. Your draft is still here to retry.',
          ),
        },
      }));
    } finally {
      if (atsGenerationRef.current[type]?.id === record.id) {
        delete atsGenerationRef.current[type];
      }
      if (atsAbortControllerRef.current[type] === atsAbortController) {
        delete atsAbortControllerRef.current[type];
      }
      setFixtureAtsPending((current) => ({
        ...current,
        [type]: false,
      }));
    }
  };

  const saveGeneratedEdit = async (
    type: GenerationType,
    contentOverride?: string,
  ): Promise<boolean> => {
    const record =
      generationBaselineRef.current[type] ?? generationRecord(type);
    const content = (contentOverride ?? generatedDrafts[type])?.trim();
    if (!record || !content) return false;
    let savedGeneration: Generation | undefined;
    const retry: StorageRecoveryAction = {
      category: 'generation',
      label: `Retry save ${type === 'resume' ? 'resume' : 'cover letter'} edits`,
      retry: async () => {
        if (!savedGeneration) clearRichDraftLastSavedAt(record.id);
        const saved =
          savedGeneration ??
          (await updateGeneration(
            record.id,
            {
              content,
              atsReport:
                record.content === content ? record.atsReport : undefined,
            },
            { expectedRecord: record },
          ));
        savedGeneration = saved;
        const lastSavedAt = new Date().toISOString();
        if (!setRichDraftLastSavedAt(saved.id, lastSavedAt)) {
          throw new LocalStorageError('temporary');
        }
        clearRichDraftSaveFailure(saved.id);
        generationBaselineRef.current[type] = saved;
        generationEditedRef.current[type] = false;
        setGenerations((current) =>
          current.map((item) => (item.id === saved.id ? saved : item)),
        );
        setGenerationLastSavedAt((current) => ({
          ...current,
          [saved.id]: lastSavedAt,
        }));
        setGeneratedDrafts((current) => ({
          ...current,
          [type]: saved.content,
        }));
        setGenerationFeedback((current) => ({
          ...current,
          [type]: { kind: 'success', message: 'Your edits were saved locally.' },
        }));
        clearStorageRecovery('generation');
      },
    };
    try {
      await retry.retry();
      return true;
    } catch (caught) {
      markRichDraftSaveFailure(record.id);
      setGenerationLastSavedAt((current) => {
        if (!(record.id in current)) return current;
        const next = { ...current };
        delete next[record.id];
        return next;
      });
      if (caught instanceof LibraryRecordConflictError) {
        const currentRecord = caught.currentRecord;
        if (
          currentRecord &&
          'content' in currentRecord &&
          'type' in currentRecord
        ) {
          setGenerations((current) => [
            currentRecord as Generation,
            ...current.filter((item) => item.id !== currentRecord.id),
          ]);
          setGenerationConflicts((current) => ({
            ...current,
            [type]: currentRecord as Generation,
          }));
        }
        setGenerationFeedback((current) => ({
          ...current,
          [type]: {
            kind: 'error',
            message:
              'This saved result changed in another browser tab. Your edits are still here; review the newer version before saving.',
          },
        }));
        return false;
      }
      retainStorageRecovery(caught, retry);
      setGenerationFeedback((current) => ({
        ...current,
        [type]: {
          kind: 'error',
          message: 'Your edits could not be saved in this browser.',
        },
      }));
      return false;
    }
  };

  const resetGeneratedDraft = (type: GenerationType) => {
    generationAttemptRef.current[type] += 1;
    generationAbortControllerRef.current[type]?.abort();
    delete generationAbortControllerRef.current[type];
    atsAttemptRef.current[type] += 1;
    atsAbortControllerRef.current[type]?.abort();
    delete atsAbortControllerRef.current[type];
    generationEditedRef.current[type] = false;
    if (type === 'resume') resumeGenerationMutation.reset();
    else coverLetterGenerationMutation.reset();
    setGeneratedDrafts((current) => {
      const next = { ...current };
      delete next[type];
      return next;
    });
    setGenerationFeedback((current) => {
      const next = { ...current };
      delete next[type];
      return next;
    });
    setAtsFeedback((current) => {
      const next = { ...current };
      delete next[type];
      return next;
    });
  };

  const useNewerGeneratedDraft = (type: GenerationType) => {
    const newer = generationConflicts[type];
    if (!newer) return;

    generationAttemptRef.current[type] += 1;
    generationAbortControllerRef.current[type]?.abort();
    delete generationAbortControllerRef.current[type];
    atsAttemptRef.current[type] += 1;
    atsAbortControllerRef.current[type]?.abort();
    delete atsAbortControllerRef.current[type];
    if (type === 'resume') resumeGenerationMutation.reset();
    else coverLetterGenerationMutation.reset();

    generationBaselineRef.current[type] = newer;
    generationEditedRef.current[type] = false;
    generatedDraftsRef.current = {
      ...generatedDraftsRef.current,
      [type]: newer.content,
    };
    setGeneratedDrafts((current) => ({
      ...current,
      [type]: newer.content,
    }));
    setGenerations((current) => [
      newer,
      ...current.filter((item) => item.id !== newer.id),
    ]);
    setGenerationConflicts((current) => {
      const next = { ...current };
      delete next[type];
      return next;
    });
    setGenerationFeedback((current) => ({
      ...current,
      [type]: {
        kind: 'success',
        message:
          'The newer saved version is now open. Your previous local edits were not saved.',
      },
    }));
    setAtsFeedback((current) => {
      const next = { ...current };
      delete next[type];
      return next;
    });
  };

  const exportGeneratedDraft = async (
    type: GenerationType,
    format: ExportFormat,
    content: string,
  ) => {
    const file = createExportFile(type, format, content);
    await downloadBlob(file.blob, file.filename);
  };

  const cancelJobDescriptionParse = () => {
    parseAttemptRef.current += 1;
    parseAbortControllerRef.current?.abort();
    parseAbortControllerRef.current = undefined;
    setRealParsePending(false);
    setFixtureParsePending(false);
    setJobDescriptionFeedback({
      kind: 'success',
      message: 'Parsing canceled. Your job description is still here to retry.',
    });
  };

  const cancelGeneration = (type: GenerationType) => {
    generationAttemptRef.current[type] += 1;
    generationAbortControllerRef.current[type]?.abort();
    delete generationAbortControllerRef.current[type];
    setFixtureGenerationPending((current) => ({
      ...current,
      [type]: false,
    }));
    setGenerationFeedback((current) => ({
      ...current,
      [type]: {
        kind: 'success',
        message: 'Generation canceled. Your source inputs are still here to retry.',
      },
    }));
  };

  const cancelAts = (type: GenerationType) => {
    atsAttemptRef.current[type] += 1;
    atsAbortControllerRef.current[type]?.abort();
    delete atsAbortControllerRef.current[type];
    setFixtureAtsPending((current) => ({
      ...current,
      [type]: false,
    }));
    setAtsFeedback((current) => ({
      ...current,
      [type]: {
        kind: 'success',
        message: 'ATS analysis canceled. Your draft is still here to retry.',
      },
    }));
  };

  const resetJobDescription = async () => {
    parseAttemptRef.current += 1;
    parseAbortControllerRef.current?.abort();
    parseAbortControllerRef.current = undefined;
    setRealParsePending(false);
    setJobDescription('');
    setJobDescriptionRichText('');
    setJobDescriptionId(undefined);
    setJobDescriptionLabel('');
    setSelectedSavedJobId('');
    setParsedJobDescription(undefined);
    setJobDescriptionFeedback(undefined);
    setGeneratedDrafts({});
    setGenerationConflicts({});
    setGenerationFeedback({});
    setAtsFeedback({});
    jobDescriptionInteractionRef.current = true;
    const retry: StorageRecoveryAction = {
      category: 'jobDescription',
      label: 'Retry clear job description',
      retry: async () => {
        requestedDraftVersionRef.current += 1;
        await persistWorkspaceDraft({
          jdId: null,
          jobDescriptionText: '',
          jobDescriptionRichText: null,
        });
        clearStorageRecovery('jobDescription');
      },
    };
    try {
      await retry.retry();
    } catch (caught) {
      retainStorageRecovery(caught, retry);
    }
  };

  const updateParsedJobDescription = (
    key: keyof ParsedJobDescription,
    value: string,
  ) => {
    setParsedJobDescription((current) => {
      if (!current) return current;
      if (key === 'requiredKeywords' || key === 'preferredKeywords') {
        return {
          ...current,
          [key]: value
            .split(/[\n,]/)
            .map((item) => item.trim())
            .filter(Boolean),
        };
      }
      return { ...current, [key]: value };
    });
    setJobDescriptionFeedback(undefined);
  };

  const saveParsedCorrections = async () => {
    if (!jobDescriptionId || !parsedJobDescription) return;
    const parsed = ParsedJobDescriptionSchema.safeParse(parsedJobDescription);
    if (!parsed.success) {
      setJobDescriptionFeedback({
        kind: 'error',
        message:
          parsed.error.issues[0]?.message ??
          'Correct the parsed insights before saving.',
      });
      return;
    }

    const retry: StorageRecoveryAction = {
      category: 'jobDescription',
      label: 'Retry save job description corrections',
      retry: async () => {
        const saved = await updateStoredJobDescription(jobDescriptionId, {
          parsedResult: parsed.data,
          label: jobDescriptionLabel,
          richText: jobDescriptionRichText,
        });
        setParsedJobDescription(saved.parsedResult);
        setJobDescriptionHistory((current) =>
          current.map((item) => (item.id === saved.id ? saved : item)),
        );
        setJobDescriptionFeedback({
          kind: 'success',
          message: 'Your corrections were saved locally.',
        });
        clearStorageRecovery('jobDescription');
      },
    };
    try {
      await retry.retry();
    } catch (caught) {
      retainStorageRecovery(caught, retry);
      setJobDescriptionFeedback({
        kind: 'error',
        message:
          caught instanceof Error
            ? caught.message
            : 'The corrections could not be saved.',
      });
    }
  };

  const restoreJobDescription = async (
    savedJobDescription: Awaited<ReturnType<typeof listJobDescriptions>>[number],
  ) => {
    parseAttemptRef.current += 1;
    parseAbortControllerRef.current?.abort();
    parseAbortControllerRef.current = undefined;
    setRealParsePending(false);
    jobDescriptionInteractionRef.current = true;
    setJobDescriptionId(savedJobDescription.id);
    setJobDescription(savedJobDescription.jdText);
    setJobDescriptionRichText(
      savedJobDescription.richText ?? savedJobDescription.jdText,
    );
    setJobDescriptionLabel(savedJobDescription.label ?? '');
    setSelectedSavedJobId(savedJobDescription.id);
    setParsedJobDescription(savedJobDescription.parsedResult);
    const restored = generations.filter(
      (generation) =>
        generation.profileId === activeProfileId &&
        generation.jdId === savedJobDescription.id,
    );
    const restoredResume = generationForDraft(
      restored,
      'resume',
      activeProfileId,
      savedJobDescription.id,
      resume,
    );
    const restoredCoverLetter = generationForDraft(
      restored,
      'coverLetter',
      activeProfileId,
      savedJobDescription.id,
      resume,
    );
    setGeneratedDrafts({
      ...(restoredResume ? { resume: restoredResume.content } : {}),
      ...(restoredCoverLetter
        ? { coverLetter: restoredCoverLetter.content }
        : {}),
    });
    setGenerationFeedback({});
    setAtsFeedback({});
    setJobDescriptionFeedback({
      kind: 'success',
      message: 'Saved job description restored.',
    });
    const retry: StorageRecoveryAction = {
      category: 'jobDescription',
      label: 'Retry restore job description',
      retry: async () => {
        requestedDraftVersionRef.current += 1;
        await persistWorkspaceDraft({
          jdId: savedJobDescription.id,
          jobDescriptionText: savedJobDescription.jdText,
          jobDescriptionRichText:
            savedJobDescription.richText ?? savedJobDescription.jdText,
        });
        clearStorageRecovery('jobDescription');
      },
    };
    try {
      await retry.retry();
    } catch (caught) {
      retainStorageRecovery(caught, retry);
    }
  };

  const removeJobDescription = async (id: string) => {
    const retry: StorageRecoveryAction = {
      category: 'jobDescription',
      label: 'Retry remove job description',
      retry: async () => {
        await deleteJobDescription(id);
        setJobDescriptionHistory((current) =>
          current.filter((item) => item.id !== id),
        );
        if (jobDescriptionId === id) {
          await resetJobDescription();
        }
        clearStorageRecovery('jobDescription');
      },
    };
    try {
      await retry.retry();
    } catch (caught) {
      retainStorageRecovery(caught, retry);
      setJobDescriptionFeedback({
        kind: 'error',
        message: 'The saved job description could not be deleted.',
      });
    }
  };
  const invalidateAtsForSourceResumeChange = async () => {
    if (!activeProfileId || !jobDescriptionId) return;

    atsAttemptRef.current.resume += 1;
    atsAttemptRef.current.coverLetter += 1;
    atsAbortControllerRef.current.resume?.abort();
    atsAbortControllerRef.current.coverLetter?.abort();
    delete atsAbortControllerRef.current.resume;
    delete atsAbortControllerRef.current.coverLetter;
    setFixtureAtsPending({});

    const invalidated = await invalidateAtsReports(
      activeProfileId,
      jobDescriptionId,
    );
    if (invalidated.length === 0) return;

    const invalidatedById = new Map(
      invalidated.map((generation) => [generation.id, generation]),
    );
    setGenerations((current) =>
      current.map(
        (generation) => invalidatedById.get(generation.id) ?? generation,
      ),
    );
    for (const generation of invalidated) {
      if (
        generationBaselineRef.current[generation.type]?.id === generation.id
      ) {
        generationBaselineRef.current[generation.type] = generation;
      }
    }
    setAtsFeedback((current) => {
      const next = { ...current };
      for (const generation of invalidated) {
        next[generation.type] = {
          kind: 'success',
          message:
            'Source resume changed. Run ATS analysis again for this draft.',
        };
      }
      return next;
    });
    clearPendingAtsRecovery();
    setPendingAtsRecovery(undefined);
  };
  const savePastedResume = async () => {
    const parsed = ResumePasteInputSchema.safeParse({
      ...(activeProfileId ? { profileId: activeProfileId } : {}),
      label: resumeLabel,
      rawText: resume,
    });
    if (!parsed.success) {
      const message = !resume.trim()
        ? 'Paste resume text before saving.'
        : parsed.error.issues[0]?.message ??
            'Add valid resume text before saving.';
      setResumeFeedback({
        kind: 'error',
        message,
      });
      return;
    }

    setResumeSaving(true);
    setResumeFeedback(undefined);
    const resumeInput = {
      ...(parsed.data.profileId ? { profileId: parsed.data.profileId } : {}),
      label: parsed.data.label,
      rawText: parsed.data.rawText,
      richText: resumeRichText,
      source: 'paste' as const,
    };
    const sourceResumeChanged =
      Boolean(resumeId) &&
      (resumeInput.rawText !== savedResumeText ||
        resumeRichText !== savedResumeRichText);
    let savedResume:
      | Awaited<ReturnType<typeof createResume>>
      | undefined;
    const retry: StorageRecoveryAction = {
      category: 'resume',
      label: 'Retry resume save',
      retry: async () => {
        const record = savedResume
          ? await updateStoredResume(savedResume.id, resumeInput)
          : resumeId
            ? await updateStoredResume(resumeId, resumeInput)
            : await createResume(resumeInput);
        savedResume = record;
        requestedDraftVersionRef.current += 1;
        await persistWorkspaceDraft({
          profileId: record.profileId,
          resumeId: record.id,
          resumeText: record.rawText,
          resumeRichText: record.richText ?? record.rawText,
        });
        setResume(record.rawText);
        setResumeRichText(record.richText ?? record.rawText);
        setResumeId(record.id);
        setResumeSource('paste');
        setSavedResumeText(record.rawText);
        setSavedResumeRichText(record.richText ?? record.rawText);
        setResumeLabel(record.label ?? '');
        setActiveProfileId(record.profileId);
        if (sourceResumeChanged) {
          await invalidateAtsForSourceResumeChange();
        }
        setResumeFeedback({
          kind: 'success',
          message: activeProfileId
            ? 'Resume saved locally and linked to the active Persona.'
            : 'Resume saved locally. You can assign it to a Persona later.',
        });
        clearStorageRecovery('resume');
      },
    };
    try {
      await retry.retry();
    } catch (caught) {
      retainStorageRecovery(caught, retry);
      setResumeFeedback({
        kind: 'error',
        message:
          caught instanceof Error
            ? caught.message
            : 'The pasted resume could not be saved.',
      });
    } finally {
      setResumeSaving(false);
    }
  };
  const importResume = async (file: File | undefined) => {
    setResumeImporting(true);
    setResumeFeedback(undefined);
    let retry: StorageRecoveryAction | undefined;
    try {
      const imported = await importResumeFile(file);
      let savedResume:
        | Awaited<ReturnType<typeof createResume>>
        | undefined;
      const sourceResumeChanged =
        Boolean(resumeId) &&
        (imported.rawText !== savedResumeText ||
          (imported.richText ?? imported.rawText) !== savedResumeRichText);
      retry = {
        category: 'resume',
        label: 'Retry imported resume save',
        retry: async () => {
          const input = {
            ...(activeProfileId ? { profileId: activeProfileId } : {}),
            rawText: imported.rawText,
            ...(imported.richText ? { richText: imported.richText } : {}),
            label: resumeLabel,
            source: imported.source,
          };
          const record = savedResume
            ? await updateStoredResume(savedResume.id, input)
            : resumeId
              ? await updateStoredResume(resumeId, input)
              : await createResume(input);
          savedResume = record;
          requestedDraftVersionRef.current += 1;
          await persistWorkspaceDraft({
            profileId: record.profileId,
            resumeId: record.id,
            resumeText: record.rawText,
            resumeRichText: record.richText ?? record.rawText,
          });
          setResume(record.rawText);
          setResumeRichText(record.richText ?? record.rawText);
          setResumeId(record.id);
          setResumeSource('upload');
          setSavedResumeText(record.rawText);
          setSavedResumeRichText(record.richText ?? record.rawText);
          setResumeLabel(record.label ?? '');
          setActiveProfileId(record.profileId);
          if (sourceResumeChanged) {
            await invalidateAtsForSourceResumeChange();
          }
          setResumeFeedback({
            kind: 'success',
            message: resumeImportSuccessMessage(imported.format, {
              hasEditableLinks: Boolean(imported.richText),
            }),
          });
          clearStorageRecovery('resume');
        },
      };
      await retry.retry();
    } catch (caught) {
      if (retry) retainStorageRecovery(caught, retry);
      setResumeFeedback({
        kind: 'error',
        message:
          caught instanceof Error
            ? caught.message
            : 'The selected resume file could not be imported.',
      });
    } finally {
      setResumeImporting(false);
    }
  };
  const clearPastedResume = async () => {
    setResumeSaving(true);
    setResumeFeedback(undefined);
    const retry: StorageRecoveryAction = {
      category: 'resume',
      label: 'Retry clear saved resume',
      retry: async () => {
        if (resumeId) await deleteResume(resumeId);
        requestedDraftVersionRef.current += 1;
        await persistWorkspaceDraft({
          profileId: activeProfileId ?? null,
          resumeId: null,
          resumeText: '',
          resumeRichText: null,
        });
        setResume('');
        setResumeRichText('');
        setResumeId(undefined);
        setResumeSource('paste');
        setSavedResumeText('');
        setSavedResumeRichText('');
        setResumeLabel('');
        setResumeFeedback({
          kind: 'success',
          message: 'Saved resume cleared from this browser.',
        });
        clearStorageRecovery('resume');
      },
    };
    try {
      await retry.retry();
    } catch (caught) {
      retainStorageRecovery(caught, retry);
      setResumeFeedback({
        kind: 'error',
        message:
          caught instanceof Error
            ? caught.message
            : 'The saved resume could not be cleared.',
      });
    } finally {
      setResumeSaving(false);
    }
  };
  const useSavedResume = async (saved: Resume, confirmed = false) => {
    if (
      !confirmed &&
      resumeDirty &&
      (saved.rawText !== resume ||
        (saved.richText ?? saved.rawText) !== resumeRichText)
    ) {
      setResumeSelectionConfirmation(saved);
      return;
    }

    resumeInteractionRef.current = true;
    setResumeSelectionConfirmation(undefined);
    setResume(saved.rawText);
    setResumeRichText(saved.richText ?? saved.rawText);
    setResumeId(saved.id);
    setResumeSource(saved.source);
    setSavedResumeText(saved.rawText);
    setSavedResumeRichText(saved.richText ?? saved.rawText);
    setResumeLabel(saved.label ?? '');
    setActiveProfileId(saved.profileId);
    setSelectedSavedResumeId(saved.id);
    setResumeFeedback({
      kind: 'success',
      message: `Loaded ${saved.source === 'paste' ? 'saved resume' : 'imported resume'} into the editor.`,
    });
    setGeneratedDrafts({});
    setGenerationConflicts({});
    setGenerationFeedback({});
    setAtsFeedback({});
    latestDraftRef.current = {
      profileId: saved.profileId,
      resumeId: saved.id,
      jdId: latestDraftRef.current.jdId,
      resumeText: saved.rawText,
      jobDescriptionText: latestDraftRef.current.jobDescriptionText,
      resumeRichText: saved.richText ?? saved.rawText,
      jobDescriptionRichText: latestDraftRef.current.jobDescriptionRichText,
    };
    requestedDraftVersionRef.current += 1;
    try {
      await persistWorkspaceDraft({
        profileId: saved.profileId,
        resumeId: saved.id,
        resumeText: saved.rawText,
        resumeRichText: saved.richText ?? saved.rawText,
      });
    } catch (caught) {
      retainStorageRecovery(caught, {
        category: 'resume',
        label: 'Retry load saved resume',
        retry: () => useSavedResume(saved),
      });
    }
  };
  const useNewerTabDraft = () => {
    if (!draftConflict) return;
    void applyDraftSnapshot(draftConflict).catch((error: unknown) => {
      retainStorageRecovery(error, {
        category: 'draft',
        label: 'Retry draft save',
        retry: () => retryDraftSaveRef.current(),
      });
    });
  };
  const keepThisTabDraft = () => {
    if (!draftConflict) return;
    persistedDraftRef.current = draftConflict;
    setDraftConflict(undefined);
    requestedDraftVersionRef.current += 1;
    void flushDraft().catch(() => undefined);
  };
  const focusResume = () =>
    document
      .querySelector<HTMLElement>(
        '[data-testid="rich-source-editor-resume"] .ProseMirror',
      )
      ?.focus();
  const resumeDirty =
    resume !== savedResumeText || resumeRichText !== savedResumeRichText;
  const storageRecoveryMessage =
    storageRecoveryRef.current?.category === 'library'
      ? 'Your saved library could not be loaded from this browser. Check site storage, then retry.'
      : storageError === 'quota'
        ? 'Your latest changes could not be saved because this browser’s storage is full. Free space without clearing this site’s data, then retry.'
        : storageError === 'blocked'
          ? 'Your latest changes could not be saved because this browser is blocking site storage. Close other workspace tabs or allow storage for this site, then retry.'
          : storageError === 'unavailable'
            ? 'Your latest changes could not be saved because this browser does not allow site storage. Enable site storage or use another browser, then retry.'
            : 'Your latest changes could not be saved because of a temporary browser storage issue. Close other workspace tabs, then retry.';
  const draftStatus = storageError
    ? 'Local draft unavailable'
    : draftConflict
      ? 'Changes from another tab'
    : draftHydrated
      ? 'Draft saved in this browser'
      : 'Restoring local draft…';

  if (!draftHydrated) {
    return (
      <AppFrame health={health}>
        <main className="relative mx-auto flex min-h-[calc(100vh-4rem)] max-w-[1440px] items-center justify-center px-5 py-16 sm:px-8 lg:px-12">
          <div className="w-full max-w-xl">
            {storageError && (
              <div
                role="alert"
                data-testid="storage-recovery-alert"
                aria-live="assertive"
                className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/25 bg-destructive/5 px-4 py-3 text-sm text-destructive"
              >
                <span>{storageRecoveryMessage}</span>
                <button
                  type="button"
                  data-testid="button-retry-draft-save"
                  onClick={() => void retryStorageOperation()}
                  disabled={storageRetryPending}
                  className="font-semibold underline underline-offset-4 transition hover:text-destructive/75"
                >
                  {storageRetryPending
                    ? 'Retrying…'
                    : (storageRetryLabel ?? 'Retry save')}
                </button>
                {pendingAtsRecovery && (
                  <button
                    type="button"
                    data-testid="button-discard-ats-recovery"
                    onClick={discardPendingAtsRecovery}
                    disabled={storageRetryPending}
                    className="font-semibold underline underline-offset-4 transition hover:text-destructive/75"
                  >
                    Discard ATS recovery
                  </button>
                )}
              </div>
            )}
            <section
              role="status"
              aria-live="polite"
              aria-busy="true"
              data-testid="workspace-restoring"
              className="rounded-2xl border border-border bg-card/85 p-8 text-center shadow-[var(--shadow-soft)] sm:p-10"
            >
              <div
                aria-hidden="true"
                className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-primary/10"
              >
                <Clock3 className="h-5 w-5 animate-pulse text-primary" />
              </div>
              <p className="label-caps mt-5">Workspace</p>
              <h1 className="mt-2 font-serif text-3xl font-semibold tracking-[-0.03em]">
                Restoring your saved work
              </h1>
              <p className="mx-auto mt-3 max-w-md text-sm leading-6 text-muted-foreground">
                Your resume, job description, and generated drafts are loading
                from this browser. Editing will be available as soon as they are
                ready.
              </p>
            </section>
          </div>
        </main>
      </AppFrame>
    );
  }

  return (
    <AppFrame health={health}>
      <div className="relative min-h-full overflow-x-clip">
        <div className="workspace-grid pointer-events-none absolute inset-x-0 top-0 h-[30rem] opacity-60" />
        <main className="relative mx-auto max-w-[1440px] px-5 pb-20 pt-8 sm:px-8 lg:px-12">
          <header className="enter-up flex flex-col gap-7 border-b border-border/80 pb-8 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <div className="mb-4 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
                <span className="h-2 w-2 rounded-full bg-accent" />
                Workspace / New application
              </div>
              <h1 className="max-w-2xl font-serif text-4xl font-semibold leading-[1.08] tracking-[-0.03em] text-foreground sm:text-5xl">
                Make your next application feel considered.
              </h1>
              <p className="mt-4 max-w-xl text-sm leading-6 text-muted-foreground sm:text-base">
                A quiet place to bring your experience and a role into focus. The tailoring workspace is taking shape here.
              </p>
            </div>
            <div className="flex items-center gap-3">
              <div className="hidden rounded-full border border-border bg-card/70 px-3 py-2 text-xs text-muted-foreground shadow-sm sm:flex sm:items-center sm:gap-2">
                <Clock3 className="h-3.5 w-3.5" />
                {draftHydrated && (resume.length > 0 || jobDescription.length > 0)
                  ? draftStatus
                  : 'Nothing saved yet'}
              </div>
            </div>
          </header>

          {storageError && (
            <div
              role="alert"
              data-testid="storage-recovery-alert"
              aria-live="assertive"
              className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/25 bg-destructive/5 px-4 py-3 text-sm text-destructive"
            >
              <span>{storageRecoveryMessage}</span>
              <button
                type="button"
                data-testid="button-retry-draft-save"
                onClick={() => void retryStorageOperation()}
                disabled={storageRetryPending}
                className="font-semibold underline underline-offset-4 transition hover:text-destructive/75"
              >
                {storageRetryPending
                  ? 'Retrying…'
                  : (storageRetryLabel ?? 'Retry save')}
              </button>
              {pendingAtsRecovery && (
                <button
                  type="button"
                  data-testid="button-discard-ats-recovery"
                  onClick={discardPendingAtsRecovery}
                  disabled={storageRetryPending}
                  className="font-semibold underline underline-offset-4 transition hover:text-destructive/75"
                >
                  Discard ATS recovery
                </button>
              )}
            </div>
          )}
          {!providerReady && (
            <div
              role="status"
              data-testid="provider-setup-notice"
              className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-accent/30 bg-accent/10 px-4 py-3 text-sm text-foreground"
            >
              <span>
                {generationProviderReady
                  ? 'Local can generate drafts. Connect a saved provider to parse roles or check ATS fit.'
                  : 'Provider setup is required before parsing a role, generating drafts, or checking ATS fit.'}
              </span>
              <Link
                href="/settings"
                data-testid="link-provider-setup"
                className="font-semibold text-primary underline underline-offset-4"
              >
                Open Settings
              </Link>
            </div>
          )}
          {draftConflict && (
            <div
              role="alert"
              aria-live="polite"
              className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-foreground"
            >
              <span>
                Another tab saved a newer draft. Your edits are preserved here
                until you choose which version to use.
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-testid="button-use-newer-draft"
                  onClick={useNewerTabDraft}
                  className="rounded-lg border border-border bg-background px-3 py-2 text-xs font-semibold transition hover:border-primary/40"
                >
                  Use newer tab version
                </button>
                <button
                  type="button"
                  data-testid="button-keep-local-draft"
                  onClick={keepThisTabDraft}
                  className="rounded-lg bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground transition hover:opacity-90"
                >
                  Keep my edits
                </button>
              </div>
            </div>
          )}

          <section className="enter-up-delay mt-8 grid gap-5 xl:grid-cols-[minmax(0,1.32fr)_minmax(310px,.68fr)]" aria-label="Tailoring workspace">
            <div className="grid gap-5">
              <InputCard
                eyebrow="01 · Your materials"
                title="Profile & resume"
                description="Add the source material you want to tailor. Keep the through-line of your experience close."
                icon={<FileText className="h-5 w-5" />}
                tone="teal"
                active={resume.length > 0}
              >
                <div className="mb-4 rounded-xl border border-primary/15 bg-primary/[0.035] p-3">
                  <label
                    htmlFor="active-profile"
                    className="block text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground"
                  >
                    Active profile
                  </label>
                  {profiles.length > 0 ? (
                    <select
                      id="active-profile"
                      value={activeProfileId ?? ''}
                      onChange={(event) => updateActiveProfile(event.target.value)}
                      data-testid="select-active-profile"
                      className="mt-2 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm font-medium text-foreground outline-none focus:border-primary/60 focus:ring-4 focus:ring-primary/10"
                    >
                      <option value="">
                        No Persona (optional)
                      </option>
                      {profiles.map((profile) => (
                        <option key={profile.id} value={profile.id}>
                          {profile.name}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <p className="mt-2 text-xs leading-5 text-muted-foreground">
                      A Persona is optional. You can create one in the{' '}
                      <Link
                        href="/library"
                        className="font-semibold text-primary underline underline-offset-4"
                      >
                        saved library
                      </Link>{' '}
                      before saving resume text.
                    </p>
                  )}
                </div>
                <RichSourceEditor
                  content={resumeRichText || resume}
                  label="Profile and resume input"
                  testId="rich-source-editor-resume"
                  legacyImported={resumeSource === 'upload'}
                  onChange={updateResumeSource}
                />
                <textarea
                  aria-hidden="true"
                  tabIndex={-1}
                  value={resume}
                  onChange={(event) =>
                    updateResumeSource(
                      serializeRichDocument(
                        plainTextToEditorHtml(event.target.value),
                      ),
                    )
                  }
                  data-testid="textarea-resume"
                  className="sr-only"
                />
                <label className="mt-3 block">
                  <span className="block text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                    Resume label <span className="font-normal normal-case tracking-normal">(optional)</span>
                  </span>
                  <input
                    value={resumeLabel}
                    onChange={(event) => setResumeLabel(event.target.value)}
                    data-testid="input-resume-label"
                    aria-label="Resume label"
                    placeholder="e.g. Product design master resume"
                    className="mt-2 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground outline-none focus:border-primary/60 focus:ring-4 focus:ring-primary/10"
                  />
                </label>
                {savedResumes.length > 0 && (
                  <div className="mt-3 rounded-xl border border-primary/15 bg-primary/[0.035] p-3">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                      <label className="min-w-0 flex-1">
                        <span className="block text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                          Reuse a saved resume
                        </span>
                        <select
                          value={selectedSavedResumeId}
                          onChange={(event) => {
                            setSelectedSavedResumeId(event.target.value);
                            setResumeSelectionConfirmation(undefined);
                          }}
                          data-testid="select-saved-resume"
                          aria-describedby="saved-resume-help"
                          className="mt-2 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm font-medium text-foreground outline-none focus:border-primary/60 focus:ring-4 focus:ring-primary/10"
                        >
                          <option value="">Choose a saved resume</option>
                          {savedResumes.map((saved) => (
                            <option key={saved.id} value={saved.id}>
                              {saved.label?.trim() || 'Unlabeled resume'} ·{' '}
                              {saved.source === 'paste'
                                ? 'Pasted text'
                                : 'Imported file'}{' '}
                              · {saved.rawText.length.toLocaleString()} characters
                            </option>
                          ))}
                        </select>
                        <span
                          id="saved-resume-help"
                          className="mt-1 block text-[11px] leading-5 text-muted-foreground"
                        >
                          Loading one replaces the editable text below this
                          control only after you confirm.
                        </span>
                      </label>
                      <button
                        type="button"
                        data-testid="button-use-saved-resume"
                        disabled={!selectedSavedResumeId || resumeSaving}
                        onClick={() => {
                          const saved = savedResumes.find(
                            (item) => item.id === selectedSavedResumeId,
                          );
                          if (saved) void useSavedResume(saved);
                        }}
                        className="rounded-lg border border-primary/25 bg-background px-3 py-2 text-xs font-bold text-primary transition hover:border-primary/50 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        Use saved resume
                      </button>
                    </div>
                    {resumeSelectionConfirmation && (
                      <div
                        role="alert"
                        data-testid="saved-resume-confirmation"
                        className="mt-3 rounded-lg border border-accent/30 bg-accent/10 px-3 py-2 text-xs leading-5 text-foreground"
                      >
                        <p>
                          This will replace unsaved resume text in the editor.
                        </p>
                        <div className="mt-2 flex flex-wrap gap-2">
                          <button
                            type="button"
                            data-testid="button-confirm-use-saved-resume"
                            onClick={() =>
                              void useSavedResume(
                                resumeSelectionConfirmation,
                                true,
                              )
                            }
                            className="rounded-md bg-primary px-3 py-1.5 font-bold text-primary-foreground"
                          >
                            Replace with saved resume
                          </button>
                          <button
                            type="button"
                            onClick={() => setResumeSelectionConfirmation(undefined)}
                            className="rounded-md border border-border bg-background px-3 py-1.5 font-semibold text-muted-foreground"
                          >
                            Keep editing
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
                <div className="mt-3 rounded-xl border border-border/80 bg-card/45 p-3">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <p className="text-xs font-semibold text-foreground">
                        Import a resume file
                      </p>
                      <p className="mt-1 text-[11px] leading-5 text-muted-foreground">
                        Text files, editable DOCX files, and selectable-text PDFs
                        stay in this browser. Scanned documents are not supported.
                      </p>
                    </div>
                  <label
                      htmlFor="resume-file"
                    className={`file-input-label inline-flex cursor-pointer items-center justify-center rounded-lg border border-primary/25 px-3 py-2 text-xs font-semibold text-primary transition hover:-translate-y-0.5 hover:border-primary/50 ${
                        resumeImporting || resumeSaving
                          ? 'pointer-events-none opacity-50'
                          : ''
                      }`}
                    >
                      {resumeImporting ? 'Importing…' : 'Choose file'}
                      <input
                        id="resume-file"
                        type="file"
                        accept=".txt,text/plain,.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document,.pdf,application/pdf"
                        className="sr-only"
                        data-testid="input-resume-file"
                        disabled={resumeImporting || resumeSaving}
                        onChange={(event) => {
                          const file = event.target.files?.[0];
                          void importResume(file);
                          event.target.value = '';
                        }}
                      />
                    </label>
                  </div>
                </div>
                <div className="mt-3 flex items-center justify-between gap-3 text-[11px] text-muted-foreground">
                  <span>{resume.length > 0 ? draftStatus : 'No material added'}</span>
                  <span className="font-mono">{resume.length > 0 ? `${resume.length} characters` : 'Awaiting input'}</span>
                </div>
                {resumeFeedback && (
                  <p
                    role={resumeFeedback.kind === 'error' ? 'alert' : 'status'}
                    aria-atomic="true"
                    data-testid="resume-feedback"
                    className={`mt-3 rounded-lg px-3 py-2 text-xs leading-5 ${
                      resumeFeedback.kind === 'error'
                        ? 'bg-destructive/10 text-destructive'
                        : 'bg-primary/10 text-primary'
                    }`}
                  >
                    {resumeFeedback.message}
                  </p>
                )}
                <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                  <button
                    type="button"
                    onClick={() => void clearPastedResume()}
                    disabled={resumeSaving || (!resume && !resumeId)}
                    data-testid="button-clear-resume"
                    className="rounded-lg border border-border px-3 py-2 text-xs font-semibold text-muted-foreground transition hover:border-destructive/30 hover:text-destructive disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    Clear
                  </button>
                  <button
                    type="button"
                    onClick={() => void savePastedResume()}
                    disabled={resumeSaving || resumeImporting}
                    data-testid="button-save-resume"
                    className="rounded-lg bg-primary px-3 py-2 text-xs font-bold text-primary-foreground transition hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {resumeSaving
                      ? 'Saving…'
                      : resumeId && !resumeDirty
                        ? 'Saved locally'
                        : 'Save pasted resume'}
                  </button>
                </div>
              </InputCard>

              <InputCard
                eyebrow="02 · The opportunity"
                title="Job description"
                description="The role gives your experience a point of view. Add it when you are ready."
                icon={<BriefcaseBusiness className="h-5 w-5" />}
                tone="coral"
                active={jobDescription.length > 0}
              >
                {jobDescriptionHistory.length > 0 && (
                  <div className="mb-3 rounded-xl border border-accent/15 bg-accent/[0.035] p-3">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                      <label className="min-w-0 flex-1">
                        <span className="block text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                          Reuse a saved job description
                        </span>
                        <select
                          value={selectedSavedJobId}
                          onChange={(event) =>
                            setSelectedSavedJobId(event.target.value)
                          }
                          data-testid="select-saved-job-description"
                          className="mt-2 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm font-medium text-foreground outline-none focus:border-accent/60 focus:ring-4 focus:ring-accent/10"
                        >
                          <option value="">Choose a saved job description</option>
                          {jobDescriptionHistory.map((saved) => (
                            <option key={saved.id} value={saved.id}>
                              {saved.label?.trim() || 'Unlabeled job description'} ·{' '}
                              {saved.parsedResult.industry} ·{' '}
                              {saved.parsedResult.seniorityLevel}
                            </option>
                          ))}
                        </select>
                      </label>
                      <button
                        type="button"
                        data-testid="button-use-saved-job-description"
                        disabled={!selectedSavedJobId || realParsePending || fixtureParsePending}
                        onClick={() => {
                          const saved = jobDescriptionHistory.find(
                            (item) => item.id === selectedSavedJobId,
                          );
                          if (saved) void restoreJobDescription(saved);
                        }}
                        className="rounded-lg border border-accent/25 bg-background px-3 py-2 text-xs font-bold text-accent transition hover:border-accent/50 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        Use saved job
                      </button>
                    </div>
                  </div>
                )}
                <RichSourceEditor
                  content={jobDescriptionRichText || jobDescription}
                  label="Job description input"
                  testId="rich-source-editor-job-description"
                  onChange={updateJobDescriptionSource}
                />
                <textarea
                  aria-hidden="true"
                  tabIndex={-1}
                  value={jobDescription}
                  onChange={(event) =>
                    updateJobDescriptionSource(
                        serializeRichDocument(
                          plainTextToEditorHtml(event.target.value),
                        ),
                    )
                  }
                  data-testid="textarea-job-description"
                  className="sr-only"
                />
                <label className="mt-3 block">
                  <span className="block text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                    Job description label <span className="font-normal normal-case tracking-normal">(optional)</span>
                  </span>
                  <input
                    value={jobDescriptionLabel}
                    onChange={(event) => setJobDescriptionLabel(event.target.value)}
                    data-testid="input-job-description-label"
                    aria-label="Job description label"
                    placeholder="e.g. Senior product designer role"
                    className="mt-2 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground outline-none focus:border-accent/60 focus:ring-4 focus:ring-accent/10"
                  />
                </label>
                <div className="mt-3 flex items-center justify-between gap-3 text-[11px] text-muted-foreground">
                  <span>{jobDescription.length > 0 ? draftStatus : 'No role added'}</span>
                  <span className="font-mono">
                    {jobDescription.length > 0
                      ? `${jobDescription.length} characters`
                      : 'Awaiting input'}
                  </span>
                </div>
                {jobDescriptionFeedback && (
                  <p
                    role={jobDescriptionFeedback.kind === 'error' ? 'alert' : 'status'}
                    aria-atomic="true"
                    className={`mt-4 rounded-xl px-4 py-3 text-sm ${
                      jobDescriptionFeedback.kind === 'error'
                        ? 'bg-destructive/10 text-destructive'
                        : 'bg-primary/10 text-primary'
                    }`}
                    data-testid="job-description-feedback"
                  >
                    {jobDescriptionFeedback.message}
                  </p>
                )}
                <div className="mt-4 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void submitJobDescription()}
                    disabled={
                      realParsePending ||
                      fixtureParsePending ||
                      !jobDescription.trim() ||
                      !providerReady
                    }
                    data-testid="button-parse-job-description"
                    className="rounded-lg bg-accent px-3 py-2 text-xs font-bold text-accent-foreground transition hover:bg-accent/90 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {realParsePending || fixtureParsePending
                      ? 'Parsing…'
                      : parsedJobDescription
                        ? 'Parse again'
                        : 'Parse job description'}
                  </button>
                  {(realParsePending || fixtureParsePending) && (
                    <button
                      type="button"
                      onClick={cancelJobDescriptionParse}
                      data-testid="button-cancel-job-description"
                      className="rounded-lg border border-border px-3 py-2 text-xs font-semibold text-muted-foreground transition hover:border-destructive/30 hover:text-destructive"
                    >
                      Cancel
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void resetJobDescription()}
                    disabled={
                      realParsePending ||
                      fixtureParsePending ||
                      (!jobDescription && !parsedJobDescription)
                    }
                    data-testid="button-reset-job-description"
                    className="rounded-lg border border-border px-3 py-2 text-xs font-semibold text-muted-foreground transition hover:border-destructive/30 hover:text-destructive disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    Reset
                  </button>
                </div>

                {parsedJobDescription && (
                  <ParsedJobDescriptionEditor
                    value={parsedJobDescription}
                    onChange={updateParsedJobDescription}
                    onSave={() => void saveParsedCorrections()}
                  />
                )}
              </InputCard>
            </div>

            <div className="grid gap-5">
              <OutputCard
                resumePresent={resume.trim().length > 0}
                jobPresent={Boolean(jobDescriptionId && parsedJobDescription)}
                providerReady={providerReady}
                generationProviderReady={generationProviderReady}
                resumeResult={generatedDrafts.resume}
                coverLetterResult={generatedDrafts.coverLetter}
                richEditorDirtyType={richEditorDirtyType}
                resumeGeneration={generationRecord('resume')}
                coverLetterGeneration={generationRecord('coverLetter')}
                resumeConflict={generationConflicts.resume}
                coverLetterConflict={generationConflicts.coverLetter}
                resumeFeedback={generationFeedback.resume}
                coverLetterFeedback={generationFeedback.coverLetter}
                resumeAtsFeedback={atsFeedback.resume}
                coverLetterAtsFeedback={atsFeedback.coverLetter}
                resumeLoading={
                  resumeGenerationMutation.isPending ||
                  Boolean(fixtureGenerationPending.resume)
                }
                coverLetterLoading={
                  coverLetterGenerationMutation.isPending ||
                  Boolean(fixtureGenerationPending.coverLetter)
                }
                resumeAtsLoading={
                  resumeAtsMutation.isPending ||
                  Boolean(fixtureAtsPending.resume)
                }
                coverLetterAtsLoading={
                  coverLetterAtsMutation.isPending ||
                  Boolean(fixtureAtsPending.coverLetter)
                }
                resumeGenerationCancelable={Boolean(
                  fixtureGenerationPending.resume,
                )}
                coverLetterGenerationCancelable={Boolean(
                  fixtureGenerationPending.coverLetter,
                )}
                resumeAtsCancelable={Boolean(fixtureAtsPending.resume)}
                coverLetterAtsCancelable={Boolean(
                  fixtureAtsPending.coverLetter,
                )}
                onGenerate={generate}
                onAnalyzeAts={analyzeAts}
                onCancelGenerate={cancelGeneration}
                onCancelAts={cancelAts}
                onEdit={(type, value) => {
                  generationEditedRef.current[type] = true;
                  generatedDraftsRef.current = {
                    ...generatedDraftsRef.current,
                    [type]: value,
                  };
                  setGeneratedDrafts((current) => ({
                    ...current,
                    [type]: value,
                  }));
                }}
                 onSave={saveGeneratedEdit}
                 onOpenEditor={setRichEditorType}
                onReset={resetGeneratedDraft}
                onUseNewer={useNewerGeneratedDraft}
                onAddResume={focusResume}
                onExport={exportGeneratedDraft}
              />
              {richEditorType && generatedDrafts[richEditorType] && (
                <RichDraftEditor
                  key={`${richEditorType}-${generationRecord(richEditorType)?.id ?? 'draft'}`}
                  type={richEditorType}
                  title={
                    richEditorType === 'resume'
                      ? 'Resume, tuned to the role'
                      : 'Letter, written for the role'
                  }
                  content={generatedDrafts[richEditorType]}
                  lastSavedAt={
                    generationLastSavedAt[
                      generationRecord(richEditorType)?.id ?? ''
                    ]
                  }
                  conflict={generationConflicts[richEditorType]}
                  onSave={(content) => saveGeneratedEdit(richEditorType, content)}
                  onDirtyChange={handleRichEditorDirtyChange}
                  onUseNewer={() => {
                    const record = generationRecord(richEditorType);
                    if (record) {
                      clearRichDraftLastSavedAt(record.id);
                      clearRichDraftSaveFailure(record.id);
                      setGenerationLastSavedAt((current) => {
                        if (!(record.id in current)) return current;
                        const next = { ...current };
                        delete next[record.id];
                        return next;
                      });
                    }
                    useNewerGeneratedDraft(richEditorType);
                  }}
                  onClose={() => {
                    setRichEditorType(undefined);
                    setRichEditorDirtyType(undefined);
                  }}
                />
              )}
              <div className="rounded-2xl border border-border bg-card/75 p-5 shadow-[var(--shadow-soft)]">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <p className="label-caps">Workspace notes</p>
                    <h2 className="mt-2 font-serif text-2xl font-semibold tracking-[-0.02em]">A clear starting line</h2>
                  </div>
                  <Target className="h-5 w-5 text-accent" />
                </div>
                <p className="mt-3 text-sm leading-6 text-muted-foreground">
                  Add both sides of the conversation above. Tailoring tools will appear here once this foundation is ready.
                </p>
                <div className="mt-5 flex items-center gap-2 border-t border-border/70 pt-4 text-xs font-semibold text-primary">
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-primary/10">
                    <Check className="h-3 w-3" />
                  </span>
                  Inputs stay local for now
                </div>
              </div>
            </div>
          </section>

          <section className="enter-up-delay-2 mt-8 grid gap-5 lg:grid-cols-[1fr_1fr]">
            <HistoryCard
              history={jobDescriptionHistory}
              activeId={jobDescriptionId}
              onRestore={(item) => void restoreJobDescription(item)}
              onDelete={(id) => void removeJobDescription(id)}
            />
            <SettingsCard />
          </section>
        </main>
      </div>
    </AppFrame>
  );
}

type HealthResult = ReturnType<typeof useHealthCheck>;

function AppFrame({
  children,
  mobileNavOpen: legacyMobileNavOpen = false,
  onCloseNav: legacyOnCloseNav,
  health,
}: {
  children: ReactNode;
  mobileNavOpen?: boolean;
  onCloseNav?: () => void;
  health: HealthResult;
}) {
  const navPanelRef = useRef<HTMLDivElement>(null);
  const navCloseRef = useRef<HTMLButtonElement>(null);
  const navToggleRef = useRef<HTMLButtonElement>(null);
  const [location] = useLocation();
  const [isDesktop, setIsDesktop] = useState(
    () =>
      typeof window !== 'undefined' &&
      window.matchMedia('(min-width: 1024px)').matches,
  );
  const [navOpen, setNavOpen] = useState(
    isDesktop || legacyMobileNavOpen,
  );

  useEffect(() => {
    const mediaQuery = window.matchMedia('(min-width: 1024px)');
    const handleViewportChange = () => {
      const nextIsDesktop = mediaQuery.matches;
      setIsDesktop(nextIsDesktop);
      setNavOpen(nextIsDesktop);
    };
    handleViewportChange();
    mediaQuery.addEventListener?.('change', handleViewportChange);
    return () =>
      mediaQuery.removeEventListener?.('change', handleViewportChange);
  }, []);

  useEffect(() => {
    setNavOpen(isDesktop || legacyMobileNavOpen);
  }, [isDesktop, legacyMobileNavOpen, location]);

  useEffect(() => {
    if (!navOpen || isDesktop) return;
    navCloseRef.current?.focus();

    const handleNavigationKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setNavOpen(false);
        legacyOnCloseNav?.();
        navToggleRef.current?.focus();
        return;
      }
      if (event.key !== 'Tab') return;

      const focusable = navPanelRef.current?.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      if (!focusable?.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleNavigationKeyDown);
    return () => document.removeEventListener('keydown', handleNavigationKeyDown);
  }, [isDesktop, navOpen]);

  const closeNavigation = () => {
    setNavOpen(false);
    legacyOnCloseNav?.();
    navToggleRef.current?.focus();
  };

  return (
    <div className="app-shell flex min-h-[100dvh]">
      <div className="min-w-0 flex-1">
        <div className="flex h-14 items-center justify-between border-b border-border/75 bg-background/80 px-5 backdrop-blur-md lg:px-10">
          <div className="flex items-center gap-2 text-sm font-semibold tracking-tight">
            <span className="h-2 w-2 rounded-full bg-primary" />
            Tailor / workspace
          </div>
          <div className="flex items-center gap-4">
            <HealthIndicator health={health} />
            <button
              ref={navToggleRef}
              type="button"
              data-testid="button-open-mobile-nav"
              data-navigation-toggle="true"
              aria-label={navOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={navOpen}
              aria-controls={isDesktop ? 'app-navigation' : 'mobile-navigation'}
              onClick={() => setNavOpen((current) => !current)}
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-border bg-card text-foreground shadow-sm transition hover:border-primary/40 hover:text-primary"
            >
              <Menu className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
        {children}
      </div>
      {isDesktop && navOpen && <Sidebar />}
      {!isDesktop && !navOpen && (
        <Sidebar hiddenOnSmallScreens ariaHidden />
      )}
      {!isDesktop && navOpen && (
        <div
          id="mobile-navigation"
          role="dialog"
          aria-modal="true"
          aria-labelledby="mobile-navigation-title"
          data-testid="mobile-nav-dialog"
          className="fixed inset-0 z-40 bg-foreground/30 backdrop-blur-sm"
          onClick={closeNavigation}
        >
          <div
            ref={navPanelRef}
            className="ml-auto h-full w-[min(21rem,calc(100vw-1rem))] shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <Sidebar
              mobile
              onClose={closeNavigation}
              closeRef={navCloseRef}
              titleId="mobile-navigation-title"
            />
          </div>
        </div>
      )}
    </div>
  );
}

function Sidebar({
  mobile = false,
  hiddenOnSmallScreens = false,
  ariaHidden = false,
  onClose,
  closeRef,
  titleId,
}: {
  mobile?: boolean;
  hiddenOnSmallScreens?: boolean;
  ariaHidden?: boolean;
  onClose?: () => void;
  closeRef?: React.RefObject<HTMLButtonElement | null>;
  titleId?: string;
}) {
  const [location] = useLocation();
  return (
    <aside
      aria-label={mobile ? 'Mobile navigation' : 'Primary navigation'}
      aria-hidden={ariaHidden || undefined}
      id={mobile ? undefined : 'app-navigation'}
      className={`${hiddenOnSmallScreens ? 'hidden' : mobile ? 'flex h-full' : 'sticky top-0 flex h-dvh'} w-[min(19rem,35vw)] min-w-[250px] shrink-0 flex-col border-l border-sidebar-border bg-sidebar text-sidebar-foreground`}
    >
      <div className="flex h-14 items-center justify-between border-b border-sidebar-border px-6">
        {mobile && <h2 id={titleId} className="sr-only">Mobile navigation</h2>}
        <Link href="/" data-testid="link-brand" className="flex items-center gap-3">
          <span className="relative flex h-8 w-8 items-center justify-center rounded-lg bg-sidebar-primary text-sidebar-primary-foreground">
            <PenLine className="h-4 w-4" />
            <span className="absolute -right-1 -top-1 h-2 w-2 rounded-full bg-accent" />
          </span>
          <span className="font-serif text-lg font-semibold tracking-[-0.02em]">Draftline</span>
        </Link>
        {mobile && <button ref={closeRef} type="button" aria-label="Close navigation menu" data-testid="button-close-mobile-nav" onClick={onClose} className="rounded-md p-2 text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground"><X className="h-4 w-4" /></button>}
      </div>
      <div className="flex flex-1 flex-col px-3 py-6">
        <p className="px-3 text-[10px] font-semibold uppercase tracking-[0.2em] text-sidebar-foreground/45">Workspace</p>
        <nav aria-label="Workspace navigation" className="mt-3 space-y-1">
          <NavItem href="/" label="Workspace" icon={<LayoutDashboard className="h-4 w-4" />} active={location === '/'} onClick={onClose} testId="link-workspace" />
          <NavItem href="/library" label="Saved library" icon={<History className="h-4 w-4" />} active={location === '/library'} onClick={onClose} testId="link-library" />
          <NavItem href="/settings" label="Settings" icon={<Settings2 className="h-4 w-4" />} active={location === '/settings'} onClick={onClose} testId="link-settings" />
        </nav>
        <div className="my-7 h-px bg-sidebar-border" />
        <p className="px-3 text-[10px] font-semibold uppercase tracking-[0.2em] text-sidebar-foreground/45">Coming into focus</p>
        <div className="mt-3 space-y-1">
          <div className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm text-sidebar-foreground/45"><Sparkles className="h-4 w-4" /> Tailored drafts <span className="ml-auto font-mono text-[9px]">ready</span></div>
          <div className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm text-sidebar-foreground/45"><Target className="h-4 w-4" /> Role alignment <span className="ml-auto font-mono text-[9px]">next</span></div>
        </div>
        <div className="mt-auto rounded-xl border border-sidebar-border bg-sidebar-accent/60 p-4">
          <div className="mb-3 flex items-center gap-2 text-sidebar-primary"><CircleHelp className="h-4 w-4" /><span className="text-xs font-semibold">Early workspace</span></div>
          <p className="text-xs leading-5 text-sidebar-foreground/60">This shell is intentionally simple while the tailoring flow is being shaped.</p>
        </div>
      </div>
      <div className="border-t border-sidebar-border px-6 py-4">
        <div className="flex items-center gap-3">
          <div className="flex h-8 w-8 items-center justify-center rounded-full bg-sidebar-primary/15 text-xs font-bold text-sidebar-primary">DL</div>
          <div><p className="text-xs font-semibold">Private workspace</p><p className="mt-0.5 text-[10px] text-sidebar-foreground/45">No account connected</p></div>
        </div>
      </div>
    </aside>
  );
}

function NavItem({ href, label, icon, active, onClick, testId }: { href: string; label: string; icon: ReactNode; active: boolean; onClick?: () => void; testId: string }) {
  return <Link href={href} data-testid={testId} onClick={onClick} aria-current={active ? 'page' : undefined} className={`group flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm transition ${active ? 'bg-sidebar-accent text-sidebar-foreground' : 'text-sidebar-foreground/60 hover:bg-sidebar-accent/70 hover:text-sidebar-foreground'}`}>{icon}<span>{label}</span>{active && <ChevronRight aria-hidden="true" className="ml-auto h-3.5 w-3.5 text-sidebar-primary" />}</Link>;
}

function HealthIndicator({ health }: { health: HealthResult }) {
  const status = health.isLoading ? 'Checking' : health.isError ? 'Offline' : 'Ready';
  return <div role="status" aria-live="polite" aria-atomic="true" data-testid="status-backend" className="flex items-center gap-2 text-[11px] font-semibold text-muted-foreground"><span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${health.isLoading ? 'pulse-dot bg-accent' : health.isError ? 'bg-muted-foreground/40' : 'bg-primary'}`} /> Backend {status}</div>;
}

function InputCard({ eyebrow, title, description, icon, tone, active, children }: { eyebrow: string; title: string; description: string; icon: ReactNode; tone: 'teal' | 'coral'; active: boolean; children: ReactNode }) {
  return <article className="rounded-2xl border border-border bg-card/85 p-5 shadow-[var(--shadow-soft)] transition hover:-translate-y-0.5 hover:border-primary/25 sm:p-6">
    <div className="flex items-start justify-between gap-4">
      <div className="flex gap-3"><div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${tone === 'teal' ? 'bg-primary/10 text-primary' : 'bg-accent/10 text-accent'}`}>{icon}</div><div><p className="label-caps">{eyebrow}</p><h2 className="mt-1.5 text-lg font-bold tracking-[-0.02em]">{title}</h2></div></div>
      <span className={`mt-1 inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] ${active ? 'text-primary' : 'text-muted-foreground/65'}`}><span className={`h-1.5 w-1.5 rounded-full ${active ? 'bg-primary' : 'bg-border'}`} />{active ? 'Added' : 'Empty'}</span>
    </div>
    <p className="ml-[52px] mt-2 max-w-lg text-sm leading-5 text-muted-foreground">{description}</p>
    <div className="mt-5">{children}</div>
  </article>;
}

function OutputCard({
  resumePresent,
  jobPresent,
  providerReady,
  generationProviderReady,
  resumeResult,
  coverLetterResult,
  richEditorDirtyType,
  resumeGeneration,
  coverLetterGeneration,
  resumeConflict,
  coverLetterConflict,
  resumeFeedback,
  coverLetterFeedback,
  resumeAtsFeedback,
  coverLetterAtsFeedback,
  resumeLoading,
  coverLetterLoading,
  resumeAtsLoading,
  coverLetterAtsLoading,
  resumeGenerationCancelable,
  coverLetterGenerationCancelable,
  resumeAtsCancelable,
  coverLetterAtsCancelable,
  onGenerate,
  onAnalyzeAts,
  onCancelGenerate,
  onCancelAts,
  onEdit,
  onSave,
  onOpenEditor,
  onReset,
  onUseNewer,
  onAddResume,
  onExport,
}: {
  resumePresent: boolean;
  jobPresent: boolean;
  providerReady: boolean;
  generationProviderReady: boolean;
  resumeResult?: string;
  coverLetterResult?: string;
  richEditorDirtyType?: GenerationType;
  resumeGeneration?: Generation;
  coverLetterGeneration?: Generation;
  resumeConflict?: Generation;
  coverLetterConflict?: Generation;
  resumeFeedback?: { kind: 'success' | 'error'; message: string };
  coverLetterFeedback?: { kind: 'success' | 'error'; message: string };
  resumeAtsFeedback?: { kind: 'success' | 'error'; message: string };
  coverLetterAtsFeedback?: { kind: 'success' | 'error'; message: string };
  resumeLoading: boolean;
  coverLetterLoading: boolean;
  resumeAtsLoading: boolean;
  coverLetterAtsLoading: boolean;
  resumeGenerationCancelable: boolean;
  coverLetterGenerationCancelable: boolean;
  resumeAtsCancelable: boolean;
  coverLetterAtsCancelable: boolean;
  onGenerate: (type: GenerationType) => Promise<void>;
  onAnalyzeAts: (type: GenerationType) => Promise<void>;
  onCancelGenerate: (type: GenerationType) => void;
  onCancelAts: (type: GenerationType) => void;
  onEdit: (type: GenerationType, value: string) => void;
  onSave: (type: GenerationType) => Promise<boolean>;
  onOpenEditor: (type: GenerationType) => void;
  onReset: (type: GenerationType) => void;
  onUseNewer: (type: GenerationType) => void;
  onAddResume: () => void;
  onExport: (
    type: GenerationType,
    format: ExportFormat,
    content: string,
  ) => Promise<void>;
}) {
  const foundationReady = resumePresent && jobPresent;
  const [pendingExport, setPendingExport] = useState<{
    type: GenerationType;
    format: ExportFormat;
    content: string;
    generation: Generation;
  }>();
  const [exportingFormat, setExportingFormat] = useState<{
    type: GenerationType;
    format: ExportFormat;
  }>();
  const [exportFeedback, setExportFeedback] = useState<
    Partial<Record<GenerationType, { kind: 'success' | 'error'; message: string }>>
  >({});
  const [reviewingConflict, setReviewingConflict] =
    useState<GenerationType>();

  const completeExport = async (
    type: GenerationType,
    format: ExportFormat,
    content: string,
  ) => {
    setExportingFormat({ type, format });
    setExportFeedback((current) => {
      const next = { ...current };
      delete next[type];
      return next;
    });
    try {
      await onExport(type, format, content);
      setPendingExport(undefined);
      setExportFeedback((current) => ({
        ...current,
        [type]: {
          kind: 'success',
          message: `${format.toUpperCase()} downloaded. Your draft remains unchanged.`,
        },
      }));
    } catch (error) {
      setExportFeedback((current) => ({
        ...current,
        [type]: {
          kind: isExportCancelled(error) ? 'success' : 'error',
          message: isExportCancelled(error)
            ? 'Export canceled. Your draft remains unchanged.'
            : `The ${format.toUpperCase()} export failed. Your draft remains unchanged; try again.`,
        },
      }));
    } finally {
      setExportingFormat(undefined);
    }
  };

  const requestExport = (
    type: GenerationType,
    format: ExportFormat,
    result: string | undefined,
    generation: Generation | undefined,
  ) => {
    const content = result;
    if (!content?.trim()) {
      setExportFeedback((current) => ({
        ...current,
        [type]: {
          kind: 'error',
          message: 'There is no generated content to export yet.',
        },
      }));
      return;
    }
    if (richEditorDirtyType === type || !generation || generation.content !== content) {
      setExportFeedback((current) => ({
        ...current,
        [type]: {
          kind: 'error',
          message: 'Save your draft edits before exporting this version.',
        },
      }));
      return;
    }
    if (generation.atsReport?.missingCritical.length) {
      setPendingExport({ type, format, content, generation });
      return;
    }
    void completeExport(type, format, content);
  };

  const renderDraft = (
    type: GenerationType,
    label: string,
    result: string | undefined,
    generation: Generation | undefined,
    conflict: Generation | undefined,
    feedback: { kind: 'success' | 'error'; message: string } | undefined,
    loading: boolean,
    generationCancelable: boolean,
    atsFeedback: { kind: 'success' | 'error'; message: string } | undefined,
    atsLoading: boolean,
    atsCancelable: boolean,
  ) => {
    const visibleResult = result ? richDocumentToPlainText(result) : '';

    return (
    <article
      className="rounded-xl border border-primary-foreground/20 bg-primary-foreground/[0.08] p-4"
      data-testid={`generation-card-${type}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-primary-foreground/55">
            {type === 'resume' ? 'Tailored resume' : 'Cover letter'}
          </p>
          <h3 className="mt-1 text-base font-bold">{label}</h3>
        </div>
        {result && (
          <span className="rounded-full bg-primary-foreground/10 px-2 py-1 text-[10px] font-bold uppercase tracking-[0.12em] text-primary-foreground/70">
            Editable
          </span>
        )}
      </div>
      {result ? (
        <>
            <textarea
             value={visibleResult}
            onChange={(event) => onEdit(type, event.target.value)}
            aria-label={`${label} result`}
              aria-describedby={`generation-feedback-${type}`}
            data-testid={`textarea-generated-${type}`}
            className="mt-4 min-h-48 w-full resize-y rounded-lg border border-primary-foreground/20 bg-background/95 p-3 text-sm leading-6 text-foreground outline-none focus:border-primary-foreground/60 focus:ring-4 focus:ring-primary-foreground/20"
          />
           <div className="mt-3 flex flex-wrap gap-2">
             <button
               type="button"
               onClick={() => onOpenEditor(type)}
               data-testid={`button-open-editor-${type}`}
               className="inline-flex items-center gap-2 rounded-lg bg-primary-foreground px-3 py-2 text-xs font-bold text-primary transition hover:bg-primary-foreground/90"
             >
               <PenLine className="h-3.5 w-3.5" />
               Open editor
             </button>
            <button
              type="button"
              onClick={() => void onSave(type)}
              data-testid={`button-save-generated-${type}`}
              className="rounded-lg bg-primary-foreground px-3 py-2 text-xs font-bold text-primary transition hover:bg-primary-foreground/90"
            >
              Save edits
            </button>
            <button
              type="button"
              onClick={() => onReset(type)}
              data-testid={`button-reset-generated-${type}`}
              className="rounded-lg border border-primary-foreground/25 px-3 py-2 text-xs font-semibold text-primary-foreground/80 transition hover:bg-primary-foreground/10"
            >
              Reset result
            </button>
          </div>
          {conflict && (
            <div
              className="mt-3 rounded-lg border border-amber-300/30 bg-amber-300/10 p-3 text-primary-foreground"
              data-testid={`generation-conflict-${type}`}
            >
              <p className="text-xs leading-5">
                This saved result changed in another browser tab. Your current
                edits are still here and will not be replaced automatically.
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setReviewingConflict((current) =>
                      current === type ? undefined : type,
                    )
                  }
                  data-testid={`button-review-newer-generated-${type}`}
                  className="rounded-lg border border-primary-foreground/25 px-3 py-2 text-xs font-semibold text-primary-foreground transition hover:bg-primary-foreground/10"
                >
                  {reviewingConflict === type
                    ? 'Hide newer version'
                    : 'Review newer version'}
                </button>
                {reviewingConflict === type && (
                  <button
                    type="button"
                    onClick={() => {
                      setReviewingConflict(undefined);
                      onUseNewer(type);
                    }}
                    data-testid={`button-use-newer-generated-${type}`}
                    className="rounded-lg bg-primary-foreground px-3 py-2 text-xs font-bold text-primary transition hover:bg-primary-foreground/90"
                  >
                    Use newer saved version
                  </button>
                )}
              </div>
              {reviewingConflict === type && (
                <div
                  className="mt-3 rounded-lg border border-primary-foreground/15 bg-background/95 p-3 text-foreground"
                  data-testid={`generation-newer-preview-${type}`}
                >
                  <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                    Newer saved version
                  </p>
                  <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words text-sm leading-6">
                     {richDocumentToPlainText(conflict.content)}
                  </pre>
                  <p className="mt-3 text-xs leading-5 text-muted-foreground">
                    Your current edits remain in the editor above until you
                    explicitly choose the newer version.
                  </p>
                </div>
              )}
            </div>
          )}
          <div className="mt-4 border-t border-primary-foreground/15 pt-3">
            <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-primary-foreground/55">
              Export this saved version
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              {(['markdown', 'pdf', 'docx'] as ExportFormat[]).map((format) => (
                <button
                  key={format}
                  type="button"
                  onClick={() => requestExport(type, format, result, generation)}
                  disabled={Boolean(exportingFormat)}
                  aria-busy={exportingFormat?.type === type}
                  data-testid={`button-export-${type}-${format}`}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-primary-foreground/25 px-3 py-2 text-xs font-bold text-primary-foreground transition hover:bg-primary-foreground/10 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Download className="h-3.5 w-3.5" />
                  {format === 'docx' ? 'DOCX' : format.toUpperCase()}
                </button>
              ))}
            </div>
          </div>
          <AtsReportPanel
            type={type}
            result={result}
            generation={generation}
            providerReady={providerReady}
            feedback={atsFeedback}
            loading={atsLoading}
            cancelable={atsCancelable}
            onAnalyze={() => void onAnalyzeAts(type)}
            onCancel={() => onCancelAts(type)}
          />
          {exportFeedback[type] && (
            <p
              role={exportFeedback[type]?.kind === 'error' ? 'alert' : 'status'}
              aria-live="polite"
              data-testid={`export-feedback-${type}`}
              className={`mt-3 break-words rounded-lg px-3 py-2 text-xs leading-5 ${
                exportFeedback[type]?.kind === 'error'
                  ? 'bg-destructive/20 text-primary-foreground'
                  : 'bg-primary-foreground/10 text-primary-foreground/80'
              }`}
            >
              {exportFeedback[type]?.message}
            </p>
          )}
        </>
      ) : (
        <div className="mt-4">
          <p className="text-xs leading-5 text-primary-foreground/65">
            {foundationReady
              ? generationProviderReady
                ? `Use your saved inputs to create a ${type === 'resume' ? 'role-focused resume' : 'role-specific letter'}.`
                : 'Open Settings to connect a provider before starting this draft.'
              : 'Add a resume and parsed job description first. A Persona is optional.'}
          </p>
          <button
            type="button"
            onClick={() => void onGenerate(type)}
            disabled={!foundationReady || !generationProviderReady || loading}
            aria-busy={loading}
            data-testid={`button-generate-${type}`}
            className="mt-4 inline-flex items-center gap-2 rounded-lg bg-primary-foreground px-3 py-2.5 text-xs font-bold text-primary transition hover:bg-primary-foreground/90 disabled:cursor-not-allowed disabled:opacity-45"
          >
            {loading
              ? 'Generating…'
              : `${feedback?.kind === 'error' ? 'Retry' : 'Generate'} ${
                  type === 'resume' ? 'resume' : 'cover letter'
                }`}
            {!loading && <Sparkles className="h-3.5 w-3.5" />}
          </button>
          {loading && generationCancelable && (
            <button
              type="button"
              onClick={() => onCancelGenerate(type)}
              data-testid={`button-cancel-generation-${type}`}
              className="mt-4 inline-flex items-center gap-2 rounded-lg border border-primary-foreground/25 px-3 py-2.5 text-xs font-semibold text-primary-foreground/85 transition hover:bg-primary-foreground/10"
            >
              Cancel
            </button>
          )}
        </div>
      )}
      {feedback && (
        <p
          role={feedback.kind === 'error' ? 'alert' : 'status'}
          aria-atomic="true"
          data-testid={`generation-feedback-${type}`}
          className={`mt-3 rounded-lg px-3 py-2 text-xs leading-5 ${
            feedback.kind === 'error'
              ? 'bg-destructive/20 text-primary-foreground'
              : 'bg-primary-foreground/10 text-primary-foreground/80'
          }`}
        >
          {feedback.message}
        </p>
      )}
    </article>
    );
  };

  return (
    <article className="relative overflow-hidden rounded-2xl border border-primary/25 bg-primary p-6 text-primary-foreground shadow-[0_20px_60px_hsl(var(--primary)/.18)] sm:p-7">
      <div className="absolute -right-16 -top-20 h-56 w-56 rounded-full border border-primary-foreground/10" />
      <div className="absolute -right-5 -top-9 h-36 w-36 rounded-full border border-primary-foreground/10" />
      <div className="relative">
        <div className="flex items-start justify-between">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-primary-foreground/60">
              03 · Your drafts
            </p>
            <h2 className="mt-2 font-serif text-3xl font-semibold tracking-[-0.03em]">
              Generated output
            </h2>
          </div>
          <Sparkles className="h-5 w-5 text-primary-foreground/70" />
        </div>
        <div className="mt-7 grid gap-4">
          {renderDraft(
            'resume',
            'Resume, tuned to the role',
            resumeResult,
            resumeGeneration,
            resumeConflict,
            resumeFeedback,
            resumeLoading,
            resumeGenerationCancelable,
            resumeAtsFeedback,
            resumeAtsLoading,
            resumeAtsCancelable,
          )}
          {renderDraft(
            'coverLetter',
            'Letter, written for the role',
            coverLetterResult,
            coverLetterGeneration,
            coverLetterConflict,
            coverLetterFeedback,
            coverLetterLoading,
            coverLetterGenerationCancelable,
            coverLetterAtsFeedback,
            coverLetterAtsLoading,
            coverLetterAtsCancelable,
          )}
        </div>
        <div className="mt-5 border-t border-primary-foreground/15 pt-4">
          <div className="flex items-center justify-between text-[11px] text-primary-foreground/60">
            <span>{foundationReady ? 'Foundation complete' : 'Waiting for foundation'}</span>
            <span className="font-mono">
              {resumePresent && jobPresent ? 2 : resumePresent || jobPresent ? 1 : 0}/2 inputs
            </span>
          </div>
          <button
            type="button"
            onClick={onAddResume}
            data-testid="button-add-material"
            className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg bg-primary-foreground/10 py-2.5 text-xs font-bold text-primary-foreground transition hover:bg-primary-foreground/15"
          >
            {resumePresent ? 'Review materials' : 'Add your first material'}
            <ArrowUpRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
      {pendingExport && (
        <ExportGateDialog
          open
          type={pendingExport.type}
          format={pendingExport.format}
          report={pendingExport.generation.atsReport!}
          busy={Boolean(exportingFormat)}
          onCancel={() => setPendingExport(undefined)}
          onConfirm={() =>
            void completeExport(
              pendingExport.type,
              pendingExport.format,
              pendingExport.content,
            )
          }
        />
      )}
    </article>
  );
}

function AtsReportPanel({
  type,
  result,
  generation,
  providerReady,
  feedback,
  loading,
  cancelable,
  onAnalyze,
  onCancel,
}: {
  type: GenerationType;
  result: string;
  generation?: Generation;
  providerReady: boolean;
  feedback?: { kind: 'success' | 'error'; message: string };
  loading: boolean;
  cancelable: boolean;
  onAnalyze: () => void;
  onCancel: () => void;
}) {
  const hasUnsavedEdits = Boolean(generation && generation.content !== result);
  const report = generation?.atsReport;

  return (
    <section
      className="mt-4 border-t border-primary-foreground/15 pt-4"
      aria-labelledby={`ats-title-${type}`}
      aria-busy={loading}
      data-testid={`ats-panel-${type}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-primary-foreground/55">
            Role alignment
          </p>
          <h4
            id={`ats-title-${type}`}
            className="mt-1 text-sm font-bold text-primary-foreground"
          >
            ATS analysis
          </h4>
        </div>
        {report && !hasUnsavedEdits && (
          <span className="rounded-full bg-primary-foreground/10 px-2 py-1 text-[10px] font-bold uppercase tracking-[0.12em] text-primary-foreground/70">
            Saved locally
          </span>
        )}
      </div>

      {hasUnsavedEdits ? (
        <p
          className="mt-3 break-words rounded-lg bg-primary-foreground/10 px-3 py-2 text-xs leading-5 text-primary-foreground/75"
          data-testid={`ats-unsaved-${type}`}
        >
          Save your edits before checking this version for ATS gaps.
        </p>
      ) : (
        <>
          {report ? <AtsReportView report={report} /> : (
            <p className="mt-3 text-xs leading-5 text-primary-foreground/65">
              Check this saved draft against the parsed role to find critical
              and advisory gaps.
            </p>
          )}
          <button
            type="button"
            onClick={onAnalyze}
              disabled={loading || !providerReady}
            aria-busy={loading}
            data-testid={`button-analyze-ats-${type}`}
            className="mt-3 inline-flex items-center gap-2 rounded-lg border border-primary-foreground/25 px-3 py-2 text-xs font-bold text-primary-foreground transition hover:bg-primary-foreground/10 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {loading
              ? 'Analyzing…'
              : report
                ? 'Recheck ATS fit'
                : feedback?.kind === 'error'
                  ? 'Retry ATS analysis'
                  : 'Analyze ATS fit'}
          </button>
          {loading && cancelable && (
            <button
              type="button"
              onClick={onCancel}
              data-testid={`button-cancel-ats-${type}`}
              className="ml-2 mt-3 inline-flex items-center gap-2 rounded-lg border border-primary-foreground/25 px-3 py-2 text-xs font-semibold text-primary-foreground/85 transition hover:bg-primary-foreground/10"
            >
              Cancel
            </button>
          )}
        </>
      )}
      {feedback && (
        <p
          role={feedback.kind === 'error' ? 'alert' : 'status'}
          aria-atomic="true"
          data-testid={`ats-feedback-${type}`}
          className={`mt-3 rounded-lg px-3 py-2 text-xs leading-5 ${
            feedback.kind === 'error'
              ? 'bg-destructive/20 text-primary-foreground'
              : 'bg-primary-foreground/10 text-primary-foreground/80'
          }`}
        >
          {feedback.message}
        </p>
      )}
    </section>
  );
}

function AtsReportView({ report }: { report: AtsReport }) {
  const advisoryGaps = [
    ...report.missingPreferred.map((gap) => ({
      label: gap,
      category: 'Preferred keyword',
    })),
    ...report.inferredIndustryGaps.map((gap) => ({
      label: gap,
      category: 'Industry signal',
    })),
  ];

  return (
    <div
      className="mt-4 rounded-lg border border-primary-foreground/15 bg-background/10 p-3"
      data-testid="ats-report"
    >
      <div className="flex items-end justify-between gap-3">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-primary-foreground/55">
            Match score
          </p>
          <p className="mt-1 text-3xl font-bold">{report.matchScore}</p>
        </div>
        <span className="pb-1 text-xs text-primary-foreground/60">out of 100</span>
      </div>
      <div
        className="mt-3 h-2 overflow-hidden rounded-full bg-primary-foreground/15"
        role="progressbar"
        aria-label="ATS match score"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={report.matchScore}
      >
        <div
          className="h-full rounded-full bg-accent transition-[width]"
          style={{ width: `${report.matchScore}%` }}
        />
      </div>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <AtsGapGroup
          title="Critical gaps"
          description="Required role signals missing from this draft."
          gaps={report.missingCritical.map((gap) => ({
            label: gap,
            category: 'Required keyword',
          }))}
          critical
        />
        <AtsGapGroup
          title="Advisory gaps"
          description="Helpful signals that could improve alignment."
          gaps={advisoryGaps}
        />
      </div>
    </div>
  );
}

function AtsGapGroup({
  title,
  description,
  gaps,
  critical = false,
}: {
  title: string;
  description: string;
  gaps: Array<{ label: string; category: string }>;
  critical?: boolean;
}) {
  return (
    <div
      className={`rounded-lg border p-3 ${
        critical
          ? 'border-accent/35 bg-accent/10'
          : 'border-primary-foreground/15 bg-primary-foreground/[0.04]'
      }`}
      data-testid={`ats-gap-group-${critical ? 'critical' : 'advisory'}`}
    >
      <h5 className="text-xs font-bold">{title}</h5>
      <p className="mt-1 text-[11px] leading-4 text-primary-foreground/60">
        {description}
      </p>
      {gaps.length > 0 ? (
        <ul className="mt-3 space-y-2">
          {gaps.map((gap) => (
            <li key={`${gap.category}-${gap.label}`} className="text-xs">
              <span className="break-words font-semibold">{gap.label}</span>
              <span className="mt-0.5 block text-[10px] text-primary-foreground/55">
                {gap.category}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 break-words text-xs font-semibold text-primary-foreground/75">
          No gaps found
        </p>
      )}
    </div>
  );
}

function ParsedJobDescriptionEditor({
  value,
  onChange,
  onSave,
}: {
  value: ParsedJobDescription;
  onChange: (key: keyof ParsedJobDescription, value: string) => void;
  onSave: () => void;
}) {
  return (
    <section
      className="mt-5 rounded-xl border border-primary/15 bg-primary/[0.035] p-4"
      aria-labelledby="parsed-insights-title"
      data-testid="parsed-job-description"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="label-caps">Parsed insights</p>
          <h3 id="parsed-insights-title" className="mt-1 text-sm font-bold">
            Review what the role is asking for
          </h3>
        </div>
        <span className="rounded-full bg-primary/10 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] text-primary">
          Saved locally
        </span>
      </div>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className="text-xs font-semibold text-muted-foreground">
          Industry
          <input
            value={value.industry}
            onChange={(event) => onChange('industry', event.target.value)}
            data-testid="input-jd-industry"
            className="mt-1.5 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm font-normal text-foreground outline-none focus:border-primary/60 focus:ring-4 focus:ring-primary/10"
          />
        </label>
        <label className="text-xs font-semibold text-muted-foreground">
          Seniority
          <input
            value={value.seniorityLevel}
            onChange={(event) =>
              onChange('seniorityLevel', event.target.value)
            }
            data-testid="input-jd-seniority"
            className="mt-1.5 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm font-normal text-foreground outline-none focus:border-primary/60 focus:ring-4 focus:ring-primary/10"
          />
        </label>
        <label className="text-xs font-semibold text-muted-foreground sm:col-span-2">
          Required keywords
          <textarea
            value={value.requiredKeywords.join(', ')}
            onChange={(event) =>
              onChange('requiredKeywords', event.target.value)
            }
            data-testid="textarea-jd-required-keywords"
            className="mt-1.5 min-h-20 w-full resize-y rounded-lg border border-border bg-background px-3 py-2 text-sm font-normal leading-5 text-foreground outline-none focus:border-primary/60 focus:ring-4 focus:ring-primary/10"
          />
          <span className="mt-1 block text-[11px] font-normal">
            Separate keywords with commas or new lines.
          </span>
        </label>
        <label className="text-xs font-semibold text-muted-foreground sm:col-span-2">
          Preferred keywords
          <textarea
            value={value.preferredKeywords.join(', ')}
            onChange={(event) =>
              onChange('preferredKeywords', event.target.value)
            }
            data-testid="textarea-jd-preferred-keywords"
            className="mt-1.5 min-h-20 w-full resize-y rounded-lg border border-border bg-background px-3 py-2 text-sm font-normal leading-5 text-foreground outline-none focus:border-primary/60 focus:ring-4 focus:ring-primary/10"
          />
        </label>
      </div>
      <button
        type="button"
        onClick={onSave}
        data-testid="button-save-jd-corrections"
        className="mt-3 rounded-lg border border-primary/25 bg-background px-3 py-2 text-xs font-bold text-primary transition hover:border-primary/50"
      >
        Save corrections
      </button>
    </section>
  );
}

function HistoryCard({
  history,
  activeId,
  onRestore,
  onDelete,
}: {
  history: Awaited<ReturnType<typeof listJobDescriptions>>;
  activeId?: string;
  onRestore: (
    item: Awaited<ReturnType<typeof listJobDescriptions>>[number],
  ) => void;
  onDelete: (id: string) => void;
}) {
  return (
    <section className="rounded-2xl border border-border bg-card/70 p-5 sm:p-6">
      <div className="flex items-start justify-between">
        <div>
          <p className="label-caps">04 · Saved library</p>
          <h2 className="mt-2 font-serif text-2xl font-semibold tracking-[-0.02em]">
            Keep your best starting points.
          </h2>
        </div>
        <History className="h-5 w-5 text-muted-foreground/70" />
      </div>
      {history.length === 0 ? (
        <div className="mt-5 flex items-center gap-4 rounded-xl border border-dashed border-border bg-background/45 p-4">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
            <Clock3 className="h-4 w-4" />
          </div>
          <p className="text-xs leading-5 text-muted-foreground">
            Parse a role to keep its insights available for the next
            application.
          </p>
        </div>
      ) : (
        <div className="mt-5 space-y-2" data-testid="job-description-history">
          {history.map((item) => (
            <div
              key={item.id}
              className={`rounded-xl border p-3 ${
                item.id === activeId
                  ? 'border-primary/35 bg-primary/[0.05]'
                  : 'border-border bg-background/45'
              }`}
            >
              <p className="line-clamp-2 text-xs leading-5 text-foreground">
                <span className="font-semibold">
                  {item.label?.trim() || 'Unlabeled job description'}
                </span>
                <span className="mx-1 text-muted-foreground">·</span>
                {item.jdText}
              </p>
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                <span className="break-words text-[10px] text-muted-foreground">
                  {item.parsedResult.industry} · {item.parsedResult.seniorityLevel}
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => onRestore(item)}
                    data-testid={`button-restore-jd-${item.id}`}
                    className="text-[11px] font-bold text-primary hover:underline"
                  >
                    Restore
                  </button>
                  <button
                    type="button"
                    onClick={() => onDelete(item.id)}
                    data-testid={`button-delete-jd-${item.id}`}
                    className="text-[11px] font-bold text-muted-foreground hover:text-destructive"
                  >
                    Delete
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
      <Link
        href="/library"
        data-testid="link-library-card"
        className="mt-5 inline-flex items-center gap-2 text-xs font-bold text-primary transition hover:gap-3"
      >
        Open saved library <ChevronRight className="h-3.5 w-3.5" />
      </Link>
    </section>
  );
}

function SettingsCard() {
  const settings = providerSettingsStore.load();
  return (
    <section className="rounded-2xl border border-border bg-card/70 p-5 sm:p-6">
      <div className="flex items-start justify-between">
        <div>
          <p className="label-caps">Configuration</p>
          <h2 className="mt-2 font-serif text-2xl font-semibold tracking-[-0.02em]">
            Choose your provider
          </h2>
        </div>
        <Settings2 className="h-5 w-5 text-primary" />
      </div>
      <p className="mt-3 max-w-md text-sm leading-6 text-muted-foreground">
        {settings.hasApiKey
          ? 'Your encrypted provider credential is ready for the next request.'
          : 'Choose an LLM provider and keep its connection details close at hand.'}
      </p>
      {providerFixtureAvailable && <ProviderFixtureControls />}
      <Link
        href="/settings"
        data-testid="link-settings-card"
        className="mt-5 inline-flex items-center gap-2 text-xs font-bold text-primary transition hover:gap-3"
      >
        Open provider settings <ChevronRight className="h-3.5 w-3.5" />
      </Link>
    </section>
  );
}

function ProviderFixtureControls() {
  const [enabled, setEnabled] = useState(Boolean(getProviderFixtureSettings()));
  const [mode, setMode] = useState(getProviderFixtureMode);

  return (
    <div
      className="mt-5 rounded-xl border border-dashed border-accent/40 bg-accent/[0.04] p-4"
      data-testid="provider-fixture-panel"
    >
      <p className="label-caps text-accent">Development only</p>
      <h3 className="mt-2 text-sm font-bold">Local provider fixture</h3>
      <p className="mt-2 text-xs leading-5 text-muted-foreground">
        Deterministic parse, generation, and ATS responses run locally. No API
        key is accepted, sent, or stored.
      </p>
      <label className="mt-4 flex items-center gap-3 text-sm font-semibold">
        <input
          type="checkbox"
          data-testid="checkbox-provider-fixture"
          checked={enabled}
          onChange={(event) => {
            const next = event.target.checked;
            setEnabled(next);
            setProviderFixtureEnabled(next);
          }}
        />
        Use local fixture
      </label>
      {enabled && (
        <div className="mt-4">
          <label
            htmlFor="provider-fixture-mode"
            className="block text-xs font-bold uppercase tracking-[0.12em] text-muted-foreground"
          >
            Scenario
          </label>
          <select
            id="provider-fixture-mode"
            data-testid="select-provider-fixture-mode"
            value={mode}
            onChange={(event) => {
              const next = event.target.value as typeof mode;
              setMode(next);
              setProviderFixtureMode(next);
            }}
            className="mt-2 h-10 w-full rounded-lg border border-input bg-background px-3 text-sm text-foreground"
          >
            <option value="success">Success</option>
            <option value="retryable-error">Retryable safe error</option>
            <option value="configuration-error">Configuration error</option>
            <option value="refused">Refused request</option>
            <option value="timeout">Timeout</option>
            <option value="rate-limited">Rate limited</option>
            <option value="slow">Slow response (cancel parse)</option>
            <option value="malformed-response">Malformed response</option>
          </select>
        </div>
      )}
    </div>
  );
}

function SettingsPage() {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const health = useHealthCheck();
  const [savedSettings, setSavedSettings] = useState(() => providerSettingsStore.load());
  const [form, setForm] = useState<ProviderSettingsForm>(() => ({
    ...savedSettings,
    apiKey: '',
  }));
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; message: string }>();

  const updateField = <Key extends keyof ProviderSettingsForm>(
    field: Key,
    value: ProviderSettingsForm[Key],
  ) => {
    setForm((current) => ({ ...current, [field]: value }));
    setFeedback(undefined);
  };

  const saveSettings = () => {
    try {
      const next = providerSettingsStore.save(form);
      setSavedSettings(next);
      setForm((current) => ({ ...next, apiKey: '' }));
      setFeedback({
        kind: 'success',
        message: 'Provider settings saved in this browser.',
      });
    } catch (error) {
      const message =
        error && typeof error === 'object' && 'issues' in error
          ? String((error as { issues?: Array<{ message?: string }> }).issues?.[0]?.message ?? '')
          : '';
      setFeedback({
        kind: 'error',
        message: message || 'Check the provider settings and try again.',
      });
    }
  };

  const resetSettings = () => {
    const next = providerSettingsStore.reset();
    setSavedSettings(next);
    setForm({ ...next, apiKey: '' });
    setFeedback({ kind: 'success', message: 'Provider settings reset.' });
  };

  return <AppFrame mobileNavOpen={mobileNavOpen} onCloseNav={() => setMobileNavOpen(false)} health={health}><main className="mx-auto max-w-4xl px-5 py-10 sm:px-8 lg:px-12"><div className="mb-8 flex items-center justify-between lg:hidden"><span className="label-caps">Settings</span><button type="button" data-testid="button-open-mobile-nav-settings" onClick={() => setMobileNavOpen(true)} className="rounded-lg border border-border bg-card p-2"><PanelLeft className="h-4 w-4" /></button></div><div className="enter-up max-w-2xl"><p className="label-caps">Configuration / Provider</p><h1 className="mt-3 font-serif text-5xl font-semibold tracking-[-0.04em]">Keep the connection in your hands.</h1><p className="mt-5 text-base leading-7 text-muted-foreground">Choose the provider you want to use for a future tailoring request. Settings stay in this browser; the API remains stateless and never becomes a credential store.</p></div><section className="enter-up-delay mt-10 rounded-2xl border border-border bg-card/75 p-5 shadow-[var(--shadow-soft)] sm:p-7"><div className="flex flex-wrap items-start justify-between gap-4"><div><p className="label-caps">Provider connection</p><h2 className="mt-2 font-serif text-2xl font-semibold">Client-held configuration</h2></div><div className="rounded-full bg-primary/10 px-3 py-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-primary">Browser only</div></div><form className="mt-6" onSubmit={(event) => { event.preventDefault(); saveSettings(); }}><div className="grid gap-5"><div><label htmlFor="provider" className="mb-2 block text-xs font-bold uppercase tracking-[0.12em] text-muted-foreground">Provider</label><select id="provider" data-testid="select-provider" value={form.provider} onChange={(event) => updateField('provider', event.target.value as ProviderSettingsForm['provider'])} className="h-11 w-full rounded-xl border border-input bg-background px-3 text-sm text-foreground outline-none transition focus:border-primary focus:ring-4 focus:ring-primary/10"><option value="openai">OpenAI</option><option value="anthropic">Anthropic</option><option value="gemini">Google Gemini</option><option value="mistral">Mistral</option><option value="opencode-go">OpenCode Go</option></select><p className="mt-2 text-xs leading-5 text-muted-foreground">OpenCode Go uses its OpenAI-compatible endpoint and key format.</p></div><div><label htmlFor="api-key" className="mb-2 block text-xs font-bold uppercase tracking-[0.12em] text-muted-foreground">API key</label><input id="api-key" data-testid="input-api-key" type="password" autoComplete="off" value={form.apiKey} onChange={(event) => updateField('apiKey', event.target.value)} placeholder={savedSettings.hasApiKey ? maskApiKey('saved') + '  ·  enter a new key to replace it' : 'Enter a key for this browser session'} className="h-11 w-full rounded-xl border border-input bg-background px-3 text-sm text-foreground outline-none transition placeholder:text-muted-foreground/70 focus:border-primary focus:ring-4 focus:ring-primary/10" /><p className="mt-2 text-xs leading-5 text-muted-foreground">{savedSettings.hasApiKey ? 'A key is held only in this tab session and is never shown again.' : 'The key is required to save provider settings, but is not written to browser storage.'}</p></div><div className="grid gap-5 sm:grid-cols-2"><div><label htmlFor="model" className="mb-2 block text-xs font-bold uppercase tracking-[0.12em] text-muted-foreground">Model <span className="font-normal normal-case tracking-normal">(optional)</span></label><input id="model" data-testid="input-model" value={form.model ?? ''} onChange={(event) => updateField('model', event.target.value)} placeholder="Provider default" className="h-11 w-full rounded-xl border border-input bg-background px-3 text-sm text-foreground outline-none transition placeholder:text-muted-foreground/70 focus:border-primary focus:ring-4 focus:ring-primary/10" /></div><div><label htmlFor="organization" className="mb-2 block text-xs font-bold uppercase tracking-[0.12em] text-muted-foreground">Organization <span className="font-normal normal-case tracking-normal">(optional)</span></label><input id="organization" data-testid="input-organization" value={form.organization ?? ''} onChange={(event) => updateField('organization', event.target.value)} placeholder="Organization ID" className="h-11 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm text-foreground outline-none transition placeholder:text-muted-foreground/70 focus:border-primary focus:ring-4 focus:ring-primary/10" /></div></div><div><label htmlFor="base-url" className="mb-2 block text-xs font-bold uppercase tracking-[0.12em] text-muted-foreground">Base URL <span className="font-normal normal-case tracking-normal">(optional)</span></label><input id="base-url" data-testid="input-base-url" type="url" value={form.baseUrl ?? ''} onChange={(event) => updateField('baseUrl', event.target.value)} placeholder="https://api.example.com/v1" className="h-11 w-full rounded-xl border border-input bg-background px-3 text-sm text-foreground outline-none transition placeholder:text-muted-foreground/70 focus:border-primary focus:ring-4 focus:ring-primary/10" /><p className="mt-2 text-xs leading-5 text-muted-foreground">Leave this blank to use the provider’s standard endpoint.</p></div></div>{feedback && <p role="status" aria-live="polite" className={`mt-5 rounded-xl px-4 py-3 text-sm ${feedback.kind === 'error' ? 'bg-destructive/10 text-destructive' : 'bg-primary/10 text-primary'}`}>{feedback.message}</p>}<div className="mt-6 flex flex-col-reverse gap-2 border-t border-border/70 pt-5 sm:flex-row sm:justify-end"><button type="button" data-testid="button-reset-settings" onClick={resetSettings} className="rounded-lg border border-border px-4 py-2.5 text-sm font-semibold text-muted-foreground transition hover:border-destructive/30 hover:text-destructive">Reset</button><button type="submit" data-testid="button-save-settings" className="rounded-lg bg-primary px-4 py-2.5 text-sm font-bold text-primary-foreground transition hover:bg-primary/90">Save provider settings</button></div></form></section><div className="mt-5 rounded-2xl border border-dashed border-border bg-background/45 p-5"><div className="flex items-start gap-3"><LockKeyhole className="mt-0.5 h-4 w-4 shrink-0 text-primary" /><div><h2 className="text-sm font-bold">Privacy by default</h2><p className="mt-1 text-xs leading-5 text-muted-foreground">Only non-secret provider preferences survive a reload. API keys are masked in the interface, omitted from local history, and will be attached only when you deliberately start a provider request.</p></div></div></div><Link href="/" data-testid="link-back-workspace" className="mt-9 inline-flex items-center gap-2 text-sm font-bold text-primary hover:gap-3 transition">Back to workspace <ChevronRight className="h-4 w-4" /></Link></main></AppFrame>;
}

function WorkspaceBackupSection() {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<'export' | 'import' | false>(false);
  const [feedback, setFeedback] = useState<{
    kind: 'success' | 'error';
    message: string;
  }>();

  const downloadBackup = async () => {
    setBusy('export');
    setFeedback(undefined);
    try {
      const backup = await exportWorkspaceBackup();
      const blob = new Blob([JSON.stringify(backup, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `draftline-workspace-${new Date()
        .toISOString()
        .slice(0, 10)}.json`;
      link.click();
      URL.revokeObjectURL(url);
      setFeedback({
        kind: 'success',
        message:
          'Workspace backup downloaded. Keep this file somewhere safe; it does not contain provider credentials.',
      });
    } catch {
      setFeedback({
        kind: 'error',
        message: 'The workspace backup could not be created. Try again.',
      });
    } finally {
      setBusy(false);
    }
  };

  const restoreBackup = async (file: File) => {
    setBusy('import');
    setFeedback(undefined);
    try {
      const parsed = JSON.parse(await file.text()) as unknown;
      await importWorkspaceBackup(parsed);
      window.dispatchEvent(new Event(WORKSPACE_BACKUP_IMPORTED_EVENT));
      setFeedback({
        kind: 'success',
        message:
          'Workspace restored. Your saved resumes, job descriptions, and generated results are available again.',
      });
    } catch (error) {
      setFeedback({
        kind: 'error',
        message:
          error instanceof WorkspaceBackupValidationError
            ? error.message
            : 'The workspace backup could not be restored. Choose a valid Draftline backup and try again.',
      });
    } finally {
      setBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  return (
    <section
      data-testid="workspace-backup-section"
      className="mt-5 rounded-2xl border border-border bg-card/75 p-5 shadow-[var(--shadow-soft)] sm:p-7"
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="label-caps">Local workspace</p>
          <h2 className="mt-2 font-serif text-2xl font-semibold">
            Keep a portable backup
          </h2>
        </div>
        <div className="rounded-full bg-primary/10 px-3 py-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-primary">
          No account required
        </div>
      </div>
      <p className="mt-4 max-w-2xl text-sm leading-6 text-muted-foreground">
        Browser storage survives normal reloads and HTTP-cache clearing, but
        clearing site data can remove it. Export a local backup before clearing
        storage or moving to another browser, then restore it here. Provider
        credentials are never included.
      </p>
      <div className="mt-5 flex flex-col gap-2 sm:flex-row">
        <button
          type="button"
          data-testid="button-export-workspace-backup"
          onClick={() => void downloadBackup()}
          disabled={busy !== false}
          className="rounded-lg bg-primary px-4 py-2.5 text-sm font-bold text-primary-foreground transition hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {busy === 'export' ? 'Preparing backup…' : 'Download backup'}
        </button>
        <input
          ref={fileInputRef}
          data-testid="input-import-workspace-backup"
          type="file"
          accept="application/json,.json"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void restoreBackup(file);
          }}
        />
        <button
          type="button"
          data-testid="button-import-workspace-backup"
          onClick={() => fileInputRef.current?.click()}
          disabled={busy !== false}
          className="rounded-lg border border-border px-4 py-2.5 text-sm font-semibold text-foreground transition hover:border-primary/40 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {busy === 'import' ? 'Restoring backup…' : 'Restore backup'}
        </button>
      </div>
      {feedback && (
        <p
          role="status"
          aria-live="polite"
          className={`mt-4 rounded-xl px-4 py-3 text-sm ${
            feedback.kind === 'error'
              ? 'bg-destructive/10 text-destructive'
              : 'bg-primary/10 text-primary'
          }`}
        >
          {feedback.message}
        </p>
      )}
    </section>
  );
}

function SettingsPageV2() {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const health = useHealthCheck();
  const [savedSettings, setSavedSettings] = useState(() => providerSettingsStore.load());
  const [localSettings, setLocalSettings] = useState(() =>
    localProviderSettingsStore.load(),
  );
  const [localSelected, setLocalSelected] = useState(
    () => localProviderAvailable && localProviderSettingsStore.load().enabled,
  );
  const [localForm, setLocalForm] = useState(() => ({
    baseUrl: localProviderSettingsStore.load().baseUrl,
    model: localProviderSettingsStore.load().model,
  }));
  const [editingId, setEditingId] = useState<string | undefined>(
    () => providerSettingsStore.getActiveProfileId(),
  );
  const active = savedSettings.profiles.find((profile) => profile.id === editingId);
  const [form, setForm] = useState<ProviderSettingsForm>(() =>
    providerProfileToForm(active),
  );
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; message: string }>();
  const [profileConflict, setProfileConflict] = useState<{
    kind: 'selection' | 'updated' | 'deleted';
    remoteProfileName?: string;
  }>();
  const savedSettingsRef = useRef(savedSettings);
  const editingIdRef = useRef(editingId);
  const formDirtyRef = useRef(false);
  const localFormDirtyRef = useRef(false);
  const suppressRemoteChangeRef = useRef(false);

  const replaceForm = (profileId: string | undefined, nextSettings: typeof savedSettings) => {
    const profile = nextSettings.profiles.find((candidate) => candidate.id === profileId);
    formDirtyRef.current = false;
    editingIdRef.current = profileId;
    setEditingId(profileId);
    setForm(providerProfileToForm(profile));
  };

  useEffect(() => providerSettingsStore.subscribe((next) => {
    const previous = savedSettingsRef.current;
    const currentEditingId = editingIdRef.current;
    const currentProfile = previous.profiles.find(
      (profile) => profile.id === currentEditingId,
    );
    const nextProfile = next.profiles.find(
      (profile) => profile.id === currentEditingId,
    );
    const editingProfileDeleted = Boolean(currentEditingId && !nextProfile);
    const editingProfileChanged =
      currentProfile !== undefined &&
      nextProfile !== undefined &&
      (currentProfile.name !== nextProfile.name ||
        currentProfile.provider !== nextProfile.provider ||
        currentProfile.baseUrl !== nextProfile.baseUrl ||
        currentProfile.model !== nextProfile.model ||
        currentProfile.organization !== nextProfile.organization);
    const activeProfileChanged =
      previous.activeProfileId !== next.activeProfileId;

    savedSettingsRef.current = next;
    setSavedSettings(next);
    if (suppressRemoteChangeRef.current) return;

    if (
      !formDirtyRef.current &&
      (activeProfileChanged || editingProfileDeleted || editingProfileChanged)
    ) {
      replaceForm(next.activeProfileId, next);
      setProfileConflict(undefined);
      return;
    }

    if (!formDirtyRef.current) return;

    if (editingProfileDeleted) {
      // Keep the user's draft, but do not let a later save silently recreate
      // the profile that another tab intentionally deleted.
      editingIdRef.current = undefined;
      setEditingId(undefined);
      setProfileConflict({ kind: 'deleted' });
      return;
    }

    if (activeProfileChanged || editingProfileChanged) {
      const remoteProfile = next.profiles.find(
        (profile) => profile.id === next.activeProfileId,
      );
      setProfileConflict({
        kind: activeProfileChanged ? 'selection' : 'updated',
        ...(remoteProfile?.name ? { remoteProfileName: remoteProfile.name } : {}),
      });
    }
  }), []);

  const runLocalStoreChange = <Result,>(change: () => Result): Result => {
    suppressRemoteChangeRef.current = true;
    try {
      return change();
    } finally {
      suppressRemoteChangeRef.current = false;
    }
  };

  useEffect(
    () =>
      localProviderSettingsStore.subscribe((next) => {
        setLocalSettings(next);
        setLocalSelected(localProviderAvailable && next.enabled);
        if (!localFormDirtyRef.current) {
          setLocalForm({
            baseUrl: next.baseUrl,
            model: next.model,
          });
        }
      }),
    [],
  );

  const disableLocalProvider = () => {
    const current = localProviderSettingsStore.load();
    const next = current.enabled
      ? localProviderSettingsStore.save({ ...current, enabled: false })
      : current;
    setLocalSettings(next);
    setLocalSelected(false);
  };

  const selectProviderOption = (value: Provider | 'local') => {
    if (value === 'local') {
      setLocalSelected(true);
      setFeedback(undefined);
      return;
    }
    disableLocalProvider();
    updateField('provider', value);
  };

  const saveLocalProvider = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    try {
      if (!localForm.model.trim()) {
        throw new Error('Enter the installed Local model name.');
      }
      const next = localProviderSettingsStore.save({
        ...localForm,
        enabled: true,
      });
      setLocalSettings(next);
      setLocalSelected(true);
      localFormDirtyRef.current = false;
      setFeedback({
        kind: 'success',
        message: 'Local provider settings saved in this browser.',
      });
    } catch (error) {
      setFeedback({
        kind: 'error',
        message:
          error instanceof Error
            ? error.message
            : 'Check the Local provider settings and try again.',
      });
    }
  };

  const resetLocalProvider = () => {
    const next = localProviderSettingsStore.save({
      enabled: false,
      baseUrl: 'http://localhost:11434',
      model: '',
    });
    setLocalSettings(next);
    setLocalForm({ baseUrl: next.baseUrl, model: next.model });
    localFormDirtyRef.current = false;
    setLocalSelected(false);
    setFeedback({
      kind: 'success',
      message: 'Local provider settings reset in this browser.',
    });
  };

  const rehydrateProfiles = async () => {
    try {
      const credentials = await providerCredentials.list();
      const next = runLocalStoreChange(() =>
        providerSettingsStore.replaceRemoteProfiles(
          credentials.map(providerCredentials.toRemoteProfile),
        ),
      );
      if (next.activeProfileId) {
        const apiKey = await providerCredentials.reveal(next.activeProfileId);
        providerSettingsStore.setRemoteApiKey(next.activeProfileId, apiKey);
      }
      savedSettingsRef.current = next;
      setFeedback({
        kind: 'success',
        message: 'Saved AI profiles restored securely.',
      });
    } catch (error) {
      setFeedback({
        kind: 'error',
        message:
          error && typeof error === 'object' && 'issues' in error
            ? String((error as { issues?: Array<{ message?: string }> }).issues?.[0]?.message ?? '')
            : error instanceof Error
            ? error.message
            : 'Saved AI profiles could not be restored. Try again.',
      });
    }
  };

  useEffect(() => {
    const rehydrateOnReturn = () => {
      if (document.visibilityState === 'hidden') return;
      void rehydrateProfiles();
    };
    window.addEventListener('focus', rehydrateOnReturn);
    document.addEventListener('visibilitychange', rehydrateOnReturn);
    return () => {
      window.removeEventListener('focus', rehydrateOnReturn);
      document.removeEventListener('visibilitychange', rehydrateOnReturn);
    };
  }, []);

  useEffect(() => {
    void rehydrateProfiles();
  }, []);

  const updateField = <Key extends keyof ProviderSettingsForm>(
    field: Key,
    value: ProviderSettingsForm[Key],
  ) => {
    formDirtyRef.current = true;
    setForm((current) => ({ ...current, [field]: value }));
    setFeedback(undefined);
  };

  const selectProfile = async (profileId: string) => {
    const next = runLocalStoreChange(() => providerSettingsStore.select(profileId));
    try {
      const apiKey = await providerCredentials.reveal(profileId);
      providerSettingsStore.setRemoteApiKey(profileId, apiKey);
    } catch {
      setFeedback({
        kind: 'error',
        message: 'This saved provider credential could not be restored. Enter the API key again to replace it.',
      });
      return;
    }
    disableLocalProvider();
    savedSettingsRef.current = next;
    setSavedSettings(next);
    replaceForm(profileId, next);
    setProfileConflict(undefined);
    setFeedback(undefined);
  };

  const startNewProfile = () => {
    disableLocalProvider();
    formDirtyRef.current = false;
    editingIdRef.current = undefined;
    setEditingId(undefined);
    setForm(providerProfileToForm());
    setProfileConflict(undefined);
    setFeedback(undefined);
  };

  const discardProfileDraft = () => {
    if (profileConflict?.kind === 'deleted') {
      startNewProfile();
      setFeedback({
        kind: 'success',
        message: 'Local edits discarded. Start a new AI profile.',
      });
      return;
    }

    const replacementId =
      profileConflict?.kind === 'selection'
        ? savedSettings.activeProfileId
        : editingIdRef.current;
    const replacementExists = replacementId
      ? savedSettings.profiles.some((profile) => profile.id === replacementId)
      : false;

    if (replacementExists) {
      replaceForm(replacementId, savedSettings);
      setProfileConflict(undefined);
      setFeedback({
        kind: 'success',
        message: 'Local edits discarded. Loaded the latest saved AI profile.',
      });
      return;
    }

    startNewProfile();
    setFeedback({
      kind: 'success',
      message: 'Local edits discarded. Start a new AI profile.',
    });
  };

  const saveProfile = async () => {
    if (
      profileConflict?.kind === 'updated' &&
      !window.confirm(
        'This AI profile changed in another browser tab. Replace the newer saved version with your local edits?',
      )
    ) {
      setFeedback({
        kind: 'error',
        message: 'Save canceled. Your local AI profile edits are still here.',
      });
      return;
    }

    try {
      const savingEditingId = editingIdRef.current;
      const options = {
        ...(form.baseUrl ? { baseUrl: form.baseUrl } : {}),
        ...(form.model ? { model: form.model } : {}),
        ...(form.organization ? { organization: form.organization } : {}),
      };
      const credential = savingEditingId
        ? await providerCredentials.update(savingEditingId, {
            provider: form.provider,
            ...(form.apiKey ? { apiKey: form.apiKey } : {}),
            ...(form.name ? { label: form.name } : {}),
            options,
          })
        : await providerCredentials.create({
            provider: form.provider,
            apiKey: form.apiKey,
            ...(form.name ? { label: form.name } : {}),
            options,
          });
      const credentials = await providerCredentials.list();
      const next = runLocalStoreChange(() =>
        providerSettingsStore.replaceRemoteProfiles(
          credentials.map(providerCredentials.toRemoteProfile),
          credential.id,
        ),
      );
      const apiKey = await providerCredentials.reveal(credential.id);
      providerSettingsStore.setRemoteApiKey(credential.id, apiKey);
      savedSettingsRef.current = next;
      setEditingId(next.activeProfileId);
      editingIdRef.current = next.activeProfileId;
      formDirtyRef.current = false;
      setForm((current) => ({ ...current, apiKey: '' }));
      setProfileConflict(undefined);
      setFeedback({
        kind: 'success',
        message: savingEditingId
          ? 'Provider settings updated and encrypted in the database.'
          : 'Provider settings saved and encrypted in the database.',
      });
    } catch (error) {
      const message =
        error && typeof error === 'object' && 'issues' in error
          ? String((error as { issues?: Array<{ message?: string }> }).issues?.[0]?.message ?? '')
          : '';
      setFeedback({
        kind: 'error',
        message: message || (error instanceof Error ? error.message : 'Check the AI profile and try again.'),
      });
    }
  };

  const removeProfile = async (profileId: string) => {
    try {
      await providerCredentials.remove(profileId);
      const next = runLocalStoreChange(() => providerSettingsStore.deleteProfile(profileId));
      savedSettingsRef.current = next;
      setSavedSettings(next);
      if (next.activeProfileId) {
        replaceForm(next.activeProfileId, next);
      } else {
        startNewProfile();
      }
      setProfileConflict(undefined);
      setFeedback({ kind: 'success', message: 'Provider credential deleted.' });
    } catch (error) {
      setFeedback({
        kind: 'error',
        message: error instanceof Error ? error.message : 'The provider credential could not be deleted.',
      });
    }
  };

  const resetProfiles = async () => {
    try {
      for (const profile of savedSettings.profiles) {
        await providerCredentials.remove(profile.id);
      }
      const next = runLocalStoreChange(() => providerSettingsStore.reset());
      savedSettingsRef.current = next;
      setSavedSettings(next);
      startNewProfile();
      setFeedback({ kind: 'success', message: 'All provider credentials were deleted.' });
    } catch (error) {
      setFeedback({
        kind: 'error',
        message: error instanceof Error ? error.message : 'Provider credentials could not be deleted.',
      });
    }
  };

  const conflictMessage =
    profileConflict?.kind === 'deleted'
      ? 'This AI profile was deleted in another browser tab. Your unsaved edits are still here and will be saved as a new profile.'
      : profileConflict?.kind === 'selection'
        ? `Another browser tab selected ${profileConflict.remoteProfileName ? `"${profileConflict.remoteProfileName}"` : 'a different AI profile'}. Your unsaved edits are still here.`
        : profileConflict?.kind === 'updated'
          ? 'This AI profile changed in another browser tab. Your unsaved edits are still here; saving will replace the newer saved version.'
          : undefined;

  return (
    <AppFrame mobileNavOpen={mobileNavOpen} onCloseNav={() => setMobileNavOpen(false)} health={health}>
      <main className="mx-auto max-w-4xl px-5 py-10 sm:px-8 lg:px-12">
        <div className="mb-8 flex items-center justify-between lg:hidden">
          <span className="label-caps">Settings</span>
          <button type="button" data-testid="button-open-mobile-nav-settings" onClick={() => setMobileNavOpen(true)} className="rounded-lg border border-border bg-card p-2"><PanelLeft className="h-4 w-4" /></button>
        </div>
        <div className="enter-up max-w-2xl">
          <p className="label-caps">Configuration / AI profiles</p>
          <h1 className="mt-3 font-serif text-5xl font-semibold tracking-[-0.04em]">Keep your connections in your hands.</h1>
          <p className="mt-5 text-base leading-7 text-muted-foreground">Save separate provider connections in the encrypted database cache. The browser restores only the selected credential into memory when a request needs it.</p>
        </div>
        <section className="enter-up-delay mt-10 rounded-2xl border border-border bg-card/75 p-5 shadow-[var(--shadow-soft)] sm:p-7">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div><p className="label-caps">Saved AI profiles</p><h2 className="mt-2 font-serif text-2xl font-semibold">Choose a connection</h2></div>
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" data-testid="button-refresh-provider-profiles" onClick={rehydrateProfiles} className="rounded-lg border border-border px-3 py-2 text-sm font-semibold text-muted-foreground transition hover:border-primary hover:text-primary">Refresh saved profiles</button>
              <button type="button" data-testid="button-new-provider-profile" onClick={startNewProfile} className="rounded-lg border border-border px-3 py-2 text-sm font-semibold text-foreground transition hover:border-primary hover:text-primary">New AI profile</button>
            </div>
          </div>
          <div className="mt-5 grid gap-2">
            {savedSettings.profiles.length === 0 && <p className="rounded-xl border border-dashed border-border px-4 py-5 text-sm text-muted-foreground">No AI profiles saved yet. Resume paste, import, and Persona setup work without one.</p>}
            {savedSettings.profiles.map((profile) => (
              <div key={profile.id} className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 ${profile.id === savedSettings.activeProfileId ? 'border-primary/50 bg-primary/5' : 'border-border bg-background/40'}`}>
                <button type="button" data-testid={`button-select-provider-profile-${profile.id}`} onClick={() => selectProfile(profile.id)} className="min-w-0 flex-1 text-left">
                  <span className="block truncate text-sm font-bold">{profile.name}</span>
                  <span className="mt-1 block text-xs text-muted-foreground">{profile.provider} · {profile.hasApiKey ? maskApiKey('saved') : 'No key saved'}</span>
                </button>
                <button type="button" data-testid={`button-delete-provider-profile-${profile.id}`} onClick={() => removeProfile(profile.id)} className="text-xs font-semibold text-muted-foreground hover:text-destructive">Delete</button>
              </div>
            ))}
          </div>
          {localProviderAvailable && (
            <div className="mt-7 border-t border-border/70 pt-6">
              <label htmlFor="provider-v2" className="mb-2 block text-xs font-bold uppercase tracking-[0.12em] text-muted-foreground">Provider</label>
              <select
                id="provider-v2"
                data-testid="select-provider-v2"
                value={localSelected ? 'local' : form.provider}
                onChange={(event) =>
                  selectProviderOption(event.target.value as Provider | 'local')
                }
                className="h-11 w-full rounded-xl border border-input bg-background px-3 text-sm text-foreground outline-none focus:border-primary focus:ring-4 focus:ring-primary/10"
              >
                {getProviderOptions(localProviderAvailable).map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            </div>
          )}
          {localSelected ? (
            <form className="mt-4" onSubmit={saveLocalProvider}>
              <div className="grid gap-5">
                <p className="text-sm leading-6 text-muted-foreground">
                  Local sends draft requests from this browser to your own
                  OpenAI-compatible endpoint. Job description parsing and ATS
                  checks continue to use a saved provider.
                </p>
                <div>
                  <label htmlFor="local-base-url" className="mb-2 block text-xs font-bold uppercase tracking-[0.12em] text-muted-foreground">Base URL</label>
                  <input
                    id="local-base-url"
                    data-testid="input-local-base-url"
                    type="url"
                    required
                    value={localForm.baseUrl}
                    onChange={(event) => {
                      localFormDirtyRef.current = true;
                      setLocalForm((current) => ({ ...current, baseUrl: event.target.value }));
                    }}
                    placeholder="http://localhost:11434"
                    className="h-11 w-full rounded-xl border border-input bg-background px-3 text-sm text-foreground outline-none focus:border-primary focus:ring-4 focus:ring-primary/10"
                  />
                </div>
                <div>
                  <label htmlFor="local-model" className="mb-2 block text-xs font-bold uppercase tracking-[0.12em] text-muted-foreground">Model name</label>
                  <input
                    id="local-model"
                    data-testid="input-local-model"
                    required
                    value={localForm.model}
                    onChange={(event) => {
                      localFormDirtyRef.current = true;
                      setLocalForm((current) => ({ ...current, model: event.target.value }));
                    }}
                    placeholder="Installed local model"
                    className="h-11 w-full rounded-xl border border-input bg-background px-3 text-sm text-foreground outline-none focus:border-primary focus:ring-4 focus:ring-primary/10"
                  />
                </div>
                <p className="text-xs leading-5 text-muted-foreground">
                  The request goes directly from this browser to Local, then
                  returns to Draftline for the existing source guard. Drafts
                  are saved only in this browser.
                </p>
              <p role="status" className="text-xs font-semibold text-muted-foreground">
                {localSettings.enabled
                  ? 'Local is enabled for draft generation.'
                  : 'Save these settings to enable Local draft generation.'}
              </p>
              </div>
              {feedback && <p role="status" aria-live="polite" className={`mt-5 rounded-xl px-4 py-3 text-sm ${feedback.kind === 'error' ? 'bg-destructive/10 text-destructive' : 'bg-primary/10 text-primary'}`}>{feedback.message}</p>}
              <div className="mt-6 flex flex-col-reverse gap-2 border-t border-border/70 pt-5 sm:flex-row sm:justify-end">
                <button type="button" data-testid="button-reset-local-provider" onClick={resetLocalProvider} className="rounded-lg border border-border px-4 py-2.5 text-sm font-semibold text-muted-foreground transition hover:border-destructive/30 hover:text-destructive">Reset Local</button>
                <button type="submit" data-testid="button-save-local-provider" className="rounded-lg bg-primary px-4 py-2.5 text-sm font-bold text-primary-foreground transition hover:bg-primary/90">Save Local settings</button>
              </div>
            </form>
          ) : (
          <form className="mt-4 border-t border-border/70 pt-6" onSubmit={(event) => { event.preventDefault(); saveProfile(); }}>
            <div className="sr-only" aria-hidden="true">
              <select data-testid="select-provider" value={form.provider} onChange={(event) => updateField('provider', event.target.value as Provider)} tabIndex={-1}><option value="openai">OpenAI</option><option value="anthropic">Anthropic</option><option value="gemini">Google Gemini</option><option value="mistral">Mistral</option><option value="opencode-go">OpenCode Go</option></select>
              <input data-testid="input-api-key" type="password" value={form.apiKey} onChange={(event) => updateField('apiKey', event.target.value)} tabIndex={-1} />
              <input data-testid="input-model" value={form.model ?? ''} onChange={(event) => updateField('model', event.target.value)} tabIndex={-1} />
              <input data-testid="input-organization" value={form.organization ?? ''} onChange={(event) => updateField('organization', event.target.value)} tabIndex={-1} />
              <input data-testid="input-base-url" value={form.baseUrl ?? ''} onChange={(event) => updateField('baseUrl', event.target.value)} tabIndex={-1} />
            </div>
            <div className="grid gap-5">
              <div>
                <label htmlFor="provider-profile-name" className="mb-2 block text-xs font-bold uppercase tracking-[0.12em] text-muted-foreground">Profile name</label>
                <input id="provider-profile-name" data-testid="input-provider-profile-name" value={form.name ?? ''} onChange={(event) => updateField('name', event.target.value)} placeholder="e.g. Work OpenAI key" className="h-11 w-full rounded-xl border border-input bg-background px-3 text-sm text-foreground outline-none focus:border-primary focus:ring-4 focus:ring-primary/10" />
              </div>
              <div>
                <label htmlFor="api-key-v2" className="mb-2 block text-xs font-bold uppercase tracking-[0.12em] text-muted-foreground">API key</label>
                <input id="api-key-v2" data-testid="input-api-key-v2" type="password" autoComplete="off" value={form.apiKey} onChange={(event) => updateField('apiKey', event.target.value)} placeholder={active?.hasApiKey ? `${maskApiKey('saved')} · enter a new key to replace it` : 'Enter a key for this profile'} className="h-11 w-full rounded-xl border border-input bg-background px-3 text-sm text-foreground outline-none focus:border-primary focus:ring-4 focus:ring-primary/10" />
                 <p className="mt-2 text-xs leading-5 text-muted-foreground">{active?.hasApiKey ? 'A saved key is masked. Leave this blank to keep it unchanged.' : 'This key is encrypted in the credential cache and restored only when the active request is prepared.'}</p>
              </div>
              <div className="grid gap-5 sm:grid-cols-2">
                <div><label htmlFor="model-v2" className="mb-2 block text-xs font-bold uppercase tracking-[0.12em] text-muted-foreground">Model <span className="font-normal normal-case tracking-normal">(optional)</span></label><input id="model-v2" value={form.model ?? ''} onChange={(event) => updateField('model', event.target.value)} className="h-11 w-full rounded-xl border border-input bg-background px-3 text-sm text-foreground outline-none focus:border-primary focus:ring-4 focus:ring-primary/10" /></div>
                <div><label htmlFor="organization-v2" className="mb-2 block text-xs font-bold uppercase tracking-[0.12em] text-muted-foreground">Organization <span className="font-normal normal-case tracking-normal">(optional)</span></label><input id="organization-v2" value={form.organization ?? ''} onChange={(event) => updateField('organization', event.target.value)} className="h-11 w-full rounded-xl border border-input bg-background px-3 text-sm text-foreground outline-none focus:border-primary focus:ring-4 focus:ring-primary/10" /></div>
              </div>
              <div><label htmlFor="base-url-v2" className="mb-2 block text-xs font-bold uppercase tracking-[0.12em] text-muted-foreground">Base URL <span className="font-normal normal-case tracking-normal">(optional)</span></label><input id="base-url-v2" type="url" value={form.baseUrl ?? ''} onChange={(event) => updateField('baseUrl', event.target.value)} placeholder="https://api.example.com/v1" className="h-11 w-full rounded-xl border border-input bg-background px-3 text-sm text-foreground outline-none focus:border-primary focus:ring-4 focus:ring-primary/10" /></div>
            </div>
            {profileConflict && <div data-testid="provider-profile-conflict" role="status" aria-live="polite" className="mt-5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-950 dark:text-amber-100"><p>{conflictMessage}</p><button type="button" data-testid="button-discard-provider-profile-draft" onClick={discardProfileDraft} className="mt-3 font-semibold underline underline-offset-2">{profileConflict.kind === 'deleted' ? 'Discard local edits and start a fresh profile' : 'Discard local edits and load latest'}</button>{profileConflict.kind === 'selection' && savedSettings.activeProfileId && <button type="button" data-testid="button-review-remote-provider-profile" onClick={() => selectProfile(savedSettings.activeProfileId!)} className="ml-4 mt-3 font-semibold underline underline-offset-2">Review selected profile</button>}</div>}
            {feedback && <p role="status" aria-live="polite" className={`mt-5 rounded-xl px-4 py-3 text-sm ${feedback.kind === 'error' ? 'bg-destructive/10 text-destructive' : 'bg-primary/10 text-primary'}`}>{feedback.message}</p>}
            <div className="mt-6 flex flex-col-reverse gap-2 border-t border-border/70 pt-5 sm:flex-row sm:justify-end">
              <button type="button" data-testid="button-reset-settings" onClick={() => void resetProfiles()} className="rounded-lg border border-border px-4 py-2.5 text-sm font-semibold text-muted-foreground transition hover:border-destructive/30 hover:text-destructive">Reset all</button>
              <button type="submit" data-testid="button-save-settings" className="rounded-lg bg-primary px-4 py-2.5 text-sm font-bold text-primary-foreground transition hover:bg-primary/90">{editingId ? 'Save changes' : 'Save AI profile'}</button>
            </div>
          </form>
          )}
        </section>
        <WorkspaceBackupSection />
        <div className="mt-5 rounded-2xl border border-dashed border-border bg-background/45 p-5"><div className="flex items-start gap-3"><LockKeyhole className="mt-0.5 h-4 w-4 shrink-0 text-primary" /><div><h2 className="text-sm font-bold">Encrypted credential cache</h2><p className="mt-1 text-xs leading-5 text-muted-foreground">Keys are masked in the interface and excluded from logs, history, URLs, and metadata responses. They are encrypted at rest in the provider cache and restored only for the active request.</p></div></div></div>
        <Link href="/" data-testid="link-back-workspace" className="mt-9 inline-flex items-center gap-2 text-sm font-bold text-primary hover:gap-3 transition">Back to workspace <ChevronRight className="h-4 w-4" /></Link>
      </main>
    </AppFrame>
  );
}

function LibraryRoute() {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const health = useHealthCheck();
  return <AppFrame mobileNavOpen={mobileNavOpen} onCloseNav={() => setMobileNavOpen(false)} health={health}><div className="relative"><button type="button" aria-expanded={mobileNavOpen} aria-controls="mobile-navigation" data-testid="button-open-mobile-nav-library" onClick={() => setMobileNavOpen(true)} className="fixed right-5 top-[4.5rem] z-10 inline-flex h-10 items-center gap-2 rounded-lg border border-border bg-card px-3 text-sm font-semibold shadow-sm lg:hidden"><Menu className="h-4 w-4" /> Menu</button><LibraryPage /></div></AppFrame>;
}

function PlannedSetting({ title, text, icon }: { title: string; text: string; icon: ReactNode }) {
  return <div className="flex items-start gap-4 rounded-2xl border border-border bg-card/75 p-5 shadow-[var(--shadow-soft)] sm:p-6"><div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">{icon}</div><div className="flex-1"><div className="flex flex-wrap items-center gap-3"><h2 className="font-bold">{title}</h2><span className="rounded-full bg-secondary px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground">Planned</span></div><p className="mt-2 text-sm leading-6 text-muted-foreground">{text}</p></div></div>;
}

function Router() {
  return (
    // Keep a shared shell (sidebar, navbar) outside the boundary so it
    // survives a page crash.
    <RoutedErrorBoundary>
      <Switch>
        <Route path="/" component={Home} />
        <Route path="/library" component={LibraryRoute} />
        <Route path="/settings" component={SettingsPageV2} />
        <Route component={NotFound} />
      </Switch>
    </RoutedErrorBoundary>
  );
}

function RoutedErrorBoundary({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  return <ErrorBoundary resetKey={location}>{children}</ErrorBoundary>;
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, '')}>
          <Router />
        </WouterRouter>
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
