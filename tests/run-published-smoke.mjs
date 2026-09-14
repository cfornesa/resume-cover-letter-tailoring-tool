import { spawn } from "node:child_process";

const commandArgs = process.argv.slice(2);
const urlArgumentIndex = commandArgs.indexOf("--url");
const url =
  (urlArgumentIndex >= 0 ? commandArgs[urlArgumentIndex + 1] : undefined) ||
  process.env.VERIFIED_PRODUCTION_URL ||
  process.env.DRAFTLINE_PRODUCTION_URL ||
  process.env.RELEASE_URL;

function fail(message) {
  console.error(`[published smoke] ${message}`);
  process.exitCode = 2;
}

if (urlArgumentIndex >= 0 && !commandArgs[urlArgumentIndex + 1]) {
  fail("pass a published URL with --url <https://...>.");
} else if (!url) {
  fail(
    "a published URL is required; pass --url or set VERIFIED_PRODUCTION_URL.",
  );
} else {
  let parsedUrl;
  try {
    parsedUrl = new URL(url);
  } catch {
    fail("the published URL must be a valid HTTP(S) URL.");
  }

  if (
    parsedUrl &&
    (!["http:", "https:"].includes(parsedUrl.protocol) ||
      parsedUrl.username ||
      parsedUrl.password)
  ) {
    fail("the published URL must be HTTP(S) without embedded credentials.");
  }
}

const requiredConfiguration = [
  ["PUBLISHED_SMOKE_PROVIDER", process.env.PUBLISHED_SMOKE_PROVIDER],
  ["PUBLISHED_SMOKE_API_KEY", process.env.PUBLISHED_SMOKE_API_KEY],
  [
    "PUBLISHED_SMOKE_MALFORMED_PROVIDER_BASE_URL",
    process.env.PUBLISHED_SMOKE_MALFORMED_PROVIDER_BASE_URL,
  ],
  [
    "PUBLISHED_SMOKE_MALFORMED_RESPONSE_MARKER",
    process.env.PUBLISHED_SMOKE_MALFORMED_RESPONSE_MARKER,
  ],
];
const missingConfiguration = requiredConfiguration
  .filter(([, value]) => !value?.trim())
  .map(([name]) => name);
if (missingConfiguration.length > 0) {
  fail(
    `missing approved provider smoke configuration: ${missingConfiguration.join(", ")}.`,
  );
}

const approvedProviders = new Set([
  "openai",
  "anthropic",
  "gemini",
  "mistral",
  "opencode-go",
]);
if (
  process.env.PUBLISHED_SMOKE_PROVIDER &&
  !approvedProviders.has(process.env.PUBLISHED_SMOKE_PROVIDER.trim())
) {
  fail("PUBLISHED_SMOKE_PROVIDER is not a supported provider.");
}

if (process.env.PUBLISHED_SMOKE_MALFORMED_PROVIDER_BASE_URL) {
  try {
    const malformedUrl = new URL(
      process.env.PUBLISHED_SMOKE_MALFORMED_PROVIDER_BASE_URL,
    );
    if (
      !["http:", "https:"].includes(malformedUrl.protocol) ||
      malformedUrl.username ||
      malformedUrl.password
    ) {
      fail(
        "PUBLISHED_SMOKE_MALFORMED_PROVIDER_BASE_URL must be HTTP(S) without credentials.",
      );
    }
  } catch {
    fail(
      "PUBLISHED_SMOKE_MALFORMED_PROVIDER_BASE_URL must be a valid HTTP(S) URL.",
    );
  }
}

if (process.exitCode) process.exit();

const child = spawn(
  "pnpm",
  [
    "--filter",
    "@workspace/resume-tailoring",
    "exec",
    "tsx",
    "--test",
    "--test-name-pattern=published saved resume and cover-letter smoke",
    "../../tests/test-home.test.mjs",
  ],
  {
    env: {
      ...process.env,
      VERIFIED_PRODUCTION_URL: url,
      NODE_ENV: "test",
    },
    stdio: "inherit",
  },
);

child.once("error", (error) => {
  console.error(`[published smoke] could not start the test: ${error.message}`);
  process.exitCode = 1;
});
child.once("exit", (code, signal) => {
  process.exitCode = code ?? 1;
  if (signal) {
    console.error(`[published smoke] test ended with ${signal}.`);
  }
});