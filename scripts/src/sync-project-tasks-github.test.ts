import assert from "node:assert/strict";
import { test } from "node:test";
import {
  formatReconciliationReport,
  lifecycleForTask,
  listAllGithubIssues,
  reconcileTasks,
  updateManagedIssueBody,
  type GithubIssue,
  type GithubIssueClient,
  type TaskRecord,
} from "./sync-project-tasks-github.js";

const repository = { owner: "owner", name: "repository" };

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function task(
  taskRef: string,
  state: string,
  title = `Task ${taskRef}`,
): TaskRecord {
  return { taskRef, state, title };
}

test("normalizes accepted, active, completed, and deferred states", () => {
  assert.equal(lifecycleForTask(task("#1", "MAIN_PENDING")), "open");
  assert.equal(lifecycleForTask(task("#2", "IN_PROGRESS")), "open");
  assert.equal(lifecycleForTask(task("#3", "QUEUED")), "open");
  assert.equal(lifecycleForTask(task("#4", "IMPLEMENTED")), "closed");
  assert.equal(lifecycleForTask(task("#5", "MERGED")), "closed");
  assert.equal(lifecycleForTask(task("#6", "PROPOSED")), "deferred");
  assert.equal(lifecycleForTask(task("#7", "CANCELLED")), "deferred");
  assert.equal(lifecycleForTask(task("#8", "unknown")), "invalid");
});

test("lists every issue page with state=all and filters pull requests", async () => {
  const paths: string[] = [];
  const firstPage = Array.from({ length: 100 }, (_, index) => ({
    number: index + 1,
    title: `Issue ${index + 1}`,
    body: "",
    state: index === 0 ? "closed" : "open",
    ...(index === 1 ? { pull_request: { url: "hidden" } } : {}),
  }));
  const client: GithubIssueClient = {
    request: async (path) => {
      paths.push(path);
      return response(
        /page=1(?:&|$)/.test(path)
          ? firstPage
          : [
              {
                number: 101,
                title: "Last issue",
                body: "",
                state: "closed",
              },
            ],
      );
    },
  };

  const issues = await listAllGithubIssues(client, repository);

  assert.equal(issues.length, 100);
  assert.equal(
    issues.some((issue) => issue.number === 2),
    false,
  );
  assert.match(paths[0], /state=all/);
  assert.match(paths[1], /page=2/);
});

test("updates only its managed block and preserves human-authored issue text", () => {
  const original = [
    "Human acceptance notes and history stay intact.",
    "",
    "<!-- replit-task-sync:start task=#12 -->",
    "Replit task: #12",
    "Status: open",
    "Cross-link: old",
    "<!-- replit-task-sync:end -->",
    "",
  ].join("\n");

  const updated = updateManagedIssueBody(
    original,
    "#12",
    "closed",
    "https://github.com/owner/repository/issues/4",
  );

  assert.match(updated, /Human acceptance notes and history stay intact\./);
  assert.match(updated, /Status: closed/);
  assert.match(
    updated,
    /Cross-link: https:\/\/github\.com\/owner\/repository\/issues\/4/,
  );
  assert.equal((updated.match(/replit-task-sync:start/g) ?? []).length, 1);
});

test("dry-run reports duplicate markers, parent exceptions, deferred drafts, and creates without mutating", async () => {
  const issues: GithubIssue[] = [
    {
      number: 4,
      title: "Canonical",
      body: "Human text",
      state: "open",
    },
    {
      number: 5,
      title: "Duplicate one",
      body: "Replit task: #2",
      state: "open",
    },
    {
      number: 6,
      title: "Duplicate two",
      body: "Replit task: #2",
      state: "open",
    },
  ];
  let requests = 0;
  const report = await reconcileTasks(
    [task("#1", "MERGED"), task("#2", "MERGED"), task("#3", "PROPOSED")],
    issues,
    {
      mappings: {
        "#1": { issue: 4, relation: "parent" },
      },
    },
    {
      client: {
        request: async () => {
          requests += 1;
          return response({});
        },
      },
      repository,
    },
  );

  assert.equal(requests, 0);
  assert.deepEqual(report.duplicateTaskRefs, ["#2"]);
  assert.deepEqual(
    report.items.map((item) => item.action),
    ["defer", "update", "conflict"],
  );
  assert.match(
    formatReconciliationReport(report, false),
    /Mode: \*\*dry-run\*\*/,
  );
});

test("apply creates missing issues and closes canonical completed issues", async () => {
  const requests: Array<{ path: string; method?: string; body?: string }> = [];
  const client: GithubIssueClient = {
    request: async (path, init) => {
      requests.push({ path, ...init });
      if (init?.method === "POST") {
        const body = JSON.parse(init.body ?? "{}") as { body?: string };
        return response({
          number: 9,
          title: "Created task",
          body: body.body ?? "",
          state: "open",
          html_url: "https://github.com/owner/repository/issues/9",
        });
      }
      return response({});
    },
  };

  const report = await reconcileTasks(
    [task("#1", "MERGED"), task("#2", "IN_PROGRESS")],
    [
      {
        number: 4,
        title: "Existing",
        body: "Human notes",
        state: "open",
        htmlUrl: "https://github.com/owner/repository/issues/4",
      },
    ],
    { mappings: { "#1": { issue: 4, relation: "canonical" } } },
    { client, repository, apply: true },
  );

  assert.deepEqual(
    report.items.map((item) => item.action),
    ["close", "create"],
  );
  assert.equal(requests.length, 2);
  assert.equal(requests[0].method, "PATCH");
  assert.match(requests[0].body ?? "", /"state":"closed"/);
  assert.equal(requests[1].method, "POST");
  assert.match(requests[1].body ?? "", /Replit task #2/);
});
