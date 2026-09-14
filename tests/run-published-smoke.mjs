import { spawn } from "node:child_process";

const commandArgs = process.argv.slice(2);
const urlArgumentIndex = commandArgs.indexOf("--url");
const releaseConfigVersionArgumentIndex = commandArgs.indexOf(
  "--release-config-version",
);
const releaseConfigVersion =
  releaseConfigVersionArgumentIndex >= 0
    ? commandArgs[releaseConfigVersionArgumentIndex + 1]
    : undefined;
const url =
  (urlArgumentIndex >= 0 ? commandArgs[urlArgumentIndex + 1] : undefined) ||
  process.env.VERIFIED_PRODUCTION_URL ||
  process.env.DRAFTLINE_PRODUCTION_URL ||
  process.env.RELEASE_URL;
const EXPECTED_RELEASE_CONFIG_VERSION = "1";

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

if (releaseConfigVersion !== EXPECTED_RELEASE_CONFIG_VERSION) {
  fail(
    `published smoke release configuration version ${EXPECTED_RELEASE_CONFIG_VERSION} is required.`,
  );
}

const DEFAULT_MODELS = {
  openai: "gpt-4o-mini",
  anthropic: "claude-3-5-haiku-latest",
  gemini: "gemini-2.5-flash",
  mistral: "mistral-small-latest",
  "opencode-go": "big-pickle",
};

const PROVIDER_ENVIRONMENT_PREFIXES = {
  openai: "OPENAI",
  anthropic: "ANTHROPIC",
  gemini: "GEMINI",
  mistral: "MISTRAL",
  "opencode-go": "OPENCODE",
};

const approvedProviders = new Set(Object.keys(PROVIDER_ENVIRONMENT_PREFIXES));

function configuredModel(provider) {
  const prefix = PROVIDER_ENVIRONMENT_PREFIXES[provider];
  return prefix
    ? process.env[`${prefix}_MODEL`]?.trim() || DEFAULT_MODELS[provider]
    : undefined;
}

const PUBLISHED_SMOKE_RELEASE_CONFIG = Object.freeze({
  version: releaseConfigVersion,
  provider: process.env.PUBLISHED_SMOKE_PROVIDER?.trim(),
  model: configuredModel(process.env.PUBLISHED_SMOKE_PROVIDER?.trim()),
  normalEndpoint: process.env.PUBLISHED_SMOKE_PROVIDER_BASE_URL?.trim(),
  malformedEndpoint:
    process.env.PUBLISHED_SMOKE_MALFORMED_PROVIDER_BASE_URL?.trim(),
  responseMarker: process.env.PUBLISHED_SMOKE_MALFORMED_RESPONSE_MARKER?.trim(),
});

const requiredConfiguration = [
  ["PUBLISHED_SMOKE_PROVIDER", PUBLISHED_SMOKE_RELEASE_CONFIG.provider],
  ["PUBLISHED_SMOKE_API_KEY", process.env.PUBLISHED_SMOKE_API_KEY],
  [
    "PUBLISHED_SMOKE_PROVIDER_BASE_URL",
    PUBLISHED_SMOKE_RELEASE_CONFIG.normalEndpoint,
  ],
  [
    "PUBLISHED_SMOKE_MALFORMED_PROVIDER_BASE_URL",
    PUBLISHED_SMOKE_RELEASE_CONFIG.malformedEndpoint,
  ],
  [
    "PUBLISHED_SMOKE_MALFORMED_RESPONSE_MARKER",
    PUBLISHED_SMOKE_RELEASE_CONFIG.responseMarker,
  ],
];
const PUBLISHED_SMOKE_API_KEY = process.env.PUBLISHED_SMOKE_API_KEY?.trim();
const missingConfiguration = requiredConfiguration
  .filter(([, value]) => !value?.trim())
  .map(([name]) => name);
if (missingConfiguration.length > 0) {
  fail(
    `missing approved provider smoke configuration: ${missingConfiguration.join(", ")}.`,
  );
}

if (
  PUBLISHED_SMOKE_RELEASE_CONFIG.provider &&
  !approvedProviders.has(PUBLISHED_SMOKE_RELEASE_CONFIG.provider)
) {
  fail("PUBLISHED_SMOKE_PROVIDER is not a supported provider.");
}

function validateEndpoint(value, environmentName) {
  if (!value) return;
  try {
    const endpoint = new URL(value);
    if (
      !["http:", "https:"].includes(endpoint.protocol) ||
      endpoint.username ||
      endpoint.password
    ) {
      fail(`${environmentName} must be HTTP(S) without credentials.`);
    }
  } catch {
    fail(`${environmentName} must be a valid HTTP(S) URL.`);
  }
}

validateEndpoint(
  PUBLISHED_SMOKE_RELEASE_CONFIG.normalEndpoint,
  "PUBLISHED_SMOKE_PROVIDER_BASE_URL",
);
validateEndpoint(
  PUBLISHED_SMOKE_RELEASE_CONFIG.malformedEndpoint,
  "PUBLISHED_SMOKE_MALFORMED_PROVIDER_BASE_URL",
);
if (
  PUBLISHED_SMOKE_RELEASE_CONFIG.normalEndpoint &&
  PUBLISHED_SMOKE_RELEASE_CONFIG.normalEndpoint ===
    PUBLISHED_SMOKE_RELEASE_CONFIG.malformedEndpoint
) {
  fail(
    "PUBLISHED_SMOKE_PROVIDER_BASE_URL and PUBLISHED_SMOKE_MALFORMED_PROVIDER_BASE_URL must identify different endpoints.",
  );
}

const PROBE_SYSTEM_PROMPT =
  "You are a provider configuration probe. Return the approved test scenario exactly.";
const PROBE_USER_PROMPT = "Return the configured malformed-response scenario.";

function endpointFor(baseUrl, path) {
  const url = new URL(baseUrl);
  url.search = "";
  url.hash = "";
  url.pathname = `${url.pathname.replace(/\/+$/, "")}/${path}`;
  return url;
}

function buildProbeRequest(
  provider,
  baseUrl,
  apiKey,
  model = configuredModel(provider),
) {
  if (provider === "anthropic") {
    return {
      url: endpointFor(baseUrl, "messages"),
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "anthropic-version": "2023-06-01",
        "x-api-key": apiKey,
      },
      body: {
        model,
        max_tokens: 128,
        system: PROBE_SYSTEM_PROMPT,
        messages: [{ role: "user", content: PROBE_USER_PROMPT }],
      },
    };
  }

  if (provider === "gemini") {
    const url = endpointFor(
      baseUrl,
      `models/${encodeURIComponent(model)}:generateContent`,
    );
    url.searchParams.set("key", apiKey);
    return {
      url,
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: {
        contents: [
          {
            role: "user",
            parts: [
              {
                text: `${PROBE_SYSTEM_PROMPT}\n${PROBE_USER_PROMPT}`,
              },
            ],
          },
        ],
        generationConfig: { responseMimeType: "application/json" },
      },
    };
  }

  return {
    url: endpointFor(baseUrl, "chat/completions"),
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: {
      model,
      messages: [
        { role: "system", content: PROBE_SYSTEM_PROMPT },
        { role: "user", content: PROBE_USER_PROMPT },
      ],
      response_format: { type: "json_object" },
    },
  };
}

function extractProbeContent(provider, body) {
  if (provider === "anthropic") {
    if (!Array.isArray(body?.content)) return undefined;
    const content = body.content
      .map((block) =>
        block?.type === "text" && typeof block.text === "string"
          ? block.text
          : "",
      )
      .join("");
    return content || undefined;
  }

  if (provider === "gemini") {
    const parts = body?.candidates?.[0]?.content?.parts;
    if (!Array.isArray(parts)) return undefined;
    const content = parts
      .map((part) => (typeof part?.text === "string" ? part.text : ""))
      .join("");
    return content || undefined;
  }

  const content = body?.choices?.[0]?.message?.content;
  return typeof content === "string" && content ? content : undefined;
}

function hasUnclosedFence(content) {
  const trimmed = content.trim();
  return (
    trimmed.startsWith("```") && (trimmed.match(/```/g)?.length ?? 0) === 1
  );
}

async function checkApprovedMalformedProvider() {
  const request = buildProbeRequest(
    PUBLISHED_SMOKE_RELEASE_CONFIG.provider,
    PUBLISHED_SMOKE_RELEASE_CONFIG.malformedEndpoint,
    PUBLISHED_SMOKE_API_KEY,
    PUBLISHED_SMOKE_RELEASE_CONFIG.model,
  );
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);

  let response;
  try {
    response = await fetch(request.url, {
      method: "POST",
      headers: request.headers,
      body: JSON.stringify(request.body),
      signal: controller.signal,
    });
  } catch {
    return {
      ok: false,
      message:
        "approved malformed-response provider configuration check could not reach the endpoint.",
    };
  } finally {
    if (!response) clearTimeout(timeout);
  }

  try {
    if (!response.ok) {
      return {
        ok: false,
        message: `approved malformed-response provider configuration check returned HTTP ${response.status}.`,
      };
    }

    let body;
    try {
      body = await response.json();
    } catch {
      return {
        ok: false,
        message:
          "approved malformed-response provider configuration check returned an invalid JSON response.",
      };
    }

    const content = extractProbeContent(
      PUBLISHED_SMOKE_RELEASE_CONFIG.provider,
      body,
    );
    if (
      !content ||
      !content.includes(PUBLISHED_SMOKE_RELEASE_CONFIG.responseMarker) ||
      !hasUnclosedFence(content)
    ) {
      return {
        ok: false,
        message:
          "approved malformed-response provider configuration check did not match the approved scenario.",
      };
    }

    return { ok: true };
  } finally {
    clearTimeout(timeout);
  }
}

if (process.exitCode) process.exit(process.exitCode);

const malformedProviderCheck = await checkApprovedMalformedProvider();
if (!malformedProviderCheck.ok) {
  fail(malformedProviderCheck.message);
  process.exit(process.exitCode);
}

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
