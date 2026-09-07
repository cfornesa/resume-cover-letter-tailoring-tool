import { access, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createGithubClient,
  type GithubClient,
} from "./check-github-parity.js";

const DEFAULT_REPOSITORY = "cfornesa/resume-cover-letter-tailoring-tool";
const DEFAULT_TASKS_PATH = "_docs/project-task-inventory.json";
const DEFAULT_MAPPING_PATH = "_docs/github-task-mapping.json";
const GITHUB_CONNECTOR = "github";
const GITHUB_HEADERS = {
  Accept: "application/vnd.github+json",
  "Content-Type": "application/json",
  "X-GitHub-Api-Version": "2022-11-28",
};

export type Repository = {
  owner: string;
  name: string;
};

export type TaskRecord = {
  taskRef: string;
  title: string;
  state: string;
  displayState?: string;
  blockedBy?: string | null;
};

export type IssueRelation = "canonical" | "parent" | "superseded";

export type TaskMapping = {
  issue?: number;
  relation?: IssueRelation;
  note?: string;
};

export type TaskMappingFile = {
  mappings?: Record<string, TaskMapping>;
  exceptionRanges?: Array<{
    from: number;
    to: number;
    reason: string;
  }>;
};

export type GithubIssue = {
  number: number;
  title: string;
  body: string;
  state: "open" | "closed";
  htmlUrl?: string;
};

export type GithubIssueClient = {
  request: (
    path: string,
    init?: {
      method?: string;
      body?: string;
    },
  ) => Promise<Response>;
};

export type ReconciliationAction =
  | "create"
  | "update"
  | "open"
  | "close"
  | "skip"
  | "defer"
  | "exception"
  | "conflict";

export type ReconciliationItem = {
  taskRef: string;
  action: ReconciliationAction;
  issueNumber?: number;
  relation?: IssueRelation;
  detail: string;
};

export type ReconciliationReport = {
  items: ReconciliationItem[];
  unmatchedIssues: number[];
  duplicateTaskRefs: string[];
  invalidTasks: string[];
};

class UsageError extends Error {}

function repositoryApiPath(repository: Repository, path: string): string {
  return `/repos/${encodeURIComponent(repository.owner)}/${encodeURIComponent(repository.name)}${path}`;
}

function parseRepository(value: string): Repository {
  const match = /^([^/\s]+)\/([^/\s]+)$/.exec(value);
  if (!match) {
    throw new UsageError(`Invalid repository "${value}". Use owner/name.`);
  }
  return { owner: match[1], name: match[2] };
}

function taskNumber(taskRef: string): number | undefined {
  const match = /^#(\d+)$/.exec(taskRef.trim());
  return match ? Number(match[1]) : undefined;
}

export function lifecycleForTask(
  task: Pick<TaskRecord, "state">,
): "open" | "closed" | "deferred" | "invalid" {
  const state = task.state.replace(/^MAIN_/, "").toUpperCase();
  if (state === "PROPOSED" || state === "CANCELLED") return "deferred";
  if (state === "MERGED" || state === "IMPLEMENTED") return "closed";
  if (
    state === "PENDING" ||
    state === "IN_PROGRESS" ||
    state === "MERGING" ||
    state === "QUEUED"
  ) {
    return "open";
  }
  return "invalid";
}

function markerForTask(taskRef: string): RegExp {
  const number = taskNumber(taskRef);
  if (number === undefined) return /a^/;
  return new RegExp(`Replit task:\\s*#${number}(?!\\d)`, "i");
}

function allTaskMarkers(body: string): string[] {
  return [...body.matchAll(/Replit task:\s*#(\d+)\b/gi)].map(
    (match) => `#${match[1]}`,
  );
}

function managedBlock(
  taskRef: string,
  status: string,
  crossLink: string,
): string {
  return [
    `<!-- replit-task-sync:start task=${taskRef} -->`,
    `Replit task: ${taskRef}`,
    `Status: ${status}`,
    `Cross-link: ${crossLink}`,
    "<!-- replit-task-sync:end -->",
  ].join("\n");
}

function replaceManagedBlock(
  body: string,
  taskRef: string,
  replacement: string,
): string {
  const escaped = taskRef.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(
    `<!-- replit-task-sync:start task=${escaped} -->[\\s\\S]*?<!-- replit-task-sync:end -->`,
    "i",
  );
  if (pattern.test(body)) return body.replace(pattern, replacement);
  return `${body.trimEnd()}\n\n${replacement}\n`;
}

export function updateManagedIssueBody(
  body: string,
  taskRef: string,
  status: string,
  crossLink: string,
): string {
  return replaceManagedBlock(
    body,
    taskRef,
    managedBlock(taskRef, status, crossLink),
  );
}

function mappingFor(
  task: TaskRecord,
  mappings: TaskMappingFile,
): TaskMapping | { note: string } | undefined {
  const explicit = mappings.mappings?.[task.taskRef];
  if (explicit) return explicit;
  const number = taskNumber(task.taskRef);
  const exception = mappings.exceptionRanges?.find(
    (range) =>
      number !== undefined && number >= range.from && number <= range.to,
  );
  return exception ? { note: exception.reason } : undefined;
}

function issueStatusForTask(task: TaskRecord, relation: IssueRelation): string {
  const lifecycle = lifecycleForTask(task);
  if (relation === "canonical") return lifecycle;
  if (relation === "parent") return `${lifecycle}; linked parent unchanged`;
  return `${lifecycle}; historical issue unchanged`;
}

function safeResponseError(path: string, response: Response): Error {
  return new Error(
    `GitHub issue request failed for ${path} (${response.status} ${response.statusText}).`,
  );
}

async function jsonResponse<T>(response: Response, path: string): Promise<T> {
  if (!response.ok) throw safeResponseError(path, response);
  try {
    return (await response.json()) as T;
  } catch {
    throw new Error(`GitHub issue response was not valid JSON for ${path}.`);
  }
}

export function createGithubIssueClient(
  client: GithubClient,
): GithubIssueClient {
  return {
    request: (path, init) =>
      client.proxy(GITHUB_CONNECTOR, path, {
        headers: GITHUB_HEADERS,
        method: init?.method ?? "GET",
        ...(init?.body ? { body: init.body } : {}),
      }),
  };
}

export async function listAllGithubIssues(
  client: GithubIssueClient,
  repository: Repository,
): Promise<GithubIssue[]> {
  const issues: GithubIssue[] = [];
  for (let page = 1; page <= 100; page += 1) {
    const path = repositoryApiPath(
      repository,
      `/issues?state=all&per_page=100&page=${page}`,
    );
    const payload = await jsonResponse<unknown[]>(
      await client.request(path),
      path,
    );
    if (!Array.isArray(payload)) {
      throw new Error("GitHub issue listing returned an unexpected shape.");
    }

    for (const rawIssue of payload) {
      if (!rawIssue || typeof rawIssue !== "object") continue;
      const issue = rawIssue as Record<string, unknown>;
      if (issue.pull_request || !Number.isInteger(issue.number)) continue;
      if (
        typeof issue.title !== "string" ||
        typeof issue.body !== "string" ||
        (issue.state !== "open" && issue.state !== "closed")
      ) {
        throw new Error("GitHub returned an issue with invalid fields.");
      }
      issues.push({
        number: issue.number as number,
        title: issue.title,
        body: issue.body,
        state: issue.state,
        htmlUrl:
          typeof issue.html_url === "string" ? issue.html_url : undefined,
      });
    }
    if (payload.length < 100) return issues;
  }
  throw new Error("GitHub issue pagination exceeded the safe page limit.");
}

function issueByNumber(
  issues: GithubIssue[],
  number: number,
): GithubIssue | undefined {
  return issues.find((issue) => issue.number === number);
}

function issueMarkers(issues: GithubIssue[]): Map<string, GithubIssue[]> {
  const markers = new Map<string, GithubIssue[]>();
  for (const issue of issues) {
    for (const ref of allTaskMarkers(issue.body)) {
      const existing = markers.get(ref) ?? [];
      existing.push(issue);
      markers.set(ref, existing);
    }
  }
  return markers;
}

function exceptionItem(task: TaskRecord, detail: string): ReconciliationItem {
  return { taskRef: task.taskRef, action: "exception", detail };
}

function issueTitle(task: TaskRecord): string {
  return `Replit task ${task.taskRef}: ${task.title}`;
}

function issueBody(task: TaskRecord, status: string): string {
  return [
    `Replit task ${task.taskRef}`,
    "",
    "This issue tracks an accepted project task. The task inventory remains the source of lifecycle status.",
    "",
    managedBlock(
      task.taskRef,
      status,
      "created by the project-task reconciliation",
    ),
    "",
  ].join("\n");
}

function issueLink(issue: GithubIssue): string {
  return issue.htmlUrl ?? `GitHub issue #${issue.number}`;
}

async function createIssue(
  client: GithubIssueClient,
  repository: Repository,
  task: TaskRecord,
  status: string,
): Promise<GithubIssue> {
  const path = repositoryApiPath(repository, "/issues");
  const response = await client.request(path, {
    method: "POST",
    body: JSON.stringify({
      title: issueTitle(task),
      body: issueBody(task, status),
    }),
  });
  const raw = await jsonResponse<Record<string, unknown>>(response, path);
  if (!Number.isInteger(raw.number) || typeof raw.title !== "string") {
    throw new Error(
      "GitHub create issue response was missing safe issue fields.",
    );
  }
  return {
    number: raw.number as number,
    title: raw.title,
    body: typeof raw.body === "string" ? raw.body : issueBody(task, status),
    state: raw.state === "closed" ? "closed" : "open",
    htmlUrl: typeof raw.html_url === "string" ? raw.html_url : undefined,
  };
}

async function updateIssue(
  client: GithubIssueClient,
  repository: Repository,
  issue: GithubIssue,
  body: string,
  state?: "open" | "closed",
): Promise<void> {
  const path = repositoryApiPath(repository, `/issues/${issue.number}`);
  const response = await client.request(path, {
    method: "PATCH",
    body: JSON.stringify({
      body,
      ...(state ? { state } : {}),
    }),
  });
  await jsonResponse<Record<string, unknown>>(response, path);
}

export async function reconcileTasks(
  tasks: TaskRecord[],
  issues: GithubIssue[],
  mappings: TaskMappingFile,
  options: {
    client?: GithubIssueClient;
    repository?: Repository;
    apply?: boolean;
  } = {},
): Promise<ReconciliationReport> {
  const report: ReconciliationReport = {
    items: [],
    unmatchedIssues: [],
    duplicateTaskRefs: [],
    invalidTasks: [],
  };
  const markers = issueMarkers(issues);
  const mappedNumbers = new Map<number, string[]>();
  const eligibleTasks = tasks.filter(
    (task) => lifecycleForTask(task) !== "deferred",
  );

  for (const task of tasks) {
    const lifecycle = lifecycleForTask(task);
    if (lifecycle === "invalid") {
      report.invalidTasks.push(task.taskRef);
      report.items.push({
        taskRef: task.taskRef,
        action: "conflict",
        detail: `Unsupported task state "${task.state}".`,
      });
      continue;
    }
    if (lifecycle === "deferred") {
      report.items.push({
        taskRef: task.taskRef,
        action: "defer",
        detail:
          task.state.toUpperCase() === "CANCELLED"
            ? "Cancelled task is never reopened or cancelled through GitHub sync."
            : "Draft task is deferred until it is accepted.",
      });
    }
  }

  for (const task of eligibleTasks) {
    const configured = mappingFor(task, mappings);
    const explicit =
      configured && "issue" in configured ? configured : undefined;
    if (configured && !explicit) {
      if ("note" in configured && typeof configured.note === "string") {
        report.items.push(exceptionItem(task, configured.note));
        continue;
      }
      report.items.push({
        taskRef: task.taskRef,
        action: "conflict",
        detail:
          "Mapping must provide an issue number or an explicit exception.",
      });
      continue;
    }

    const markerMatches = markers.get(task.taskRef) ?? [];
    if (markerMatches.length > 1) {
      report.duplicateTaskRefs.push(task.taskRef);
      report.items.push({
        taskRef: task.taskRef,
        action: "conflict",
        detail: `Stable task marker appears on ${markerMatches.length} GitHub issues.`,
      });
      continue;
    }

    const issueNumber = explicit?.issue;
    const issue =
      issueNumber !== undefined
        ? issueByNumber(issues, issueNumber)
        : markerMatches[0];
    const relation = explicit?.relation ?? "canonical";
    if (issueNumber !== undefined) {
      const owner = mappedNumbers.get(issueNumber) ?? [];
      owner.push(task.taskRef);
      mappedNumbers.set(issueNumber, owner);
      if (owner.length > 1 && relation === "canonical") {
        report.items.push({
          taskRef: task.taskRef,
          action: "conflict",
          issueNumber,
          relation,
          detail: `Issue #${issueNumber} has multiple canonical task owners: ${owner.join(", ")}.`,
        });
        continue;
      }
    }

    if (!issue) {
      if (options.apply && options.client && options.repository) {
        const created = await createIssue(
          options.client,
          options.repository,
          task,
          issueStatusForTask(task, relation),
        );
        report.items.push({
          taskRef: task.taskRef,
          action: "create",
          issueNumber: created.number,
          relation,
          detail: `Created issue for ${lifecycleForTask(task)} task.`,
        });
      } else {
        report.items.push({
          taskRef: task.taskRef,
          action: "create",
          relation,
          detail: `Would create issue for ${lifecycleForTask(task)} task.`,
        });
      }
      continue;
    }

    const marker = markerForTask(task.taskRef);
    const issueHasMarker = marker.test(issue.body);
    if (issueNumber !== undefined && issueHasMarker) {
      const issueMarkersForBody = allTaskMarkers(issue.body).filter(
        (ref) => ref === task.taskRef,
      );
      if (issueMarkersForBody.length > 1) {
        report.items.push({
          taskRef: task.taskRef,
          action: "conflict",
          issueNumber: issue.number,
          relation,
          detail: "The mapped issue contains duplicate task markers.",
        });
        continue;
      }
    }

    const status = issueStatusForTask(task, relation);
    const body = updateManagedIssueBody(
      issue.body,
      task.taskRef,
      status,
      issueLink(issue),
    );
    const bodyChanged = body !== issue.body;
    const lifecycle = lifecycleForTask(task);
    const targetState =
      lifecycle === "open" || lifecycle === "closed" ? lifecycle : undefined;
    const stateChanged =
      relation === "canonical" &&
      targetState !== undefined &&
      issue.state !== targetState;
    if (!bodyChanged && !stateChanged) {
      report.items.push({
        taskRef: task.taskRef,
        action: "skip",
        issueNumber: issue.number,
        relation,
        detail: "Existing marker and lifecycle state already agree.",
      });
      continue;
    }

    if (options.apply && options.client && options.repository) {
      await updateIssue(
        options.client,
        options.repository,
        issue,
        body,
        stateChanged ? targetState : undefined,
      );
    }
    issue.body = body;
    if (stateChanged && targetState) issue.state = targetState;
    report.items.push({
      taskRef: task.taskRef,
      action: stateChanged
        ? targetState === "closed"
          ? "close"
          : "open"
        : "update",
      issueNumber: issue.number,
      relation,
      detail: options.apply
        ? "Updated managed cross-link and lifecycle state."
        : "Would update managed cross-link and lifecycle state.",
    });
  }

  const managedIssueNumbers = new Set(
    [...markers.values()].flat().map((issue) => issue.number),
  );
  report.unmatchedIssues = issues
    .filter((issue) => !managedIssueNumbers.has(issue.number))
    .map((issue) => issue.number)
    .sort((a, b) => a - b);
  return report;
}

export function formatReconciliationReport(
  report: ReconciliationReport,
  apply: boolean,
): string {
  const count = (action: ReconciliationAction): number =>
    report.items.filter((item) => item.action === action).length;
  const lines = [
    "# GitHub project-task reconciliation",
    "",
    `Mode: **${apply ? "apply" : "dry-run"}**`,
    "",
    `- Create: ${count("create")}`,
    `- Update: ${count("update")}`,
    `- Open: ${count("open")}`,
    `- Close: ${count("close")}`,
    `- Exceptions: ${count("exception")}`,
    `- Deferred drafts: ${count("defer")}`,
    `- Conflicts: ${count("conflict")}`,
    `- Unmatched historical issues: ${report.unmatchedIssues.length}`,
    "",
    "## Actions and exceptions",
    "",
  ];
  for (const item of report.items) {
    const issue = item.issueNumber ? ` issue #${item.issueNumber}` : "";
    lines.push(
      `- ${item.action.toUpperCase()} ${item.taskRef}${issue}: ${item.detail}`,
    );
  }
  if (report.unmatchedIssues.length > 0) {
    lines.push(
      "",
      `Unmatched historical issues (preserved): ${report.unmatchedIssues.map((number) => `#${number}`).join(", ")}`,
    );
  }
  return `${lines.join("\n")}\n`;
}

async function loadJson<T>(path: string): Promise<T> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as T;
  } catch {
    throw new Error(`Unable to read valid JSON from ${path}.`);
  }
}

async function workspacePath(input: string): Promise<string> {
  if (input.startsWith("/")) return input;
  const candidates = [
    resolve(process.cwd(), input),
    resolve(fileURLToPath(new URL("../../", import.meta.url)), input),
  ];
  for (const candidate of candidates) {
    try {
      await access(candidate);
      return candidate;
    } catch {
      // Try the repository root when pnpm changes the package cwd.
    }
  }
  return candidates[0];
}

function usage(): string {
  return [
    "Usage: pnpm run github:tasks [options]",
    "",
    "Reconcile accepted project tasks with all GitHub issues.",
    "",
    "Options:",
    `  --tasks <path>       Task inventory JSON (default: ${DEFAULT_TASKS_PATH})`,
    `  --mapping <path>     Explicit mapping JSON (default: ${DEFAULT_MAPPING_PATH})`,
    "  --repo <owner/name>  GitHub repository",
    "  --report <path>      Write a safe Markdown report",
    "  --apply              Create/update/close issues; dry-run is the default",
    "  --help               Show this help",
  ].join("\n");
}

type Options = {
  tasksPath: string;
  mappingPath: string;
  reportPath?: string;
  repository: Repository;
  apply: boolean;
};

function parseOptions(argv: string[]): Options | null {
  let tasksPath = DEFAULT_TASKS_PATH;
  let mappingPath = DEFAULT_MAPPING_PATH;
  let reportPath: string | undefined;
  let repository = parseRepository(DEFAULT_REPOSITORY);
  let apply = false;
  const value = (index: number, option: string): string => {
    const result = argv[index + 1];
    if (!result || result.startsWith("--")) {
      throw new UsageError(`${option} requires a value.\n\n${usage()}`);
    }
    return result;
  };

  for (let index = 0; index < argv.length; index += 1) {
    switch (argv[index]) {
      case "--help":
      case "-h":
        return null;
      case "--tasks":
        tasksPath = value(index, "--tasks");
        index += 1;
        break;
      case "--mapping":
        mappingPath = value(index, "--mapping");
        index += 1;
        break;
      case "--report":
        reportPath = value(index, "--report");
        index += 1;
        break;
      case "--repo":
        repository = parseRepository(value(index, "--repo"));
        index += 1;
        break;
      case "--apply":
        apply = true;
        break;
      default:
        throw new UsageError(`Unknown option "${argv[index]}".\n\n${usage()}`);
    }
  }
  return { tasksPath, mappingPath, reportPath, repository, apply };
}

async function run(options: Options): Promise<number> {
  const tasksPath = await workspacePath(options.tasksPath);
  const mappingPath = await workspacePath(options.mappingPath);
  const inventory = await loadJson<{ tasks: TaskRecord[] }>(tasksPath);
  const mappings = await loadJson<TaskMappingFile>(mappingPath);
  if (!Array.isArray(inventory.tasks)) {
    throw new Error("Task inventory must contain a tasks array.");
  }
  const client = createGithubIssueClient(createGithubClient());
  const issues = await listAllGithubIssues(client, options.repository);
  const report = await reconcileTasks(inventory.tasks, issues, mappings, {
    client,
    repository: options.repository,
    apply: options.apply,
  });
  const formatted = formatReconciliationReport(report, options.apply);
  if (options.reportPath) {
    await writeFile(await workspacePath(options.reportPath), formatted, "utf8");
  }
  process.stdout.write(formatted);
  return report.items.some((item) => item.action === "conflict") ? 1 : 0;
}

async function main(): Promise<void> {
  try {
    const argv = process.argv.slice(2);
    if (argv[0] === "--") argv.shift();
    const options = parseOptions(argv);
    if (!options) {
      console.log(usage());
      return;
    }
    process.exitCode = await run(options);
  } catch (error) {
    if (error instanceof UsageError) {
      console.error(error.message);
    } else {
      console.error(
        `GitHub task reconciliation could not complete: ${
          error instanceof Error ? error.message : "unknown error"
        }`,
      );
    }
    process.exitCode = 2;
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === new URL(import.meta.url).pathname
) {
  void main();
}
