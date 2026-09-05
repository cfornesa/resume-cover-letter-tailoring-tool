import { spawnSync } from "node:child_process";

const generatedPaths = [
  "lib/api-client-react/src/generated",
  "lib/api-zod/src/generated",
];
const pnpm = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
const repositoryRoot = spawnSync("git", ["rev-parse", "--show-toplevel"], {
  cwd: process.cwd(),
  encoding: "utf8",
});

if (repositoryRoot.status !== 0 || !repositoryRoot.stdout?.trim()) {
  console.error(
    "Unable to locate the Git workspace root before checking generated OpenAPI outputs.",
  );
  process.exit(repositoryRoot.status ?? 1);
}

const workspaceRoot = repositoryRoot.stdout.trim();

const codegen = spawnSync(pnpm, ["run", "codegen"], {
  cwd: process.cwd(),
  stdio: "inherit",
});

if (codegen.error) {
  console.error(
    `Unable to run the supported codegen command: ${codegen.error.message}`,
  );
  process.exit(1);
}

if (codegen.status !== 0) {
  console.error(
    "OpenAPI code generation failed. Fix the generator or specification errors, then rerun `pnpm --filter @workspace/api-spec run codegen`.",
  );
  process.exit(codegen.status ?? 1);
}

const diff = spawnSync(
  "git",
  ["diff", "--exit-code", "--", ...generatedPaths],
  {
    cwd: workspaceRoot,
    stdio: "inherit",
  },
);

const untracked = spawnSync(
  "git",
  ["ls-files", "--others", "--exclude-standard", "--", ...generatedPaths],
  {
    cwd: workspaceRoot,
    encoding: "utf8",
  },
);

const untrackedFiles = untracked.stdout?.trim();
const hasTrackedDrift = diff.status === 1;
const hasUntrackedGeneratedFiles =
  untracked.status === 0 && Boolean(untrackedFiles);

if (hasTrackedDrift || hasUntrackedGeneratedFiles) {
  if (hasUntrackedGeneratedFiles) {
    console.error("\nUnexpected untracked generated files:");
    console.error(untrackedFiles);
  }
  console.error(
    "\nGenerated OpenAPI clients are out of date. Run `pnpm --filter @workspace/api-spec run codegen`, review the generated changes, and commit the outputs.",
  );
  process.exit(1);
}

if (diff.status !== 0) {
  console.error(
    "Unable to compare generated OpenAPI outputs with Git. Check that this command is running from the workspace root and that Git is available.",
  );
  process.exit(diff.status ?? 1);
}

if (untracked.status !== 0) {
  console.error(
    "Unable to check for untracked generated OpenAPI outputs. Check that Git is available.",
  );
  process.exit(untracked.status ?? 1);
}

console.log(
  "Generated OpenAPI outputs match the committed source specification.",
);
