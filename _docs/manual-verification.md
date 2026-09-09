# Manual verification checklist

This is the release checklist for the Resume & Cover Letter Tailoring Tool.
It is intentionally manual: it verifies the user-visible workflow, the
browser-only privacy boundary, and the quality limits that automated checks do
not prove.

Run the checklist from a clean workspace when possible. Use a disposable
browser profile and a disposable, low-privilege provider key for live provider
checks. Never put a real API key, resume, job description, generated content,
or provider response in a screenshot, issue, terminal transcript, or test
fixture.

For a complete no-key provider pass, use the development-only fixture described
in CFG-08 through CFG-11. It is disabled in production builds, is not listed as
a live provider, and accepts no credential field.

## How to record evidence

For every check, record one of the following in the release or QA record:

```text
[PASS | FAIL | N/A] Check ID — observed result
Evidence: command output, screenshot name, downloaded filename, or short note
Environment: browser/version, OS, viewport, provider (if applicable)
Follow-up: issue/link or "none"
```

Keep evidence reproducible but minimal. Screenshots should show the relevant
control or state without personal source material or credentials. For privacy
checks, record field names and whether a value is absent; do not copy values.
`N/A` is only appropriate when the dependency is unavailable (for example, a
live provider key); explain why and still run the no-key failure path.

## 0. Clean setup and static checks

| ID | Steps | Expected result | Result / evidence |
| --- | --- | --- | --- |
| SET-01 | From a clean checkout, confirm Node.js 24 and pnpm are available. Run `pnpm install`. | Dependencies install without a database, `DATABASE_URL`, account, or app secret. | [ ] PASS [ ] FAIL [ ] N/A — |
| SET-02 | Start the API and frontend in separate terminals: `pnpm --filter @workspace/api-server run dev` and `pnpm --filter @workspace/resume-tailoring run dev`. Open the frontend preview. | The preview loads and the header reports `Backend Ready`. The API uses the workflow-provided `PORT`. | [ ] PASS [ ] FAIL [ ] N/A — |
| SET-03 | Run `pnpm test`, `pnpm run typecheck`, and `PORT=5000 BASE_PATH=/ pnpm run build` (or use the workflow-provided `PORT` and artifact base path). | All commands finish successfully with no unexpected warnings that hide a failure. The explicit Vite variables let every artifact load its configuration during a standalone build. | [ ] PASS [ ] FAIL [ ] N/A — |
| SET-04 | Run `pnpm run contracts:check`. | OpenAPI-generated outputs are regenerated and the check reports no drift. The working tree has no unexpected generated changes. | [ ] PASS [ ] FAIL [ ] N/A — |
| SET-05 | If a contract change is part of the release, run `pnpm --filter @workspace/api-spec run codegen`, then run `pnpm run contracts:check` again. | `lib/api-spec/openapi.yaml` and the canonical runtime schemas remain the sources of truth; committed client outputs are current. | [ ] PASS [ ] FAIL [ ] N/A — |

If a static check fails, stop the manual release pass and record the exact
command and relevant output. Do not treat a working preview as a substitute
for a failed contract, type, build, or test check.

## 1. Provider settings and credential handling

Use Settings from the sidebar or the `Choose your provider` card.

| ID | Steps | Expected result | Result / evidence |
| --- | --- | --- | --- |
| CFG-01 | Open Settings and inspect the provider list. | The available choices are OpenAI, Anthropic, Google Gemini, Mistral, and OpenCode Go. Model, organization, and HTTPS base URL are optional. | [ ] PASS [ ] FAIL [ ] N/A — |
| CFG-02 | Try to save without an API key. | The form refuses the incomplete settings with a visible, understandable validation message. | [ ] PASS [ ] FAIL [ ] N/A — |
| CFG-03 | Enter a disposable provider key, save, and return to the workspace. | The key field remains masked; the settings card indicates the provider is ready; no key appears in the page, URL, or visible history. | [ ] PASS [ ] FAIL [ ] N/A — |
| CFG-04 | Reload the page after saving provider settings. Inspect the provider, optional fields, and key field without copying any secret. | Non-secret preferences may be restored. The API key is not restored and the UI asks for a key again before a provider request. | [ ] PASS [ ] FAIL [ ] N/A — |
| CFG-05 | In browser storage inspection, inspect `draftline-provider-settings`. | The entry contains only non-secret preferences. It has no `apiKey` field and no resume, JD, prompt, or generated content. | [ ] PASS [ ] FAIL [ ] N/A — |
| CFG-06 | Choose Reset in Settings, then reload. | The provider settings are reset, the transient key is cleared, and the persisted non-secret entry is removed. | [ ] PASS [ ] FAIL [ ] N/A — |
| CFG-07 | With no key configured, inspect the workspace after entering valid local inputs and try Parse, Generate resume, Generate cover letter, and ATS analysis when each control is available. | The workspace visibly says provider setup is required, links to Settings, and keeps each provider-dependent control disabled; no request is sent. Local save/edit actions remain available. | [ ] PASS [ ] FAIL [ ] N/A — |
| CFG-07a | Save a disposable key in Settings, return to Workspace, then reset it and return again without reloading. | The provider gate opens after saving and closes again after reset; disabled states and the setup notice update reactively. | [ ] PASS [ ] FAIL [ ] N/A — |
| CFG-08 | For a repeatable no-key pass, start the API with `NODE_ENV=development DRAFTLINE_PROVIDER_FIXTURE=1` and the frontend with `NODE_ENV=development VITE_DRAFTLINE_PROVIDER_FIXTURE=1`. On Workspace, enable **Local provider fixture**. | The development-only control is visible. It sends no API key or provider credential and uses only the local fixture route. | [ ] PASS [ ] FAIL [ ] N/A — |
| CFG-09 | With the fixture enabled, run Parse, Generate resume, Generate cover letter, and ATS analysis using the **Success** scenario. | All three provider operations complete with deterministic local results that can be saved and inspected without contacting a third party. | [ ] PASS [ ] FAIL [ ] N/A — |
| CFG-10 | Switch the fixture scenario to **Retryable safe error**, retry each failed operation, then switch to **Malformed response** and retry again. | Retry labels and safe error feedback remain visible; malformed provider output is reduced to the documented safe error without raw response text. | [ ] PASS [ ] FAIL [ ] N/A — |
| CFG-11 | Switch the fixture scenario to **Slow response (cancel parse)**, start parsing, then choose Cancel. | Cancellation is observable, the job description remains intact, and no parsed result or false success is saved. | [ ] PASS [ ] FAIL [ ] N/A — |
| CFG-12 | Run `pnpm --filter @workspace/resume-tailoring exec tsx --test --test-name-pattern="production (API|frontend)" ../../tests/test-home.test.mjs`. | The production API keeps all `parse-jd`, `generate`, and `ats-check` fixture routes unavailable even when its flag is set, and no fixture payload is returned. The production frontend does not render the development-only fixture panel even when its flag is set. | [ ] PASS [ ] FAIL [ ] N/A — |

## 2. Intake: profile, resume, and job description

Start with an empty browser profile. If live provider checks are unavailable,
complete the validation and local-storage portions and mark only the live rows
N/A.

### Profile and resume

| ID | Steps | Expected result | Result / evidence |
| --- | --- | --- | --- |
| IN-01 | Open Saved library, create a profile with a name, skills, achievements, work history, and education. Edit it and save changes. | The profile is created, shown in Profiles, and edits can be restored after navigation or reload. A profile name is required. | [ ] PASS [ ] FAIL [ ] N/A — |
| IN-02 | On Workspace, choose the profile in Active profile. Paste representative resume text and choose Save resume. | The resume is normalized, linked to the active profile, and reports `Resume saved locally and linked to the active profile.` | [ ] PASS [ ] FAIL [ ] N/A — |
| IN-03 | Import a UTF-8 `.txt` resume. | The text is extracted in the browser and reports that the text file was imported and saved locally. | [ ] PASS [ ] FAIL [ ] N/A — |
| IN-04 | Import a selectable-text `.pdf` resume. | Text is extracted in the browser and appears in the resume editor. | [ ] PASS [ ] FAIL [ ] N/A — |
| IN-05 | Try an unsupported extension, an empty text file, a binary/non-UTF-8 text file, an oversized file, and a scanned or image-only PDF. | Each input stays out of the workspace and shows a useful failure state. The scanned PDF message explains that selectable text is required and suggests pasting or using a text-based PDF. | [ ] PASS [ ] FAIL [ ] N/A — |
| IN-06 | Edit saved resume text, choose Save edits/save resume, then reload. Choose Clear saved resume. | Saved changes restore locally; Clear removes the saved resume and clears the active resume draft without removing unrelated profile or JD records. | [ ] PASS [ ] FAIL [ ] N/A — |
| IN-07 | Leave resume empty and attempt to save or generate. | The app identifies the missing resume and keeps existing profile/JD input intact. | [ ] PASS [ ] FAIL [ ] N/A — |

### Job description and parsed insights

| ID | Steps | Expected result | Result / evidence |
| --- | --- | --- | --- |
| IN-08 | Paste an empty JD and select Parse job description. | No provider request is made; the app asks for a job description. | [ ] PASS [ ] FAIL [ ] N/A — |
| IN-09 | With provider settings configured, paste a representative JD and select Parse job description. | A loading state is visible, then structured insights show required keywords, preferred keywords, industry, and seniority. A success message says the JD was parsed and saved in this browser. | [ ] PASS [ ] FAIL [ ] N/A — |
| IN-10 | While parsing, select Cancel if the loading state lasts long enough. | Parsing stops or its result is ignored, and the JD remains available with a cancellation message so it can be retried. | [ ] PASS [ ] FAIL [ ] N/A — |
| IN-11 | Edit parsed keywords, industry, or seniority and select Save corrections. | Corrections validate, persist locally, and are visible after restoring the saved JD. | [ ] PASS [ ] FAIL [ ] N/A — |
| IN-12 | Reload, restore the saved JD from history, then delete it. | Restore repopulates the JD and parsed insights. Delete removes the history entry; deleting the active entry also clears the active parsed state. | [ ] PASS [ ] FAIL [ ] N/A — |
| IN-13 | Change the active profile after saving a resume and parsed JD. | The active profile changes without silently presenting the previous profile’s resume or generated results as the new profile’s records. | [ ] PASS [ ] FAIL [ ] N/A — |

## 3. Generation and local draft behavior

Use one saved profile, resume, and parsed JD. Run each type independently.

| ID | Steps | Expected result | Result / evidence |
| --- | --- | --- | --- |
| GEN-01 | Before the foundation is complete, inspect the resume and cover-letter actions. | Generate controls are unavailable or explain that a profile, resume, and parsed JD are required. | [ ] PASS [ ] FAIL [ ] N/A — |
| GEN-02 | Select Generate resume. Observe loading, then edit the generated result. | The resume draft is returned in the resume card, is editable, and a success message says it was saved in this browser. | [ ] PASS [ ] FAIL [ ] N/A — |
| GEN-03 | Select Generate cover letter. | The cover-letter draft follows the same loading, editable, local-save, and retry behavior independently of the resume draft. | [ ] PASS [ ] FAIL [ ] N/A — |
| GEN-04 | Edit either generated result without saving and inspect ATS/export controls. | The app identifies unsaved edits. ATS analysis and export do not operate on an un-saved version. | [ ] PASS [ ] FAIL [ ] N/A — |
| GEN-05 | Save edited content, reload the page, and restore the associated JD. | The latest saved resume and cover-letter results restore for the matching profile and JD. | [ ] PASS [ ] FAIL [ ] N/A — |
| GEN-06 | Use Reset result for one draft. | Only that generated result and its related feedback/ATS state are cleared; the other generated type and source inputs remain. | [ ] PASS [ ] FAIL [ ] N/A — |
| GEN-07 | Force a provider failure or use a deliberately invalid disposable configuration. | A stable, safe error is shown; raw provider response data, prompts, credentials, and source content are not exposed. Source inputs remain available for retry. | [ ] PASS [ ] FAIL [ ] N/A — |

## 4. ATS analysis and export gate

Run the ATS checks against both a resume and a cover letter where supported.
The provider response must be treated as advisory, not as a guarantee of
screening outcomes.

| ID | Steps | Expected result | Result / evidence |
| --- | --- | --- | --- |
| ATS-01 | Select ATS analysis for a saved, unchanged generated draft. | A loading state appears, then a bounded score and categorized critical, preferred, and inferred gaps are shown and saved with that draft locally. | [ ] PASS [ ] FAIL [ ] N/A — |
| ATS-02 | Edit the generated text without saving and select ATS analysis. | The app says to save edits before checking this version and does not submit the unsaved content. | [ ] PASS [ ] FAIL [ ] N/A — |
| ATS-03 | Use a provider response with no critical gaps and export each format. | Markdown, PDF, and DOCX export controls remain available without an acknowledgment dialog. | [ ] PASS [ ] FAIL [ ] N/A — |
| ATS-04 | Use a provider response containing at least one `missingCritical` gap and select Markdown, PDF, and DOCX one at a time. | Every format opens the critical-gap dialog. The dialog lists missing critical keywords, keeps the export action disabled until the checkbox is selected, and offers Keep editing. | [ ] PASS [ ] FAIL [ ] N/A — |
| ATS-05 | In the critical-gap dialog, select Keep editing or close it without acknowledgment. | No file is downloaded and the draft remains unchanged. | [ ] PASS [ ] FAIL [ ] N/A — |
| ATS-06 | Reopen the dialog, acknowledge the gaps, and confirm each format. | The intentional override proceeds only after acknowledgment; a success state identifies the completed export. | [ ] PASS [ ] FAIL [ ] N/A — |

## 5. Export and downloaded-file checks

Use a short deterministic draft plus one long draft. Download files to a fresh
temporary directory, then open each file with an appropriate viewer.

| ID | Steps | Expected result | Result / evidence |
| --- | --- | --- | --- |
| EXP-01 | Export the saved resume as Markdown, PDF, and DOCX. Repeat for the cover letter. | Six downloads are created locally with predictable names: `tailored-resume.md`, `tailored-resume.pdf`, `tailored-resume.docx`, `cover-letter.md`, `cover-letter.pdf`, and `cover-letter.docx`. | [x] PASS [ ] FAIL [ ] N/A — 12 representative files created in a fresh temporary directory. |
| EXP-02 | Open each Markdown file in a text editor. | It has the correct document heading, normalized content, and a trailing newline; no source metadata or credentials are added. | [x] PASS [ ] FAIL [ ] N/A — See the viewer-level evidence record below. |
| EXP-03 | Open each PDF and DOCX. | The file opens, contains the current saved content, and has readable text, links, fonts, and pagination. | [x] PASS [ ] FAIL [ ] N/A — See the viewer-level evidence record below. |
| EXP-04 | Export the long draft. | The full content is present across pages and does not clip, overlap, or become unreadable. | [x] PASS [ ] FAIL [ ] N/A — Long PDF and DOCX renders opened across 8 pages for both document types. |
| EXP-05 | Cancel the browser save picker or interrupt a download if the browser supports it. | The UI reports that export was canceled, leaves the draft unchanged, and does not claim a completed file. | [ ] PASS [ ] FAIL [ ] N/A — |
| EXP-06 | Inspect the API network activity and server output during export. | Export is client-side; no export request or server-side export record is created. Do not copy request bodies into evidence. | [ ] PASS [ ] FAIL [ ] N/A — |

Automated browser coverage in `tests/test-home.test.mjs` exercises both the
Chromium save-picker path and the object-URL/anchor fallback for resume and
cover-letter exports. It checks short and long Markdown, PDF, and DOCX outputs
using filenames, MIME types, document markers, pagination, and archive
signatures only; it does not log document content or credentials.

PDF and DOCX are convenience formats, not layout or ATS guarantees. A
successful download is not a submission approval: the contributor must inspect
the opened file.

### Viewer-level evidence record

Manual viewer verification was run on 2026-09-06 in the Linux workspace using
Vim 9.1.1336 as the Markdown editor, Chromium 152.0.7977.64's built-in PDF
viewer, and LibreOffice 24.8.7.2 as the DOCX-compatible viewer/importer.
Markdown files were opened with Markdown syntax enabled and parsed as
GitHub-Flavored Markdown. PDFs were opened and rendered to non-empty page
images, with readable text confirmed without recording document text. DOCX
files were opened/imported by LibreOffice and converted to a readable PDF
render. The evidence below records filenames, page counts, and outcomes only;
no document contents or credentials were copied.

| Sample | Markdown editor | PDF viewer | DOCX-compatible viewer |
| --- | --- | --- | --- |
| Short resume | **PASS** — `short-resume-tailored-resume.md` opened and parsed. | **PASS** — `short-resume-tailored-resume.pdf`, 1 page rendered. | **PASS** — `short-resume-tailored-resume.docx`, 1-page LibreOffice render readable. |
| Long resume | **PASS** — `long-resume-tailored-resume.md` opened and parsed. | **PASS** — `long-resume-tailored-resume.pdf`, 8 pages rendered without an unreadable page. | **PASS** — `long-resume-tailored-resume.docx`, 8-page LibreOffice render readable. |
| Short cover letter | **PASS** — `short-cover-letter-cover-letter.md` opened and parsed. | **PASS** — `short-cover-letter-cover-letter.pdf`, 1 page rendered. | **PASS** — `short-cover-letter-cover-letter.docx`, 1-page LibreOffice render readable. |
| Long cover letter | **PASS** — `long-cover-letter-cover-letter.md` opened and parsed. | **PASS** — `long-cover-letter-cover-letter.pdf`, 8 pages rendered without an unreadable page. | **PASS** — `long-cover-letter-cover-letter.docx`, 8-page LibreOffice render readable. |

## 6. Privacy and no-persistence boundary

Use browser developer tools only in a private disposable profile. Do not save
screenshots containing source material or keys.

| ID | Steps | Expected result | Result / evidence |
| --- | --- | --- | --- |
| PRIV-01 | Save a profile, resume, JD, draft, and ATS report. Inspect IndexedDB stores. | Product records are local to this browser. Their presence is expected; they are not evidence of server persistence. | [ ] PASS [ ] FAIL [ ] N/A — |
| PRIV-02 | Inspect localStorage after saving provider settings. | `draftline-provider-settings` contains non-secret provider preferences only. API keys are absent. | [ ] PASS [ ] FAIL [ ] N/A — |
| PRIV-03 | During parse, generation, and ATS calls, inspect the request destination and redacted headers only. | The selected provider request is transient through the stateless API. Do not record the API key, request body, prompts, resume, generated content, or raw response. | [ ] PASS [ ] FAIL [ ] N/A — |
| PRIV-04 | Inspect API logs while making a request and causing a safe provider error. | Logs contain only safe correlation information such as method/path/request ID; query strings, bodies, sensitive headers, credentials, and raw upstream error bodies are absent. | [ ] PASS [ ] FAIL [ ] N/A — |
| PRIV-05 | Clear site data, including IndexedDB and localStorage, and reload. | Local profiles, resumes, JDs, drafts, generated results, and non-secret provider preferences are gone. The app starts empty; this is expected and is not recoverable from the server. | [ ] PASS [ ] FAIL [ ] N/A — |
| PRIV-06 | Open the app in a different browser profile or device. | Local records do not follow the user. The app does not promise backup or cross-device synchronization. | [ ] PASS [ ] FAIL [ ] N/A — |
| PRIV-07 | Confirm the app does not offer sign-in, accounts, or provider-side deletion controls. | These are explicitly outside the product boundary. The user must review the selected provider’s retention and privacy terms and must only send material they are authorized to share. | [ ] PASS [ ] FAIL [ ] N/A — |

If a browser extension, developer tool, provider, or device policy retains data,
record that as outside the application’s control rather than as an app
guarantee.

## 7. Failure and recovery states

| ID | Steps | Expected result | Result / evidence |
| --- | --- | --- | --- |
| ERR-01 | Stop the API workflow and reload or open the frontend. | The backend indicator reports Offline (or the equivalent unavailable state); the app does not pretend provider operations succeeded. | [ ] PASS [ ] FAIL [ ] N/A — |
| ERR-02 | With the API unavailable, try a provider action. Restore the API and retry. | The action reports a safe failure, keeps source inputs, and can be retried after the backend is ready. | [ ] PASS [ ] FAIL [ ] N/A — |
| ERR-03 | Submit invalid or missing profile, resume, JD, or saved-draft prerequisites. | The relevant control gives an actionable validation message and preserves unrelated completed inputs. | [ ] PASS [ ] FAIL [ ] N/A — |
| ERR-04 | Simulate blocked or full browser storage (for example, a disposable private profile or a controlled storage failure). | The app reports that the latest changes could not be saved, offers Retry save, and does not claim local persistence that did not succeed. | [ ] PASS [ ] FAIL [ ] N/A — |
| ERR-05 | Cancel file selection and cancel an export. | Cancellation is a non-destructive state: the current draft and source inputs remain, and no false success message appears. | [ ] PASS [ ] FAIL [ ] N/A — |

## 8. Accessibility and keyboard pass

Repeat the pass on Workspace, Saved library, and Settings. Use only the
keyboard first; then use a screen reader or browser accessibility tree where
available.

| ID | Steps | Expected result | Result / evidence |
| --- | --- | --- | --- |
| A11Y-01 | Press Tab from the page start through the main navigation, forms, actions, and footer. | Focus is visible, order is logical, every actionable control is reachable, and no control requires a pointer. | [ ] PASS [ ] FAIL [ ] N/A — |
| A11Y-02 | Inspect labels for profile, resume, JD, parsed-insight, provider, optional settings, generated-result, and export controls. | Inputs have meaningful accessible names; placeholder text is not the only label. | [ ] PASS [ ] FAIL [ ] N/A — |
| A11Y-03 | Trigger validation, provider, import, storage, generation, ATS, and export feedback. | Errors are announced as alerts and success/loading changes use status/live-region semantics without trapping focus. | [ ] PASS [ ] FAIL [ ] N/A — |
| A11Y-04 | On Workspace, Saved library, and Settings, open navigation with the shared upper-right icon button. Tab repeatedly, use Shift+Tab, press Escape, then reopen and use the close button. | The icon has an accessible name and expanded state. The right-side drawer is a modal navigation dialog on smaller screens, focus stays inside while open, Escape/close dismisses it, and focus returns to the opener. On desktop, the right-side sidebar toggles without an overlay. | [ ] PASS [ ] FAIL [ ] N/A — |
| A11Y-05 | Open the ATS export dialog. Tab through the gap list, checkbox, cancel, and confirm controls; try confirm before checking the box. | Dialog focus is contained, the title/description are announced, cancel works, and confirm is disabled until acknowledgment. | [ ] PASS [ ] FAIL [ ] N/A — |
| A11Y-06 | Zoom the browser to 200% and review the core workflow. | Content and controls remain usable without clipped text or an interaction that depends on hover. | [ ] PASS [ ] FAIL [ ] N/A — |

## 9. Responsive and visual pass

Run the core workflow at each viewport. The detailed rules are also recorded
in [`responsive-checklist.md`](responsive-checklist.md).

| Profile | Viewport | Required observations | Result / evidence |
| --- | --- | --- | --- |
| Phone | 390 × 844 | Single-column content, reachable upper-right menu icon, stacked actions, no horizontal page scroll. | [ ] PASS [ ] FAIL [ ] N/A — |
| Narrow phone | 320 × 740 | Same as phone; long keywords, errors, dialogs, and buttons wrap or scroll internally without clipping. | [ ] PASS [ ] FAIL [ ] N/A — |
| Tablet | 768 × 1024 | Single-column workspace, reachable upper-right menu icon, wrapped controls, readable history/library rows. | [ ] PASS [ ] FAIL [ ] N/A — |
| Desktop | 1440 × 1000 | Right-aligned persistent sidebar, two-column workspace, full action groups, and sidebar available while main content scrolls. | [ ] PASS [ ] FAIL [ ] N/A — |

At every size, check Settings, Saved library, the critical-gap dialog, long
generated text, long keyword lists, provider errors, and empty states. Nothing
should widen the page or make a required action unreachable. From the workspace,
choose a saved resume, verify that the selected text is loaded only after the
explicit Use saved resume action, and confirm before replacing unsaved edits.

## 10. Explicit non-goals and release sign-off

The following are boundaries, not defects to “fix” during this pass:

- There are no user accounts or authentication.
- There is no server database, server-side user record, background job, backup,
  cross-device sync, or provider-side deletion guarantee.
- Provider API keys are user-supplied, held transiently in the current tab, and
  never supplied by this app.
- Only plain text and selectable-text PDFs are supported for resume import.
  Scanned/image-only PDFs require paste or another text-based source.
- ATS analysis is live provider advice, not a curated keyword database,
  screening guarantee, or hiring decision.
- Markdown, PDF, and DOCX are local convenience exports. PDF/DOCX typography,
  links, pagination, and ATS readability must be checked by the user.
- Browser extensions, developer tools, the selected provider, and device
  security/retention policies are outside the app’s control.

Release sign-off:

```text
Reviewer:
Date:
Commit / build:
Browser and OS:
Provider checks run (or N/A reason):
Failed check IDs and issue links:
Privacy evidence reviewed without exposing secrets or source content: [ ] Yes
All required checks passed or have an accepted follow-up: [ ] Yes
Release decision: [ ] Approved [ ] Not approved
```