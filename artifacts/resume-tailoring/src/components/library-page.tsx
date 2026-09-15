import {
  useEffect,
  useDeferredValue,
  useId,
  useCallback,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type {
  Generation,
  JobDescription,
  Profile,
  Resume,
} from '@workspace/api-zod';
import { Link } from 'wouter';
import {
  ArrowLeft,
  Check,
  FileText,
  History,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  UserRound,
  X,
} from 'lucide-react';
import {
  createProfile,
  createResume,
  deleteJobDescription,
  deleteGeneration,
  deleteProfile,
  deleteResume,
  GenerationSourceMissingError,
  getWorkspaceDraft,
  listGenerations,
  listJobDescriptions,
  listProfiles,
  listResumes,
  localStore,
  restoreGeneration,
  saveWorkspaceDraft,
  updateProfile,
  updateResume,
  updateJobDescription,
  type CreateProfileInput,
  type LibraryChange,
} from '@/lib/indexed-db';
import { trackEvent } from '@/lib/analytics';
import { RichSourceEditor } from '@/components/rich-source-editor';
import { richDocumentToPlainText } from '@/lib/rich-document';

type LibraryTab = 'profiles' | 'resumes' | 'jobs' | 'generations';
type ResumeFilter = 'all' | 'assigned' | 'unassigned';
type ProfileFormState = {
  name: string;
  skills: string;
  achievements: string;
  workHistory: string;
  education: string;
};
type ResumeFormState = {
  profileId: string;
  label: string;
  rawText: string;
  richText: string;
  source: 'paste' | 'upload';
};
type JobFormState = {
  label: string;
  jdText: string;
  richText: string;
};
type DeleteTarget =
  | { kind: 'profile'; record: Profile }
  | { kind: 'resume'; record: Resume }
  | { kind: 'job'; record: JobDescription }
  | { kind: 'generation'; record: Generation }
  | undefined;

function deleteTargetMatchesChange(
  target: Exclude<DeleteTarget, undefined>,
  change: LibraryChange,
) {
  if (change.operation !== 'deleted') return false;
  if (change.recordType === 'profile') {
    return (
      (target.kind === 'profile' && target.record.id === change.id) ||
      (target.kind === 'resume' && target.record.profileId === change.id) ||
      (target.kind === 'generation' && target.record.profileId === change.id)
    );
  }
  if (change.recordType === 'resume') {
    return target.kind === 'resume' && target.record.id === change.id;
  }
  if (change.recordType === 'jobDescription') {
    return (
      (target.kind === 'job' && target.record.id === change.id) ||
      (target.kind === 'generation' && target.record.jdId === change.id)
    );
  }
  return target.kind === 'generation' && target.record.id === change.id;
}

const GENERATION_UNDO_TIMEOUT_MS = 10_000;
const MAX_GENERATION_UNDO_ENTRIES = 5;
const LIBRARY_PAGE_SIZE = 50;
const RESUME_FILTER_STORAGE_KEY = 'draftline-library-resume-filter';
const RESUME_SEARCH_STORAGE_KEY = 'draftline-library-resume-search';
const JOB_SEARCH_STORAGE_KEY = 'draftline-library-job-search';
const RESUME_PAGE_STORAGE_KEY = 'draftline-library-resume-page';
const JOB_PAGE_STORAGE_KEY = 'draftline-library-job-page';
const LIBRARY_TAB_STORAGE_KEY = 'draftline-library-tab';
const LIBRARY_SESSION_FALLBACK_SUFFIX = ':session-fallback';

type GenerationUndoEntry = {
  generation: Generation;
  expiresAt: number;
};

type JobSelectionState = {
  job: JobDescription;
  status: 'saving' | 'ready' | 'error';
  error?: string;
};

type ResumeWorkspaceSyncState = {
  resumeId: string;
  profileId?: string;
  status: 'retrying' | 'error';
  error?: string;
};

type GenerationSelectionState = {
  generationId: string;
  status: 'saving' | 'ready';
};

const emptyProfile: ProfileFormState = {
  name: '',
  skills: '',
  achievements: '',
  workHistory: '',
  education: '',
};

const emptyResume: ResumeFormState = {
  profileId: '',
  label: '',
  rawText: '',
  richText: '',
  source: 'paste',
};

function dateLabel(value: string) {
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(new Date(value));
}

function readResumeFilter(): ResumeFilter {
  if (typeof window === 'undefined') return 'all';
  try {
    return parseResumeFilter(
      window.localStorage.getItem(RESUME_FILTER_STORAGE_KEY),
    );
  } catch {
    return 'all';
  }
}

function parseResumeFilter(value: string | null): ResumeFilter {
  return value === 'assigned' || value === 'unassigned' ? value : 'all';
}

function saveResumeFilter(filter: ResumeFilter) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(RESUME_FILTER_STORAGE_KEY, filter);
  } catch {
    // The selected filter still works for this visit when browser storage is unavailable.
  }
}

function parseLibraryTab(value: string | null): LibraryTab | undefined {
  return value === 'profiles' ||
    value === 'resumes' ||
    value === 'jobs' ||
    value === 'generations'
    ? value
    : undefined;
}

function readStoredLibraryTab(): LibraryTab | undefined {
  if (typeof window === 'undefined') return undefined;
  try {
    return parseLibraryTab(window.localStorage.getItem(LIBRARY_TAB_STORAGE_KEY));
  } catch {
    return undefined;
  }
}

function readLibraryTab(): LibraryTab {
  return readStoredLibraryTab() ?? 'profiles';
}

function saveLibraryTab(tab: LibraryTab) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LIBRARY_TAB_STORAGE_KEY, tab);
  } catch {
    // The selected section still works for this visit when browser storage is unavailable.
  }
}

function readLibrarySearch(storageKey: string) {
  if (typeof window === 'undefined') return '';

  const fallbackKey = `${storageKey}${LIBRARY_SESSION_FALLBACK_SUFFIX}`;
  let sessionFallback: string | null = null;
  try {
    sessionFallback = window.sessionStorage.getItem(fallbackKey);
  } catch {
    // Session storage may be unavailable alongside localStorage.
  }

  if (sessionFallback !== null) {
    try {
      if (sessionFallback) {
        window.localStorage.setItem(storageKey, sessionFallback);
      } else {
        window.localStorage.removeItem(storageKey);
      }
      window.sessionStorage.removeItem(fallbackKey);
    } catch {
      // Keep the session fallback until localStorage can accept it.
    }
    return sessionFallback;
  }

  try {
    return window.localStorage.getItem(storageKey) ?? '';
  } catch {
    return '';
  }
}

function saveLibrarySearch(storageKey: string, search: string) {
  if (typeof window === 'undefined') return;
  const fallbackKey = `${storageKey}${LIBRARY_SESSION_FALLBACK_SUFFIX}`;
  let savedToLocalStorage = false;
  try {
    if (search) {
      window.localStorage.setItem(storageKey, search);
    } else {
      window.localStorage.removeItem(storageKey);
    }
    savedToLocalStorage = true;
  } catch {
    // The search still works for this visit when browser storage is unavailable.
  }

  try {
    if (savedToLocalStorage) {
      window.sessionStorage.removeItem(fallbackKey);
    } else {
      // Keep an explicit empty value so a clear made during an outage wins
      // over an older localStorage value after recovery.
      window.sessionStorage.setItem(fallbackKey, search);
    }
  } catch {
    // Session storage may be unavailable alongside localStorage.
  }
}

function parseLibraryPage(value: string | null) {
  if (value === null || !/^(0|[1-9]\d*)$/.test(value)) return 0;
  const page = Number(value);
  return Number.isSafeInteger(page) ? page : 0;
}

function readLibraryPage(storageKey: string) {
  if (typeof window === 'undefined') return 0;

  const fallbackKey = `${storageKey}${LIBRARY_SESSION_FALLBACK_SUFFIX}`;
  let sessionFallback: string | null = null;
  try {
    sessionFallback = window.sessionStorage.getItem(fallbackKey);
  } catch {
    // Session storage may be unavailable alongside localStorage.
  }

  if (sessionFallback !== null) {
    const page = parseLibraryPage(sessionFallback);
    try {
      window.localStorage.setItem(storageKey, String(page));
      window.sessionStorage.removeItem(fallbackKey);
    } catch {
      // Keep the session fallback until localStorage can accept it.
    }
    return page;
  }

  try {
    return parseLibraryPage(window.localStorage.getItem(storageKey));
  } catch {
    return 0;
  }
}

function saveLibraryPage(storageKey: string, page: number) {
  if (typeof window === 'undefined') return;
  const fallbackKey = `${storageKey}${LIBRARY_SESSION_FALLBACK_SUFFIX}`;
  let savedToLocalStorage = false;
  try {
    window.localStorage.setItem(storageKey, String(page));
    savedToLocalStorage = true;
  } catch {
    // Pagination still works for this visit when browser storage is unavailable.
  }

  try {
    if (savedToLocalStorage) {
      window.sessionStorage.removeItem(fallbackKey);
    } else {
      window.sessionStorage.setItem(fallbackKey, String(page));
    }
  } catch {
    // Session storage may be unavailable alongside localStorage.
  }
}

function excerpt(value: string, length = 130) {
  const clean = value.replace(/\s+/g, ' ').trim();
  return clean.length > length ? `${clean.slice(0, length).trim()}…` : clean;
}

function normalizeSearchText(value: string) {
  return value.normalize('NFC').toLocaleLowerCase();
}

function searchableText(...values: Array<string | undefined>) {
  return normalizeSearchText(
    values
      .filter((value): value is string => Boolean(value))
      .join(' '),
  );
}

function profileToForm(profile?: Profile): ProfileFormState {
  if (!profile) return emptyProfile;
  return {
    name: profile.name,
    skills: profile.skills.join(', '),
    achievements: profile.achievements.join('\n'),
    workHistory: profile.workHistory
      .map((entry) =>
        [
          entry.company,
          entry.title,
          entry.startDate ?? '',
          entry.endDate ?? '',
          entry.bullets.join('; '),
        ].join(' | '),
      )
      .join('\n'),
    education: profile.education
      .map((entry) =>
        [entry.institution, entry.degree, entry.field ?? '', entry.startDate ?? '', entry.endDate ?? ''].join(
          ' | ',
        ),
      )
      .join('\n'),
  };
}

function formToProfile(input: ProfileFormState): CreateProfileInput {
  const workHistory = input.workHistory
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [company, title, startDate, endDate, bullets = ''] = line
        .split('|')
        .map((part) => part.trim());
      return {
        company,
        title,
        ...(startDate ? { startDate } : {}),
        ...(endDate ? { endDate } : {}),
        bullets: bullets
          .split(';')
          .map((bullet) => bullet.trim())
          .filter(Boolean),
      };
    })
    .filter((entry) => entry.company && entry.title);

  const education = input.education
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [institution, degree, field, startDate, endDate] = line
        .split('|')
        .map((part) => part.trim());
      return {
        institution,
        degree,
        ...(field ? { field } : {}),
        ...(startDate ? { startDate } : {}),
        ...(endDate ? { endDate } : {}),
      };
    })
    .filter((entry) => entry.institution && entry.degree);

  return {
    name: input.name.trim(),
    skills: input.skills
      .split(',')
      .map((skill) => skill.trim())
      .filter(Boolean),
    achievements: input.achievements
      .split('\n')
      .map((achievement) => achievement.trim())
      .filter(Boolean),
    workHistory,
    education,
  };
}

function Modal({
  title,
  description,
  onClose,
  children,
}: {
  title: string;
  description?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    returnFocusRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    dialogRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== 'Tab') return;

      const focusable = dialogRef.current?.querySelectorAll<HTMLElement>(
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

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      returnFocusRef.current?.focus();
    };
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-foreground/35 p-4 backdrop-blur-sm">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-testid="library-dialog"
        tabIndex={-1}
        className="max-h-[calc(100dvh-2rem)] min-w-0 w-full max-w-2xl overflow-y-auto rounded-2xl border border-border bg-card p-5 shadow-2xl outline-none focus-visible:ring-2 focus-visible:ring-primary sm:p-7"
      >
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 id={titleId} className="break-words font-serif text-2xl font-semibold tracking-[-0.02em]">
              {title}
            </h2>
            {description && <p className="mt-2 text-sm leading-6 text-muted-foreground">{description}</p>}
          </div>
          <button type="button" onClick={onClose} aria-label="Close dialog" className="rounded-lg p-2 text-muted-foreground hover:bg-secondary hover:text-foreground">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="mt-6">{children}</div>
      </div>
    </div>
  );
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <label className="grid gap-2 text-sm font-semibold">
      <span>{label}</span>
      {children}
      {hint && <span className="text-xs font-normal leading-5 text-muted-foreground">{hint}</span>}
    </label>
  );
}

function ProfileForm({
  profile,
  onClose,
  onSaved,
  conflict,
}: {
  profile?: Profile;
  onClose: () => void;
  onSaved: () => void;
  conflict?: string;
}) {
  const [form, setForm] = useState(() => profileToForm(profile));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const update = (key: keyof ProfileFormState, value: string) =>
    setForm((current) => ({ ...current, [key]: value }));

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!form.name.trim()) {
      setError('Add a name so this Persona is easy to find later.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const input = formToProfile(form);
      if (profile) await updateProfile(profile.id, input, { expectedRecord: profile });
      else await createProfile(input);
      onSaved();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The Persona could not be saved.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="grid gap-4" onSubmit={submit}>
      {conflict && <p role="alert" aria-atomic="true" className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm leading-5 text-amber-800 dark:text-amber-200">{conflict}</p>}
      <Field label="Persona name">
        <input data-testid="input-profile-name" autoFocus value={form.name} onChange={(event) => update('name', event.target.value)} placeholder="e.g. Product design Persona" className="library-input" />
      </Field>
      <Field label="Skills" hint="Separate skills with commas.">
        <input value={form.skills} onChange={(event) => update('skills', event.target.value)} placeholder="Research, Figma, facilitation" className="library-input" />
      </Field>
      <Field label="Achievements" hint="One achievement per line.">
        <textarea value={form.achievements} onChange={(event) => update('achievements', event.target.value)} placeholder="Reduced onboarding drop-off by 28%" className="library-textarea min-h-24" />
      </Field>
      <Field label="Work history" hint="One per line: Company | Title | Start | End | Bullet; another bullet">
        <textarea value={form.workHistory} onChange={(event) => update('workHistory', event.target.value)} placeholder="Acme | Product Designer | 2021 | Present | Led discovery; Shipped..." className="library-textarea min-h-28" />
      </Field>
      <Field label="Education" hint="One per line: Institution | Degree | Field | Start | End">
        <textarea value={form.education} onChange={(event) => update('education', event.target.value)} placeholder="State University | B.A. | Design | 2015 | 2019" className="library-textarea min-h-24" />
      </Field>
      {error && <p id="profile-form-error" role="alert" aria-atomic="true" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}
      <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
        <button type="button" onClick={onClose} className="library-button library-button-secondary">Cancel</button>
        <button type="submit" data-testid="button-save-profile" disabled={saving} className="library-button">{saving ? 'Saving…' : profile ? 'Save changes' : 'Create Persona'}</button>
      </div>
    </form>
  );
}

function ResumeForm({
  resume,
  profiles,
  onClose,
  onSaved,
  conflict,
}: {
  resume?: Resume;
  profiles: Profile[];
  onClose: () => void;
  onSaved: (resume: Resume) => void | Promise<void>;
  conflict?: string;
}) {
  const [form, setForm] = useState<ResumeFormState>(() =>
    resume
      ? {
          profileId: resume.profileId ?? '',
          label: resume.label ?? '',
          rawText: resume.rawText,
           richText: resume.richText ?? resume.rawText,
          source: resume.source,
        }
      : { ...emptyResume, profileId: profiles[0]?.id ?? '' },
  );
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!form.rawText.trim()) return setError('Add some resume text before saving.');
    setSaving(true);
    setError('');
    try {
      const association = form.profileId ? { profileId: form.profileId } : { profileId: null };
      const saved = resume
         ? await updateResume(resume.id, { ...association, label: form.label, rawText: form.rawText.trim(), richText: form.richText, source: form.source }, { expectedRecord: resume })
         : await createResume({ ...(form.profileId ? { profileId: form.profileId } : {}), label: form.label, rawText: form.rawText.trim(), richText: form.richText, source: form.source });
      await onSaved(saved);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The resume could not be saved.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="grid gap-4" onSubmit={submit}>
      {conflict && <p role="alert" aria-atomic="true" className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm leading-5 text-amber-800 dark:text-amber-200">{conflict}</p>}
      <Field label="Persona" hint="Optional. You can assign this resume later.">
        <select data-testid={resume ? `select-edit-resume-profile-${resume.id}` : 'select-new-resume-profile'} value={form.profileId} onChange={(event) => setForm((current) => ({ ...current, profileId: event.target.value }))} className="library-input">
          <option value="">No Persona (unassigned)</option>
          {profiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.name}</option>)}
        </select>
      </Field>
      <Field label="Label" hint="Optional browser-local text to help you find this source later.">
        <input
          data-testid={resume ? `input-edit-resume-label-${resume.id}` : 'input-new-resume-label'}
          value={form.label}
          onChange={(event) =>
            setForm((current) => ({ ...current, label: event.target.value }))
          }
          placeholder="e.g. Product design master resume"
          className="library-input"
        />
      </Field>
      <Field label="Resume source" hint="Formatting and supported links stay in this browser; visible text is used for parsing and provider requests.">
        <RichSourceEditor
          content={form.richText || form.rawText}
          label="Resume source"
          testId={resume ? `rich-editor-edit-resume-${resume.id}` : 'rich-editor-new-resume'}
          legacyImported={resume?.source === 'upload'}
          onChange={(richText) =>
            setForm((current) => ({
              ...current,
              richText,
              rawText: richDocumentToPlainText(richText),
            }))
          }
        />
        <textarea
          aria-hidden="true"
          tabIndex={-1}
          value={form.rawText}
          onChange={(event) =>
            setForm((current) => ({
              ...current,
              rawText: event.target.value,
              richText: event.target.value,
            }))
          }
          data-testid={
            resume
              ? `textarea-edit-resume-${resume.id}`
              : 'textarea-new-resume'
          }
          className="sr-only"
        />
      </Field>
      <Field label="Source">
        <select data-testid={resume ? `select-edit-resume-source-${resume.id}` : 'select-new-resume-source'} value={form.source} onChange={(event) => setForm((current) => ({ ...current, source: event.target.value as ResumeFormState['source'] }))} className="library-input">
          <option value="paste">Pasted text</option>
          <option value="upload">Imported file</option>
        </select>
      </Field>
      {error && <p id="resume-form-error" role="alert" aria-atomic="true" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}
      <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
        <button type="button" onClick={onClose} className="library-button library-button-secondary">Cancel</button>
        <button type="submit" data-testid={resume ? `button-save-resume-${resume.id}` : 'button-save-resume'} disabled={saving} className="library-button">{saving ? 'Saving…' : resume ? 'Save changes' : 'Save resume'}</button>
      </div>
    </form>
  );
}

function JobForm({
  job,
  onClose,
  onSaved,
  conflict,
}: {
  job: JobDescription;
  onClose: () => void;
  onSaved: (job: JobDescription) => void | Promise<void>;
  conflict?: string;
}) {
  const [form, setForm] = useState<JobFormState>(() => ({
    label: job.label ?? '',
    jdText: job.jdText,
    richText: job.richText ?? job.jdText,
  }));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!form.jdText.trim()) {
      setError('Add some job description text before saving.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const saved = await updateJobDescription(
        job.id,
        {
          label: form.label,
          jdText: form.jdText.trim(),
          richText: form.richText,
        },
        { expectedRecord: job },
      );
      await onSaved(saved);
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : 'The job description could not be saved.',
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="grid gap-4" onSubmit={submit}>
      {conflict && (
        <p
          role="alert"
          aria-atomic="true"
          className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm leading-5 text-amber-800 dark:text-amber-200"
        >
          {conflict}
        </p>
      )}
      <Field
        label="Label"
        hint="Optional browser-local text to help you find this saved role later."
      >
        <input
          data-testid={`input-edit-job-label-${job.id}`}
          value={form.label}
          onChange={(event) =>
            setForm((current) => ({ ...current, label: event.target.value }))
          }
          placeholder="e.g. Senior product designer role"
          className="library-input"
        />
      </Field>
      <Field
        label="Job description source"
        hint="This edit keeps the current parsed details paired with the saved record. Reparse it from the workspace when you want to replace those details."
      >
        <RichSourceEditor
          content={form.richText || form.jdText}
          label="Job description source"
          testId={`rich-editor-edit-job-${job.id}`}
          onChange={(richText) =>
            setForm((current) => ({
              ...current,
              richText,
              jdText: richDocumentToPlainText(richText),
            }))
          }
        />
        <textarea
          aria-hidden="true"
          tabIndex={-1}
          value={form.jdText}
          onChange={(event) =>
            setForm((current) => ({
              ...current,
              jdText: event.target.value,
              richText: event.target.value,
            }))
          }
          data-testid={`textarea-edit-job-${job.id}`}
          className="sr-only"
        />
      </Field>
      <div className="rounded-xl border border-border bg-secondary/50 p-4 text-sm leading-6 text-muted-foreground">
        <p className="font-semibold text-foreground">Current parsed details</p>
        <p className="mt-1">
          {job.parsedResult.industry} · {job.parsedResult.seniorityLevel}
        </p>
        <p className="mt-1">
          {job.parsedResult.requiredKeywords.length} required keywords and{' '}
          {job.parsedResult.preferredKeywords.length} preferred keywords
        </p>
      </div>
      {error && (
        <p
          id="job-form-error"
          role="alert"
          aria-atomic="true"
          className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          {error}
        </p>
      )}
      <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
        <button
          type="button"
          onClick={onClose}
          className="library-button library-button-secondary"
        >
          Cancel
        </button>
        <button
          type="submit"
          data-testid={`button-save-job-${job.id}`}
          disabled={saving}
          className="library-button"
        >
          {saving ? 'Saving…' : 'Save changes'}
        </button>
      </div>
    </form>
  );
}

function RecordActions({
  itemLabel,
  onUse,
  useTestId,
  onEdit,
  editTestId,
  onDelete,
  deleteTestId,
  useDisabled,
  useLabel,
}: {
  itemLabel: string;
  onUse: () => void;
  useTestId?: string;
  onEdit?: () => void;
  editTestId?: string;
  onDelete?: () => void;
  deleteTestId?: string;
  useDisabled?: boolean;
  useLabel?: string;
}) {
  return (
    <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
      <button type="button" data-testid={useTestId} onClick={onUse} disabled={useDisabled} aria-label={`${useLabel ?? 'Use'} ${itemLabel}`} className="library-button library-button-small library-button-secondary disabled:cursor-wait disabled:opacity-60"><RotateCcw className="h-3.5 w-3.5" aria-hidden="true" /> {useLabel ?? 'Use'}</button>
      {onEdit && <button type="button" data-testid={editTestId} onClick={onEdit} aria-label={`Edit ${itemLabel}`} className="library-icon-button"><Pencil className="h-3.5 w-3.5" aria-hidden="true" /></button>}
      {onDelete && <button type="button" data-testid={deleteTestId} onClick={onDelete} aria-label={`Delete ${itemLabel}`} className="library-icon-button library-icon-button-danger"><Trash2 className="h-3.5 w-3.5" aria-hidden="true" /></button>}
    </div>
  );
}

function LibraryRow({
  icon,
  title,
  meta,
  description,
  status,
  actions,
}: {
  icon: ReactNode;
  title: string;
  meta: string;
  description?: string;
  status?: ReactNode;
  actions: React.ReactNode;
}) {
  return (
    <article className="flex flex-col gap-4 rounded-xl border border-border/80 bg-background/50 p-4 sm:flex-row sm:items-start sm:justify-between">
      <div className="flex min-w-0 gap-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">{icon}</div>
        <div className="min-w-0">
          <h3 className="truncate text-sm font-bold">{title}</h3>
          <p className="mt-1 break-words text-[11px] text-muted-foreground">{meta}</p>
          {description && <p className="mt-2 max-w-2xl break-words text-sm leading-5 text-muted-foreground">{description}</p>}
          {status}
        </div>
      </div>
      {actions}
    </article>
  );
}

function LibraryPagination({
  tab,
  page,
  pageCount,
  totalCount,
  onPageChange,
}: {
  tab: 'resumes' | 'jobs';
  page: number;
  pageCount: number;
  totalCount: number;
  onPageChange: (page: number) => void;
}) {
  if (pageCount <= 1) return null;

  const firstVisible = page * LIBRARY_PAGE_SIZE + 1;
  const lastVisible = Math.min((page + 1) * LIBRARY_PAGE_SIZE, totalCount);
  const label = tab === 'resumes' ? 'resumes' : 'job descriptions';

  return (
    <nav
      aria-label={`${label} pages`}
      data-testid={`library-pagination-${tab}`}
      className="flex flex-col gap-3 border-t border-border/70 pt-4 sm:flex-row sm:items-center sm:justify-between"
    >
      <p
        data-testid={`status-${tab}-pagination`}
        className="text-xs text-muted-foreground"
      >
        Showing {firstVisible.toLocaleString()}–{lastVisible.toLocaleString()} of {totalCount.toLocaleString()} {label}
      </p>
      <div className="flex items-center gap-2">
        <button
          type="button"
          data-testid={`button-previous-${tab}-page`}
          onClick={() => onPageChange(page - 1)}
          disabled={page === 0}
          className="library-button library-button-small library-button-secondary disabled:cursor-not-allowed disabled:opacity-50"
        >
          Previous
        </button>
        <label className="flex items-center gap-2 text-xs font-semibold text-muted-foreground">
          <span>Page</span>
          <select
            data-testid={`select-${tab}-page`}
            aria-label={`Select ${label} page`}
            value={page}
            onChange={(event) => onPageChange(Number(event.target.value))}
            className="library-input h-9 min-w-16 px-2 py-1 text-xs"
          >
            {Array.from({ length: pageCount }, (_, pageIndex) => (
              <option key={pageIndex} value={pageIndex}>
                {pageIndex + 1}
              </option>
            ))}
          </select>
          <span>of {pageCount}</span>
          <span
            data-testid={`status-${tab}-page`}
            className="sr-only"
          >
            Page {page + 1} of {pageCount}
          </span>
        </label>
        <button
          type="button"
          data-testid={`button-next-${tab}-page`}
          onClick={() => onPageChange(page + 1)}
          disabled={page === pageCount - 1}
          className="library-button library-button-small library-button-secondary disabled:cursor-not-allowed disabled:opacity-50"
        >
          Next
        </button>
      </div>
    </nav>
  );
}

function ConfirmDelete({
  target,
  relatedResumes,
  relatedGenerations,
  onCancel,
  onConfirm,
}: {
  target: DeleteTarget;
  relatedResumes: number;
  relatedGenerations: number;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  if (!target) return null;
  const isProfile = target.kind === 'profile';
  const isJob = target.kind === 'job';
  const isGeneration = target.kind === 'generation';
  const relatedLabel = isProfile
    ? `${relatedResumes} resume${relatedResumes === 1 ? '' : 's'} and ${relatedGenerations} generated result${relatedGenerations === 1 ? '' : 's'}`
    : `${relatedGenerations} generated result${relatedGenerations === 1 ? '' : 's'}`;
  const itemLabel = isProfile
    ? target.record.name
    : isJob
      ? excerpt(target.record.jdText, 52)
      : isGeneration
        ? target.record.type === 'coverLetter'
          ? 'this cover letter'
          : 'this tailored resume'
        : 'this saved resume';
  return (
    <Modal title={`Delete ${isProfile ? 'Persona' : isJob ? 'job description' : isGeneration ? 'generated result' : 'resume'}?`} onClose={onCancel}>
      <div className="grid gap-4">
        <p className="text-sm leading-6 text-muted-foreground">
          You are about to permanently remove <strong className="text-foreground">{itemLabel}</strong> from this browser.
        </p>
        {isGeneration ? (
          <div className="rounded-xl border border-border bg-secondary/50 p-4 text-sm leading-6 text-muted-foreground">
            This removes only this generated result. Your Persona, saved resume, job description, and active workspace content stay available and unchanged.
          </div>
        ) : isProfile || isJob ? (
          <div className="rounded-xl border border-destructive/20 bg-destructive/5 p-4 text-sm leading-6 text-destructive">
            This also removes {relatedLabel}. {isProfile ? 'Other job descriptions stay available.' : 'Your Persona, saved resume, other job descriptions, and unrelated generated results stay available.'}
          </div>
        ) : (
          <div className="rounded-xl border border-border bg-secondary/50 p-4 text-sm leading-6 text-muted-foreground">
            This removes only the saved resume. Your Persona, job descriptions, and generated results stay available.
          </div>
        )}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" data-testid="button-cancel-delete" onClick={onCancel} className="library-button library-button-secondary">Keep it</button>
          <button type="button" data-testid="button-confirm-delete" onClick={onConfirm} className="library-button library-button-danger">Delete permanently</button>
        </div>
      </div>
    </Modal>
  );
}

export function LibraryPage() {
  const [tab, setTab] = useState<LibraryTab>(readLibraryTab);
  const [resumeFilter, setResumeFilter] = useState<ResumeFilter>(readResumeFilter);
  const [resumeSearch, setResumeSearch] = useState(() =>
    readLibrarySearch(RESUME_SEARCH_STORAGE_KEY),
  );
  const [jobSearch, setJobSearch] = useState(() =>
    readLibrarySearch(JOB_SEARCH_STORAGE_KEY),
  );
  const [resumePage, setResumePage] = useState(() =>
    readLibraryPage(RESUME_PAGE_STORAGE_KEY),
  );
  const [jobPage, setJobPage] = useState(() =>
    readLibraryPage(JOB_PAGE_STORAGE_KEY),
  );
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [resumes, setResumes] = useState<Resume[]>([]);
  const [jobs, setJobs] = useState<JobDescription[]>([]);
  const [generations, setGenerations] = useState<Generation[]>([]);
  const [activeDraft, setActiveDraft] = useState<{ profileId?: string; resumeId?: string; jdId?: string }>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [libraryConflict, setLibraryConflict] = useState('');
  const [profileForm, setProfileForm] = useState<Profile | null | undefined>(undefined);
  const [resumeForm, setResumeForm] = useState<Resume | null | undefined>(undefined);
  const [jobForm, setJobForm] = useState<JobDescription | undefined>(undefined);
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget>();
  const [undoGenerations, setUndoGenerations] = useState<GenerationUndoEntry[]>([]);
  const [undoingGenerationId, setUndoingGenerationId] = useState<string>();
  const [jobSelection, setJobSelection] = useState<JobSelectionState>();
  const [resumeWorkspaceSync, setResumeWorkspaceSync] =
    useState<ResumeWorkspaceSyncState>();
  const [generationSelection, setGenerationSelection] =
    useState<GenerationSelectionState>();
  const undoTimeoutsRef = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  const profileById = useMemo(() => ({
    get: (profileId: string | undefined) =>
      profiles.find((profile) => profile.id === profileId) ??
      ({ name: 'No Persona' } as Profile),
  }), [profiles]);
  const jobById = useMemo(() => new Map(jobs.map((job) => [job.id, job])), [jobs]);
  const deferredResumeSearch = useDeferredValue(resumeSearch);
  const deferredJobSearch = useDeferredValue(jobSearch);
  const normalizedResumeSearch = normalizeSearchText(deferredResumeSearch.trim());
  const normalizedJobSearch = normalizeSearchText(deferredJobSearch.trim());
  const currentNormalizedResumeSearch = normalizeSearchText(resumeSearch.trim());
  const currentNormalizedJobSearch = normalizeSearchText(jobSearch.trim());
  const resumeSearchPending =
    normalizedResumeSearch !== currentNormalizedResumeSearch;
  const jobSearchPending = normalizedJobSearch !== currentNormalizedJobSearch;
  const filteredResumes = useMemo(
    () =>
      resumes.filter((resume) => {
        const matchesPersona =
          resumeFilter === 'all' ||
          (resumeFilter === 'assigned'
            ? Boolean(resume.profileId)
            : !resume.profileId);
        const matchesSearch =
          !normalizedResumeSearch ||
          searchableText(resume.label, resume.rawText).includes(
            normalizedResumeSearch,
          );
        return matchesPersona && matchesSearch;
      }),
    [normalizedResumeSearch, resumes, resumeFilter],
  );
  const filteredJobs = useMemo(
    () =>
      jobs.filter(
        (job) =>
          !normalizedJobSearch ||
          searchableText(job.label, job.jdText).includes(normalizedJobSearch),
      ),
    [jobs, normalizedJobSearch],
  );
  const resumePageCount = Math.ceil(filteredResumes.length / LIBRARY_PAGE_SIZE);
  const jobPageCount = Math.ceil(filteredJobs.length / LIBRARY_PAGE_SIZE);
  const visibleResumePage = Math.min(
    resumePage,
    Math.max(0, resumePageCount - 1),
  );
  const visibleJobPage = Math.min(jobPage, Math.max(0, jobPageCount - 1));
  const visibleResumes = useMemo(
    () =>
      filteredResumes.slice(
        visibleResumePage * LIBRARY_PAGE_SIZE,
        (visibleResumePage + 1) * LIBRARY_PAGE_SIZE,
      ),
    [filteredResumes, visibleResumePage],
  );
  const visibleJobs = useMemo(
    () =>
      filteredJobs.slice(
        visibleJobPage * LIBRARY_PAGE_SIZE,
        (visibleJobPage + 1) * LIBRARY_PAGE_SIZE,
      ),
    [filteredJobs, visibleJobPage],
  );

  useEffect(() => {
    if (loading || resumePage === visibleResumePage) return;
    setResumePage(visibleResumePage);
    saveLibraryPage(RESUME_PAGE_STORAGE_KEY, visibleResumePage);
  }, [loading, resumePage, visibleResumePage]);

  useEffect(() => {
    if (loading || jobPage === visibleJobPage) return;
    setJobPage(visibleJobPage);
    saveLibraryPage(JOB_PAGE_STORAGE_KEY, visibleJobPage);
  }, [jobPage, loading, visibleJobPage]);

  useEffect(() => () => {
    for (const timeout of undoTimeoutsRef.current.values()) clearTimeout(timeout);
    undoTimeoutsRef.current.clear();
  }, []);

  const expireGenerationUndo = (generationId: string) => {
    const timeout = undoTimeoutsRef.current.get(generationId);
    if (timeout) clearTimeout(timeout);
    undoTimeoutsRef.current.delete(generationId);
    setUndoGenerations((entries) =>
      entries.filter((entry) => entry.generation.id !== generationId),
    );
    setUndoingGenerationId((currentId) =>
      currentId === generationId ? undefined : currentId,
    );
  };

  const offerGenerationUndo = (generation: Generation) => {
    expireGenerationUndo(generation.id);
    const expiresAt = Date.now() + GENERATION_UNDO_TIMEOUT_MS;
    setUndoGenerations((entries) => [
      { generation, expiresAt },
      ...entries.filter((entry) => entry.generation.id !== generation.id),
    ].slice(0, MAX_GENERATION_UNDO_ENTRIES));
    const timeout = setTimeout(() => {
      undoTimeoutsRef.current.delete(generation.id);
      setUndoGenerations((entries) =>
        entries.filter(
          (entry) =>
            entry.generation.id !== generation.id || entry.expiresAt > Date.now(),
        ),
      );
    }, GENERATION_UNDO_TIMEOUT_MS);
    undoTimeoutsRef.current.set(generation.id, timeout);
  };

  const refresh = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [nextProfiles, nextResumes, nextJobs, nextGenerations, draft] = await Promise.all([
        listProfiles(),
        listResumes(),
        listJobDescriptions(),
        listGenerations(),
        getWorkspaceDraft(),
      ]);
      setProfiles(nextProfiles);
      setResumes(nextResumes);
      setJobs(nextJobs);
      setGenerations(nextGenerations);
      setActiveDraft(draft ?? {});
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Saved items could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const restoredTab = readStoredLibraryTab();
    if (restoredTab) {
      trackEvent('library_section_restored', { section: restoredTab });
    }
  }, []);

  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (event.key === LIBRARY_TAB_STORAGE_KEY) {
        setTab(parseLibraryTab(event.newValue) ?? 'profiles');
        return;
      }
      if (event.key === RESUME_FILTER_STORAGE_KEY) {
        setResumeFilter(parseResumeFilter(event.newValue));
        setResumePage(0);
        saveLibraryPage(RESUME_PAGE_STORAGE_KEY, 0);
        return;
      }
      if (event.key === RESUME_SEARCH_STORAGE_KEY) {
        let nextSearch = event.newValue ?? '';
        try {
          nextSearch = window.localStorage.getItem(event.key) ?? '';
        } catch {
          // Use the event value when the latest localStorage value is unavailable.
        }
        setResumeSearch(nextSearch);
        setResumePage(0);
        saveLibraryPage(RESUME_PAGE_STORAGE_KEY, 0);
        return;
      }
      if (event.key === JOB_SEARCH_STORAGE_KEY) {
        let nextSearch = event.newValue ?? '';
        try {
          nextSearch = window.localStorage.getItem(event.key) ?? '';
        } catch {
          // Use the event value when the latest localStorage value is unavailable.
        }
        setJobSearch(nextSearch);
        setJobPage(0);
        saveLibraryPage(JOB_PAGE_STORAGE_KEY, 0);
      }
    };

    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  useEffect(() => {
    return localStore.subscribeToLibrary((change) => {
      const profileIsOpen =
        change.recordType === 'profile' && profileForm?.id === change.id;
      const resumeIsOpen =
        change.recordType === 'resume' && resumeForm?.id === change.id;
      const jobIsOpen =
        change.recordType === 'jobDescription' && jobForm?.id === change.id;
      if (profileIsOpen || resumeIsOpen || jobIsOpen) {
        setLibraryConflict(
          change.operation === 'deleted'
            ? 'This saved item was deleted in another tab. Your unsaved edits are still here, but they cannot replace that deletion.'
            : 'This saved item changed in another tab. Your unsaved edits are still here; close and reopen it to review the latest version before saving.',
        );
      }
      if (change.operation === 'deleted') {
        if (
          deleteTarget &&
          deleteTargetMatchesChange(deleteTarget, change)
        ) {
          setDeleteTarget(undefined);
        }
        if (change.recordType === 'generation') {
          expireGenerationUndo(change.id);
        }
        if (change.recordType === 'profile') {
          setProfiles((current) =>
            current.filter((profile) => profile.id !== change.id),
          );
        } else if (change.recordType === 'resume') {
          setResumes((current) =>
            current.filter((resume) => resume.id !== change.id),
          );
        } else if (change.recordType === 'jobDescription') {
          setJobs((current) =>
            current.filter((job) => job.id !== change.id),
          );
        } else {
          setGenerations((current) =>
            current.filter((generation) => generation.id !== change.id),
          );
        }
        return;
      }
      if (
        change.operation === 'updated' &&
        change.recordType === 'generation' &&
        change.record &&
        'content' in change.record &&
        'type' in change.record
      ) {
        const updatedGeneration = change.record as Generation;
        setGenerations((current) => {
          const existingIndex = current.findIndex(
            (generation) => generation.id === updatedGeneration.id,
          );
          if (existingIndex === -1) return current;
          const next = [...current];
          next[existingIndex] = updatedGeneration;
          return next;
        });
        return;
      }
      if (
        change.operation === 'updated' &&
        change.recordType === 'jobDescription' &&
        change.record &&
        'jdText' in change.record &&
        'parsedResult' in change.record
      ) {
        const updatedJob = change.record as JobDescription;
        setJobs((current) =>
          current.map((job) => (job.id === updatedJob.id ? updatedJob : job)),
        );
        return;
      }
      void refresh();
    });
  }, [deleteTarget, jobForm?.id, profileForm?.id, refresh, resumeForm?.id]);

  useEffect(() => {
    setJobSelection((current) => {
      if (current?.status === 'saving' || current?.status === 'error') {
        return current;
      }
      const selectedJob = activeDraft.jdId ? jobById.get(activeDraft.jdId) : undefined;
      return selectedJob ? { job: selectedJob, status: 'ready' } : undefined;
    });
  }, [activeDraft.jdId, jobById]);

  const openProfileForm = (profile: Profile | null) => {
    setLibraryConflict('');
    setProfileForm(profile);
  };

  const openResumeForm = (resume: Resume | null) => {
    setLibraryConflict('');
    setResumeForm(resume);
  };

  const handleResumeFilterChange = (filter: ResumeFilter) => {
    setResumeFilter(filter);
    setResumePage(0);
    saveLibraryPage(RESUME_PAGE_STORAGE_KEY, 0);
    saveResumeFilter(filter);
  };

  const handleResumeSearchChange = (search: string) => {
    setResumeSearch(search);
    setResumePage(0);
    saveLibraryPage(RESUME_PAGE_STORAGE_KEY, 0);
    saveLibrarySearch(RESUME_SEARCH_STORAGE_KEY, search);
  };

  const handleJobSearchChange = (search: string) => {
    setJobSearch(search);
    setJobPage(0);
    saveLibraryPage(JOB_PAGE_STORAGE_KEY, 0);
    saveLibrarySearch(JOB_SEARCH_STORAGE_KEY, search);
  };

  const handleResumePageChange = (page: number) => {
    const nextPage = Number.isSafeInteger(page) && page >= 0 ? page : 0;
    setResumePage(nextPage);
    saveLibraryPage(RESUME_PAGE_STORAGE_KEY, nextPage);
  };

  const handleJobPageChange = (page: number) => {
    const nextPage = Number.isSafeInteger(page) && page >= 0 ? page : 0;
    setJobPage(nextPage);
    saveLibraryPage(JOB_PAGE_STORAGE_KEY, nextPage);
  };

  const openJobForm = (job: JobDescription) => {
    setLibraryConflict('');
    setJobForm(job);
  };

  const syncSavedResumeToWorkspace = async (
    resumeId: string,
    profileId?: string,
  ) => {
    const draft = await getWorkspaceDraft();
    if (draft?.resumeId !== resumeId) return false;
    const savedResume = await localStore.getResume(resumeId);
    if (!savedResume) return false;
    const savedDraft = await saveWorkspaceDraft({
      profileId: profileId ?? null,
      resumeText: savedResume.rawText,
      resumeRichText: savedResume.richText ?? savedResume.rawText,
    });
    setActiveDraft(savedDraft);
    return true;
  };

  const handleSavedJob = async (saved: JobDescription) => {
    const draft = await getWorkspaceDraft();
    if (draft?.jdId === saved.id) {
      const savedDraft = await saveWorkspaceDraft({
        jdId: saved.id,
        jobDescriptionText: saved.jdText,
        jobDescriptionRichText: saved.richText ?? saved.jdText,
      });
      setActiveDraft(savedDraft);
    }
    setLibraryConflict('');
    setJobForm(undefined);
    await refresh();
  };

  const handleSavedResume = async (saved: Resume) => {
    try {
      const draft = await getWorkspaceDraft();
      if (draft?.resumeId === saved.id) {
        await syncSavedResumeToWorkspace(saved.id, saved.profileId);
        setResumeWorkspaceSync(undefined);
      } else {
        setResumeWorkspaceSync(undefined);
      }
    } catch (caught) {
      setResumeWorkspaceSync({
        resumeId: saved.id,
        profileId: saved.profileId,
        status: 'error',
        error:
          caught instanceof Error
            ? caught.message
            : 'The workspace Persona could not be updated. Try again.',
      });
    }
    setLibraryConflict('');
    setResumeForm(undefined);
    await refresh();
  };

  const retryResumeWorkspaceSync = async () => {
    if (!resumeWorkspaceSync || resumeWorkspaceSync.status === 'retrying') {
      return;
    }
    const pendingSync = resumeWorkspaceSync;
    setResumeWorkspaceSync({ ...pendingSync, status: 'retrying' });
    try {
      const synced = await syncSavedResumeToWorkspace(
        pendingSync.resumeId,
        pendingSync.profileId,
      );
      if (!synced) {
        setResumeWorkspaceSync(undefined);
        return;
      }
      setResumeWorkspaceSync(undefined);
      await refresh();
    } catch (caught) {
      setResumeWorkspaceSync({
        ...pendingSync,
        status: 'error',
        error:
          caught instanceof Error
            ? caught.message
            : 'The workspace Persona could not be updated. Try again.',
      });
    }
  };

  const useProfile = async (profile: Profile) => {
    const resume = resumes.find((item) => item.profileId === profile.id);
    await saveWorkspaceDraft({
      profileId: profile.id,
      ...(resume
        ? {
            resumeId: resume.id,
            resumeText: resume.rawText,
            resumeRichText: resume.richText ?? resume.rawText,
          }
        : { resumeId: null, resumeText: '', resumeRichText: null }),
    });
    await refresh();
  };

  const useResume = async (resume: Resume) => {
    await saveWorkspaceDraft({
      profileId: resume.profileId,
      resumeId: resume.id,
      resumeText: resume.rawText,
      resumeRichText: resume.richText ?? resume.rawText,
    });
    await refresh();
  };

  const useJob = async (job: JobDescription) => {
    setError('');
    setJobSelection({ job, status: 'saving' });
    let savedDraft;
    try {
      savedDraft = await saveWorkspaceDraft({
        jdId: job.id,
        jobDescriptionText: job.jdText,
      });
      if (
        savedDraft.jdId !== job.id ||
        savedDraft.jobDescriptionText !== job.jdText
      ) {
        throw new Error('The job selection could not be confirmed. Try again.');
      }
    } catch (caught) {
      setJobSelection({
        job,
        status: 'error',
        error:
          caught instanceof Error
            ? caught.message
            : 'The job selection could not be saved. Try again.',
      });
      return;
    }
    // The draft write is the selection commit. A later library refresh is
    // best-effort and must not turn that committed handoff back into an error.
    setActiveDraft(savedDraft);
    setJobSelection({ job, status: 'ready' });
    await refresh();
  };

  const useGeneration = async (generation: Generation) => {
    setGenerationSelection({ generationId: generation.id, status: 'saving' });
    try {
      const [profile, job] = await Promise.all([
        generation.profileId
          ? localStore.getProfile(generation.profileId)
          : undefined,
        localStore.getJobDescription(generation.jdId),
      ]);
      if (!job) {
        throw new Error(
          'This generated result is missing its job description and cannot be restored.',
        );
      }
      await saveWorkspaceDraft({
        ...(profile ? { profileId: profile.id } : { profileId: null }),
        resumeId: null,
        jdId: job.id,
        resumeText: generation.content,
        jobDescriptionText: job.jdText,
        jobDescriptionRichText: job.richText ?? job.jdText,
      });
      setGenerationSelection({ generationId: generation.id, status: 'ready' });
      await refresh();
    } catch (caught) {
      setGenerationSelection(undefined);
      setError(caught instanceof Error ? caught.message : 'The generated result could not be restored.');
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    const { kind, record } = deleteTarget;
    try {
      const draft = await getWorkspaceDraft();
      if (kind === 'profile') {
        await deleteProfile(record.id, { expectedRecord: record });
        if (draft?.profileId === record.id) {
          await saveWorkspaceDraft({
            profileId: null,
            resumeId: null,
            resumeText: '',
            resumeRichText: null,
          });
        }
      } else if (kind === 'resume') {
        await deleteResume(record.id, { expectedRecord: record });
        if (draft?.resumeId === record.id) {
          await saveWorkspaceDraft({
            resumeId: null,
            resumeText: '',
            resumeRichText: null,
          });
        }
      } else if (kind === 'job') {
        await deleteJobDescription(record.id, { expectedRecord: record });
        if (draft?.jdId === record.id) {
          await saveWorkspaceDraft({
            jdId: null,
            jobDescriptionText: '',
            jobDescriptionRichText: null,
          });
        }
      } else if (kind === 'generation') {
        await deleteGeneration(record.id, { expectedRecord: record });
        offerGenerationUndo(record);
      }
      setDeleteTarget(undefined);
      await refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The item could not be deleted.');
    }
  };

  const undoDeletedGeneration = async (generationId: string) => {
    if (undoingGenerationId) return;
    const entry = undoGenerations.find(
      (candidate) => candidate.generation.id === generationId,
    );
    if (!entry || entry.expiresAt <= Date.now()) {
      expireGenerationUndo(generationId);
      return;
    }
    setUndoingGenerationId(generationId);
    try {
      await restoreGeneration(entry.generation);
      expireGenerationUndo(generationId);
      await refresh();
    } catch (caught) {
      setUndoingGenerationId(undefined);
      if (caught instanceof GenerationSourceMissingError) {
        expireGenerationUndo(generationId);
      }
      setError(caught instanceof Error ? caught.message : 'The generated result could not be restored.');
    }
  };

  const relatedResumes = deleteTarget?.kind === 'profile'
    ? resumes.filter((resume) => resume.profileId === deleteTarget.record.id).length
    : 0;
  const relatedGenerations = deleteTarget?.kind === 'profile'
    ? generations.filter((generation) => generation.profileId === deleteTarget.record.id).length
    : deleteTarget?.kind === 'job'
      ? generations.filter((generation) => generation.jdId === deleteTarget.record.id).length
      : 0;

  const tabItems: Array<{ id: LibraryTab; label: string; count: number }> = [
    { id: 'profiles', label: 'Personas', count: profiles.length },
    { id: 'resumes', label: 'Resumes', count: resumes.length },
    { id: 'jobs', label: 'Job descriptions', count: jobs.length },
    { id: 'generations', label: 'Generated results', count: generations.length },
  ];
  const resumeFilterCounts = {
    all: resumes.length,
    assigned: resumes.filter((resume) => Boolean(resume.profileId)).length,
    unassigned: resumes.filter((resume) => !resume.profileId).length,
  };
  const jobSelectionSaving = jobSelection?.status === 'saving';
  const activeSourceSearch = tab === 'resumes' ? resumeSearch : jobSearch;
  const normalizedActiveSourceSearch = normalizeSearchText(activeSourceSearch.trim());
  const hasSourceSearch = normalizedActiveSourceSearch.length > 0;
  const visibleRecordCount =
    tab === 'resumes'
      ? filteredResumes.length
      : tab === 'jobs'
        ? filteredJobs.length
        : tab === 'profiles'
          ? profiles.length
          : generations.length;
  const sourceSearchPending =
    tab === 'resumes'
      ? resumeSearchPending
      : tab === 'jobs'
        ? jobSearchPending
        : false;
  const sourceSearchLabel = 'Search by label or source text';
  const sourceSearchPlaceholder =
    tab === 'resumes'
      ? 'Search labels or resume text…'
      : 'Search labels or job description text…';

  return (
    <>
      <main className="mx-auto max-w-[1440px] px-5 pb-20 pt-8 sm:px-8 lg:px-12">
        <header className="enter-up flex flex-col gap-6 border-b border-border/80 pb-8 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <div className="mb-4 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
              <span className="h-2 w-2 rounded-full bg-accent" /> Workspace / Library
            </div>
            <h1 className="max-w-2xl font-serif text-4xl font-semibold leading-[1.08] tracking-[-0.03em] sm:text-5xl">Keep the useful parts close.</h1>
            <p className="mt-4 max-w-xl text-sm leading-6 text-muted-foreground sm:text-base">Personas, source material, parsed roles, and previous drafts stay in this browser so you can return to them when the next application takes shape.</p>
          </div>
        </header>

        <section className="enter-up-delay mt-8 rounded-2xl border border-border bg-card/75 p-4 shadow-[var(--shadow-soft)] sm:p-6">
          <div className="flex flex-col gap-4 border-b border-border/70 pb-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="label-caps">Saved locally</p>
              <p className="mt-1 text-sm text-muted-foreground">{loading ? 'Restoring your library…' : `${profiles.length + resumes.length + jobs.length + generations.length} saved items`}</p>
            </div>
             <Link href="/" data-testid="link-back-workspace" aria-disabled={jobSelectionSaving} tabIndex={jobSelectionSaving ? -1 : undefined} onClick={(event) => { if (jobSelectionSaving) event.preventDefault(); }} className={`inline-flex items-center gap-2 text-sm font-bold text-primary hover:gap-3 ${jobSelectionSaving ? 'cursor-wait opacity-60' : ''}`}><ArrowLeft className="h-4 w-4" /> Back to workspace</Link>
          </div>
          <div role="tablist" aria-label="Saved library sections" className="mt-4 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
            {tabItems.map((item) => (
               <button key={item.id} id={`library-tab-${item.id}`} data-testid={`library-tab-${item.id}`} type="button" role="tab" aria-selected={tab === item.id} aria-controls={`library-panel-${item.id}`} onClick={() => { if (tab !== item.id) trackEvent('library_section_selected', { section: item.id }); setTab(item.id); saveLibraryTab(item.id); }} className={`rounded-lg px-3 py-2 text-left text-xs font-bold transition sm:text-sm ${tab === item.id ? 'bg-primary text-primary-foreground' : 'bg-secondary/65 text-muted-foreground hover:bg-secondary hover:text-foreground'}`}>
                {item.label} <span className={tab === item.id ? 'text-primary-foreground/70' : 'text-muted-foreground/70'}>({item.count})</span>
              </button>
            ))}
          </div>
        </section>

        {error && <div data-testid="library-error" role="alert" className="mt-5 rounded-xl border border-destructive/20 bg-destructive/5 px-4 py-3 text-sm text-destructive">{error}</div>}
        {resumeWorkspaceSync && (
          <div
            data-testid="resume-workspace-sync-status"
            role={resumeWorkspaceSync.status === 'error' ? 'alert' : 'status'}
            aria-live="polite"
            className="mt-5 flex flex-col gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-foreground sm:flex-row sm:items-center sm:justify-between"
          >
            <div>
              <p className="font-semibold">Resume saved.</p>
              <p className="mt-1 leading-5 text-muted-foreground">
                {resumeWorkspaceSync.status === 'retrying'
                  ? 'Updating the workspace Persona…'
                  : `The workspace Persona could not be updated${resumeWorkspaceSync.error ? `: ${resumeWorkspaceSync.error}` : '.'} Your resume edit is safe; retry the workspace sync without saving the resume again.`}
              </p>
            </div>
            <button
              type="button"
              data-testid="button-retry-resume-workspace-sync"
              onClick={() => void retryResumeWorkspaceSync()}
              disabled={resumeWorkspaceSync.status === 'retrying'}
              className="library-button library-button-small shrink-0 self-start sm:self-auto"
            >
              {resumeWorkspaceSync.status === 'retrying'
                ? 'Retrying…'
                : 'Retry workspace sync'}
            </button>
          </div>
        )}
        {generationSelection?.status === 'ready' && <p data-testid="generation-selection-status" role="status" aria-live="polite" className="mt-5 rounded-xl border border-primary/20 bg-primary/5 px-4 py-3 text-sm text-foreground">Generated result restored in the workspace.</p>}
        {undoGenerations.length > 0 && (
          <div role="status" aria-live="polite" className="mt-5 grid gap-3 rounded-xl border border-primary/20 bg-primary/5 px-4 py-3 text-sm text-foreground">
            <p>Generated results deleted recently. You can undo each deletion for a few seconds.</p>
            <div className="grid gap-2">
              {undoGenerations.map(({ generation }) => {
                const isUndoing = undoingGenerationId === generation.id;
                return (
                  <div key={generation.id} className="flex flex-col gap-2 rounded-lg border border-primary/15 bg-background/50 px-3 py-2 sm:flex-row sm:items-center sm:justify-between">
                    <span>{generation.type === 'coverLetter' ? 'Cover letter' : 'Tailored resume'} · {dateLabel(generation.createdAt)}</span>
                    <button type="button" data-testid={undoGenerations.length === 1 ? 'button-undo-generation-delete' : `button-undo-generation-delete-${generation.id}`} onClick={() => void undoDeletedGeneration(generation.id)} disabled={Boolean(undoingGenerationId)} className="library-button library-button-small self-start sm:self-auto">
                      {isUndoing ? 'Restoring…' : 'Undo deletion'}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <section id={`library-panel-${tab}`} role="tabpanel" aria-labelledby={`library-tab-${tab}`} tabIndex={0} className="enter-up-delay-2 mt-5 rounded-2xl border border-border bg-card/75 p-4 shadow-[var(--shadow-soft)] outline-none focus-visible:ring-2 focus-visible:ring-primary sm:p-6">
          <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="label-caps">Your archive</p>
              <h2 className="mt-1 font-serif text-2xl font-semibold tracking-[-0.02em]">{tabItems.find((item) => item.id === tab)?.label}</h2>
            </div>
            {tab === 'resumes' ? (
              <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                <div className="grid gap-1.5">
                  <label htmlFor="resume-filter" className="text-[11px] font-bold uppercase tracking-[0.12em] text-muted-foreground">Show resumes</label>
                  <select
                    id="resume-filter"
                    data-testid="select-resume-filter"
                    value={resumeFilter}
                    onChange={(event) => handleResumeFilterChange(event.target.value as ResumeFilter)}
                    className="library-input min-w-44"
                  >
                    <option value="all">All resumes ({resumeFilterCounts.all})</option>
                    <option value="assigned">Assigned ({resumeFilterCounts.assigned})</option>
                    <option value="unassigned">Unassigned ({resumeFilterCounts.unassigned})</option>
                  </select>
                </div>
                <button type="button" data-testid="button-new-resume" onClick={() => openResumeForm(null)} className="library-button self-start"><Plus className="h-4 w-4" aria-hidden="true" /> New resume</button>
              </div>
            ) : tab === 'profiles' ? (
              <button type="button" data-testid="button-new-profile" onClick={() => openProfileForm(null)} className="library-button self-start"><Plus className="h-4 w-4" aria-hidden="true" /> New Persona</button>
            ) : null}
          </div>
          {(tab === 'resumes' || tab === 'jobs') && (
            <div className="mb-5">
              <label
                htmlFor="library-source-search"
                className="mb-2 block text-xs font-bold uppercase tracking-[0.12em] text-muted-foreground"
              >
                {sourceSearchLabel}
              </label>
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  id="library-source-search"
                  data-testid={`input-${tab}-search`}
                  type="search"
                  value={activeSourceSearch}
                  onChange={(event) => {
                    if (tab === 'resumes') {
                        handleResumeSearchChange(event.target.value);
                    } else {
                        handleJobSearchChange(event.target.value);
                    }
                  }}
                  placeholder={sourceSearchPlaceholder}
                  className="library-input min-w-0 flex-1"
                />
                {hasSourceSearch && (
                  <button
                    type="button"
                    data-testid={`button-clear-${tab}-search`}
                    onClick={() => {
                      if (tab === 'resumes') {
                        handleResumeSearchChange('');
                      } else {
                        handleJobSearchChange('');
                      }
                    }}
                    className="library-button library-button-secondary shrink-0"
                  >
                    <X className="h-4 w-4" aria-hidden="true" /> Clear search
                  </button>
                )}
              </div>
              <p className="mt-2 text-xs leading-5 text-muted-foreground">
                Matches saved labels and source text. Unlabeled items remain
                listed when the search is empty.
              </p>
            </div>
          )}
          {loading ? <p role="status" aria-live="polite" className="py-10 text-center text-sm text-muted-foreground">Loading your saved items…</p> : sourceSearchPending ? (
            <p data-testid={`status-${tab}-search`} role="status" aria-live="polite" className="py-10 text-center text-sm text-muted-foreground">Updating search results…</p>
          ) : (
            <div className="grid gap-3">
              {tab === 'profiles' && profiles.map((profile) => {
                const resumeCount = resumes.filter((resume) => resume.profileId === profile.id).length;
                const generationCount = generations.filter((generation) => generation.profileId === profile.id).length;
                  return <LibraryRow key={profile.id} icon={<UserRound className="h-4 w-4" />} title={profile.name} meta={`Updated ${dateLabel(profile.updatedAt)} · ${profile.skills.length} skills · ${resumeCount} resume${resumeCount === 1 ? '' : 's'} · ${generationCount} result${generationCount === 1 ? '' : 's'}`} description={profile.achievements[0] ? excerpt(profile.achievements[0]) : 'Structured Persona ready to reuse across applications.'} actions={<RecordActions itemLabel={`Persona ${profile.name}`} onUse={() => void useProfile(profile)} onEdit={() => openProfileForm(profile)} editTestId={`button-edit-profile-${profile.id}`} onDelete={() => setDeleteTarget({ kind: 'profile', record: profile })} deleteTestId={`button-delete-profile-${profile.id}`} />} />;
              })}
              {tab === 'resumes' && visibleResumes.map((resume) => <LibraryRow key={resume.id} icon={<FileText className="h-4 w-4" />} title={`${profileById.get(resume.profileId)?.name ?? 'Unassigned Persona'} resume · ${resume.label?.trim() || 'Unlabeled resume'}`} meta={`Saved ${dateLabel(resume.createdAt)} · ${resume.source === 'paste' ? 'Pasted text' : 'Imported file'} · ${resume.rawText.length.toLocaleString()} characters`} description={excerpt(resume.rawText)} actions={<RecordActions itemLabel={`${resume.label?.trim() || 'unlabeled resume'} for ${profileById.get(resume.profileId)?.name ?? 'unassigned Persona'}`} onUse={() => void useResume(resume)} useTestId={`button-use-resume-${resume.id}`} onEdit={() => openResumeForm(resume)} editTestId={`button-edit-resume-${resume.id}`} onDelete={() => setDeleteTarget({ kind: 'resume', record: resume })} deleteTestId={`button-delete-resume-${resume.id}`} />} />)}
              {tab === 'jobs' && visibleJobs.map((job) => {
                 const resultCount = generations.filter((generation) => generation.jdId === job.id).length;
                 const selected = jobSelection?.job.id === job.id ? jobSelection : undefined;
                 const selectionStatus = selected?.status === 'saving'
                   ? <p data-testid={`job-selection-status-${job.id}`} role="status" aria-live="polite" className="mt-2 text-xs font-semibold text-primary">Saving this selection…</p>
                   : selected?.status === 'ready'
                     ? <p data-testid={`job-selection-status-${job.id}`} role="status" aria-live="polite" className="mt-2 text-xs font-semibold text-primary">Ready to use in the workspace.</p>
                     : selected?.status === 'error'
                       ? <div data-testid={`job-selection-status-${job.id}`} role="alert" aria-live="assertive" className="mt-2 flex flex-wrap items-center gap-2 text-xs font-semibold text-destructive"><span>{selected.error ?? 'The job selection could not be saved.'}</span><button type="button" data-testid={`button-retry-job-${job.id}`} onClick={() => void useJob(job)} className="font-bold underline underline-offset-2 hover:no-underline">Retry selection</button></div>
                       : undefined;
                    return <LibraryRow key={job.id} icon={<History className="h-4 w-4" />} title={job.label?.trim() || 'Unlabeled job description'} meta={`${job.parsedResult.industry} · ${job.parsedResult.seniorityLevel} · Saved ${dateLabel(job.createdAt)} · ${job.parsedResult.requiredKeywords.length} required keywords · ${resultCount} result${resultCount === 1 ? '' : 's'}`} description={excerpt(job.jdText)} status={selectionStatus} actions={<RecordActions itemLabel={`${job.label?.trim() || 'unlabeled job description'} for ${job.parsedResult.industry}`} useTestId={`button-use-job-${job.id}`} useDisabled={selected?.status === 'saving'} useLabel={selected?.status === 'saving' ? 'Saving…' : undefined} onUse={() => void useJob(job)} onEdit={() => openJobForm(job)} editTestId={`button-edit-job-${job.id}`} deleteTestId={`button-delete-job-${job.id}`} onDelete={() => setDeleteTarget({ kind: 'job', record: job })} />} />;
              })}
                {tab === 'generations' && generations.map((generation) => <LibraryRow key={generation.id} icon={<Check className="h-4 w-4" />} title={`${generation.type === 'coverLetter' ? 'Cover letter' : 'Tailored resume'} · ${profileById.get(generation.profileId)?.name ?? 'No Persona'}`} meta={`Generated ${dateLabel(generation.createdAt)} · ${jobById.get(generation.jdId)?.parsedResult.industry ?? 'Saved role'}`} description={excerpt(generation.content)} actions={<RecordActions itemLabel={`${generation.type === 'coverLetter' ? 'cover letter' : 'tailored resume'} for ${profileById.get(generation.profileId)?.name ?? 'No Persona'}`} useTestId={`button-use-generation-${generation.id}`} onUse={() => void useGeneration(generation)} onDelete={() => setDeleteTarget({ kind: 'generation', record: generation })} deleteTestId={`button-delete-generation-${generation.id}`} />} />)}
               {visibleRecordCount === 0 && (
                <div className="rounded-xl border border-dashed border-border p-8 text-center">
                  <p className="font-serif text-xl font-semibold">{hasSourceSearch && (tab === 'resumes' || tab === 'jobs') ? 'No matching sources.' : 'Nothing saved here yet.'}</p>
                   <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-muted-foreground">{hasSourceSearch && (tab === 'resumes' || tab === 'jobs') ? `No ${tab === 'resumes' ? 'saved resumes' : 'job descriptions'} match “${activeSourceSearch.trim()}”. Try another label or source-text search.` : tab === 'profiles' ? 'Create a profile once, then reuse its context for every role.' : tab === 'resumes' ? resumeFilter === 'assigned' ? 'No resumes have a Persona yet.' : resumeFilter === 'unassigned' ? 'All saved resumes have a Persona.' : 'Save source material with or without a Persona so it is ready when you need it.' : tab === 'jobs' ? 'Parsed job descriptions will appear here after you save a role from the workspace.' : 'Generated resumes and cover letters will appear here after a successful generation.'}</p>
                </div>
              )}
                {tab === 'resumes' && (
                  <LibraryPagination
                    tab="resumes"
                    page={visibleResumePage}
                    pageCount={resumePageCount}
                    totalCount={filteredResumes.length}
                    onPageChange={handleResumePageChange}
                  />
                )}
                {tab === 'jobs' && (
                  <LibraryPagination
                    tab="jobs"
                    page={visibleJobPage}
                    pageCount={jobPageCount}
                    totalCount={filteredJobs.length}
                    onPageChange={handleJobPageChange}
                  />
                )}
            </div>
          )}
        </section>
      </main>
      {profileForm !== undefined && <Modal title={profileForm ? 'Edit profile' : 'Create a profile'} description="Keep the structured details you want to reuse across applications." onClose={() => { setLibraryConflict(''); setProfileForm(undefined); }}><ProfileForm profile={profileForm ?? undefined} conflict={profileForm ? libraryConflict : undefined} onClose={() => { setLibraryConflict(''); setProfileForm(undefined); }} onSaved={() => { setLibraryConflict(''); setProfileForm(undefined); void refresh(); }} /></Modal>}
      {resumeForm !== undefined && <Modal title={resumeForm ? 'Edit saved resume' : 'Save a resume'} description={profiles.length ? 'Attach this source material to a Persona when useful; it can remain unassigned.' : 'A Persona is optional. You can assign this resume later.'} onClose={() => { setLibraryConflict(''); setResumeForm(undefined); }}><ResumeForm resume={resumeForm ?? undefined} conflict={resumeForm ? libraryConflict : undefined} profiles={profiles} onClose={() => { setLibraryConflict(''); setResumeForm(undefined); }} onSaved={handleSavedResume} /></Modal>}
      {jobForm && <Modal title="Edit saved job description" description="Correct the source text without breaking its saved parsed result." onClose={() => { setLibraryConflict(''); setJobForm(undefined); }}><JobForm job={jobForm} conflict={libraryConflict || undefined} onClose={() => { setLibraryConflict(''); setJobForm(undefined); }} onSaved={handleSavedJob} /></Modal>}
      <ConfirmDelete target={deleteTarget} relatedResumes={relatedResumes} relatedGenerations={relatedGenerations} onCancel={() => setDeleteTarget(undefined)} onConfirm={() => void confirmDelete()} />
    </>
  );
}