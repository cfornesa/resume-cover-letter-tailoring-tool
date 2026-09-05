import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { test } from "node:test";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import type { ReplitConnectors } from "@replit/connectors-sdk";
import {
  checkEntrypoint,
  compareSnapshots,
  createGithubClient,
  decodeBase64Content,
  formatGithubSummary,
  githubParityExitCode,
  gitBlobSha,
  publishGithubSummary,
  snapshotWorkspace,
  snapshotRemote,
  validateParityWorkflowPath,
  type GithubClient,
  type RemoteSnapshot,
  type WorkspaceSnapshot,
} from "./check-github-parity.js";

const repository = { owner: "owner", name: "repository" };

type CiWrapperResult = {
  status: number | null;
  output: string;
  forwardedArguments: string[];
};

async function runCiWrapper(
  argumentsToForward: string[],
  githubSha?: string,
): Promise<CiWrapperResult> {
  const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
  const packageJson = JSON.parse(
    await readFile(join(projectRoot, "package.json"), "utf8"),
  ) as { scripts: { "github:parity:ci": string } };
  const fakePnpmRoot = await mkdtemp(join(tmpdir(), "github-parity-ci-"));
  const fakePnpm = join(fakePnpmRoot, "pnpm");
  const forwardedArgumentsPath = join(fakePnpmRoot, "arguments");

  await writeFile(
    fakePnpm,
    [
      "#!/bin/sh",
      'printf "%s\\n" "$@" > "$FAKE_PNPM_ARGUMENTS"',
      "",
    ].join("\n"),
  );
  await chmod(fakePnpm, 0o755);

  try {
    const shellQuote = (value: string): string =>
      `'${value.replaceAll("'", "'\\''")}'`;
    const result = spawnSync(
      "sh",
      [
        "-c",
        [
          packageJson.scripts["github:parity:ci"],
          ...argumentsToForward.map(shellQuote),
        ].join(" "),
      ],
      {
        cwd: projectRoot,
        encoding: "utf8",
        env: {
          ...process.env,
          GITHUB_SHA: githubSha ?? "",
          FAKE_PNPM_ARGUMENTS: forwardedArgumentsPath,
          PATH: `${fakePnpmRoot}:${process.env.PATH ?? ""}`,
        },
      },
    );

    let forwardedArguments: string[] = [];
    try {
      forwardedArguments = (await readFile(forwardedArgumentsPath, "utf8"))
        .trimEnd()
        .split("\n");
    } catch (error) {
      if (
        !error ||
        typeof error !== "object" ||
        !("code" in error) ||
        error.code !== "ENOENT"
      ) {
        throw error;
      }
    }

    return {
      status: result.status,
      output: `${result.stdout}${result.stderr}`,
      forwardedArguments,
    };
  } finally {
    await rm(fakePnpmRoot, { recursive: true, force: true });
  }
}

async function temporaryRepository(): Promise<string> {
  const repositoryRoot = await mkdtemp(
    join(tmpdir(), "github-parity-workflow-"),
  );
  await mkdir(join(repositoryRoot, ".github", "workflows"), {
    recursive: true,
  });
  return repositoryRoot;
}

test("the CI parity wrapper requires GITHUB_SHA before invoking parity", async () => {
  const result = await runCiWrapper([]);

  assert.equal(result.status, 2);
  assert.match(result.output, /GITHUB_SHA is required in CI/);
  assert.deepEqual(result.forwardedArguments, []);
});

test("the CI parity wrapper forwards supported options and keeps GITHUB_SHA authoritative", async () => {
  const result = await runCiWrapper(
    [
      "--",
      "--repo",
      "owner/repository",
      "--summary",
      "summary.md",
      "--entrypoint",
      "artifacts/resume-tailoring/index.html",
      "--ref",
      "caller-selected-ref",
    ],
    "ci-commit-sha",
  );

  assert.equal(result.status, 0);
  assert.deepEqual(result.forwardedArguments, [
    "run",
    "github:parity",
    "--",
    "--repo",
    "owner/repository",
    "--summary",
    "summary.md",
    "--entrypoint",
    "artifacts/resume-tailoring/index.html",
    "--ref",
    "caller-selected-ref",
    "--ref",
    "ci-commit-sha",
  ]);
});

function connectorFor(response: {
  ok: boolean;
  status?: number;
  statusText?: string;
  body: unknown;
}): ReplitConnectors {
  return {
    proxy: async () => ({
      ok: response.ok,
      status: response.status ?? 200,
      statusText: response.statusText ?? "OK",
      json: async () => response.body,
    }),
  } as unknown as ReplitConnectors;
}

test("requires the parity workflow at the GitHub Actions workflow path", async () => {
  const repositoryRoot = await temporaryRepository();

  try {
    await writeFile(
      join(repositoryRoot, ".github", "workflows", "github-parity.yml"),
      "name: GitHub parity\n",
    );

    await assert.doesNotReject(() =>
      validateParityWorkflowPath(repositoryRoot),
    );
  } finally {
    await rm(repositoryRoot, { recursive: true, force: true });
  }
});

test("reports a parity workflow accidentally placed outside workflows", async () => {
  const repositoryRoot = await temporaryRepository();

  try {
    await writeFile(
      join(repositoryRoot, ".github", "github-parity.yml"),
      "name: GitHub parity\n",
    );

    await assert.rejects(
      validateParityWorkflowPath(repositoryRoot),
      /GitHub parity workflow is misplaced at \.github\/github-parity\.yml; expected it at \.github\/workflows\/github-parity\.yml/,
    );
  } finally {
    await rm(repositoryRoot, { recursive: true, force: true });
  }
});

test("reports when the parity workflow is missing from the required path", async () => {
  const repositoryRoot = await temporaryRepository();

  try {
    await assert.rejects(
      validateParityWorkflowPath(repositoryRoot),
      /GitHub parity workflow is required at \.github\/workflows\/github-parity\.yml/,
    );
  } finally {
    await rm(repositoryRoot, { recursive: true, force: true });
  }
});

test("rejects malformed options before attempting GitHub access", async () => {
  const repositoryRoot = await mkdtemp(
    join(tmpdir(), "github-parity-options-command-"),
  );
  const gitInit = spawnSync("git", ["init", "--quiet"], {
    cwd: repositoryRoot,
    encoding: "utf8",
  });
  assert.equal(gitInit.status, 0, gitInit.stderr);

  try {
    await mkdir(join(repositoryRoot, ".github", "workflows"), {
      recursive: true,
    });
    await writeFile(
      join(repositoryRoot, ".github", "workflows", "github-parity.yml"),
      "name: GitHub parity\n",
    );

    const scriptsRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
    const parityScript = resolve(scriptsRoot, "src/check-github-parity.ts");
    const tsxBinary = resolve(scriptsRoot, "node_modules/.bin/tsx");
    const cases = [
      {
        args: ["--repo", "not-a-repository"],
        error: /Invalid repository "not-a-repository"\. Use the owner\/name form\./,
      },
      {
        args: ["--ref"],
        error: /--ref requires a value\./,
      },
      {
        args: ["--entrypoint", "../outside"],
        error: /Invalid repository path "\.\.\/outside"\./,
      },
    ];

    for (const testCase of cases) {
      const result = spawnSync(tsxBinary, [parityScript, ...testCase.args], {
        cwd: repositoryRoot,
        encoding: "utf8",
        env: {
          ...process.env,
          GITHUB_ACTIONS: "true",
          GITHUB_TOKEN: "",
        },
      });
      const output = `${result.stdout}${result.stderr}`;

      assert.equal(result.status, 2, testCase.args.join(" "));
      assert.match(output, testCase.error);
      assert.match(output, /Usage: pnpm run github:parity \[options\]/);
      assert.doesNotMatch(
        output,
        /GITHUB_TOKEN is required|GitHub API request failed|https:\/\/api\.github\.com/,
      );
    }
  } finally {
    await rm(repositoryRoot, { recursive: true, force: true });
  }
});

test("the parity command rejects a misplaced workflow before remote access", async () => {
  const repositoryRoot = await mkdtemp(
    join(tmpdir(), "github-parity-command-"),
  );
  const gitInit = spawnSync("git", ["init", "--quiet"], {
    cwd: repositoryRoot,
    encoding: "utf8",
  });
  assert.equal(gitInit.status, 0, gitInit.stderr);

  try {
    await mkdir(join(repositoryRoot, ".github"), { recursive: true });
    await writeFile(
      join(repositoryRoot, ".github", "github-parity.yml"),
      "name: GitHub parity\n",
    );
    const summaryFile = join(repositoryRoot, "summary.md");

    const scriptsRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
    const parityScript = resolve(scriptsRoot, "src/check-github-parity.ts");
    const tsxBinary = resolve(scriptsRoot, "node_modules/.bin/tsx");
    const result = spawnSync(
      tsxBinary,
      [parityScript, "--summary", summaryFile],
      {
        cwd: repositoryRoot,
        encoding: "utf8",
        env: {
          ...process.env,
          GITHUB_ACTIONS: "true",
          GITHUB_TOKEN: "",
        },
      },
    );
    const output = `${result.stdout}${result.stderr}`;

    assert.equal(result.status, 2);
    assert.match(
      output,
      /GitHub parity workflow is misplaced at \.github\/github-parity\.yml; expected it at \.github\/workflows\/github-parity\.yml/,
    );
    const summary = await readFile(summaryFile, "utf8");
    assert.match(summary, /\*\*Result: failed\*\*/);
    assert.match(summary, /### Workflow location/);
    assert.match(
      summary,
      /Expected path: `\.github\/workflows\/github-parity\.yml`/,
    );
    assert.match(summary, /Actual path: `\.github\/github-parity\.yml`/);
    assert.doesNotMatch(
      output,
      /GITHUB_TOKEN is required|GitHub API request failed|401 Unauthorized/,
    );
  } finally {
    await rm(repositoryRoot, { recursive: true, force: true });
  }
});

test("publishes a missing workflow location in the parity summary", () => {
  const summary = formatGithubSummary({
    missingOnGitHub: [],
    extraOnGitHub: [],
    mismatched: [],
    unreadable: [],
    unsupported: [],
    byteCheckFailures: [],
    workflowLocation: {
      expectedPath: ".github/workflows/github-parity.yml",
      actualPath: undefined,
    },
  });

  assert.equal(
    githubParityExitCode({
      missingOnGitHub: [],
      extraOnGitHub: [],
      mismatched: [],
      unreadable: [],
      unsupported: [],
      byteCheckFailures: [],
      workflowLocation: {
        expectedPath: ".github/workflows/github-parity.yml",
        actualPath: undefined,
      },
    }),
    1,
  );
  assert.match(summary, /### Workflow location/);
  assert.match(
    summary,
    /Expected path: `\.github\/workflows\/github-parity\.yml`/,
  );
  assert.match(summary, /Actual path: _Missing\._/);
});

test("the parity command publishes repository discovery failures before remote access", async () => {
  const repositoryRoot = await mkdtemp(
    join(tmpdir(), "github-parity-no-repository-"),
  );

  try {
    const summaryFile = join(repositoryRoot, "summary.md");
    const scriptsRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
    const parityScript = resolve(scriptsRoot, "src/check-github-parity.ts");
    const tsxBinary = resolve(scriptsRoot, "node_modules/.bin/tsx");
    const result = spawnSync(
      tsxBinary,
      [parityScript, "--summary", summaryFile],
      {
        cwd: repositoryRoot,
        encoding: "utf8",
        env: {
          ...process.env,
          GITHUB_ACTIONS: "true",
          GITHUB_TOKEN: "",
        },
      },
    );
    const output = `${result.stdout}${result.stderr}`;

    assert.equal(result.status, 2);
    assert.match(
      output,
      /Parity check could not complete: git rev-parse failed: fatal: not a git repository/,
    );
    assert.doesNotMatch(
      output,
      /GITHUB_TOKEN is required|GitHub API request failed|401 Unauthorized/,
    );

    const summary = await readFile(summaryFile, "utf8");
    assert.match(summary, /\*\*Result: failed\*\*/);
    assert.match(summary, /### Repository discovery/);
    assert.match(
      summary,
      /Error: `git rev-parse failed: fatal: not a git repository/,
    );
  } finally {
    await rm(repositoryRoot, { recursive: true, force: true });
  }
});

test("the parity command publishes a missing workflow location before remote access", async () => {
  const repositoryRoot = await mkdtemp(
    join(tmpdir(), "github-parity-missing-command-"),
  );
  const gitInit = spawnSync("git", ["init", "--quiet"], {
    cwd: repositoryRoot,
    encoding: "utf8",
  });
  assert.equal(gitInit.status, 0, gitInit.stderr);

  try {
    const summaryFile = join(repositoryRoot, "summary.md");
    const scriptsRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
    const parityScript = resolve(scriptsRoot, "src/check-github-parity.ts");
    const tsxBinary = resolve(scriptsRoot, "node_modules/.bin/tsx");
    const result = spawnSync(
      tsxBinary,
      [parityScript, "--summary", summaryFile],
      {
        cwd: repositoryRoot,
        encoding: "utf8",
        env: {
          ...process.env,
          GITHUB_ACTIONS: "true",
          GITHUB_TOKEN: "",
        },
      },
    );
    const output = `${result.stdout}${result.stderr}`;

    assert.equal(result.status, 2);
    assert.match(
      output,
      /GitHub parity workflow is required at \.github\/workflows\/github-parity\.yml/,
    );
    const summary = await readFile(summaryFile, "utf8");
    assert.match(summary, /### Workflow location/);
    assert.match(
      summary,
      /Expected path: `\.github\/workflows\/github-parity\.yml`/,
    );
    assert.match(summary, /Actual path: _Missing\._/);
    assert.doesNotMatch(
      output,
      /GITHUB_TOKEN is required|GitHub API request failed|401 Unauthorized/,
    );
  } finally {
    await rm(repositoryRoot, { recursive: true, force: true });
  }
});

test("excludes transient Replit chat uploads while retaining real untracked files", async () => {
  const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
  const repositoryRoot = await mkdtemp(
    join(tmpdir(), "github-parity-attachments-"),
  );
  const gitInit = spawnSync("git", ["init", "--quiet"], {
    cwd: repositoryRoot,
    encoding: "utf8",
  });

  try {
    assert.equal(gitInit.status, 0, gitInit.stderr);
    await writeFile(
      join(repositoryRoot, ".gitignore"),
      await readFile(join(projectRoot, ".gitignore"), "utf8"),
    );
    await mkdir(join(repositoryRoot, "attached_assets"), { recursive: true });
    await writeFile(
      join(repositoryRoot, "attached_assets", "chat-upload.png"),
      "transient attachment",
    );
    await writeFile(
      join(repositoryRoot, "real-project-drift.txt"),
      "untracked project file",
    );

    const workspace = await snapshotWorkspace(repositoryRoot);

    assert.equal(workspace.files.has("attached_assets/chat-upload.png"), false);
    assert.equal(workspace.files.has("real-project-drift.txt"), true);
    assert.equal(
      [...workspace.unreadable.keys()].some((path) =>
        path.startsWith("attached_assets/"),
      ),
      false,
    );

    const comparison = compareSnapshots(workspace, {
      files: new Map([
        [".gitignore", workspace.files.get(".gitignore")?.sha ?? ""],
      ]),
      unsupported: [],
    });
    assert.deepEqual(comparison.missingOnGitHub, ["real-project-drift.txt"]);
    assert.equal(
      githubParityExitCode({
        ...comparison,
        unreadable: [...workspace.unreadable.keys()],
        unsupported: [],
        byteCheckFailures: [],
      }),
      1,
    );
  } finally {
    await rm(repositoryRoot, { recursive: true, force: true });
  }
});

test("retains tracked project assets under the ignored attachment directory", async () => {
  const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
  const repositoryRoot = await mkdtemp(
    join(tmpdir(), "github-parity-tracked-attachments-"),
  );
  const gitInit = spawnSync("git", ["init", "--quiet"], {
    cwd: repositoryRoot,
    encoding: "utf8",
  });

  try {
    assert.equal(gitInit.status, 0, gitInit.stderr);
    await writeFile(
      join(repositoryRoot, ".gitignore"),
      await readFile(join(projectRoot, ".gitignore"), "utf8"),
    );
    await mkdir(join(repositoryRoot, "attached_assets"), { recursive: true });

    const originalBytes = Buffer.from("committed project asset");
    const changedBytes = Buffer.from("edited project asset");
    const assetPath = join(
      repositoryRoot,
      "attached_assets",
      "project-asset.txt",
    );
    await writeFile(assetPath, originalBytes);
    const gitAdd = spawnSync(
      "git",
      ["add", "--force", "--", "attached_assets/project-asset.txt"],
      {
        cwd: repositoryRoot,
        encoding: "utf8",
      },
    );
    assert.equal(gitAdd.status, 0, gitAdd.stderr);
    await writeFile(assetPath, changedBytes);

    const workspace = await snapshotWorkspace(repositoryRoot);
    const assetRepositoryPath = "attached_assets/project-asset.txt";

    assert.equal(
      workspace.files.get(assetRepositoryPath)?.bytes.equals(changedBytes),
      true,
    );

    const comparison = compareSnapshots(workspace, {
      files: new Map([
        [".gitignore", workspace.files.get(".gitignore")?.sha ?? ""],
        [assetRepositoryPath, gitBlobSha(originalBytes)],
      ]),
      unsupported: [],
    });
    assert.deepEqual(comparison.missingOnGitHub, []);
    assert.deepEqual(comparison.mismatched, [assetRepositoryPath]);
    assert.equal(
      githubParityExitCode({
        ...comparison,
        unreadable: [...workspace.unreadable.keys()],
        unsupported: [],
        byteCheckFailures: [],
      }),
      1,
    );
  } finally {
    await rm(repositoryRoot, { recursive: true, force: true });
  }
});

test("the parity CLI reports edited bytes for a force-tracked ignored asset", async () => {
  const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
  const repositoryRoot = await mkdtemp(
    join(tmpdir(), "github-parity-cli-tracked-attachments-"),
  );
  const gitInit = spawnSync("git", ["init", "--quiet"], {
    cwd: repositoryRoot,
    encoding: "utf8",
  });

  try {
    assert.equal(gitInit.status, 0, gitInit.stderr);
    const gitignore = await readFile(join(projectRoot, ".gitignore"));
    const workflow = Buffer.from("name: GitHub parity\n");
    const originalBytes = Buffer.from("committed project asset");
    const changedBytes = Buffer.from("edited project asset");
    const assetRepositoryPath = "attached_assets/project-asset.txt";
    const assetPath = join(repositoryRoot, assetRepositoryPath);
    const summaryFile = join(repositoryRoot, "summary.md");
    const fetchPreload = join(repositoryRoot, "github-fixture.cjs");

    await writeFile(join(repositoryRoot, ".gitignore"), gitignore);
    await mkdir(join(repositoryRoot, ".github", "workflows"), {
      recursive: true,
    });
    await writeFile(
      join(repositoryRoot, ".github", "workflows", "github-parity.yml"),
      workflow,
    );
    await mkdir(join(repositoryRoot, "attached_assets"), { recursive: true });
    await writeFile(assetPath, originalBytes);

    const gitAdd = spawnSync(
      "git",
      [
        "add",
        "--",
        ".gitignore",
        ".github/workflows/github-parity.yml",
      ],
      {
        cwd: repositoryRoot,
        encoding: "utf8",
      },
    );
    assert.equal(gitAdd.status, 0, gitAdd.stderr);
    const forceGitAdd = spawnSync(
      "git",
      ["add", "--force", "--", assetRepositoryPath],
      {
        cwd: repositoryRoot,
        encoding: "utf8",
      },
    );
    assert.equal(forceGitAdd.status, 0, forceGitAdd.stderr);
    await writeFile(assetPath, changedBytes);

    const remoteTree = {
      truncated: false,
      tree: [
        {
          path: ".gitignore",
          type: "blob",
          sha: gitBlobSha(gitignore),
        },
        {
          path: ".github/workflows/github-parity.yml",
          type: "blob",
          sha: gitBlobSha(workflow),
        },
        {
          path: assetRepositoryPath,
          type: "blob",
          sha: gitBlobSha(originalBytes),
        },
      ],
    };
    await writeFile(
      fetchPreload,
      [
        `const remoteTree = ${JSON.stringify(remoteTree)};`,
        `const assetContent = ${JSON.stringify(originalBytes.toString("base64"))};`,
        "globalThis.fetch = async (input) => {",
        "  const url = String(input);",
        "  if (url.includes('/git/trees/')) {",
        "    return new Response(JSON.stringify(remoteTree), {",
        "      status: 200,",
        "      headers: { 'content-type': 'application/json' },",
        "    });",
        "  }",
        "  if (url.includes('/contents/attached_assets/project-asset.txt')) {",
        "    return new Response(JSON.stringify({",
        "      type: 'file',",
        "      encoding: 'base64',",
        "      content: assetContent,",
        "    }), {",
        "      status: 200,",
        "      headers: { 'content-type': 'application/json' },",
        "    });",
        "  }",
        "  throw new Error(`Unexpected GitHub fixture request: ${url}`);",
        "};",
        "",
      ].join("\n"),
    );

    const scriptsRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
    const parityScript = resolve(scriptsRoot, "src/check-github-parity.ts");
    const tsxBinary = resolve(scriptsRoot, "node_modules/.bin/tsx");
    const result = spawnSync(
      tsxBinary,
      [
        parityScript,
        "--repo",
        "owner/repository",
        "--ref",
        "main",
        "--entrypoint",
        assetRepositoryPath,
        "--summary",
        summaryFile,
      ],
      {
        cwd: repositoryRoot,
        encoding: "utf8",
        env: {
          ...process.env,
          GITHUB_ACTIONS: "true",
          GITHUB_TOKEN: "fixture-token",
          NODE_OPTIONS: `--require ${fetchPreload}`,
        },
      },
    );
    const output = `${result.stdout}${result.stderr}`;
    const summary = await readFile(summaryFile, "utf8");

    assert.equal(result.status, 1, output);
    assert.match(output, /Mismatched Git blob SHAs \(1\):/);
    assert.match(output, /attached_assets\/project-asset\.txt/);
    assert.match(output, /FAIL attached_assets\/project-asset\.txt/);
    assert.match(summary, /\*\*Result: failed\*\*/);
    assert.match(summary, /### Mismatched Git blob SHAs \(1\)/);
    assert.match(summary, /### Byte-check failures \(1\)/);
    assert.match(summary, /`attached_assets\/project-asset\.txt`/);
  } finally {
    await rm(repositoryRoot, { recursive: true, force: true });
  }
});

test("selects the local connector outside Actions and the fetch client in Actions", async () => {
  const localCalls: unknown[][] = [];
  const localClient: GithubClient = {
    proxy: async (...args) => {
      localCalls.push(args);
      return new Response("{}", { status: 200 });
    },
  };
  const localSelected = createGithubClient(
    { GITHUB_ACTIONS: "false", GITHUB_TOKEN: "ci-token" },
    { localClient },
  );

  assert.equal(localSelected, localClient);
  await localSelected.proxy("github", "/local");
  assert.deepEqual(localCalls, [["github", "/local"]]);

  const requests: Array<{ input: string; init?: RequestInit }> = [];
  const actionsSelected = createGithubClient(
    { GITHUB_ACTIONS: "true", GITHUB_TOKEN: " ci-token " },
    {
      localClient,
      fetchImplementation: async (input, init) => {
        requests.push({ input: String(input), init });
        return new Response("{}", { status: 200 });
      },
    },
  );

  assert.notEqual(actionsSelected, localClient);
  await actionsSelected.proxy("github", "/ci");
  assert.equal(requests.length, 1);
});

test("sends only GitHub API headers plus the short-lived CI bearer token", async () => {
  let request: { input: string; init?: RequestInit } | undefined;
  const client = createGithubClient(
    { GITHUB_ACTIONS: "true", GITHUB_TOKEN: "ci-token" },
    {
      fetchImplementation: async (input, init) => {
        request = { input: String(input), init };
        return new Response("{}", { status: 200 });
      },
    },
  );

  await client.proxy("github", "/repos/owner/repository/git/trees/main");

  assert.deepEqual(request, {
    input: "https://api.github.com/repos/owner/repository/git/trees/main",
    init: {
      headers: {
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        Authorization: "Bearer ci-token",
      },
    },
  });
});

test("missing CI credentials fail with a nonzero result without leaking credentials", () => {
  const scriptsRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const parityScript = resolve(scriptsRoot, "src/check-github-parity.ts");
  const result = spawnSync("pnpm", ["exec", "tsx", parityScript], {
    cwd: scriptsRoot,
    encoding: "utf8",
    env: {
      ...process.env,
      GITHUB_ACTIONS: "true",
      GITHUB_TOKEN: "",
    },
  });
  const output = `${result.stdout}${result.stderr}`;

  assert.equal(result.status, 2);
  assert.match(
    output,
    /GITHUB_TOKEN is required when parity runs in GitHub Actions/,
  );
  assert.doesNotMatch(output, /Bearer|Authorization|ci-token/);
});

function workspaceSnapshot(
  entries: Array<[string, string]>,
): WorkspaceSnapshot {
  return {
    files: new Map(
      entries.map(([path, sha]) => [path, { bytes: Buffer.from(path), sha }]),
    ),
    unreadable: new Map(),
  };
}

test("compares missing, extra, and mismatched paths", () => {
  const workspace = workspaceSnapshot([
    ["same.txt", "same-sha"],
    ["local-only.txt", "local-sha"],
    ["changed.txt", "local-changed-sha"],
  ]);
  const remote: RemoteSnapshot = {
    files: new Map([
      ["same.txt", "same-sha"],
      ["changed.txt", "remote-changed-sha"],
      ["remote-only.txt", "remote-sha"],
    ]),
    unsupported: [],
  };

  assert.deepEqual(compareSnapshots(workspace, remote), {
    missingOnGitHub: ["local-only.txt"],
    extraOnGitHub: ["remote-only.txt"],
    mismatched: ["changed.txt"],
  });
});

test("formats every drift category as a path-only Actions summary", () => {
  const summary = formatGithubSummary({
    missingOnGitHub: ["local-only.txt"],
    extraOnGitHub: ["remote-only.txt"],
    mismatched: ["changed.txt"],
    unreadable: ["unreadable.txt"],
    unsupported: ["submodule"],
    byteCheckFailures: ["artifacts/index.html"],
  });

  assert.match(summary, /\*\*Result: failed\*\*/);
  assert.match(summary, /### Missing on GitHub \(1\)/);
  assert.match(summary, /### Extra in GitHub \(1\)/);
  assert.match(summary, /### Mismatched Git blob SHAs \(1\)/);
  assert.match(summary, /### Unreadable workspace paths \(1\)/);
  assert.match(summary, /### Unsupported GitHub tree entries \(1\)/);
  assert.match(summary, /### Byte-check failures \(1\)/);
  assert.match(summary, /`local-only\.txt`/);
  assert.match(summary, /`artifacts\/index\.html`/);
  assert.doesNotMatch(
    summary,
    /Bearer|Authorization|ci-token|X-GitHub-Api-Version/,
  );
});

test("publishes a failed summary without changing the parity failure status", async () => {
  const report = {
    missingOnGitHub: ["local-only.txt"],
    extraOnGitHub: ["remote-only.txt"],
    mismatched: ["changed.txt"],
    unreadable: ["unreadable.txt"],
    unsupported: ["submodule"],
    byteCheckFailures: ["artifacts/index.html"],
  };
  const summaryDirectory = await mkdtemp(join(tmpdir(), "github-parity-"));
  const summaryFile = join(summaryDirectory, "summary.md");

  try {
    const statusBeforePublishing = githubParityExitCode(report);
    const published = await publishGithubSummary(
      summaryFile,
      formatGithubSummary(report),
    );
    const publishedSummary = await readFile(summaryFile, "utf8");

    assert.equal(published, true);
    assert.equal(statusBeforePublishing, 1);
    assert.equal(githubParityExitCode(report), 1);
    assert.match(publishedSummary, /\*\*Result: failed\*\*/);
    assert.match(publishedSummary, /### Missing on GitHub \(1\)/);
    assert.match(publishedSummary, /### Extra in GitHub \(1\)/);
    assert.match(publishedSummary, /### Mismatched Git blob SHAs \(1\)/);
    assert.match(publishedSummary, /### Unreadable workspace paths \(1\)/);
    assert.match(publishedSummary, /### Unsupported GitHub tree entries \(1\)/);
    assert.match(publishedSummary, /### Byte-check failures \(1\)/);
    assert.match(publishedSummary, /`local-only\.txt`/);
    assert.match(publishedSummary, /`remote-only\.txt`/);
    assert.match(publishedSummary, /`changed\.txt`/);
    assert.match(publishedSummary, /`unreadable\.txt`/);
    assert.match(publishedSummary, /`submodule`/);
    assert.match(publishedSummary, /`artifacts\/index\.html`/);
    assert.doesNotMatch(
      publishedSummary,
      /Bearer|Authorization|ci-token|X-GitHub-Api-Version/,
    );
  } finally {
    await rm(summaryDirectory, { recursive: true, force: true });
  }
});

test("reports a requested summary write failure without exposing its cause", async () => {
  const summaryDirectory = await mkdtemp(join(tmpdir(), "github-parity-"));
  const summaryFile = join(summaryDirectory, "missing", "summary.md");
  const originalError = console.error;
  const errors: string[] = [];
  console.error = (...arguments_: unknown[]) => {
    errors.push(arguments_.join(" "));
  };

  try {
    const published = await publishGithubSummary(
      summaryFile,
      formatGithubSummary({
        missingOnGitHub: [],
        extraOnGitHub: [],
        mismatched: [],
        unreadable: [],
        unsupported: [],
        byteCheckFailures: [],
      }),
    );

    assert.equal(published, false);
    assert.match(
      errors.join("\n"),
      /Unable to write the requested GitHub Actions job summary; CI diagnostics are incomplete/,
    );
    assert.doesNotMatch(
      errors.join("\n"),
      /Bearer|Authorization|ci-token|X-GitHub-Api-Version/,
    );
  } finally {
    console.error = originalError;
    await rm(summaryDirectory, { recursive: true, force: true });
  }
});

test("publishes a passing summary without changing the parity success status", async () => {
  const report = {
    missingOnGitHub: [],
    extraOnGitHub: [],
    mismatched: [],
    unreadable: [],
    unsupported: [],
    byteCheckFailures: [],
  };
  const summaryDirectory = await mkdtemp(join(tmpdir(), "github-parity-"));
  const summaryFile = join(summaryDirectory, "summary.md");

  try {
    const statusBeforePublishing = githubParityExitCode(report);
    const published = await publishGithubSummary(
      summaryFile,
      formatGithubSummary(report),
    );
    const publishedSummary = await readFile(summaryFile, "utf8");

    assert.equal(published, true);
    assert.equal(statusBeforePublishing, 0);
    assert.equal(githubParityExitCode(report), 0);
    assert.match(publishedSummary, /\*\*Result: passed\*\*/);
    assert.match(publishedSummary, /### Missing on GitHub\n\n_None\._/);
    assert.match(publishedSummary, /### Extra in GitHub\n\n_None\._/);
    assert.match(publishedSummary, /### Mismatched Git blob SHAs\n\n_None\._/);
    assert.match(
      publishedSummary,
      /### Unreadable workspace paths\n\n_None\._/,
    );
    assert.match(
      publishedSummary,
      /### Unsupported GitHub tree entries\n\n_None\._/,
    );
    assert.match(publishedSummary, /### Byte-check failures\n\n_None\._/);
  } finally {
    await rm(summaryDirectory, { recursive: true, force: true });
  }
});

test("calculates the Git blob SHA with the blob header", () => {
  assert.equal(
    gitBlobSha(Buffer.from("hello\n")),
    "ce013625030ba8dba906f756967f9e9ca394464a",
  );
});

test("decodes base64 content containing embedded whitespace", () => {
  const content = "bGluZSBv\nbmUK\tbGluZSB0d28=";

  assert.deepEqual(
    decodeBase64Content(content),
    Buffer.from("line one\nline two"),
  );
});

test("rejects malformed base64 content", () => {
  assert.throws(
    () => decodeBase64Content("%%% definitely not base64 %%%"),
    /GitHub returned invalid base64 content/,
  );
});

test("checks an entrypoint using base64 content with embedded whitespace", async () => {
  const bytes = Buffer.from("line one\nline two");
  const workspace: WorkspaceSnapshot = {
    files: new Map([["README.md", { bytes, sha: gitBlobSha(bytes) }]]),
    unreadable: new Map(),
  };
  const client = connectorFor({
    ok: true,
    body: {
      type: "file",
      encoding: "base64",
      content: "bGluZSBv\nbmUK\tbGluZSB0d28=",
    },
  });

  await assert.doesNotReject(async () => {
    const result = await checkEntrypoint(
      client,
      repository,
      "main",
      "README.md",
      workspace,
    );
    assert.deepEqual(result, {
      path: "README.md",
      ok: true,
      workspaceBytes: bytes.byteLength,
      remoteBytes: bytes.byteLength,
    });
  });
});

test("reports a truncated remote tree with an actionable failure", async () => {
  const client = connectorFor({
    ok: true,
    body: { truncated: true, tree: [] },
  });

  await assert.rejects(
    snapshotRemote(client, repository, "main"),
    /truncated recursive tree; parity cannot be established safely/,
  );
});

test("reports malformed remote tree responses with an actionable failure", async () => {
  const client = connectorFor({
    ok: true,
    body: { truncated: false, tree: "not-an-array" },
  });

  await assert.rejects(
    snapshotRemote(client, repository, "main"),
    /no recursive tree for the requested ref/,
  );
});

test("reports invalid remote JSON with the requested API path", async () => {
  const client = {
    proxy: async () => ({
      ok: true,
      status: 200,
      statusText: "OK",
      json: async () => {
        throw new SyntaxError("Unexpected end of JSON input");
      },
    }),
  } as unknown as ReplitConnectors;

  await assert.rejects(
    snapshotRemote(client, repository, "main"),
    /invalid JSON response for \/repos\/owner\/repository\/git\/trees\/main\?recursive=1/,
  );
});

test("reports a tree entry without a valid path", async () => {
  const client = connectorFor({
    ok: true,
    body: { tree: [{ type: "blob", sha: "abc123" }] },
  });

  await assert.rejects(
    snapshotRemote(client, repository, "main"),
    /tree entry without a valid path/,
  );
});

test("returns an actionable failure for malformed remote file content", async () => {
  const bytes = Buffer.from("local content");
  const workspace: WorkspaceSnapshot = {
    files: new Map([["README.md", { bytes, sha: gitBlobSha(bytes) }]]),
    unreadable: new Map(),
  };
  const client = connectorFor({
    ok: true,
    body: {
      type: "file",
      encoding: "base64",
      content: "not valid base64!",
    },
  });

  const result = await checkEntrypoint(
    client,
    repository,
    "main",
    "README.md",
    workspace,
  );

  assert.equal(result.ok, false);
  assert.equal(result.path, "README.md");
  assert.match(result.error ?? "", /invalid base64 content/);
});

test("reports non-OK remote responses with the request path and status", async () => {
  const bytes = Buffer.from("local content");
  const workspace: WorkspaceSnapshot = {
    files: new Map([["README.md", { bytes, sha: gitBlobSha(bytes) }]]),
    unreadable: new Map(),
  };
  const client = connectorFor({
    ok: false,
    status: 503,
    statusText: "Service Unavailable",
    body: {},
  });

  const result = await checkEntrypoint(
    client,
    repository,
    "main",
    "README.md",
    workspace,
  );

  assert.equal(result.ok, false);
  assert.match(
    result.error ?? "",
    /GitHub API request failed for \/repos\/owner\/repository\/contents\/README\.md\?ref=main \(503 Service Unavailable\)/,
  );
});
