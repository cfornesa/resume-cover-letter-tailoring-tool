import { readdir, readFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { createLinter } from "actionlint";
import { parseDocument } from "yaml";

const repositoryRoot = resolve(new URL("..", import.meta.url).pathname);
const workflowsDirectory = join(repositoryRoot, ".github", "workflows");
const displayPath = (filePath) =>
  relative(repositoryRoot, filePath).split("\\").join("/");

let workflowNames;
try {
  workflowNames = (await readdir(workflowsDirectory, { withFileTypes: true }))
    .filter((entry) => entry.isFile() && /\.(?:yaml|yml)$/i.test(entry.name))
    .map((entry) => entry.name)
    .sort();
} catch (error) {
  console.error(
    `Unable to read GitHub Actions workflows at ${displayPath(workflowsDirectory)}.`,
  );
  console.error(
    error instanceof Error ? error.message : "Unknown filesystem error.",
  );
  process.exit(1);
}

if (workflowNames.length === 0) {
  console.error(
    `No GitHub Actions workflow files found in ${displayPath(workflowsDirectory)}.`,
  );
  process.exit(1);
}

let lint;
try {
  lint = await createLinter();
} catch (error) {
  console.error("Unable to initialize the GitHub Actions workflow linter.");
  console.error(
    error instanceof Error ? error.message : "Unknown linter error.",
  );
  process.exit(1);
}

const diagnostics = [];
for (const workflowName of workflowNames) {
  const workflowPath = join(workflowsDirectory, workflowName);
  const workflowDisplayPath = displayPath(workflowPath);
  const workflowSource = await readFile(workflowPath, "utf8");
  const yamlDocument = parseDocument(workflowSource, { prettyErrors: false });

  for (const error of yamlDocument.errors) {
    const [position] = error.linePos ?? [];
    diagnostics.push({
      file: workflowDisplayPath,
      line: position?.line ?? 1,
      column: position?.col ?? 1,
      message: error.message,
    });
  }

  if (yamlDocument.errors.length > 0) {
    continue;
  }

  try {
    diagnostics.push(...lint(workflowSource, workflowDisplayPath));
  } catch (error) {
    diagnostics.push({
      file: workflowDisplayPath,
      line: 1,
      column: 1,
      message: `workflow linter could not analyze this file: ${
        error instanceof Error ? error.message : "Unknown linter error."
      }`,
    });
  }
}

if (diagnostics.length > 0) {
  console.error("GitHub Actions workflow validation failed:");
  for (const diagnostic of diagnostics) {
    const location = `${diagnostic.file}:${diagnostic.line}:${diagnostic.column}`;
    console.error(`- ${location}: ${diagnostic.message}`);
  }
  process.exit(1);
}

console.log(
  `Validated ${workflowNames.length} GitHub Actions workflow file${
    workflowNames.length === 1 ? "" : "s"
  }.`,
);
