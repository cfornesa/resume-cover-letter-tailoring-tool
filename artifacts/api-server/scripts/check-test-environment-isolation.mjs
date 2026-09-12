import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const packageDirectory = fileURLToPath(new URL("..", import.meta.url));
const packageJson = JSON.parse(
  await readFile(join(packageDirectory, "package.json"), "utf8"),
);
const testCommand = packageJson.scripts?.test;

if (
  typeof testCommand !== "string" ||
  !testCommand.includes("--test-isolation=process")
) {
  throw new Error(
    "API tests that mutate process.env require --test-isolation=process in the package test command.",
  );
}

async function findTestFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];

  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await findTestFiles(path)));
    } else if (entry.isFile() && entry.name.endsWith(".test.ts")) {
      files.push(path);
    }
  }

  return files;
}

const environmentMutationPatterns = [
  // Direct property/index writes and deletes.
  /process\s*\.\s*env(?:\s*\.\s*[A-Za-z_$][\w$]*|\s*\[[^\]]+\])\s*=/,
  /delete\s+process\s*\.\s*env(?:\s*\.\s*[A-Za-z_$][\w$]*|\s*\[[^\]]+\])/,
  // Indirect writes that still mutate the process environment in place.
  /Object\s*\.\s*assign\s*\(\s*process\s*\.\s*env\s*,/,
  /Reflect\s*\.\s*set\s*\(\s*process\s*\.\s*env\s*,/,
];
const testFiles = await findTestFiles(join(packageDirectory, "src"));
const mutatingFiles = [];

for (const file of testFiles) {
  const source = await readFile(file, "utf8");
  if (environmentMutationPatterns.some((pattern) => pattern.test(source))) {
    mutatingFiles.push(relative(packageDirectory, file));
  }
}

mutatingFiles.sort();
console.log(
  `API test environment guard: ${mutatingFiles.length} test file(s) mutate process.env and require process isolation.`,
);
for (const file of mutatingFiles) {
  console.log(`- ${file}`);
}