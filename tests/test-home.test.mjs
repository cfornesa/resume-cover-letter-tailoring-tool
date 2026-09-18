import assert from "node:assert/strict";
import {
  access,
  chmod,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { spawn } from "node:child_process";
import { createServer as createHttpServer } from "node:http";
import { createServer } from "node:net";
import { join } from "node:path";
import { describe, test } from "node:test";
import { PROVIDER_FIXTURE_OPERATIONS } from "../artifacts/api-server/src/routes/provider-fixture.ts";

const TEST_API_KEY = "test-provider-key";
const SECOND_TEST_API_KEY = "second-test-provider-key";
const RAW_UPSTREAM_PAYLOAD = "raw-upstream-provider-payload";
const INVALID_PROVIDER_RESPONSE_DETAIL =
  "private-invalid-provider-fixture-response";
const PRIVATE_BROWSER_INPUT = "private-browser-request-text";
const PRIVATE_UPDATED_JOB_DESCRIPTION = "private-updated-job-description";
const PRIVATE_GENERATED_CONTENT = "private-generated-resume-text";
const PRIVATE_GENERATED_COVER_LETTER =
  "private-generated-cover-letter-text";
const PRIVATE_FALLBACK_DOWNLOAD_ERROR =
  "private-fallback-download-error-detail";
const PRIVATE_UNICODE_JOB_DESCRIPTION = "求人票非公開-日本語-🔒";
const PRIVATE_UNICODE_RESUME = "履歴書非公開-résumé-Ελληνικά-🔒";
const PRIVATE_UNICODE_GENERATED_CONTENT = "草稿非公開-محتوى-中文-🔒";
const PRIVATE_UNICODE_MARKERS = [
  PRIVATE_UNICODE_JOB_DESCRIPTION,
  PRIVATE_UNICODE_RESUME,
  PRIVATE_UNICODE_GENERATED_CONTENT,
];
const RICH_RESUME_HTML = [
  "<h2>Alex Candidate</h2>",
  "<p>Frontend Engineer</p>",
  '<ul><li>Built <a href="https://safe.example/portfolio">portfolio</a> with <strong>TypeScript</strong></li>',
  '<li>Improved reliability <a href="javascript:alert(1)">unsafe link</a><script>drop-this-script()</script></li></ul>',
].join("");
const RICH_JOB_DESCRIPTION_HTML = [
  "<h2>Senior Platform Engineer</h2>",
  '<p>Build resilient services with <a href="https://jobs.example/role">TypeScript</a>.</p>',
  "<ol><li>Lead <strong>React</strong> delivery</li></ol>",
  '<p><a href="javascript:alert(1)">unsafe link</a><script>drop-this-script()</script></p>',
].join("");
const RICH_RESUME_TEXT =
  "Alex Candidate\nFrontend Engineer\n- Built portfolio (https://safe.example/portfolio) with TypeScript\n- Improved reliability unsafe link";
const RICH_JOB_DESCRIPTION_TEXT =
  "Senior Platform Engineer\nBuild resilient services with TypeScript (https://jobs.example/role).\n- Lead React delivery\nunsafe link";
const RICH_RESUME_VISIBLE_FRAGMENTS = [
  "Alex Candidate",
  "Frontend Engineer",
  "portfolio",
  "https://safe.example/portfolio",
  "- Built",
  "TypeScript",
  "unsafe link",
];
const RICH_JOB_DESCRIPTION_VISIBLE_FRAGMENTS = [
  "Senior Platform Engineer",
  "Build resilient services with TypeScript",
  "https://jobs.example/role",
  "- Lead React delivery",
  "unsafe link",
];
const RICH_MARKUP_OR_UNSAFE_MARKERS = [
  "<!-- draftline-rich-document:v1 -->",
  "<h2>",
  "<p>",
  "<ul>",
  "<ol>",
  "<a ",
  "<script",
  "javascript:",
  "drop-this-script",
];
const BROWSER_GENERATED_MARKDOWN = [
  "## Selected impact",
  "",
  "**Built** *reliable* systems with a [portfolio](https://example.com/portfolio).",
  "",
  "- Improved delivery",
  "  - Reduced cycle time",
  "- Automated **quality** checks",
  "",
  "4. Led launch",
  "5. Mentored team",
  "",
  "## Nested rollout",
  "- Nested section",
  "  1. Coordinated release",
  "  2. Documented handoff",
].join("\n");
const SUPPORTED_BASE_PATHS = [
  "/resume-tailoring/",
  "/candidate-review",
  "/apps/resume-tailoring/",
];
const REAL_PROVIDER_ADAPTERS = [
  "openai",
  "anthropic",
  "gemini",
  "mistral",
  "opencode-go",
];
const DEFAULT_PROVIDER_MODELS = {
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
const VERIFIED_PRODUCTION_URL =
  process.env.VERIFIED_PRODUCTION_URL?.trim() ||
  process.env.DRAFTLINE_PRODUCTION_URL?.trim() ||
  process.env.RELEASE_URL?.trim();
const PUBLISHED_SMOKE_PROVIDER =
  process.env.PUBLISHED_SMOKE_PROVIDER?.trim();
const PUBLISHED_SMOKE_API_KEY = process.env.PUBLISHED_SMOKE_API_KEY?.trim();
const PUBLISHED_SMOKE_PROVIDER_BASE_URL =
  process.env.PUBLISHED_SMOKE_PROVIDER_BASE_URL?.trim();
const PUBLISHED_SMOKE_MALFORMED_PROVIDER_BASE_URL =
  process.env.PUBLISHED_SMOKE_MALFORMED_PROVIDER_BASE_URL?.trim();
const PUBLISHED_SMOKE_MALFORMED_RESPONSE_MARKER =
  process.env.PUBLISHED_SMOKE_MALFORMED_RESPONSE_MARKER?.trim();
const PUBLISHED_SMOKE_MODEL =
  process.env[
    `${PROVIDER_ENVIRONMENT_PREFIXES[PUBLISHED_SMOKE_PROVIDER] ?? ""}_MODEL`
  ]?.trim() || DEFAULT_PROVIDER_MODELS[PUBLISHED_SMOKE_PROVIDER];
const PUBLISHED_SMOKE_READY = Boolean(
  VERIFIED_PRODUCTION_URL &&
    PUBLISHED_SMOKE_PROVIDER &&
    PUBLISHED_SMOKE_API_KEY &&
    PUBLISHED_SMOKE_PROVIDER_BASE_URL &&
    PUBLISHED_SMOKE_MALFORMED_PROVIDER_BASE_URL &&
    PUBLISHED_SMOKE_MALFORMED_RESPONSE_MARKER,
);

class DevToolsClient {
  constructor(url) {
    this.nextId = 0;
    this.pending = new Map();
    this.listeners = new Map();
    this.socket = new WebSocket(url);
    this.ready = new Promise((resolve, reject) => {
      this.socket.addEventListener("open", resolve, { once: true });
      this.socket.addEventListener("error", reject, { once: true });
    });
    this.socket.addEventListener("message", (event) => {
      const message = JSON.parse(event.data);
      if (message.id !== undefined) {
        const pending = this.pending.get(message.id);
        if (!pending) return;
        this.pending.delete(message.id);
        if (message.error) {
          pending.reject(
            new Error(`${message.error.message} (${message.error.code})`),
          );
        } else {
          pending.resolve(message.result);
        }
        return;
      }

      const listeners = this.listeners.get(message.method);
      if (!listeners) return;
      for (const listener of [...listeners]) listener(message);
    });
  }

  async send(method, params = {}, sessionId) {
    await this.ready;
    const id = ++this.nextId;
    const result = new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
    });
    this.socket.send(JSON.stringify({ id, method, params, sessionId }));
    return result;
  }

  waitForEvent(method, sessionId, timeout = 10_000) {
    return waitForEvent(this, method, sessionId, timeout);
  }

  async close() {
    await this.ready.catch(() => undefined);
    if (this.socket.readyState === WebSocket.CLOSED) return;
    await new Promise((resolve) => {
      this.socket.addEventListener("close", resolve, { once: true });
      try {
        this.socket.close();
      } catch {
        resolve();
      }
    });
  }
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close();
        reject(new Error("Could not determine a free port."));
        return;
      }
      server.close((error) => {
        if (error) reject(error);
        else resolve(address.port);
      });
    });
  });
}

async function waitForHttp(url, timeout = 15_000) {
  const deadline = Date.now() + timeout;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
      lastError = new Error(`HTTP ${response.status} from ${url}`);
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw lastError ?? new Error(`Timed out waiting for ${url}.`);
}

const MAX_PRODUCTION_OUTPUT_LENGTH = 8_000;
const MAX_PRODUCTION_FAILURE_CONTEXT_LENGTH = 2_048;
const SUCCESS_OUTPUT_TRUNCATION_MARKER = "\n[output truncated]";
const SUCCESS_OUTPUT_OMISSION_MARKER = "\n[earlier output omitted]\n";

function redactProductionOutput(output) {
  if (typeof output !== "string") return "";

  return output
    .replace(
      /(authorization\s*[:=]\s*bearer\s+|bearer\s+)[^\s]+/gi,
      "$1[REDACTED]",
    )
    .replace(
      /((?:api[_-]?key|access[_-]?token|refresh[_-]?token|password|passwd|secret|session|cookie|credential|private[_-]?key|database[_-]?url)\s*[:=]\s*)(["']?)[^\s"',;]+/gi,
      "$1$2[REDACTED]",
    )
    .replace(/(https?:\/\/)([^/\s:@]+):([^@\s]+)@/gi, "$1[REDACTED]@");
}

function trimTruncatedProductionOutput(output, boundaryContext) {
  if (typeof output !== "string" || !output) return "";

  const context = typeof boundaryContext === "string" ? boundaryContext : "";
  if (context) {
    const combinedOutput = `${context}${output}`;
    const boundaryOffset = context.length;
    let removeThrough = 0;
    const sensitivePatterns = [
      /(authorization\s*[:=]\s*bearer\s+|bearer\s+)[^\s]+/gi,
      /((?:api[_-]?key|access[_-]?token|refresh[_-]?token|password|passwd|secret|session|cookie|credential|private[_-]?key|database[_-]?url)\s*[:=]\s*)(["']?)[^\s"',;]+/gi,
      /(https?:\/\/)([^/\s:@]+):([^@\s]+)@/gi,
    ];

    for (const pattern of sensitivePatterns) {
      for (const match of combinedOutput.matchAll(pattern)) {
        const matchStart = match.index ?? 0;
        const matchEnd = matchStart + match[0].length;
        if (matchStart < boundaryOffset && matchEnd > boundaryOffset) {
          removeThrough = Math.max(removeThrough, matchEnd - boundaryOffset);
        }
      }
    }

    if (removeThrough > 0) {
      output = output.slice(removeThrough);
    }
  }

  // A bounded tail can begin in an arbitrary token whose sensitive prefix was
  // omitted. Discard that token rather than risk exposing its retained suffix.
  const startsInsideToken = context ? /\S$/.test(context) : true;
  if (startsInsideToken && /\S/.test(output[0])) {
    const firstWhitespace = output.search(/\s/);
    output = firstWhitespace === -1 ? "" : output.slice(firstWhitespace + 1);
  }

  return output;
}

function formatProductionOutput(
  output,
  label,
  status,
  outputTruncated = false,
  leadingOutput = "",
  boundaryContext = "",
) {
  const truncatedOutput = outputTruncated
    ? trimTruncatedProductionOutput(output, boundaryContext)
    : output;
  const safeOutput = redactProductionOutput(truncatedOutput).trim();
  const safeLeadingOutput = redactProductionOutput(leadingOutput).trim();
  const suffix = outputTruncated ? "\n[output truncated]" : "";
  const outputBudget = Math.max(
    0,
    MAX_PRODUCTION_OUTPUT_LENGTH - suffix.length,
  );
  const omittedOutputMarker = "\n[earlier output omitted]\n";
  let boundedOutput = safeOutput;

  if (outputTruncated && safeLeadingOutput) {
    const leadingBudget = Math.min(
      safeLeadingOutput.length,
      Math.floor((outputBudget - omittedOutputMarker.length) / 3),
    );
    const trailingBudget = Math.max(
      0,
      outputBudget - omittedOutputMarker.length - leadingBudget,
    );
    const boundedTail =
      trailingBudget > 0 ? safeOutput.slice(-trailingBudget) : "";
    boundedOutput = [safeLeadingOutput.slice(0, leadingBudget), boundedTail]
      .filter(Boolean)
      .join(omittedOutputMarker);
  } else if (safeOutput.length > outputBudget) {
    boundedOutput = safeOutput.slice(-outputBudget);
  }

  return [
    `[${label}] process ${status}.`,
    boundedOutput ? `[${label} output]\n${boundedOutput}${suffix}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

function appendBoundedSuccessfulOutput(output, chunk) {
  const text = chunk.toString();
  const outputBudget =
    MAX_PRODUCTION_OUTPUT_LENGTH - SUCCESS_OUTPUT_TRUNCATION_MARKER.length;
  const combinedLength = output.length + text.length;
  const combinedOutput = output + text;

  if (combinedLength <= outputBudget) {
    return {
      output: output + text,
      truncated: false,
    };
  }

  const contentBudget = Math.max(
    0,
    outputBudget - SUCCESS_OUTPUT_OMISSION_MARKER.length,
  );
  const leadingLength = Math.min(
    combinedOutput.length,
    Math.floor(contentBudget / 3),
  );
  const trailingLength = Math.max(0, contentBudget - leadingLength);

  return {
    output: [
      combinedOutput.slice(0, leadingLength),
      SUCCESS_OUTPUT_OMISSION_MARKER,
      trailingLength > 0 ? combinedOutput.slice(-trailingLength) : "",
    ].join(""),
    truncated: true,
  };
}

function captureProductionOutput(processHandle, label) {
  let output = "";
  let leadingOutput = "";
  let boundaryContext = "";
  let outputTruncated = false;
  let status = "running";

  const append = (chunk) => {
    const text = chunk.toString();
    if (leadingOutput.length < MAX_PRODUCTION_FAILURE_CONTEXT_LENGTH) {
      leadingOutput += text.slice(
        0,
        MAX_PRODUCTION_FAILURE_CONTEXT_LENGTH - leadingOutput.length,
      );
    }
    const combinedOutput = output + text;
    if (combinedOutput.length > MAX_PRODUCTION_OUTPUT_LENGTH) {
      outputTruncated = true;
      const cutLength = combinedOutput.length - MAX_PRODUCTION_OUTPUT_LENGTH;
      boundaryContext =
        `${boundaryContext}${combinedOutput.slice(0, cutLength)}`.slice(
          -MAX_PRODUCTION_FAILURE_CONTEXT_LENGTH,
        );
      output = combinedOutput.slice(cutLength);
    } else {
      output = combinedOutput;
    }
  };

  processHandle.stdout?.on("data", append);
  processHandle.stderr?.on("data", append);
  processHandle.once("error", (error) => {
    append(`[process error] ${error.message}\n`);
  });
  processHandle.once("exit", (code, signal) => {
    status =
      signal === null ? `exited with code ${code}` : `terminated by ${signal}`;
  });

  return () =>
    formatProductionOutput(
      output,
      label,
      status,
      outputTruncated,
      leadingOutput,
      boundaryContext,
    );
}

function extractProductionAssetUrls(documentHtml, documentUrl) {
  const assetUrls = [];
  const resourceTagPattern =
    /<(script|link|img|source|video|audio|track)\b[^>]*>/gi;
  const attributePattern =
    /\b(?:src|href|poster|srcset)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;
  const documentOrigin = new URL(documentUrl).origin;

  for (const tagMatch of documentHtml.matchAll(resourceTagPattern)) {
    const tag = tagMatch[0];
    for (const attributeMatch of tag.matchAll(attributePattern)) {
      const rawValue =
        attributeMatch[1] ?? attributeMatch[2] ?? attributeMatch[3] ?? "";
      const values =
        attributeMatch[0].toLowerCase().startsWith("srcset")
          ? rawValue
              .split(",")
              .map((candidate) => candidate.trim().split(/\s+/)[0])
              .filter(Boolean)
          : [rawValue.trim()];

      for (const value of values) {
        if (
          !value ||
          value.startsWith("#") ||
          value.startsWith("data:") ||
          value.startsWith("blob:")
        ) {
          continue;
        }
        const assetUrl = new URL(value, documentUrl);
        if (assetUrl.origin === documentOrigin) {
          assetUrls.push(assetUrl.href);
        }
      }
    }
  }

  return [...new Set(assetUrls)];
}

function extractProductionCssAssetUrls(stylesheetCss, stylesheetUrl) {
  const assetUrls = [];
  const stylesheetOrigin = new URL(stylesheetUrl).origin;
  const urlPattern =
    /url\(\s*(?:"((?:\\.|[^"])*)"|'((?:\\.|[^'])*)'|([^)]*))\s*\)/gi;

  for (const match of stylesheetCss.matchAll(urlPattern)) {
    const value = (match[1] ?? match[2] ?? match[3] ?? "").trim();
    if (!value || value.startsWith("#") || /^(?:blob|data):/i.test(value)) {
      continue;
    }

    const assetUrl = new URL(value, stylesheetUrl);
    if (assetUrl.origin === stylesheetOrigin) {
      assetUrls.push(assetUrl.href);
    }
  }

  return [...new Set(assetUrls)];
}

function extractProductionCssImportUrls(stylesheetCss, stylesheetUrl) {
  const importUrls = [];
  const stylesheetOrigin = new URL(stylesheetUrl).origin;
  const importPattern =
    /@import\s+(?:url\(\s*)?(?:"((?:\\.|[^"])*)"|'((?:\\.|[^'])*)'|([^)\s;]+))\s*\)?/gi;

  for (const match of stylesheetCss.matchAll(importPattern)) {
    const value = (match[1] ?? match[2] ?? match[3] ?? "").trim();
    if (!value || value.startsWith("#") || /^(?:blob|data):/i.test(value)) {
      continue;
    }

    const importUrl = new URL(value, stylesheetUrl);
    if (importUrl.origin === stylesheetOrigin) {
      importUrls.push(importUrl.href);
    }
  }

  return [...new Set(importUrls)];
}

async function assertMountedProductionAssets(pageUrl, basePath) {
  const mountDescription = `BASE_PATH "${basePath}"`;
  let documentResponse;
  try {
    documentResponse = await fetch(pageUrl);
  } catch (error) {
    throw new Error(
      `Could not fetch mounted production HTML for ${mountDescription} at ${pageUrl}: ${error.message}`,
    );
  }
  assert.ok(
    documentResponse.ok,
    `Mounted production HTML for ${mountDescription} at ${pageUrl} returned HTTP ${documentResponse.status}.`,
  );

  const documentHtml = await documentResponse.text();
  const assetUrls = extractProductionAssetUrls(documentHtml, pageUrl);
  assert.ok(
    assetUrls.length > 0,
    `No local production assets were found for ${mountDescription} in the HTML served at ${pageUrl}.`,
  );

  const mountPrefix = new URL(
    basePath.endsWith("/") ? basePath : `${basePath}/`,
    pageUrl,
  ).pathname;
  for (const assetUrl of assetUrls) {
    assert.ok(
      new URL(assetUrl).pathname.startsWith(mountPrefix),
      `Production asset ${assetUrl} for ${mountDescription} escapes the configured mount ${mountPrefix}.`,
    );
  }

  const cssAssetUrls = [];
  const stylesheetQueue = [];
  const inspectedStylesheets = new Set();
  const requestedAssetResponses = new Map();
  const assetTextPromises = new Map();

  const readAssetText = (assetUrl, assetResponse) => {
    let textPromise = assetTextPromises.get(assetUrl);
    if (!textPromise) {
      textPromise = assetResponse.text();
      assetTextPromises.set(assetUrl, textPromise);
    }
    return textPromise;
  };

  const requestMountedAsset = async (assetUrl, stylesheetUrl) => {
    const existingResponse = requestedAssetResponses.get(assetUrl);
    if (existingResponse) return existingResponse;

    assert.ok(
      new URL(assetUrl).pathname.startsWith(mountPrefix),
      `Production CSS resource ${assetUrl} referenced by ${stylesheetUrl} for ${mountDescription} escapes the configured mount ${mountPrefix}.`,
    );

    let assetResponse;
    try {
      assetResponse = await fetch(assetUrl);
    } catch (error) {
      throw new Error(
        `Mounted CSS resource ${assetUrl} referenced by ${stylesheetUrl} for ${mountDescription} could not be requested: ${error.message}`,
      );
    }
    assert.ok(
      assetResponse.ok,
      `Mounted CSS resource ${assetUrl} referenced by ${stylesheetUrl} for ${mountDescription} returned HTTP ${assetResponse.status}.`,
    );
    assert.notEqual(
      assetResponse.headers.get("content-type")?.split(";")[0],
      "text/html",
      `Mounted CSS resource ${assetUrl} referenced by ${stylesheetUrl} for ${mountDescription} returned the HTML fallback instead of its asset content.`,
    );

    requestedAssetResponses.set(assetUrl, assetResponse);
    return assetResponse;
  };

  for (const assetUrl of assetUrls) {
    let assetResponse;
    try {
      assetResponse = await fetch(assetUrl);
    } catch (error) {
      throw new Error(
        `Mounted production asset ${assetUrl} for ${mountDescription} could not be requested: ${error.message}`,
      );
    }
    assert.ok(
      assetResponse.ok,
      `Mounted production asset ${assetUrl} for ${mountDescription} returned HTTP ${assetResponse.status}.`,
    );
    assert.notEqual(
      assetResponse.headers.get("content-type")?.split(";")[0],
      "text/html",
      `Mounted production asset ${assetUrl} for ${mountDescription} returned the HTML fallback instead of its asset content.`,
    );

    if (
      assetResponse.headers.get("content-type")?.split(";")[0].toLowerCase() ===
      "text/css"
    ) {
      stylesheetQueue.push({
        stylesheetCss: await readAssetText(assetUrl, assetResponse),
        stylesheetUrl: assetUrl,
      });
    }
    requestedAssetResponses.set(assetUrl, assetResponse);
  }

  while (stylesheetQueue.length > 0) {
    const { stylesheetCss, stylesheetUrl } = stylesheetQueue.shift();
    if (inspectedStylesheets.has(stylesheetUrl)) continue;
    inspectedStylesheets.add(stylesheetUrl);

    const stylesheetResourceUrls = [
      ...extractProductionCssAssetUrls(stylesheetCss, stylesheetUrl),
      ...extractProductionCssImportUrls(stylesheetCss, stylesheetUrl),
    ];
    for (const cssAssetUrl of new Set(stylesheetResourceUrls)) {
      cssAssetUrls.push({ cssAssetUrl, stylesheetUrl });
      const cssAssetResponse = await requestMountedAsset(
        cssAssetUrl,
        stylesheetUrl,
      );
      if (
        cssAssetResponse.headers
          .get("content-type")
          ?.split(";")[0]
          .toLowerCase() === "text/css"
      ) {
        stylesheetQueue.push({
          stylesheetCss: await readAssetText(cssAssetUrl, cssAssetResponse),
          stylesheetUrl: cssAssetUrl,
        });
      }
    }
  }

  assert.ok(
    cssAssetUrls.some(
      ({ cssAssetUrl }) =>
        new URL(cssAssetUrl).pathname ===
        `${mountPrefix}mounted-build-fixture.svg`,
    ),
    `Mounted production CSS did not discover the local visual fixture for ${mountDescription}.`,
  );
}

async function stopProcess(processHandle) {
  if (
    !processHandle ||
    processHandle.exitCode !== null ||
    processHandle.signalCode !== null
  ) {
    return;
  }
  const exited = new Promise((resolve) => processHandle.once("exit", resolve));
  try {
    process.kill(-processHandle.pid, "SIGTERM");
  } catch {
    processHandle.kill("SIGTERM");
  }
  await Promise.race([
    exited,
    new Promise((resolve) => setTimeout(resolve, 1_000)),
  ]);
  if (processHandle.exitCode === null && processHandle.signalCode === null) {
    try {
      process.kill(-processHandle.pid, "SIGKILL");
    } catch {
      processHandle.kill("SIGKILL");
    }
    await Promise.race([
      exited,
      new Promise((resolve) => setTimeout(resolve, 1_000)),
    ]);
  }
}

async function cleanupProductionGuardResources(resources) {
  const safely = async (operation) => {
    try {
      await operation();
    } catch {
      // Cleanup must not hide the setup or browser failure that triggered it.
    }
  };

  await safely(() => resources.client?.close());
  await safely(() => stopProcess(resources.browser));
  for (const processHandle of [...resources.processes].reverse()) {
    await safely(() => stopProcess(processHandle));
  }
  if (resources.browserProfile) {
    await safely(() =>
      rm(resources.browserProfile, {
        recursive: true,
        force: true,
        maxRetries: 10,
        retryDelay: 100,
      }),
    );
  }
}

async function withProductionGuardResources(
  operation,
  {
    createBrowserProfile = (prefix) => mkdtemp(join(tmpdir(), `${prefix}-`)),
  } = {},
) {
  const resources = {
    processes: [],
    browser: undefined,
    client: undefined,
    sessionId: undefined,
    browserProfile: undefined,
  };
  const registerProcess = (processHandle) => {
    resources.processes.push(processHandle);
    return processHandle;
  };
  const startProcess = (command, args, options) => {
    return registerProcess(spawn(command, args, options));
  };
  const createProfile = async (prefix) => {
    resources.browserProfile = await createBrowserProfile(prefix);
    return resources.browserProfile;
  };
  const registerBrowser = ({ browser, client, sessionId }) => {
    resources.browser = browser;
    resources.client = client;
    resources.sessionId = sessionId;
  };

  try {
    return await operation({
      startProcess,
      registerProcess,
      createBrowserProfile: createProfile,
      registerBrowser,
    });
  } finally {
    await cleanupProductionGuardResources(resources);
  }
}

async function runCommand(
  command,
  args,
  options = {},
  outputLabel = `${command} ${args.join(" ")}`,
) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      ...options,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    let diagnosticOutput = "";
    let diagnosticBoundaryContext = "";
    let outputTruncated = false;
    let successfulOutputTruncated = false;
    const append = (chunk) => {
      const text = chunk.toString();
      const boundedOutput = appendBoundedSuccessfulOutput(output, text);
      output = boundedOutput.output;
      successfulOutputTruncated ||= boundedOutput.truncated;
      const combinedDiagnosticOutput = diagnosticOutput + text;
      if (combinedDiagnosticOutput.length > MAX_PRODUCTION_OUTPUT_LENGTH) {
        outputTruncated = true;
        const cutLength =
          combinedDiagnosticOutput.length - MAX_PRODUCTION_OUTPUT_LENGTH;
        diagnosticBoundaryContext =
          `${diagnosticBoundaryContext}${combinedDiagnosticOutput.slice(
            0,
            cutLength,
          )}`.slice(-MAX_PRODUCTION_FAILURE_CONTEXT_LENGTH);
        diagnosticOutput = combinedDiagnosticOutput.slice(cutLength);
      } else {
        diagnosticOutput = combinedDiagnosticOutput;
      }
    };
    child.stdout.on("data", append);
    child.stderr.on("data", append);
    child.once("error", reject);
    child.once("close", (code, signal) => {
      if (code === 0) {
        resolve(
          successfulOutputTruncated
            ? `${output}${SUCCESS_OUTPUT_TRUNCATION_MARKER}`
            : output,
        );
        return;
      }
      const status =
        signal === null
          ? `exited with code ${code}`
          : `terminated by ${signal}`;
      const commandError = new Error(
        `${command} ${args.join(" ")} exited with ${signal ?? `code ${code}`}.`,
      );
      commandError.productionDiagnostics = formatProductionOutput(
        diagnosticOutput,
        outputLabel,
        status,
        outputTruncated,
        "",
        diagnosticBoundaryContext,
      );
      reject(commandError);
    });
  });
}

async function runProductionGuardStep(label, operation, getDiagnostics) {
  try {
    return await operation();
  } catch (error) {
    let diagnostics;
    try {
      const diagnosticValue =
        getDiagnostics?.() ??
        (error instanceof Error ? error.productionDiagnostics : undefined);
      diagnostics =
        typeof diagnosticValue === "string" ? diagnosticValue : undefined;
    } catch {
      diagnostics = undefined;
    }
    const reason =
      error instanceof Error ? redactProductionOutput(error.message) : "";
    let safeFailureContext = "";
    try {
      safeFailureContext = operation.failureContext
        ? redactProductionOutput(operation.failureContext)
        : "";
    } catch {
      safeFailureContext = "";
    }
    const includeReason =
      (Boolean(safeFailureContext) && !diagnostics) ||
      (Boolean(diagnostics) && !getDiagnostics);
    const failureDetails = [safeFailureContext, includeReason ? reason : ""]
      .filter(Boolean)
      .join(" | ");
    if (!diagnostics && !failureDetails) {
      throw new Error(`[production fixture guard] ${label} failed.`);
    }

    throw new Error(
      [
        failureDetails
          ? `[production fixture guard] ${label} failed: ${failureDetails}`
          : diagnostics && error instanceof Error
            ? `[production fixture guard] ${label} failed:`
            : `[production fixture guard] ${label} failed.`,
        diagnostics,
      ]
        .filter(Boolean)
        .join("\n"),
    );
  }
}

async function waitForProcessExit(processHandle) {
  if (processHandle.exitCode !== null || processHandle.signalCode !== null) {
    return;
  }
  await new Promise((resolve) => processHandle.once("exit", resolve));
}

function getVerifiedProductionSettingsUrl() {
  if (!VERIFIED_PRODUCTION_URL) return undefined;

  let productionUrl;
  try {
    productionUrl = new URL(VERIFIED_PRODUCTION_URL);
  } catch {
    throw new Error(
      "[live deep-link check] /settings failed: the verified production URL is invalid.",
    );
  }

  if (
    !["http:", "https:"].includes(productionUrl.protocol) ||
    productionUrl.username ||
    productionUrl.password
  ) {
    throw new Error(
      "[live deep-link check] /settings failed: the verified production URL must be an HTTP(S) URL without credentials.",
    );
  }

  return new URL("/settings", productionUrl);
}

function getVerifiedPublishedSmokeUrl() {
  if (!VERIFIED_PRODUCTION_URL) return undefined;

  let publishedUrl;
  try {
    publishedUrl = new URL(VERIFIED_PRODUCTION_URL);
  } catch {
    throw new Error(
      "[published smoke] the verified published URL is invalid.",
    );
  }

  if (
    !["http:", "https:"].includes(publishedUrl.protocol) ||
    publishedUrl.username ||
    publishedUrl.password
  ) {
    throw new Error(
      "[published smoke] the verified published URL must be an HTTP(S) URL without credentials.",
    );
  }

  return publishedUrl;
}

function getSafeLiveDeepLinkFailure(error) {
  const message = error instanceof Error ? error.message : "";
  if (
    message.startsWith("GET /settings returned HTTP") ||
    message.startsWith("GET /api/healthz returned HTTP") ||
    message.startsWith("GET /api/healthz returned an unexpected response")
  ) {
    return message;
  }
  if (message.startsWith("direct navigation did not remain on /settings")) {
    return message;
  }
  if (message.startsWith("the Settings app shell was not rendered")) {
    return message;
  }
  if (message.includes("Timed out waiting for page text")) {
    return "the Settings app shell assertion timed out";
  }
  if (message.includes("Timed out waiting for element text")) {
    return "the Backend Ready assertion timed out";
  }
  return "browser assertion failed";
}

describe("production guard privacy", () => {
test("publishes safe category summaries after setup failures or cancellation", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/github-parity.yml", import.meta.url),
    "utf8",
  );
  const categories = [
    ...workflow.matchAll(
      /^\s+- suite: .+\n\s+category: (.+)\n\s+pattern:/gm,
    ),
  ].map((match) => match[1]);

  assert.deepEqual(categories, [
    "privacy/safety",
    "stage behavior",
    "stage behavior",
    "stage behavior",
    "stage behavior",
  ]);
  assert.match(
    workflow,
    /name: "?Production guard \(\$\{\{ matrix\.category \}\}: \$\{\{ matrix\.suite \}\}\)"?/,
  );

  const summaryStart = workflow.indexOf(
    "      - name: Publish production guard summary",
  );
  assert.notEqual(summaryStart, -1);
  const setupStart = workflow.indexOf("      - name: Set up pnpm");
  const installStart = workflow.indexOf("      - name: Install dependencies");
  const verifyStart = workflow.indexOf(
    "      - name: Verify production guard",
  );
  assert.ok(setupStart < installStart);
  assert.ok(installStart < verifyStart);
  assert.ok(verifyStart < summaryStart);
  const summaryEnd = workflow.indexOf(
    "\n\n      - name: Record production guard result for roll-up",
    summaryStart,
  );
  assert.ok(summaryStart < summaryEnd);
  const summary = workflow.slice(summaryStart, summaryEnd);

  assert.match(summary, /if: always\(\)/);
  assert.match(summary, /GUARD_CATEGORY: \$\{\{ matrix\.category \}\}/);
  assert.match(summary, /GUARD_SUITE: \$\{\{ matrix\.suite \}\}/);
  assert.match(summary, /GUARD_RESULT: \$\{\{ job\.status \}\}/);
  assert.match(summary, /\*\*Category:\*\* %s/);
  assert.match(summary, /\*\*Suite:\*\* %s/);
  assert.match(summary, /\*\*Result:\*\* %s/);
  assert.match(
    summary,
    /always\(\)[\s\S]*GUARD_RESULT: \$\{\{ job\.status \}\}/,
  );
  assert.match(
    summary,
    /GUARD_RESULT: \$\{\{ job\.status \}\}[\s\S]*printf[\s\S]*\$GUARD_CATEGORY[\s\S]*\$GUARD_SUITE[\s\S]*\$GUARD_RESULT/,
  );
  assert.doesNotMatch(summary, /\$\{\{\s*(?:steps|runner|github\.event)\./);
  assert.doesNotMatch(
    summary,
    /(?:stdout|stderr|diagnostic|error output|GITHUB_WORKSPACE|cat\s+)/i,
  );
});

test("publishes one safe roll-up for every production guard result", async () => {
  const workflow = await readFile(
    new URL("../.github/workflows/github-parity.yml", import.meta.url),
    "utf8",
  );
  const matrixStart = workflow.indexOf("  production-guard:");
  const rollupStart = workflow.indexOf("  production-guard-rollup:");
  const parityStart = workflow.indexOf("\n\n  parity:", rollupStart);

  assert.notEqual(matrixStart, -1);
  assert.notEqual(rollupStart, -1);
  assert.notEqual(parityStart, -1);
  assert.ok(matrixStart < rollupStart);
  const matrix = workflow.slice(matrixStart, rollupStart);
  const rollup = workflow.slice(rollupStart, parityStart);

  assert.match(
    matrix,
    /Record production guard result for roll-up[\s\S]*?GUARD_CATEGORY: \$\{\{ matrix\.category \}\}/,
  );
  assert.match(matrix, /GUARD_SUITE: \$\{\{ matrix\.suite \}\}/);
  assert.match(matrix, /GUARD_RESULT: \$\{\{ job\.status \}\}/);
  assert.match(
    matrix,
    /uses: actions\/upload-artifact@v4[\s\S]*?name: production-guard-result-\$\{\{ strategy\.job-index \}\}/,
  );
  assert.match(
    matrix,
    /path: production-guard-result\/result-\$\{\{ strategy\.job-index \}\}\.tsv/,
  );

  assert.match(rollup, /if: \$\{\{ always\(\) \}\}/);
  assert.match(rollup, /needs: production-guard/);
  assert.match(rollup, /uses: actions\/download-artifact@v4/);
  assert.match(rollup, /pattern: production-guard-result-\*/);
  assert.match(rollup, /merge-multiple: true/);
  assert.match(rollup, /## Production guard roll-up/);
  assert.match(rollup, /\| Category \| Suite \| Result \|/);
  assert.match(rollup, /\| %s \| %s \| %s \|/);
  assert.doesNotMatch(
    rollup,
    /(?:stdout|stderr|diagnostic|source text|provider|fixture payload)/i,
  );
});

test("cleans non-listening production guard processes when profile setup fails", async () => {
  let processHandle;
  await assert.rejects(
    () =>
      withProductionGuardResources(
        async ({ startProcess, createBrowserProfile }) => {
          processHandle = startProcess(
            process.execPath,
            ["-e", "setInterval(() => {}, 1000)"],
            { detached: true, stdio: "ignore" },
          );
          await createBrowserProfile("unused");
        },
        {
          createBrowserProfile: async () => {
            throw new Error("browser profile setup failed");
          },
        },
      ),
    /browser profile setup failed/,
  );
  assert.ok(processHandle);
  assert.notEqual(
    processHandle.exitCode ?? processHandle.signalCode,
    null,
    "a process that never listened must still be stopped",
  );
});

test("does not re-terminate signal-stopped services or hide the guard failure", async () => {
  let terminationAttempts = 0;
  const signalStoppedService = {
    exitCode: null,
    signalCode: "SIGTERM",
    kill() {
      terminationAttempts += 1;
      throw new Error("service was already terminated");
    },
  };

  await assert.rejects(
    () =>
      withProductionGuardResources(async ({ registerProcess }) => {
        registerProcess(signalStoppedService);
        throw new Error("frontend setup failed");
      }),
    (error) => {
      assert.equal(error.message, "frontend setup failed");
      return true;
    },
  );
  assert.equal(
    terminationAttempts,
    0,
    "a service terminated by signal must not be terminated a second time",
  );
});

test("cleans services, browser, and profile when browser startup fails", async () => {
  const fixtureDirectory = await mkdtemp(
    join(tmpdir(), "browser-startup-failure-"),
  );
  const browserExecutable = join(fixtureDirectory, "fake-chromium.mjs");
  const browserStopMarker = join(fixtureDirectory, "browser-stop-marker");
  const browserScript = `#!/usr/bin/env node
import { createServer } from "node:http";
import { writeFileSync } from "node:fs";

const portArgument = process.argv.find((argument) =>
  argument.startsWith("--remote-debugging-port="),
);
const port = Number(portArgument?.split("=")[1]);
const marker = process.env.BROWSER_STOP_MARKER;
const server = createServer((request, response) => {
  if (request.url !== "/json/version") {
    response.statusCode = 404;
    response.end();
    return;
  }
  response.setHeader("content-type", "application/json");
  response.end(
    JSON.stringify({
      webSocketDebuggerUrl: \`ws://127.0.0.1:\${port}/devtools/browser/fake\`,
    }),
  );
});
server.listen(port, "127.0.0.1");
process.once("SIGTERM", () => {
  writeFileSync(marker, "stopped");
  server.close(() => process.exit(0));
});
setInterval(() => {}, 1_000);
`;
  await writeFile(browserExecutable, browserScript);
  await chmod(browserExecutable, 0o755);

  const previousChromiumPath = process.env.CHROMIUM_PATH;
  const previousStopMarker = process.env.BROWSER_STOP_MARKER;
  process.env.CHROMIUM_PATH = browserExecutable;
  process.env.BROWSER_STOP_MARKER = browserStopMarker;

  let apiProcess;
  let frontendProcess;
  let browserProfile;
  try {
    await assert.rejects(
      () =>
        withProductionGuardResources(
          async ({ startProcess, createBrowserProfile }) => {
            apiProcess = startProcess(
              process.execPath,
              ["-e", "setInterval(() => {}, 1000)"],
              { detached: true, stdio: "ignore" },
            );
            frontendProcess = startProcess(
              process.execPath,
              ["-e", "setInterval(() => {}, 1000)"],
              { detached: true, stdio: "ignore" },
            );
            browserProfile = await createBrowserProfile(
              "browser-startup-failure",
            );
            await launchBrowser(
              "http://127.0.0.1:1/",
              browserProfile,
            );
          },
        ),
      "browser startup should fail after services and the profile are registered",
    );

    await waitForProcessExit(apiProcess);
    await waitForProcessExit(frontendProcess);
    assert.notEqual(
      apiProcess.exitCode ?? apiProcess.signalCode,
      null,
      "the API process must be stopped after browser startup fails",
    );
    assert.notEqual(
      frontendProcess.exitCode ?? frontendProcess.signalCode,
      null,
      "the frontend process must be stopped after browser startup fails",
    );
    await access(browserStopMarker);
    assert.equal(await readFile(browserStopMarker, "utf8"), "stopped");
    await assert.rejects(
      () => access(browserProfile),
      "the temporary browser profile must be removed",
    );
  } finally {
    if (previousChromiumPath === undefined) {
      delete process.env.CHROMIUM_PATH;
    } else {
      process.env.CHROMIUM_PATH = previousChromiumPath;
    }
    if (previousStopMarker === undefined) {
      delete process.env.BROWSER_STOP_MARKER;
    } else {
      process.env.BROWSER_STOP_MARKER = previousStopMarker;
    }
    await rm(fixtureDirectory, { recursive: true, force: true });
  }
});

test("closes browser connections when tab setup fails", async () => {
  let apiProcess;
  let frontendProcess;
  let browser;
  let client;
  let browserProfile;

  await assert.rejects(
    () =>
      withProductionGuardResources(async ({ startProcess, createBrowserProfile }) => {
        apiProcess = startProcess(
          process.execPath,
          ["-e", "setInterval(() => {}, 1000)"],
          { detached: true, stdio: "ignore" },
        );
        frontendProcess = startProcess(
          process.execPath,
          ["-e", "setInterval(() => {}, 1000)"],
          { detached: true, stdio: "ignore" },
        );
        browserProfile = await createBrowserProfile("tab-setup-failure");
        await launchBrowser(
          "http://127.0.0.1:1/",
          browserProfile,
          undefined,
          {
            onBrowserStarted: (browserHandle) => {
              browser = browserHandle;
            },
            onClientConnected: (clientHandle) => {
              client = clientHandle;
            },
            openTab: async (clientHandle) => {
              await clientHandle.ready;
              throw new Error("tab initialization failed");
            },
          },
        );
      }),
    /tab initialization failed/,
  );

  assert.ok(browser, "the browser process must be captured after it starts");
  await waitForProcessExit(browser);
  assert.notEqual(
    browser.exitCode ?? browser.signalCode,
    null,
    "the browser process must be stopped after tab setup fails",
  );
  assert.ok(client, "the DevTools client must be captured after it connects");
  assert.equal(
    client.socket.readyState,
    WebSocket.CLOSED,
    "the DevTools client must be closed after tab setup fails",
  );

  await waitForProcessExit(apiProcess);
  await waitForProcessExit(frontendProcess);
  assert.notEqual(
    apiProcess.exitCode ?? apiProcess.signalCode,
    null,
    "the API process must be stopped after tab setup fails",
  );
  assert.notEqual(
    frontendProcess.exitCode ?? frontendProcess.signalCode,
    null,
    "the frontend process must be stopped after tab setup fails",
  );
  await assert.rejects(
    () => access(browserProfile),
    "the temporary browser profile must be removed after tab setup fails",
  );
});

test("keeps the original setup failure when browser cleanup also fails", async () => {
  await assert.rejects(
    () =>
      withProductionGuardResources(
        async ({ createBrowserProfile, registerBrowser }) => {
          await createBrowserProfile("cleanup-failure");
          registerBrowser({
            browser: {
              exitCode: null,
              signalCode: null,
              once() {
                return this;
              },
              kill() {
                throw new Error("browser cleanup failed");
              },
            },
            client: {
              async close() {
                throw new Error("browser client cleanup failed");
              },
            },
            sessionId: "cleanup-failure-session",
          });
          throw new Error("frontend setup failed");
        },
        {
          createBrowserProfile: async () => ({ invalid: true }),
        },
      ),
    (error) => {
      assert.equal(error.message, "frontend setup failed");
      assert.doesNotMatch(error.stack, /browser cleanup failed/);
      assert.doesNotMatch(error.stack, /browser client cleanup failed/);
      return true;
    },
  );
});

test("production API, frontend, and browser guard failures stay concise", async () => {
  const stages = [
    "API build",
    "frontend build",
    "API server",
    "frontend server",
    "browser check",
  ];
  const commandOutput =
    "build log: source text PRIVATE_SOURCE_TEXT apiKey=test-provider-key";

  for (const stage of stages) {
    await assert.rejects(
      () =>
        runProductionGuardStep(stage, async () => {
          throw new Error(commandOutput);
        }),
      (error) => {
        assert.equal(
          error.message,
          `[production fixture guard] ${stage} failed.`,
        );
        assert.equal(error.cause, undefined);
        assert.doesNotMatch(
          error.stack,
          /PRIVATE_SOURCE_TEXT|test-provider-key/,
        );
        assert.doesNotMatch(
          error.stack,
          /raw-upstream-provider-payload|Fixture tailored resume/,
        );
        return true;
      },
    );
  }
});

test("production guard keeps unusual error messages at the safe stage boundary", async () => {
  const unusualFailure = new Error();
  unusualFailure.message = {
    providerResponse: RAW_UPSTREAM_PAYLOAD,
    sourceText: "PRIVATE_SOURCE_TEXT",
  };

  await assert.rejects(
    () =>
      runProductionGuardStep("browser check", async () => {
        throw unusualFailure;
      }),
    (error) => {
      assert.equal(
        error.message,
        "[production fixture guard] browser check failed.",
      );
      assert.equal(error.cause, undefined);
      assert.doesNotMatch(
        error.stack,
        /raw-upstream-provider-payload|PRIVATE_SOURCE_TEXT/,
      );
      return true;
    },
  );
});

test("mounted browser guard failures include the page context without credentials", async () => {
  const browserCheck = async () => {
    throw new Error("browser assertion failed with password=mounted-secret");
  };
  browserCheck.failureContext =
    'BASE_PATH "/candidate-review/" | page URL "http://127.0.0.1:4173/candidate-review/settings"';

  await assert.rejects(
    () => runProductionGuardStep("browser check", browserCheck),
    (error) => {
      assert.equal(
        error.message,
        '[production fixture guard] browser check failed: BASE_PATH "/candidate-review/" | page URL "http://127.0.0.1:4173/candidate-review/settings" | browser assertion failed with password=[REDACTED]',
      );
      assert.doesNotMatch(error.message, /mounted-secret/);
      return true;
    },
  );
});

test("production guard hides failure context accessor failures", async () => {
  const browserCheck = async () => {
    throw new Error("production check failed");
  };
  Object.defineProperty(browserCheck, "failureContext", {
    get() {
      throw new Error(`${RAW_UPSTREAM_PAYLOAD} PRIVATE_SOURCE_TEXT`);
    },
  });

  await assert.rejects(
    () => runProductionGuardStep("browser check", browserCheck),
    (error) => {
      assert.equal(
        error.message,
        "[production fixture guard] browser check failed.",
      );
      assert.equal(error.cause, undefined);
      assert.doesNotMatch(
        error.stack,
        /raw-upstream-provider-payload|PRIVATE_SOURCE_TEXT/,
      );
      return true;
    },
  );
});

test("production guard hides diagnostic callback failures", async () => {
  const sensitivePayload = `${RAW_UPSTREAM_PAYLOAD} PRIVATE_SOURCE_TEXT`;
  const diagnosticFailures = [
    `provider response: ${sensitivePayload}`,
    new Error(sensitivePayload),
  ];

  for (const diagnosticFailure of diagnosticFailures) {
    await assert.rejects(
      () =>
        runProductionGuardStep(
          "browser check",
          async () => {
            throw new Error("production check failed");
          },
          () => {
            throw diagnosticFailure;
          },
        ),
      (error) => {
        assert.equal(
          error.message,
          "[production fixture guard] browser check failed.",
        );
        assert.equal(error.cause, undefined);
        assert.doesNotMatch(
          error.stack,
          /raw-upstream-provider-payload|PRIVATE_SOURCE_TEXT/,
        );
        return true;
      },
    );
  }
});

test("production guard rejects non-string diagnostics before summary formatting", async () => {
  let coercionInvoked = false;
  const malformedDiagnostics = {
    providerResponse: RAW_UPSTREAM_PAYLOAD,
    sourceText: "PRIVATE_SOURCE_TEXT",
    [Symbol.toPrimitive]() {
      coercionInvoked = true;
      throw new Error("unsafe diagnostic coercion");
    },
  };

  await assert.rejects(
    () =>
      runProductionGuardStep(
        "browser check",
        async () => {
          throw new Error("production check failed");
        },
        () => malformedDiagnostics,
      ),
    (error) => {
      assert.equal(
        error.message,
        "[production fixture guard] browser check failed.",
      );
      assert.equal(coercionInvoked, false);
      assert.doesNotMatch(
        error.message,
        /raw-upstream-provider-payload|PRIVATE_SOURCE_TEXT|unsafe diagnostic coercion/,
      );
      assert.doesNotMatch(
        error.stack,
        /raw-upstream-provider-payload|PRIVATE_SOURCE_TEXT|unsafe diagnostic coercion/,
      );
      assert.equal(error.cause, undefined);
      return true;
    },
  );
});

test("production guard hides non-Error failures and nested error causes", async () => {
  const sensitivePayload = `${RAW_UPSTREAM_PAYLOAD} PRIVATE_SOURCE_TEXT`;
  const failures = [
    {
      description: "a rejected string",
      value: `provider response: ${sensitivePayload}`,
    },
    {
      description: "a rejected plain object",
      value: {
        providerResponse: RAW_UPSTREAM_PAYLOAD,
        sourceText: "PRIVATE_SOURCE_TEXT",
      },
    },
    {
      description: "an error with a sensitive cause",
      value: new Error("production check failed", {
        cause: new Error(sensitivePayload),
      }),
    },
  ];

  for (const { description, value } of failures) {
    await assert.rejects(
      () =>
        runProductionGuardStep("browser check", async () => {
          throw value;
        }),
      (error) => {
        assert.equal(
          error.message,
          "[production fixture guard] browser check failed.",
          description,
        );
        assert.equal(error.cause, undefined, description);
        assert.doesNotMatch(
          error.stack,
          /raw-upstream-provider-payload|PRIVATE_SOURCE_TEXT/,
          description,
        );
        return true;
      },
    );
  }
});

test("production guard keeps non-Error failures private with bounded diagnostics", async () => {
  const sensitivePayload = `${RAW_UPSTREAM_PAYLOAD} PRIVATE_SOURCE_TEXT`;
  const failures = [
    {
      description: "a rejected string",
      value: `provider response: ${sensitivePayload}`,
    },
    {
      description: "a rejected plain object with nested source text",
      value: {
        providerResponse: RAW_UPSTREAM_PAYLOAD,
        details: {
          sourceText: "PRIVATE_SOURCE_TEXT",
        },
      },
    },
  ];
  const diagnostics = formatProductionOutput(
    `${"safe process diagnostic ".repeat(2_000)}\nSAFE_PROCESS_DIAGNOSTIC\n`,
    "browser check",
    "exited with code 1",
    true,
  );

  for (const { description, value } of failures) {
    await assert.rejects(
      () =>
        runProductionGuardStep(
          "browser check",
          async () => {
            throw value;
          },
          () => diagnostics,
        ),
      (error) => {
        assert.match(
          error.message,
          /\[production fixture guard\] browser check failed\.\n/,
          description,
        );
        assert.match(error.message, /\[browser check output\]/, description);
        assert.match(error.message, /SAFE_PROCESS_DIAGNOSTIC/, description);
        assert.match(error.message, /\[output truncated\]/, description);
        assert.ok(
          error.message.length <= MAX_PRODUCTION_OUTPUT_LENGTH + 512,
          "non-Error diagnostics must remain bounded",
        );
        assert.doesNotMatch(
          error.message,
          /raw-upstream-provider-payload|PRIVATE_SOURCE_TEXT/,
          description,
        );
        assert.equal(error.cause, undefined, description);
        return true;
      },
    );
  }
});

test("production guard keeps Error failures private with bounded diagnostics", async () => {
  const sensitivePayload = `${RAW_UPSTREAM_PAYLOAD} PRIVATE_SOURCE_TEXT`;
  const diagnostics = formatProductionOutput(
    `${"safe process diagnostic ".repeat(2_000)}\nSAFE_ERROR_DIAGNOSTIC\n`,
    "browser check",
    "exited with code 1",
    true,
  );

  await assert.rejects(
    () =>
      runProductionGuardStep(
        "browser check",
        async () => {
          throw new Error(`provider response: ${sensitivePayload}`);
        },
        () => diagnostics,
      ),
    (error) => {
      assert.match(
        error.message,
        /\[production fixture guard\] browser check failed:/,
      );
      assert.match(error.message, /\[browser check output\]/);
      assert.match(error.message, /SAFE_ERROR_DIAGNOSTIC/);
      assert.match(error.message, /\[output truncated\]/);
      assert.ok(
        error.message.length <= MAX_PRODUCTION_OUTPUT_LENGTH + 512,
        "Error diagnostics must remain bounded",
      );
      assert.doesNotMatch(
        error.message,
        /raw-upstream-provider-payload|PRIVATE_SOURCE_TEXT/,
      );
      assert.doesNotMatch(
        error.stack,
        /raw-upstream-provider-payload|PRIVATE_SOURCE_TEXT/,
      );
      assert.equal(error.cause, undefined);
      return true;
    },
  );
});

test("production build failures include bounded safe diagnostics", async () => {
  const failures = [
    {
      label: "API build",
      outputStream: "stderr",
      marker: "SAFE_API_BUILD_DIAGNOSTIC",
      sensitiveOutput:
        "apiKey=api-build-secret Authorization: Bearer api-build-bearer-secret",
    },
    {
      label: "frontend build",
      outputStream: "stdout",
      marker: "SAFE_FRONTEND_BUILD_DIAGNOSTIC",
      sensitiveOutput:
        "session=frontend-build-session-secret password=frontend-build-password",
    },
  ];

  for (const { label, outputStream, marker, sensitiveOutput } of failures) {
    await assert.rejects(
      () =>
        runProductionGuardStep(label, () =>
          runCommand(
            process.execPath,
            [
              "-e",
              `process.${outputStream}.write(${JSON.stringify(
                "build noise ",
              )}.repeat(2000)+${JSON.stringify(
                `\n${marker} ${sensitiveOutput}\n`,
              )}); process.exit(1);`,
            ],
            {},
            label,
          ),
        ),
      (error) => {
        assert.match(
          error.message,
          new RegExp(`\\[production fixture guard\\] ${label} failed:`),
        );
        assert.match(error.message, new RegExp(`\\[${label} output\\]`));
        assert.match(error.message, new RegExp(marker));
        assert.match(error.message, /\[output truncated\]/);
        assert.ok(
          error.message.length <= MAX_PRODUCTION_OUTPUT_LENGTH + 512,
          "build diagnostics must remain bounded",
        );
        assert.doesNotMatch(
          error.message,
          /api-build-secret|api-build-bearer-secret|frontend-build-session-secret|frontend-build-password/,
        );
        return true;
      },
    );
  }
});

test(
  "production build diagnostics stay safe when stdout and stderr are noisy",
  async () => {
  const stdoutMarker = "SAFE_COMBINED_API_BUILD_STDOUT";
  const stderrMarker = "SAFE_COMBINED_API_BUILD_STDERR";
  const stdoutSensitiveOutput =
    "apiKey=combined-api-build-secret https://combined-build-user:combined-build-url-secret@example.test/app";
  const stderrSensitiveOutput =
    "password=combined-build-password Authorization: Bearer combined-build-bearer-secret";

  await assert.rejects(
    () =>
      runProductionGuardStep("API build", () =>
        runCommand(
          process.execPath,
          [
            "-e",
            [
              `process.stdout.write("build stdout noise "+"x".repeat(4500)+${JSON.stringify(
                `\n${stdoutMarker} ${stdoutSensitiveOutput}\n`,
              )});`,
              `process.stderr.write("build stderr noise "+"y".repeat(4500)+${JSON.stringify(
                `\n${stderrMarker} ${stderrSensitiveOutput}\n`,
              )});`,
              "process.exit(1);",
            ].join(" "),
          ],
          {},
          "API build",
        ),
      ),
    (error) => {
      assert.match(
        error.message,
        /\[production fixture guard\] API build failed:/,
      );
      assert.match(error.message, /\[API build output\]/);
      assert.match(error.message, new RegExp(stdoutMarker));
      assert.match(error.message, new RegExp(stderrMarker));
      assert.match(error.message, /\[output truncated\]/);
      assert.ok(
        error.message.length <= MAX_PRODUCTION_OUTPUT_LENGTH + 512,
        "combined build diagnostics must remain bounded",
      );
      assert.doesNotMatch(
        error.message,
        /combined-api-build-secret|combined-build-url-secret|combined-build-password|combined-build-bearer-secret/,
      );
      assert.doesNotMatch(
        error.message,
        /https:\/\/combined-build-user:/,
        "URL userinfo must not appear in the guard error",
      );
      return true;
    },
  );
  },
);

test("truncated diagnostic boundaries do not expose credential fragments", async () => {
  const failures = [
    {
      sensitiveOutput:
        "apiKey=boundary-credential-secret https://boundary-user:boundary-url-secret@example.test/app",
      leakedFragments: [
        "boundary-credential-secret",
        "ential-secret",
        "boundary-url-secret",
        "boundary-user:boundary-url-secret",
      ],
      marker: "SAFE_BOUNDARY_DIAGNOSTIC",
    },
    {
      sensitiveOutput:
        "https://boundary-user:boundary-url-secret@example.test/app",
      leakedFragments: [
        "boundary-url-secret",
        "boundary-user:boundary-url-secret",
      ],
      marker: "SAFE_URL_BOUNDARY_DIAGNOSTIC",
    },
  ];

  for (const { sensitiveOutput, leakedFragments, marker } of failures) {
    const boundaryOffset =
      sensitiveOutput.indexOf("boundary-") + "boundary-".length + 4;
    const prefix = "diagnostic noise ".repeat(400);
    const suffixLength =
      MAX_PRODUCTION_OUTPUT_LENGTH -
      prefix.length -
      sensitiveOutput.length -
      marker.length -
      3 +
      boundaryOffset;

    await assert.rejects(
      () =>
        runProductionGuardStep("API build", () =>
          runCommand(
            process.execPath,
            [
              "-e",
              [
                `const prefix = "diagnostic noise ".repeat(400);`,
                `const sensitiveOutput = ${JSON.stringify(sensitiveOutput)};`,
                `const tail = "x".repeat(${Math.max(0, suffixLength)});`,
                `process.stdout.write(prefix+sensitiveOutput+"\\n"+tail+"\\n"+${JSON.stringify(
                  marker,
                )}+"\\n");`,
                "process.exit(1);",
              ].join(" "),
            ],
            {},
            "API build",
          ),
        ),
      (error) => {
        assert.match(error.message, /\[API build output\]/);
        assert.match(error.message, new RegExp(marker));
        assert.match(error.message, /\[output truncated\]/);
        assert.ok(
          error.message.length <= MAX_PRODUCTION_OUTPUT_LENGTH + 512,
          "boundary diagnostics must remain bounded",
        );
        for (const leakedFragment of leakedFragments) {
          assert.doesNotMatch(
            error.message,
            new RegExp(leakedFragment),
            `diagnostic boundary must not expose ${leakedFragment}`,
          );
        }
        assert.doesNotMatch(
          error.message,
          /https:\/\/boundary-user:/,
          "URL userinfo must not appear in the guard error",
        );
        return true;
      },
    );
  }
});

test("successful production builds preserve combined stdout and stderr output", async () => {
  const builds = [
    {
      label: "API build",
      stdoutMarker: "SAFE_API_BUILD_STDOUT",
      stderrMarker: "SAFE_API_BUILD_STDERR",
    },
    {
      label: "frontend build",
      stdoutMarker: "SAFE_FRONTEND_BUILD_STDOUT",
      stderrMarker: "SAFE_FRONTEND_BUILD_STDERR",
    },
  ];

  for (const { label, stdoutMarker, stderrMarker } of builds) {
    const output = await runProductionGuardStep(label, () =>
      runCommand(
        process.execPath,
        [
          "-e",
          [
            `process.stdout.write(${JSON.stringify(`${stdoutMarker}\n`)});`,
            `process.stderr.write(${JSON.stringify(`${stderrMarker}\n`)});`,
          ].join(" "),
        ],
        {},
        label,
      ),
    );

    assert.match(output, new RegExp(stdoutMarker));
    assert.match(output, new RegExp(stderrMarker));
  }
});

test("successful production builds keep noisy combined output bounded", async () => {
  const stdoutMarker = "SAFE_NOISY_SUCCESS_STDOUT";
  const stderrMarker = "SAFE_NOISY_SUCCESS_STDERR";
  const output = await runProductionGuardStep("API build", () =>
    runCommand(
      process.execPath,
      [
        "-e",
        [
          `process.stdout.write(${JSON.stringify(
            `${stdoutMarker}\n`,
          )}+"x".repeat(${MAX_PRODUCTION_OUTPUT_LENGTH}));`,
          `setTimeout(() => process.stderr.write("y".repeat(${MAX_PRODUCTION_OUTPUT_LENGTH})+${JSON.stringify(
            `\n${stderrMarker}\n`,
          )}), 0);`,
        ].join(" "),
      ],
      {},
      "API build",
    ),
  );

  assert.match(output, new RegExp(stdoutMarker));
  assert.match(output, new RegExp(stderrMarker));
  assert.match(output, /\[earlier output omitted\]/);
  assert.match(output, /\[output truncated\]/);
  assert.ok(
    output.length <= MAX_PRODUCTION_OUTPUT_LENGTH,
    "successful build output must remain bounded",
  );
});

test("signal-terminated production builds identify the stage with bounded safe diagnostics", async () => {
  const failures = [
    {
      label: "API build",
      outputStream: "stderr",
      marker: "SAFE_SIGTERM_API_BUILD_DIAGNOSTIC",
      sensitiveOutput:
        "apiKey=api-sigterm-build-secret Authorization: Bearer api-sigterm-build-bearer-secret",
    },
    {
      label: "frontend build",
      outputStream: "stdout",
      marker: "SAFE_SIGTERM_FRONTEND_BUILD_DIAGNOSTIC",
      sensitiveOutput:
        "session=frontend-sigterm-build-session-secret password=frontend-sigterm-build-password",
    },
  ];

  for (const { label, outputStream, marker, sensitiveOutput } of failures) {
    await assert.rejects(
      () =>
        runProductionGuardStep(label, () =>
          runCommand(
            process.execPath,
            [
              "-e",
              `const output = "build noise ".repeat(2000)+${JSON.stringify(
                `\n${marker} ${sensitiveOutput}\n`,
              )}; process.${outputStream}.write(output, () => process.kill(process.pid, "SIGTERM"));`,
            ],
            {},
            label,
          ),
        ),
      (error) => {
        assert.match(
          error.message,
          new RegExp(`\\[production fixture guard\\] ${label} failed:`),
        );
        assert.match(
          error.message,
          new RegExp(`\\[${label}\\] process terminated by SIGTERM\\.`),
        );
        assert.match(error.message, /exited with SIGTERM/);
        assert.match(error.message, new RegExp(`\\[${label} output\\]`));
        assert.match(error.message, new RegExp(marker));
        assert.match(error.message, /\[output truncated\]/);
        assert.ok(
          error.message.length <= MAX_PRODUCTION_OUTPUT_LENGTH + 512,
          "signal termination diagnostics must remain bounded",
        );
        assert.doesNotMatch(
          error.message,
          /api-sigterm-build-secret|api-sigterm-build-bearer-secret|frontend-sigterm-build-session-secret|frontend-sigterm-build-password/,
        );
        return true;
      },
    );
  }
});

test("signal-terminated production servers identify the service with bounded safe diagnostics", async () => {
  const failures = [
    {
      label: "API server",
      outputStream: "stderr",
      marker: "SAFE_SIGTERM_API_SERVER_DIAGNOSTIC",
      sensitiveOutput:
        "apiKey=api-sigterm-server-secret Authorization: Bearer api-sigterm-server-bearer-secret DATABASE_URL=https://api-server-user:api-server-password@example.test/db",
    },
    {
      label: "frontend server",
      outputStream: "stdout",
      marker: "SAFE_SIGTERM_FRONTEND_SERVER_DIAGNOSTIC",
      sensitiveOutput:
        "session=frontend-sigterm-server-session-secret password=frontend-sigterm-server-password https://frontend-server-user:frontend-server-url-secret@example.test/app",
    },
  ];

  await withProductionGuardResources(async ({ startProcess }) => {
    for (const { label, outputStream, marker, sensitiveOutput } of failures) {
      const processHandle = startProcess(
        process.execPath,
        [
          "-e",
          `const output = "server noise ".repeat(2000)+${JSON.stringify(
            `\n${marker} ${sensitiveOutput}\n`,
          )}; process.${outputStream}.write(output, () => process.kill(process.pid, "SIGTERM"));`,
        ],
        {
          detached: true,
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
      const getDiagnostics = captureProductionOutput(processHandle, label);
      await waitForProcessExit(processHandle);

      await assert.rejects(
        () =>
          runProductionGuardStep(
            label,
            async () => {
              throw new Error("server health check failed");
            },
            getDiagnostics,
          ),
        (error) => {
          assert.match(
            error.message,
            new RegExp(`\\[production fixture guard\\] ${label} failed:`),
          );
          assert.match(
            error.message,
            new RegExp(`\\[${label}\\] process terminated by SIGTERM\\.`),
          );
          assert.match(error.message, new RegExp(`\\[${label} output\\]`));
          assert.match(error.message, new RegExp(marker));
          assert.match(error.message, /\[output truncated\]/);
          assert.ok(
            error.message.length <= MAX_PRODUCTION_OUTPUT_LENGTH + 512,
            "signal termination diagnostics must remain bounded",
          );
          assert.doesNotMatch(
            error.message,
            /api-sigterm-server-secret|api-sigterm-server-bearer-secret|api-server-password|frontend-sigterm-server-session-secret|frontend-sigterm-server-password|frontend-server-url-secret/,
          );
          assert.doesNotMatch(
            error.message,
            /https:\/\/(?:api|frontend)-server-user:/,
            "server URL userinfo must not appear in the guard error",
          );
          return true;
        },
      );
    }
  });
});

test("signal-terminated production servers stay actionable without output", async () => {
  const labels = ["API server", "frontend server"];

  await withProductionGuardResources(async ({ startProcess }) => {
    for (const label of labels) {
      const processHandle = startProcess(
        process.execPath,
        ["-e", 'process.kill(process.pid, "SIGTERM")'],
        {
          detached: true,
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
      const getDiagnostics = captureProductionOutput(processHandle, label);
      await waitForProcessExit(processHandle);

      await assert.rejects(
        () =>
          runProductionGuardStep(
            label,
            async () => {
              throw new Error("server health check failed");
            },
            getDiagnostics,
          ),
        (error) => {
          assert.match(
            error.message,
            new RegExp(`\\[production fixture guard\\] ${label} failed:`),
          );
          assert.match(
            error.message,
            new RegExp(`\\[${label}\\] process terminated by SIGTERM\\.`),
          );
          assert.doesNotMatch(
            error.message,
            new RegExp(`\\[${label} output\\]`),
            "an empty process output must not replace the signal diagnostic",
          );
          assert.ok(
            error.message.length <= MAX_PRODUCTION_OUTPUT_LENGTH + 512,
            "empty signal diagnostics must remain bounded",
          );
          return true;
        },
      );
    }
  });
});

test("does not enter browser checks after a healthy production service stops", async () => {
  const failures = [
    {
      label: "API server",
      path: "/api/healthz",
      marker: "SAFE_STOPPED_API_SERVER_DIAGNOSTIC",
      sensitiveOutput:
        "apiKey=stopped-api-server-secret DATABASE_URL=https://api-user:api-password@example.test/db",
    },
    {
      label: "frontend server",
      path: "/",
      marker: "SAFE_STOPPED_FRONTEND_SERVER_DIAGNOSTIC",
      sensitiveOutput:
        "session=stopped-frontend-session-secret password=stopped-frontend-password https://frontend-user:frontend-url-secret@example.test/app",
    },
  ];

  for (const {
    label: stoppedLabel,
    path: stoppedPath,
    marker,
    sensitiveOutput,
  } of failures) {
    const apiPort = await getFreePort();
    const frontendPort = await getFreePort();
    const serviceScript = `
      const { createServer } = require("node:http");
      const port = Number(process.env.PORT);
      process.stdout.write(
        "production service noise ".repeat(2000) +
          ${JSON.stringify(`\n${marker} ${sensitiveOutput}\n`)},
      );
      const server = createServer((request, response) => {
        if (request.url === "/api/healthz") {
          response.setHeader("content-type", "application/json");
          response.end(JSON.stringify({ status: "ok" }));
          return;
        }
        response.end("production frontend");
      });
      server.listen(port, "127.0.0.1");
      setInterval(() => {}, 1000);
    `;

    let browserCheckEntered = false;
    await withProductionGuardResources(async ({ startProcess }) => {
      const apiProcess = startProcess(
        process.execPath,
        ["-e", serviceScript],
        {
          env: {
            ...process.env,
            PORT: String(apiPort),
          },
          detached: true,
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
      const getApiDiagnostics = captureProductionOutput(
        apiProcess,
        "API server",
      );
      const frontendProcess = startProcess(
        process.execPath,
        ["-e", serviceScript],
        {
          env: {
            ...process.env,
            PORT: String(frontendPort),
          },
          detached: true,
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
      const getFrontendDiagnostics = captureProductionOutput(
        frontendProcess,
        "frontend server",
      );

      const apiUrl = `http://127.0.0.1:${apiPort}`;
      const frontendUrl = `http://127.0.0.1:${frontendPort}`;
      const healthChecks = [];
      await runProductionGuardStep(
        "API server",
        () => waitForHttp(`${apiUrl}/api/healthz`),
        getApiDiagnostics,
      );
      healthChecks.push("API server");
      await runProductionGuardStep(
        "frontend server",
        () => waitForHttp(frontendUrl),
        getFrontendDiagnostics,
      );
      healthChecks.push("frontend server");
      assert.deepEqual(
        healthChecks,
        ["API server", "frontend server"],
        "both service health checks must pass before the browser phase",
      );

      const stoppedProcess =
        stoppedLabel === "API server" ? apiProcess : frontendProcess;
      const getStoppedDiagnostics =
        stoppedLabel === "API server"
          ? getApiDiagnostics
          : getFrontendDiagnostics;
      await stopProcess(stoppedProcess);

      const browserCheck = async () => {
        browserCheckEntered = true;
        throw new Error("browser check must not run after a service stops");
      };
      browserCheck.failureContext = `stopped service path ${stoppedPath}`;

      await assert.rejects(
        async () => {
          await runProductionGuardStep(
            stoppedLabel,
            () =>
              waitForHttp(
                `${
                  stoppedLabel === "API server" ? apiUrl : frontendUrl
                }${stoppedPath}`,
                1_000,
              ),
            getStoppedDiagnostics,
          );
          await runProductionGuardStep("browser check", browserCheck);
        },
        (error) => {
          assert.match(
            error.message,
            new RegExp(
              `\\[production fixture guard\\] ${stoppedLabel} failed:`,
            ),
          );
          assert.match(
            error.message,
            new RegExp(
              `\\[${stoppedLabel}\\] process terminated by SIGTERM\\.`,
            ),
          );
          assert.match(
            error.message,
            new RegExp(`\\[${stoppedLabel} output\\]`),
          );
          assert.match(error.message, new RegExp(marker));
          assert.match(error.message, /\[output truncated\]/);
          assert.ok(
            error.message.length <= MAX_PRODUCTION_OUTPUT_LENGTH + 512,
            "stopped-service diagnostics must remain bounded",
          );
          assert.doesNotMatch(
            error.message,
            /stopped-api-server-secret|api-password|stopped-frontend-session-secret|stopped-frontend-password|frontend-url-secret/,
          );
          assert.doesNotMatch(
            error.message,
            /https:\/\/(?:api|frontend)-user:/,
            "service URL userinfo must not appear in the guard error",
          );
          return true;
        },
      );
    });

    assert.equal(
      browserCheckEntered,
      false,
      `${stoppedLabel} failure must prevent the browser check from starting`,
    );
  }
});

test("production startup failures identify the service with bounded safe diagnostics", async () => {
  const failures = [
    {
      label: "API server",
      actionableLine: "Error: API server failed its startup health check",
      leadingSensitiveOutput:
        "apiKey=api-startup-leading-secret Authorization: Bearer api-startup-leading-bearer DATABASE_URL=https://api-leading-user:api-leading-password@example.test/db",
      leadingSafeOutput:
        "configuration loaded: apiKey=[REDACTED] Authorization: Bearer [REDACTED] DATABASE_URL=[REDACTED]",
      tailSensitiveOutput:
        "apiKey=api-startup-tail-secret Authorization: Bearer api-startup-tail-bearer DATABASE_URL=https://api-tail-user:api-tail-password@example.test/db",
      tailSafeOutput:
        "startup failure context: apiKey=[REDACTED] Authorization: Bearer [REDACTED] DATABASE_URL=[REDACTED]",
    },
    {
      label: "frontend server",
      actionableLine:
        "Error: frontend server failed its startup health check",
      leadingSensitiveOutput:
        "session=frontend-leading-session-secret password=frontend-leading-password https://frontend-leading-user:frontend-leading-url-secret@example.test/app",
      leadingSafeOutput:
        "configuration loaded: session=[REDACTED] password=[REDACTED] https://[REDACTED]@example.test/app",
      tailSensitiveOutput:
        "session=frontend-tail-session-secret password=frontend-tail-password https://frontend-tail-user:frontend-tail-url-secret@example.test/app",
      tailSafeOutput:
        "startup failure context: session=[REDACTED] password=[REDACTED] https://[REDACTED]@example.test/app",
    },
  ];

  await withProductionGuardResources(async ({ startProcess }) => {
    for (const {
      label,
      actionableLine,
      leadingSensitiveOutput,
      leadingSafeOutput,
      tailSensitiveOutput,
      tailSafeOutput,
    } of failures) {
      const startupContext = [
        "startup wrapper: launching service",
        `configuration loaded: ${leadingSensitiveOutput}`,
      ].join("\n");
      const failureContext = [
        actionableLine,
        "    at startService (server/startup.mjs:42:11)",
        "    at async main (server/index.mjs:18:3)",
      ].join("\n");
      const startupNoise = [
        `${"startup noise ".repeat(2_000)}`,
        "    at processTicksAndRejections (node:internal/process/task_queues:95:5)",
      ].join("\n");
      const startupTail = [
        `startup failure context: ${tailSensitiveOutput}`,
        "startup trace complete",
      ].join("\n");
      const processHandle = startProcess(
        process.execPath,
        [
          "-e",
          [
            `process.stdout.write(${JSON.stringify(`${startupContext}\n`)});`,
            `process.stderr.write(${JSON.stringify(`${failureContext}\n`)});`,
            `process.stdout.write(${JSON.stringify(`${startupNoise}\n`)});`,
            `process.stderr.write(${JSON.stringify(`${startupTail}\n`)});`,
            "process.exitCode = 1;",
          ].join(" "),
        ],
        {
          detached: true,
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
      const getDiagnostics = captureProductionOutput(processHandle, label);
      await waitForProcessExit(processHandle);

      await assert.rejects(
        () =>
          runProductionGuardStep(
            label,
            async () => {
              throw new Error("startup health check failed");
            },
            getDiagnostics,
          ),
        (error) => {
          assert.match(
            error.message,
            new RegExp(`\\[production fixture guard\\] ${label} failed:`),
          );
          assert.match(error.message, new RegExp(`\\[${label} output\\]`));
          assert.match(error.message, new RegExp(actionableLine));
          assert.match(error.message, /startup trace complete/);
          assert.ok(
            error.message.includes(leadingSafeOutput),
            "leading startup context must redact credentials",
          );
          assert.ok(
            error.message.includes(tailSafeOutput),
            "retained startup tail must redact credentials",
          );
          assert.match(error.message, /\[output truncated\]/);
          assert.ok(
            error.message.length <= MAX_PRODUCTION_OUTPUT_LENGTH + 256,
            "startup diagnostics must remain bounded",
          );
          assert.doesNotMatch(
            error.message,
            /api-startup-(?:leading|tail)-(?:secret|bearer)|api-(?:leading|tail)-password|frontend-(?:leading|tail)-(?:session-secret|password|url-secret)/,
          );
          assert.doesNotMatch(
            error.message,
            /https:\/\/(?:api|frontend)-(?:leading|tail)-(?:user):/,
          );
          return true;
        },
      );
    }
  });
});
});

async function evaluate(client, sessionId, expression) {
  const result = await client.send(
    "Runtime.evaluate",
    {
      expression,
      awaitPromise: true,
      returnByValue: true,
    },
    sessionId,
  );
  if (result.exceptionDetails) {
    throw new Error(
      result.exceptionDetails.exception?.description ??
        result.exceptionDetails.text ??
        "Browser evaluation failed.",
    );
  }
  return result.result?.value;
}

async function launchBrowser(
  url,
  userDataDir,
  documentScript,
  { onBrowserStarted, onClientConnected, openTab = openBrowserTab } = {},
) {
  const chromiumPath = process.env.CHROMIUM_PATH ?? "/repl/tools/bin/chromium";
  await access(chromiumPath);
  const remoteDebuggingPort = await getFreePort();
  const browser = spawn(
    chromiumPath,
    [
      "--headless=new",
      "--no-sandbox",
      "--disable-gpu",
      "--disable-dev-shm-usage",
      `--remote-debugging-port=${remoteDebuggingPort}`,
      `--user-data-dir=${userDataDir}`,
      "about:blank",
    ],
    { detached: true, stdio: "ignore" },
  );
  onBrowserStarted?.(browser);
  const browserEndpoint = `http://127.0.0.1:${remoteDebuggingPort}/json/version`;
  let client;
  try {
    await waitForHttp(browserEndpoint);
    const version = await (await fetch(browserEndpoint)).json();
    client = new DevToolsClient(version.webSocketDebuggerUrl);
    onClientConnected?.(client);
    const { sessionId } = await openTab(client, url, documentScript);
    return { browser, client, sessionId };
  } catch (error) {
    await client?.close();
    await stopProcess(browser);
    throw error;
  }
}

async function openBrowserTab(client, url, documentScript) {
  const { targetId } = await client.send("Target.createTarget", {
    url: "about:blank",
  });
  const { sessionId } = await client.send("Target.attachToTarget", {
    targetId,
    flatten: true,
  });
  await client.send("Page.enable", {}, sessionId);
  await client.send("Runtime.enable", {}, sessionId);
  if (documentScript) {
    await client.send(
      "Page.addScriptToEvaluateOnNewDocument",
      { source: documentScript },
      sessionId,
    );
  }
  const loaded = client.waitForEvent("Page.loadEventFired", sessionId);
  await client.send("Page.navigate", { url }, sessionId);
  await loaded;
  return { sessionId, targetId };
}

async function setViewport(
  client,
  sessionId,
  { width, height, mobile = true },
) {
  await client.send(
    "Emulation.setDeviceMetricsOverride",
    {
      width,
      height,
      deviceScaleFactor: 1,
      mobile,
    },
    sessionId,
  );
}

// Keep the helper local to this file so the project-level browser suite has no
// browser automation dependency to install or maintain.
function waitForEvent(client, method, sessionId, timeout = 10_000) {
  return new Promise((resolve, reject) => {
    const listeners = client.listeners.get(method) ?? new Set();
    client.listeners.set(method, listeners);
    const timer = setTimeout(() => {
      listeners.delete(listener);
      reject(new Error(`Timed out waiting for DevTools event "${method}".`));
    }, timeout);
    const listener = (message) => {
      if (message.sessionId !== sessionId) return;
      clearTimeout(timer);
      listeners.delete(listener);
      resolve(message.params);
    };
    listeners.add(listener);
  });
}

async function reloadPage(client, sessionId, expectedDraft) {
  const loaded = waitForEvent(client, "Page.loadEventFired", sessionId);
  await client.send("Page.reload", { ignoreCache: true }, sessionId);
  await loaded;
  await waitForTestId(client, sessionId, "textarea-resume");
  if (!expectedDraft) return;

  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const values = await readTextareas(client, sessionId);
    if (
      values?.resume === expectedDraft.resumeText &&
      values?.jobDescription === expectedDraft.jobDescriptionText
    ) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(
    `Timed out waiting for restored textareas ${JSON.stringify(expectedDraft)}.`,
  );
}

async function reloadBrowserPage(client, sessionId) {
  const loaded = waitForEvent(client, "Page.loadEventFired", sessionId);
  await client.send("Page.reload", { ignoreCache: true }, sessionId);
  await loaded;
}

async function setTextarea(client, sessionId, testId, value) {
  const encodedId = JSON.stringify(testId);
  const encodedValue = JSON.stringify(value);
  await evaluate(
    client,
    sessionId,
    `(() => {
      const element = document.querySelector('[data-testid=' + ${encodedId} + ']');
      if (!element) throw new Error("Textarea was not found: " + ${encodedId});
      const setter = Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      ).set;
      setter.call(element, ${encodedValue});
      element.dispatchEvent(new Event("input", { bubbles: true }));
      element.dispatchEvent(new Event("change", { bubbles: true }));
      return element.value;
    })()`,
  );
}

async function setControlValue(client, sessionId, testId, value) {
  const encodedId = JSON.stringify(testId);
  const encodedValue = JSON.stringify(value);
  await evaluate(
    client,
    sessionId,
    `(() => {
      const element = document.querySelector('[data-testid=' + ${encodedId} + ']');
      if (!element) throw new Error("Control was not found: " + ${encodedId});
      const prototype = element instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(prototype, "value").set;
      setter.call(element, ${encodedValue});
      element.dispatchEvent(new Event("input", { bubbles: true }));
      element.dispatchEvent(new Event("change", { bubbles: true }));
      return element.value;
    })()`,
  );
}

async function clickTestId(client, sessionId, testId) {
  const encodedId = JSON.stringify(testId);
  await evaluate(
    client,
    sessionId,
    `(() => {
      const element = document.querySelector('[data-testid=' + ${encodedId} + ']');
      if (!element) throw new Error("Element was not found: " + ${encodedId});
      element.click();
      return true;
    })()`,
  );
}

async function navigateBrowserHistory(client, sessionId, direction) {
  assert.ok(
    direction === "back" || direction === "forward",
    `Unsupported browser history direction: ${direction}`,
  );
  await evaluate(
    client,
    sessionId,
    `new Promise((resolve, reject) => {
      const deadline = setTimeout(() => {
        window.removeEventListener("popstate", onPopState);
        reject(new Error("Timed out waiting for browser history navigation."));
      }, 5_000);
      const onPopState = () => {
        clearTimeout(deadline);
        resolve(true);
      };
      window.addEventListener("popstate", onPopState, { once: true });
      window.history.${direction}();
    })`,
  );
}

async function waitForTestId(client, sessionId, testId, timeout = 5_000) {
  const encodedId = JSON.stringify(testId);
  await evaluate(
    client,
    sessionId,
    `new Promise((resolve, reject) => {
      const deadline = Date.now() + ${timeout};
      const check = () => {
        if (document.querySelector('[data-testid=' + ${encodedId} + ']')) {
          resolve(true);
          return;
        }
        if (Date.now() >= deadline) {
          reject(new Error("Timed out waiting for element: " + ${encodedId}));
          return;
        }
        setTimeout(check, 20);
      };
      check();
    })`,
  );
}

async function waitForSelectedLibraryTab(
  client,
  sessionId,
  tabId,
  timeout = 5_000,
) {
  const encodedTabId = JSON.stringify(`library-tab-${tabId}`);
  await evaluate(
    client,
    sessionId,
    `new Promise((resolve, reject) => {
      const deadline = Date.now() + ${timeout};
      const check = () => {
        const selectedTab = document.querySelector('[role="tab"][aria-selected="true"]');
        if (selectedTab?.id === ${encodedTabId}) {
          resolve(true);
          return;
        }
        if (Date.now() >= deadline) {
          reject(new Error("Timed out waiting for the synchronized library section."));
          return;
        }
        setTimeout(check, 20);
      };
      check();
    })`,
  );
}

async function waitForMissingTestId(
  client,
  sessionId,
  testId,
  timeout = 5_000,
) {
  const encodedId = JSON.stringify(testId);
  await evaluate(
    client,
    sessionId,
    `new Promise((resolve, reject) => {
      const deadline = Date.now() + ${timeout};
      const check = () => {
        if (!document.querySelector('[data-testid=' + ${encodedId} + ']')) {
          resolve(true);
          return;
        }
        if (Date.now() >= deadline) {
          reject(new Error("Timed out waiting for element to disappear: " + ${encodedId}));
          return;
        }
        setTimeout(check, 20);
      };
      check();
    })`,
  );
}

async function waitForEnabledTestId(
  client,
  sessionId,
  testId,
  timeout = 5_000,
) {
  const encodedId = JSON.stringify(testId);
  await evaluate(
    client,
    sessionId,
    `new Promise((resolve, reject) => {
      const deadline = Date.now() + ${timeout};
      const check = () => {
        const element = document.querySelector('[data-testid=' + ${encodedId} + ']');
        if (element instanceof HTMLButtonElement && !element.disabled) {
          resolve(true);
          return;
        }
        if (Date.now() >= deadline) {
          reject(new Error("Timed out waiting for enabled element: " + ${encodedId}));
          return;
        }
        setTimeout(check, 20);
      };
      check();
    })`,
  );
}

async function waitForTestIdText(
  client,
  sessionId,
  testId,
  expectedText,
  timeout = 5_000,
) {
  const encodedId = JSON.stringify(testId);
  const encodedText = JSON.stringify(expectedText);
  await evaluate(
    client,
    sessionId,
    `new Promise((resolve, reject) => {
      const deadline = Date.now() + ${timeout};
      const check = () => {
        const element = document.querySelector('[data-testid=' + ${encodedId} + ']');
        if (element && element.textContent.includes(${encodedText})) {
          resolve(true);
          return;
        }
        if (Date.now() >= deadline) {
          reject(new Error("Timed out waiting for element text: " + ${encodedId}));
          return;
        }
        setTimeout(check, 20);
      };
      check();
    })`,
  );
}

async function waitForPageText(
  client,
  sessionId,
  expectedText,
  timeout = 5_000,
) {
  const encodedText = JSON.stringify(expectedText);
  await evaluate(
    client,
    sessionId,
    `new Promise((resolve, reject) => {
      const deadline = Date.now() + ${timeout};
      const check = () => {
        if (document.body.textContent.includes(${encodedText})) {
          resolve(true);
          return;
        }
        if (Date.now() >= deadline) {
          reject(new Error("Timed out waiting for page text."));
          return;
        }
        setTimeout(check, 20);
      };
      check();
    })`,
  );
}

async function readTextareas(client, sessionId) {
  return evaluate(
    client,
    sessionId,
    `({
      resume: document.querySelector('[data-testid="textarea-resume"]')?.value,
      jobDescription: document.querySelector('[data-testid="textarea-job-description"]')?.value,
    })`,
  );
}

async function waitForTextareas(client, sessionId, expected, timeout = 5_000) {
  const deadline = Date.now() + timeout;
  let lastValues;
  while (Date.now() < deadline) {
    const values = await readTextareas(client, sessionId);
    lastValues = values;
    if (
      values?.resume === expected.resume &&
      values?.jobDescription === expected.jobDescription
    ) {
      return values;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(
    `Timed out waiting for textareas ${JSON.stringify(expected)}; last observed ${JSON.stringify(lastValues)}.`,
  );
}

async function readWorkspaceDraft(client, sessionId, basePath = "/") {
  return evaluate(
    client,
    sessionId,
    `import(${JSON.stringify(`${basePath}src/lib/indexed-db.ts`)}).then(async ({ createLocalStore }) => {
      const draft = await createLocalStore().getWorkspaceDraft();
      return draft
        ? { ...draft, revision: draft.revision }
        : null;
    })`,
  );
}

async function saveWorkspaceDraftFromTab(client, sessionId, input) {
  const encodedInput = JSON.stringify(input);
  return evaluate(
    client,
    sessionId,
    `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) => {
      const store = createLocalStore();
      const current = await store.getWorkspaceDraft();
      return store.saveWorkspaceDraft(${encodedInput}, {
        expectedUpdatedAt: current?.updatedAt,
        expectedRevision: current?.revision,
      });
    })`,
  );
}

async function waitForWorkspaceDraft(
  client,
  sessionId,
  expected,
  timeout = 5_000,
  basePath = "/",
) {
  const deadline = Date.now() + timeout;
  let lastDraft;
  while (Date.now() < deadline) {
    const draft = await readWorkspaceDraft(client, sessionId, basePath);
    lastDraft = draft;
    if (
      draft?.resumeText === expected.resumeText &&
      draft?.jobDescriptionText === expected.jobDescriptionText
    ) {
      return draft;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(
    `Timed out waiting for workspace draft ${JSON.stringify(expected)}; last observed ${JSON.stringify(lastDraft)}.`,
  );
}

async function readGeneratedValue(client, sessionId, type) {
  return evaluate(
    client,
    sessionId,
    `document.querySelector('[data-testid="textarea-generated-${type}"]')?.value`,
  );
}

function providerBodyContainsText(body, expectedText) {
  let parsed;
  try {
    parsed = JSON.parse(body);
  } catch {
    return false;
  }

  const containsText = (value) => {
    if (typeof value === "string") return value.includes(expectedText);
    if (Array.isArray(value)) return value.some(containsText);
    if (value && typeof value === "object") {
      return Object.values(value).some(containsText);
    }
    return false;
  };

  return containsText(parsed);
}

async function waitForGeneratedValue(client, sessionId, type, expected, timeout = 5_000) {
  const deadline = Date.now() + timeout;
  let lastValue;
  while (Date.now() < deadline) {
    lastValue = await readGeneratedValue(client, sessionId, type);
    if (lastValue === expected) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(
    `Timed out waiting for generated ${type} value ${JSON.stringify(expected)}; last observed ${JSON.stringify(lastValue)}.`,
  );
}

async function seedSourceRecords(client, sessionId, basePath = "/") {
  const modulePath = JSON.stringify(`${basePath}src/lib/indexed-db.ts`);
  return evaluate(
    client,
    sessionId,
    `import(${modulePath}).then(async ({ createLocalStore }) => {
      const store = createLocalStore();
      const profile = await store.createProfile({
        name: "Alex Candidate",
        skills: ["TypeScript", "React"],
        workHistory: [{
          company: "Example Labs",
          title: "Frontend Engineer",
          startDate: "2021",
          current: true,
          bullets: ["Built reliable web products"],
        }],
        achievements: ["Improved product reliability"],
        education: [],
      });
      const resume = await store.createResume({
        profileId: profile.id,
        rawText: "Alex Candidate\\nFrontend Engineer\\nTypeScript and React",
        source: "paste",
      });
      await store.saveWorkspaceDraft({
        profileId: profile.id,
        resumeId: resume.id,
        resumeText: resume.rawText,
      });
      return { profileId: profile.id, resumeId: resume.id };
    })`,
  );
}

async function seedRichSourceRecords(client, sessionId, basePath = "/") {
  const indexedDbModulePath = JSON.stringify(
    `${basePath}src/lib/indexed-db.ts`,
  );
  const richDocumentModulePath = JSON.stringify(
    `${basePath}src/lib/rich-document.ts`,
  );
  return evaluate(
    client,
    sessionId,
    `Promise.all([
      import(${indexedDbModulePath}),
      import(${richDocumentModulePath}),
    ]).then(async ([{ createLocalStore }, {
      richDocumentToPlainText,
      serializeRichDocument,
    }]) => {
      const store = createLocalStore();
      const resumeRichText = serializeRichDocument(${JSON.stringify(
        RICH_RESUME_HTML,
      )});
      const jobDescriptionRichText = serializeRichDocument(${JSON.stringify(
        RICH_JOB_DESCRIPTION_HTML,
      )});
      const resumeText = richDocumentToPlainText(resumeRichText);
      const jobDescriptionText = richDocumentToPlainText(jobDescriptionRichText);
      const profile = await store.createProfile({
        name: "Alex Candidate",
        skills: ["TypeScript", "React"],
        workHistory: [{
          company: "Example Labs",
          title: "Frontend Engineer",
          startDate: "2021",
          current: true,
          bullets: ["Built reliable web products"],
        }],
        achievements: ["Improved product reliability"],
        education: [],
      });
      const resume = await store.createResume({
        profileId: profile.id,
        rawText: resumeText,
        richText: resumeRichText,
        source: "paste",
      });
      const job = await store.createJobDescription({
        jdText: jobDescriptionText,
        richText: jobDescriptionRichText,
        parsedResult: {
          requiredKeywords: ["TypeScript", "React"],
          preferredKeywords: ["GraphQL"],
          industry: "Technology",
          seniorityLevel: "Senior",
        },
      });
      await store.createGeneration({
        profileId: profile.id,
        jdId: job.id,
        type: "resume",
        content: ${JSON.stringify(`Tailored resume ${PRIVATE_GENERATED_CONTENT}`)},
      });
      await store.saveWorkspaceDraft({
        profileId: profile.id,
        resumeId: resume.id,
        jdId: job.id,
        resumeText,
        jobDescriptionText,
        resumeRichText,
        jobDescriptionRichText,
      });
      return {
        profileId: profile.id,
        resumeId: resume.id,
        jdId: job.id,
        resumeText,
        jobDescriptionText,
      };
    })`,
  );
}

async function seedMalformedGenerationWorkspace(
  client,
  sessionId,
  basePath = "/",
) {
  const modulePath = JSON.stringify(`${basePath}src/lib/indexed-db.ts`);
  return evaluate(
    client,
    sessionId,
    `import(${modulePath}).then(async ({ createLocalStore }) => {
      const store = createLocalStore();
      const profile = await store.createProfile({
        name: "Alex Candidate",
        skills: ["TypeScript", "React"],
        workHistory: [{
          company: "Example Labs",
          title: "Frontend Engineer",
          startDate: "2021",
          current: true,
          bullets: ["Built reliable web products"],
        }],
        achievements: ["Improved product reliability"],
        education: [],
      });
      const resume = await store.createResume({
        profileId: profile.id,
        rawText: "Alex Candidate\\nFrontend Engineer\\nTypeScript and React",
        source: "paste",
      });
      const job = await store.createJobDescription({
        jdText: "Senior frontend engineer for a reliable web platform",
        parsedResult: {
          requiredKeywords: ["TypeScript", "React"],
          preferredKeywords: ["GraphQL"],
          industry: "Technology",
          seniorityLevel: "Senior",
        },
      });
      const generatedResume = await store.createGeneration({
        profileId: profile.id,
        jdId: job.id,
        type: "resume",
        content: "Existing saved resume draft",
        atsReport: {
          matchScore: 61,
          missingCritical: ["Existing resume critical"],
          missingPreferred: ["Existing resume preferred"],
          inferredIndustryGaps: ["Existing resume industry"],
        },
      });
      const generatedCoverLetter = await store.createGeneration({
        profileId: profile.id,
        jdId: job.id,
        type: "coverLetter",
        content: "Existing saved cover-letter draft",
        atsReport: {
          matchScore: 83,
          missingCritical: ["Existing cover-letter critical"],
          missingPreferred: ["Existing cover-letter preferred"],
          inferredIndustryGaps: ["Existing cover-letter industry"],
        },
      });
      await store.saveWorkspaceDraft({
        profileId: profile.id,
        resumeId: resume.id,
        jdId: job.id,
        resumeText: resume.rawText,
        jobDescriptionText: job.jdText,
      });
      return {
        profileId: profile.id,
        resumeId: resume.id,
        jobId: job.id,
        generationIds: {
          resume: generatedResume.id,
          coverLetter: generatedCoverLetter.id,
        },
      };
    })`,
  );
}

async function seedLibrarySearchScenario(client, sessionId, basePath = "/") {
  const modulePath = JSON.stringify(`${basePath}src/lib/indexed-db.ts`);
  return evaluate(
    client,
    sessionId,
    `import(${modulePath}).then(async ({ createLocalStore }) => {
      const store = createLocalStore();
      const profile = await store.createProfile({
        name: "Search Persona",
        skills: ["React", "Accessibility"],
        workHistory: [],
        achievements: [],
        education: [],
      });
      const labeledResume = await store.createResume({
        profileId: profile.id,
        label: "Café Platform master resume",
        rawText: "Labeled resume body: accessibility and design systems",
        source: "paste",
      });
      const unlabeledResume = await store.createResume({
        profileId: profile.id,
        label: "   ",
        rawText: "Unlabeled resume body for fallback",
        source: "upload",
      });
      const labeledJob = await store.createJobDescription({
        label: "Café Platform role",
        jdText: "Labeled job body: distributed systems and observability",
        parsedResult: {
          requiredKeywords: ["React"],
          preferredKeywords: ["Accessibility"],
          industry: "Technology",
          seniorityLevel: "Senior",
        },
      });
      const unlabeledJob = await store.createJobDescription({
        label: " ",
        jdText: "Unlabeled job body for fallback",
        parsedResult: {
          requiredKeywords: ["TypeScript"],
          preferredKeywords: [],
          industry: "Technology",
          seniorityLevel: "Mid",
        },
      });

      // These records intentionally use the pre-label shape that older
      // browsers may already have in IndexedDB.
      const database = await new Promise((resolve, reject) => {
        const request = indexedDB.open("draftline-local", 1);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      await new Promise((resolve, reject) => {
        const transaction = database.transaction(
          ["resumes", "jdHistory"],
          "readwrite",
        );
        transaction.objectStore("resumes").put({
          id: "legacy-search-resume",
          rawText: "Legacy resume body from earlier saved version",
          source: "paste",
          createdAt: "2020-01-02T00:00:00.000Z",
        });
        transaction.objectStore("jdHistory").put({
          id: "legacy-search-job",
          jdText: "Legacy job body from earlier saved version",
          parsedResult: {
            requiredKeywords: ["JavaScript"],
            preferredKeywords: [],
            industry: "Technology",
            seniorityLevel: "Junior",
          },
          createdAt: "2020-01-02T00:00:00.000Z",
        });
        transaction.oncomplete = resolve;
        transaction.onerror = () => reject(transaction.error);
        transaction.onabort = () => reject(transaction.error);
      });
      database.close();
      return {
        profileId: profile.id,
        labeledResumeId: labeledResume.id,
        unlabeledResumeId: unlabeledResume.id,
        legacyResumeId: "legacy-search-resume",
        labeledJobId: labeledJob.id,
        unlabeledJobId: unlabeledJob.id,
        legacyJobId: "legacy-search-job",
      };
    })`,
  );
}

async function seedLargeLibrarySearchScenario(client, sessionId, basePath = "/") {
  const modulePath = JSON.stringify(`${basePath}src/lib/indexed-db.ts`);
  return evaluate(
    client,
    sessionId,
    `import(${modulePath}).then(async ({ createLocalStore }) => {
      const store = createLocalStore();
      const profile = await store.createProfile({
        name: "Archive Persona",
        skills: ["TypeScript", "React"],
        workHistory: [],
        achievements: [],
        education: [],
      });
      const archiveResumes = [];
      const archiveJobs = [];
      for (let index = 0; index < 100; index += 1) {
        archiveResumes.push(await store.createResume({
          profileId: profile.id,
          label: index === 0 ? "Archive target resume" : \`Archive resume \${index}\`,
          rawText: index === 0
            ? "Unique archive target resume body"
            : \`Archive resume body \${index}: frontend platform experience\`,
          source: "paste",
        }));
        archiveJobs.push(await store.createJobDescription({
          label: index === 0 ? "Archive target job" : \`Archive job \${index}\`,
          jdText: index === 0
            ? "Unique archive target job description"
            : \`Archive job description \${index}: platform engineering role\`,
          parsedResult: {
            requiredKeywords: ["TypeScript"],
            preferredKeywords: ["React"],
            industry: "Technology",
            seniorityLevel: "Senior",
          },
        }));
      }
      const archiveResumeIds = new Set(archiveResumes.map(({ id }) => id));
      const archiveJobIds = new Set(archiveJobs.map(({ id }) => id));
      const sortedArchiveResumes = (await store.listResumes()).filter(({ id }) =>
        archiveResumeIds.has(id),
      );
      const sortedArchiveJobs = (await store.listJobDescriptions()).filter(({ id }) =>
        archiveJobIds.has(id),
      );
      return {
        resumeCount: archiveResumes.length,
        jobCount: archiveJobs.length,
        resumeTargetId: archiveResumes[0].id,
        firstResumeId: sortedArchiveResumes[0].id,
        resumeSecondPageIds: sortedArchiveResumes.slice(50).map(({ id }) => id),
        jobTargetId: archiveJobs[0].id,
        firstJobId: sortedArchiveJobs[0].id,
        jobSecondPageIds: sortedArchiveJobs.slice(50).map(({ id }) => id),
      };
    })`,
  );
}

async function seedWorkspaceResumeSyncScenario(client, sessionId) {
  return evaluate(
    client,
    sessionId,
    `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) => {
      const store = createLocalStore();
      const profile = await store.createProfile({
        name: "Alex Candidate",
        skills: ["TypeScript", "React"],
        workHistory: [{
          company: "Example Labs",
          title: "Frontend Engineer",
          startDate: "2021",
          current: true,
          bullets: ["Built reliable web products"],
        }],
        achievements: ["Improved product reliability"],
        education: [],
      });
      const resume = await store.createResume({
        profileId: profile.id,
        rawText: "Original saved resume",
        source: "paste",
      });
      const job = await store.createJobDescription({
        jdText: "Workspace job description that must stay unchanged",
        parsedResult: {
          requiredKeywords: ["TypeScript"],
          preferredKeywords: ["React"],
          industry: "Technology",
          seniorityLevel: "Senior",
        },
      });
      await store.saveWorkspaceDraft({
        profileId: profile.id,
        resumeId: resume.id,
        jdId: job.id,
        resumeText: "Workspace resume text that must stay unchanged",
        jobDescriptionText: job.jdText,
      });
      return {
        profileId: profile.id,
        resumeId: resume.id,
        jobId: job.id,
      };
    })`,
  );
}

async function seedAtsDeletionScenario(client, sessionId, sourceRecords) {
  const encodedProfileId = JSON.stringify(sourceRecords.profileId);
  const encodedResumeId = JSON.stringify(sourceRecords.resumeId);
  return evaluate(
    client,
    sessionId,
    `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) => {
      const store = createLocalStore();
      const job = await store.createJobDescription({
        jdText: "Senior frontend engineer for a reliable web platform",
        parsedResult: {
          requiredKeywords: ["TypeScript", "React"],
          preferredKeywords: ["GraphQL"],
          industry: "Technology",
          seniorityLevel: "Senior",
        },
      });
      const resume = await store.createGeneration({
        profileId: ${encodedProfileId},
        jdId: job.id,
        type: "resume",
        content: "Saved tailored resume pending ATS deletion",
      });
      const coverLetter = await store.createGeneration({
        profileId: ${encodedProfileId},
        jdId: job.id,
        type: "coverLetter",
        content: "Saved cover letter must keep its own ATS metadata",
      });
      await store.saveWorkspaceDraft({
        profileId: ${encodedProfileId},
        resumeId: ${encodedResumeId},
        jdId: job.id,
        resumeText: resume.content,
        jobDescriptionText: job.jdText,
      });
      return {
        jobId: job.id,
        resumeGenerationId: resume.id,
        coverLetterGenerationId: coverLetter.id,
      };
    })`,
  );
}

async function seedGenerationFailureWorkspace(
  client,
  sessionId,
  basePath = "/",
) {
  const privateResume = `Alex Candidate\nFrontend Engineer\n${PRIVATE_BROWSER_INPUT}`;
  const privateGeneratedContent = `Tailored resume ${PRIVATE_GENERATED_CONTENT}`;
  const encodedPrivateResume = JSON.stringify(privateResume);
  const encodedPrivateGeneratedContent = JSON.stringify(
    privateGeneratedContent,
  );
  const modulePath = JSON.stringify(`${basePath}src/lib/indexed-db.ts`);
  return evaluate(
    client,
    sessionId,
    `import(${modulePath}).then(async ({ createLocalStore }) => {
      const store = createLocalStore();
      const profile = await store.createProfile({
        name: "Alex Candidate",
        skills: ["TypeScript", "React"],
        workHistory: [{
          company: "Example Labs",
          title: "Frontend Engineer",
          startDate: "2021",
          current: true,
          bullets: ["Built reliable web products"],
        }],
        achievements: ["Improved product reliability"],
        education: [],
      });
      const resume = await store.createResume({
        profileId: profile.id,
        rawText: ${encodedPrivateResume},
        source: "paste",
      });
      const job = await store.createJobDescription({
        jdText: "Senior platform engineer ${PRIVATE_BROWSER_INPUT}",
        parsedResult: {
          requiredKeywords: ["TypeScript", "React"],
          preferredKeywords: ["GraphQL"],
          industry: "Technology",
          seniorityLevel: "Senior",
        },
      });
      await store.createGeneration({
        profileId: profile.id,
        jdId: job.id,
        type: "resume",
        content: ${encodedPrivateGeneratedContent},
      });
      await store.saveWorkspaceDraft({
        profileId: profile.id,
        resumeId: resume.id,
        jdId: job.id,
        resumeText: ${encodedPrivateResume},
        jobDescriptionText: "Senior platform engineer ${PRIVATE_BROWSER_INPUT}",
      });
      return {
        profileId: profile.id,
        resumeId: resume.id,
        jobId: job.id,
      };
    })`,
  );
}

async function seedProfileOnly(client, sessionId) {
  return evaluate(
    client,
    sessionId,
    `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) => {
      const profile = await createLocalStore().createProfile({
        name: "Alex Candidate",
        skills: ["TypeScript", "React"],
        workHistory: [{
          company: "Example Labs",
          title: "Frontend Engineer",
          startDate: "2021",
          current: true,
          bullets: ["Built reliable web products"],
        }],
        achievements: ["Improved product reliability"],
        education: [],
      });
      return { profileId: profile.id };
    })`,
  );
}

async function readProfile(client, sessionId, profileId) {
  const encodedProfileId = JSON.stringify(profileId);
  return evaluate(
    client,
    sessionId,
    `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) => {
      const profile = await createLocalStore().getProfile(${encodedProfileId});
      return profile ? { ...profile } : null;
    })`,
  );
}

async function seedGeneratedResume(client, sessionId, profileId) {
  const encodedProfileId = JSON.stringify(profileId);
  return evaluate(
    client,
    sessionId,
    `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) => {
      const store = createLocalStore();
      const job = await store.createJobDescription({
        jdText: "Senior frontend engineer for a reliable web platform",
        parsedResult: {
          requiredKeywords: ["TypeScript", "React"],
          preferredKeywords: ["GraphQL"],
          industry: "Technology",
          seniorityLevel: "Senior",
        },
      });
      const generation = await store.createGeneration({
        profileId: ${encodedProfileId},
        jdId: job.id,
        type: "resume",
        content: "Generated resume copied from the saved library",
      });
      return { jobId: job.id, generationId: generation.id };
    })`,
  );
}

async function seedPersonaFreeGenerationLibrary(client, sessionId, basePath = "/") {
  const modulePath = JSON.stringify(`${basePath}src/lib/indexed-db.ts`);
  return evaluate(
    client,
    sessionId,
    `import(${modulePath}).then(async ({ createLocalStore }) => {
      const store = createLocalStore();
      const job = await store.createJobDescription({
        label: "Persona-free platform role",
        jdText: "Senior frontend engineer for a reliable web platform",
        parsedResult: {
          requiredKeywords: ["TypeScript", "React"],
          preferredKeywords: ["GraphQL"],
          industry: "Technology",
          seniorityLevel: "Senior",
        },
      });
      const resume = await store.createGeneration({
        jdId: job.id,
        type: "resume",
        content: "Persona-free tailored resume",
      });
      const coverLetter = await store.createGeneration({
        jdId: job.id,
        type: "coverLetter",
        content: "Persona-free cover letter",
      });
      await store.saveWorkspaceDraft({
        profileId: null,
        resumeId: null,
        jdId: job.id,
        resumeText: "Alex Candidate\\nFrontend Engineer\\nTypeScript and React",
        jobDescriptionText: job.jdText,
      });
      return {
        jobId: job.id,
        resumeGenerationId: resume.id,
        coverLetterGenerationId: coverLetter.id,
        sourceResume: "Alex Candidate\\nFrontend Engineer\\nTypeScript and React",
        jobText: job.jdText,
      };
    })`,
  );
}

async function seedSavedAtsGenerationSwitchScenario(
  client,
  sessionId,
  sourceRecords,
  basePath = "/",
) {
  const modulePath = JSON.stringify(`${basePath}src/lib/indexed-db.ts`);
  const encodedProfileId = JSON.stringify(sourceRecords.profileId);
  const encodedResumeId = JSON.stringify(sourceRecords.resumeId);
  return evaluate(
    client,
    sessionId,
    `import(${modulePath}).then(async ({ createLocalStore }) => {
      const store = createLocalStore();
      const job = await store.createJobDescription({
        jdText: "Senior frontend engineer for a reliable web platform",
        parsedResult: {
          requiredKeywords: ["TypeScript", "React"],
          preferredKeywords: ["GraphQL"],
          industry: "Technology",
          seniorityLevel: "Senior",
        },
      });
      const first = await store.createGeneration({
        profileId: ${encodedProfileId},
        jdId: job.id,
        type: "resume",
        content: "Saved tailored resume draft A",
        atsReport: {
          matchScore: 61,
          missingCritical: ["Safe critical A"],
          missingPreferred: ["Safe preferred A"],
          inferredIndustryGaps: ["Safe industry A"],
        },
      });
      const second = await store.createGeneration({
        profileId: ${encodedProfileId},
        jdId: job.id,
        type: "resume",
        content: "Saved tailored resume draft B",
        atsReport: {
          matchScore: 94,
          missingCritical: ["Safe critical B"],
          missingPreferred: ["Safe preferred B"],
          inferredIndustryGaps: ["Safe industry B"],
        },
      });
      await store.saveWorkspaceDraft({
        profileId: ${encodedProfileId},
        resumeId: ${encodedResumeId},
        jdId: job.id,
        resumeText: "Alex Candidate\\nFrontend Engineer\\nTypeScript and React",
        jobDescriptionText: job.jdText,
      });
      return { jobId: job.id, firstGenerationId: first.id, secondGenerationId: second.id };
    })`,
  );
}

async function seedSavedAtsGenerationRevisionScenario(
  client,
  sessionId,
  sourceRecords,
  basePath = "/",
) {
  const modulePath = JSON.stringify(`${basePath}src/lib/indexed-db.ts`);
  const encodedProfileId = JSON.stringify(sourceRecords.profileId);
  const encodedResumeId = JSON.stringify(sourceRecords.resumeId);
  return evaluate(
    client,
    sessionId,
    `import(${modulePath}).then(async ({ createLocalStore }) => {
      const store = createLocalStore();
      const job = await store.createJobDescription({
        jdText: "Senior frontend engineer for a reliable web platform",
        parsedResult: {
          requiredKeywords: ["TypeScript", "React"],
          preferredKeywords: ["GraphQL"],
          industry: "Technology",
          seniorityLevel: "Senior",
        },
      });
      const generation = await store.createGeneration({
        profileId: ${encodedProfileId},
        jdId: job.id,
        type: "resume",
        content: "Saved tailored resume draft",
        atsReport: {
          matchScore: 61,
          missingCritical: ["Safe critical A"],
          missingPreferred: ["Safe preferred A"],
          inferredIndustryGaps: ["Safe industry A"],
        },
      });
      await store.saveWorkspaceDraft({
        profileId: ${encodedProfileId},
        resumeId: ${encodedResumeId},
        jdId: job.id,
        resumeText: "Alex Candidate\\nFrontend Engineer\\nTypeScript and React",
        jobDescriptionText: job.jdText,
      });
      return { jobId: job.id, generationId: generation.id };
    })`,
  );
}

async function seedJobDescriptionScenario(client, sessionId, profileId) {
  const encodedProfileId = JSON.stringify(profileId);
  return evaluate(
    client,
    sessionId,
    `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) => {
      const store = createLocalStore();
      const targetJob = await store.createJobDescription({
        jdText: "Senior frontend engineer for a reliable web platform",
        parsedResult: {
          requiredKeywords: ["TypeScript", "React"],
          preferredKeywords: ["GraphQL"],
          industry: "Technology",
          seniorityLevel: "Senior",
        },
      });
      const unrelatedJob = await store.createJobDescription({
        jdText: "Product designer improving a collaborative workspace",
        parsedResult: {
          requiredKeywords: ["Figma"],
          preferredKeywords: ["Research"],
          industry: "Design",
          seniorityLevel: "Mid",
        },
      });
      const targetGeneration = await store.createGeneration({
        profileId: ${encodedProfileId},
        jdId: targetJob.id,
        type: "resume",
        content: "Generated resume tied to the saved frontend job",
      });
      const unrelatedGeneration = await store.createGeneration({
        profileId: ${encodedProfileId},
        jdId: unrelatedJob.id,
        type: "coverLetter",
        content: "Unrelated generated cover letter must remain available",
      });
      return {
        targetJobId: targetJob.id,
        targetGenerationId: targetGeneration.id,
        unrelatedJobId: unrelatedJob.id,
        unrelatedGenerationId: unrelatedGeneration.id,
      };
    })`,
  );
}

async function seedJobSwitchScenario(
  client,
  sessionId,
  profileId,
  basePath = "/",
) {
  const modulePath = JSON.stringify(`${basePath}src/lib/indexed-db.ts`);
  const encodedProfileId = JSON.stringify(profileId);
  return evaluate(
    client,
    sessionId,
    `import(${modulePath}).then(async ({ createLocalStore }) => {
      const store = createLocalStore();
      const firstJob = await store.createJobDescription({
        jdText: "Senior frontend engineer for a reliable web platform",
        parsedResult: {
          requiredKeywords: ["TypeScript", "React"],
          preferredKeywords: ["GraphQL"],
          industry: "Technology",
          seniorityLevel: "Senior",
        },
      });
      const secondJob = await store.createJobDescription({
        jdText: "Staff financial systems architect for a global bank",
        parsedResult: {
          requiredKeywords: ["Go", "PostgreSQL"],
          preferredKeywords: ["Kafka"],
          industry: "Finance",
          seniorityLevel: "Staff",
        },
      });
      const firstGeneration = await store.createGeneration({
        profileId: ${encodedProfileId},
        jdId: firstJob.id,
        type: "resume",
        content: "Tailored resume for the frontend platform role",
      });
      const firstCoverLetter = await store.createGeneration({
        profileId: ${encodedProfileId},
        jdId: firstJob.id,
        type: "coverLetter",
        content: "Tailored cover letter for the frontend platform role",
      });
      const secondGeneration = await store.createGeneration({
        profileId: ${encodedProfileId},
        jdId: secondJob.id,
        type: "resume",
        content: "Tailored resume for the financial systems role",
      });
      const secondCoverLetter = await store.createGeneration({
        profileId: ${encodedProfileId},
        jdId: secondJob.id,
        type: "coverLetter",
        content: "Tailored cover letter for the financial systems role",
      });
      return {
        firstJobId: firstJob.id,
        firstGenerationId: firstGeneration.id,
        firstCoverLetterId: firstCoverLetter.id,
        secondJobId: secondJob.id,
        secondGenerationId: secondGeneration.id,
        secondCoverLetterId: secondCoverLetter.id,
      };
    })`,
  );
}

async function installProviderMock(client, sessionId) {
  await evaluate(
    client,
    sessionId,
    `(() => {
      const realFetch = window.fetch.bind(window);
      window.__providerMock = {
        parseMode: "success",
        generateMode: "success",
        atsMode: "success",
        atsMissingCritical: ["Kubernetes"],
        requests: [],
        releaseGenerate: null,
        releaseParse: null,
        releaseAts: null,
        parseAborted: 0,
        generateCount: 0,
        generateContents: null,
      };
      const response = (body, status = 200) => new Response(
        JSON.stringify(body),
        { status, headers: { "content-type": "application/json" } },
      );
      window.fetch = async (input, init) => {
        const url = typeof input === "string" ? input : input.url;
        if (!url.endsWith("/api/parse-jd") &&
            !url.endsWith("/api/generate") &&
            !url.endsWith("/api/ats-check")) {
          return realFetch(input, init);
        }
        const body = typeof init?.body === "string" ? JSON.parse(init.body) : {};
        const operation = url.endsWith("/api/parse-jd")
          ? "parse"
          : url.endsWith("/api/generate")
            ? "generate"
            : "ats";
        window.__providerMock.requests.push({ operation, body });
        const mode = window.__providerMock[operation + "Mode"];
        if (mode === "failure") {
          return response({
            error: {
              code: "provider_error",
              message: operation === "ats"
                ? "Mock ATS provider unavailable"
                : "Mock generation provider unavailable",
              provider: "openai",
              retryable: true,
              response: "${RAW_UPSTREAM_PAYLOAD}",
              prompt: "secret prompt should never surface",
            },
          }, 502);
        }
        if (mode === "ambiguous") {
          return response({
            error: {
              code: "provider_error",
              message: "The provider returned an invalid response.",
              requestId: "ambiguous-generation-request",
              providerPayload: "private ambiguous provider payload",
              prompt: "private ambiguous provider prompt",
              credential: "private ambiguous provider credential",
            },
            resumeText: "private ambiguous resume source",
          }, 502);
        }
        if (operation === "parse") {
          if (mode === "loading") {
            init?.signal?.addEventListener("abort", () => {
              window.__providerMock.parseAborted += 1;
            }, { once: true });
            return new Promise((resolve) => {
              window.__providerMock.releaseParse = () => resolve(response({
                requiredKeywords: ["StaleKeyword"],
                preferredKeywords: ["StalePreference"],
                industry: "Stale Industry",
                seniorityLevel: "Stale",
              }));
            });
          }
          return response({
            requiredKeywords: ["TypeScript", "React", "Kubernetes"],
            preferredKeywords: ["GraphQL"],
            industry: "Technology",
            seniorityLevel: "Senior",
          });
        }
        if (operation === "generate") {
          const configuredContent =
            Array.isArray(window.__providerMock.generateContents) &&
            typeof window.__providerMock.generateContents[
              window.__providerMock.generateCount
            ] === "string"
              ? window.__providerMock.generateContents[
                  window.__providerMock.generateCount
                ]
              : body.type === "resume"
                ? "Generated resume for Alex"
                : "Generated cover letter for Alex";
          window.__providerMock.generateCount += 1;
          const generatedResponse = response({
            type: body.type,
            content: configuredContent,
          });
          if (mode === "loading") {
            return new Promise((resolve) => {
              window.__providerMock.releaseGenerate = () =>
                resolve(generatedResponse);
            });
          }
          return generatedResponse;
        }
        if (operation === "ats" && mode === "loading") {
          return new Promise((resolve) => {
            window.__providerMock.releaseAts = () => resolve(response({
              matchScore: 87,
              missingCritical: window.__providerMock.atsMissingCritical,
              missingPreferred: ["GraphQL"],
              inferredIndustryGaps: ["Fintech"],
            }));
          });
        }
        return response({
          matchScore: 87,
          missingCritical: window.__providerMock.atsMissingCritical,
          missingPreferred: ["GraphQL"],
          inferredIndustryGaps: ["Fintech"],
        });
      };
      return true;
    })()`,
  );
}

async function setProviderMockModes(client, sessionId, modes) {
  const encoded = JSON.stringify(modes);
  await evaluate(
    client,
    sessionId,
    `(() => {
      if (!window.__providerMock) throw new Error("Provider mock is not installed.");
      Object.assign(window.__providerMock, ${encoded});
      return true;
    })()`,
  );
}

async function releaseDelayedGeneration(client, sessionId) {
  await evaluate(
    client,
    sessionId,
    `(() => {
      if (!window.__providerMock?.releaseGenerate) {
        throw new Error("No delayed generation is waiting for release.");
      }
      window.__providerMock.releaseGenerate();
      window.__providerMock.releaseGenerate = null;
      return true;
    })()`,
  );
}

async function releaseDelayedAts(client, sessionId) {
  await evaluate(
    client,
    sessionId,
    `(() => {
      if (!window.__providerMock?.releaseAts) {
        throw new Error("No delayed ATS request is waiting for release.");
      }
      window.__providerMock.releaseAts();
      window.__providerMock.releaseAts = null;
      return true;
    })()`,
  );
}

async function releaseDelayedParse(client, sessionId) {
  await evaluate(
    client,
    sessionId,
    `(() => {
      if (!window.__providerMock?.releaseParse) {
        throw new Error("No delayed parse is waiting for release.");
      }
      window.__providerMock.releaseParse();
      window.__providerMock.releaseParse = null;
      return true;
    })()`,
  );
}

async function readProviderRequests(client, sessionId) {
  return evaluate(client, sessionId, `window.__providerMock?.requests ?? []`);
}

async function readProviderMockState(client, sessionId) {
  return evaluate(
    client,
    sessionId,
    `({
      parseAborted: window.__providerMock?.parseAborted ?? 0,
      hasDelayedParse: Boolean(window.__providerMock?.releaseParse),
    })`,
  );
}

async function setSelectValue(client, sessionId, testId, value) {
  const encodedId = JSON.stringify(testId);
  const encodedValue = JSON.stringify(value);
  await evaluate(
    client,
    sessionId,
    `(() => {
      const element = document.querySelector('[data-testid=' + ${encodedId} + ']');
      if (!(element instanceof HTMLSelectElement)) {
        throw new Error("Select was not found: " + ${encodedId});
      }
      const setter = Object.getOwnPropertyDescriptor(
        HTMLSelectElement.prototype,
        "value",
      ).set;
      setter.call(element, ${encodedValue});
      element.dispatchEvent(new Event("change", { bubbles: true }));
      return element.value;
    })()`,
  );
}

async function captureProviderFixtureRequests(client, sessionId) {
  const requests = [];
  await client.send("Network.enable", {}, sessionId);
  const listeners =
    client.listeners.get("Network.requestWillBeSent") ?? new Set();
  client.listeners.set("Network.requestWillBeSent", listeners);
  listeners.add((message) => {
    if (message.sessionId !== sessionId) return;
    const request = message.params.request;
    if (!request.url.includes("/api/provider-fixture/")) return;
    requests.push({
      url: request.url,
      method: request.method,
      postData: request.postData,
    });
  });
  return requests;
}

function providerCredentialOperation(method, url) {
  const pathname = new URL(url).pathname.replace(/\/+$/, "");
  if (pathname === "/api/provider-credentials") {
    if (method === "GET") return "list";
    if (method === "POST") return "create";
    return undefined;
  }
  if (pathname.endsWith("/reveal") && method === "POST") return "reveal";
  if (
    pathname.startsWith("/api/provider-credentials/") &&
    method === "PATCH"
  ) {
    return "update";
  }
  return undefined;
}

async function captureProviderCredentialResponses(client, sessionId) {
  const responses = [];
  const requests = new Map();
  const inFlight = new Set();
  await client.send("Network.enable", {}, sessionId);

  const requestListeners =
    client.listeners.get("Network.requestWillBeSent") ?? new Set();
  client.listeners.set("Network.requestWillBeSent", requestListeners);
  requestListeners.add((message) => {
    if (message.sessionId !== sessionId) return;
    const request = message.params.request;
    const operation = providerCredentialOperation(
      request.method,
      request.url,
    );
    if (!operation) return;
    requests.set(message.params.requestId, {
      method: request.method,
      operation,
      url: request.url,
    });
  });

  const responseListeners =
    client.listeners.get("Network.responseReceived") ?? new Set();
  client.listeners.set("Network.responseReceived", responseListeners);
  responseListeners.add((message) => {
    if (message.sessionId !== sessionId) return;
    const request = requests.get(message.params.requestId);
    if (!request) return;
    requests.set(message.params.requestId, {
      ...request,
      status: message.params.response.status,
    });
  });

  const loadingListeners =
    client.listeners.get("Network.loadingFinished") ?? new Set();
  client.listeners.set("Network.loadingFinished", loadingListeners);
  loadingListeners.add((message) => {
    if (message.sessionId !== sessionId) return;
    const request = requests.get(message.params.requestId);
    if (!request) return;
    requests.delete(message.params.requestId);
    const capture = (async () => {
      let body;
      try {
        body = (
          await client.send(
            "Network.getResponseBody",
            { requestId: message.params.requestId },
            sessionId,
          )
        ).body;
      } catch {
        body = undefined;
      }
      responses.push({
        body,
        operation: request.operation,
        status: request.status,
        url: request.url,
      });
    })();
    inFlight.add(capture);
    void capture.finally(() => inFlight.delete(capture));
  });

  return {
    responses,
    async flush() {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        await Promise.all([...inFlight]);
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    },
  };
}

const PROVIDER_CREDENTIAL_STORAGE_FIELDS = [
  "apiKey",
  "ciphertext",
  "iv",
  "tag",
  "ownerId",
  "encryptionVersion",
  "encryptionStatus",
];

function objectContainsKey(value, field) {
  if (Array.isArray(value)) {
    return value.some((item) => objectContainsKey(item, field));
  }
  if (typeof value !== "object" || value === null) return false;
  return Object.entries(value).some(
    ([key, child]) => key === field || objectContainsKey(child, field),
  );
}

async function assertPublishedProviderCredentialResponsesAreSafe(
  capture,
  providerKeys,
) {
  await capture.flush();
  const responses = capture.responses.filter(({ operation }) =>
    ["list", "create", "update", "reveal"].includes(operation),
  );
  const expectedStatuses = {
    list: 200,
    create: 201,
    update: 200,
    reveal: 200,
  };

  for (const [operation, status] of Object.entries(expectedStatuses)) {
    assert.equal(
      responses.some(
        (response) =>
          response.operation === operation && response.status === status,
      ),
      true,
      `published provider credential ${operation} response metadata was not captured`,
    );
  }

  let plaintextBoundaryObserved = false;
  for (const response of responses) {
    assert.equal(
      typeof response.body,
      "string",
      `published provider credential ${response.operation} response body was not readable`,
    );
    const body = response.body ?? "";
    const containsProviderKey = providerKeys.some((key) => body.includes(key));

    if (containsProviderKey) {
      plaintextBoundaryObserved = true;
      assert.equal(
        response.operation,
        "reveal",
        "published provider credential plaintext crossed a non-reveal boundary",
      );
    }

    let parsed;
    try {
      parsed = JSON.parse(body);
    } catch {
      parsed = undefined;
    }
    assert.notEqual(
      parsed,
      undefined,
      `published provider credential ${response.operation} response was not JSON`,
    );

    if (response.operation === "reveal") {
      assert.deepEqual(
        Object.keys(parsed).sort(),
        ["apiKey"],
        "published provider credential reveal returned fields beyond the plaintext boundary",
      );
      continue;
    }

    for (const field of PROVIDER_CREDENTIAL_STORAGE_FIELDS) {
      assert.equal(
        objectContainsKey(parsed, field),
        false,
        `published provider credential ${response.operation} response exposed ${field}`,
      );
    }
    for (const key of providerKeys) {
      assert.equal(
        body.includes(key),
        false,
        `published provider credential ${response.operation} response exposed a provider key`,
      );
    }
  }

  assert.equal(
    plaintextBoundaryObserved,
    true,
    "published provider credential reveal was not the only observed plaintext boundary",
  );
}

async function captureProductRequests(client, sessionId) {
  const requests = [];
  await client.send("Network.enable", {}, sessionId);
  const listeners =
    client.listeners.get("Network.requestWillBeSent") ?? new Set();
  client.listeners.set("Network.requestWillBeSent", listeners);
  listeners.add((message) => {
    if (message.sessionId !== sessionId) return;
    const request = message.params.request;
    const pathname = new URL(request.url).pathname;
    if (
      !["/api/parse-jd", "/api/generate", "/api/ats-check"].includes(pathname)
    ) {
      return;
    }
    requests.push({
      url: request.url,
      method: request.method,
      postData: request.postData,
    });
  });
  return requests;
}

async function installMalformedProviderFixtureResponse(client, sessionId) {
  await evaluate(
    client,
    sessionId,
    `(() => {
      const realFetch = window.fetch.bind(window);
      window.__malformedProviderFixture = { operation: null };
      window.fetch = async (input, init) => {
        const url = typeof input === "string" ? input : input.url;
        const operation = url.includes("/api/provider-fixture/")
          ? url.split("/api/provider-fixture/")[1]?.split(/[/?#]/)[0]
          : null;
        if (
          operation &&
          operation === window.__malformedProviderFixture.operation
        ) {
          return new Response(
            String.fromCharCode(96).repeat(3) + "json\\n" +
              '{"type":"resume","content":"private-invalid-provider-fixture-response"}',
            { status: 200 },
          );
        }
        return realFetch(input, init);
      };
      return true;
    })()`,
  );
}

async function setMalformedProviderFixtureOperation(
  client,
  sessionId,
  operation,
) {
  const encodedOperation = JSON.stringify(operation);
  await evaluate(
    client,
    sessionId,
    `(() => {
      if (!window.__malformedProviderFixture) {
        throw new Error("Malformed provider fixture response is not installed.");
      }
      window.__malformedProviderFixture.operation = ${encodedOperation};
      return true;
    })()`,
  );
}

async function installDownloadMock(client, sessionId) {
  await evaluate(
    client,
    sessionId,
    `(() => {
      window.__downloadMock = {
        mode: "success",
        transport: "picker",
        files: [],
        pending: [],
        blobs: new Map(),
        nextUrl: 0,
      };
      window.__downloadMock.picker = async ({ suggestedName }) => {
        if (window.__downloadMock.mode === "cancel") {
          throw new DOMException("The user canceled the save dialog.", "AbortError");
        }
        if (window.__downloadMock.mode === "failure") {
          throw new Error("Mock save dialog unavailable");
        }
        return {
          createWritable: async () => ({
            write: async (blob) => {
              const bytes = new Uint8Array(await blob.arrayBuffer());
              window.__downloadMock.files.push({
                filename: suggestedName,
                mimeType: blob.type,
                bytes: Array.from(bytes),
              });
            },
            close: async () => {},
          }),
        };
      };
      window.showSaveFilePicker = window.__downloadMock.picker;
      window.__downloadMock.originalCreateObjectURL = URL.createObjectURL;
      window.__downloadMock.originalRevokeObjectURL = URL.revokeObjectURL;
      URL.createObjectURL = (blob) => {
        const url =
          "blob:download-test-" + ++window.__downloadMock.nextUrl;
        window.__downloadMock.blobs.set(url, blob);
        return url;
      };
      URL.revokeObjectURL = (url) => {
        window.__downloadMock.blobs.delete(url);
      };
      window.__downloadMock.originalAnchorClick = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () {
        const mock = window.__downloadMock;
        const blob = mock?.blobs.get(this.href);
        if (mock?.transport === "fallback" && this.download && blob) {
          if (mock.mode === "failure") {
            throw new Error(${JSON.stringify(PRIVATE_FALLBACK_DOWNLOAD_ERROR)});
          }
          mock.pending.push(
            blob.arrayBuffer().then((buffer) => {
              mock.files.push({
                filename: this.download,
                mimeType: blob.type,
                bytes: Array.from(new Uint8Array(buffer)),
              });
            }),
          );
          return;
        }
        return mock?.originalAnchorClick.call(this);
      };
      return true;
    })()`,
  );
}

async function setDownloadMockTransport(client, sessionId, transport) {
  const encodedTransport = JSON.stringify(transport);
  await evaluate(
    client,
    sessionId,
    `(() => {
      if (!window.__downloadMock) throw new Error("Download mock is not installed.");
      window.__downloadMock.transport = ${encodedTransport};
      window.showSaveFilePicker =
        ${transport === "picker" ? "window.__downloadMock.picker" : "undefined"};
      return true;
    })()`,
  );
}

async function setDownloadMockMode(client, sessionId, mode) {
  const encodedMode = JSON.stringify(mode);
  await evaluate(
    client,
    sessionId,
    `(() => {
      if (!window.__downloadMock) throw new Error("Download mock is not installed.");
      window.__downloadMock.mode = ${encodedMode};
      return true;
    })()`,
  );
}

async function clearDownloadedFiles(client, sessionId) {
  await evaluate(
    client,
    sessionId,
    `(() => {
      if (!window.__downloadMock) throw new Error("Download mock is not installed.");
      window.__downloadMock.files = [];
      window.__downloadMock.pending = [];
      return true;
    })()`,
  );
}

async function readDownloadedFiles(client, sessionId) {
  return evaluate(
    client,
    sessionId,
    `(async () => {
      if (!window.__downloadMock) return [];
      await Promise.all(window.__downloadMock.pending);
      return window.__downloadMock.files.map((file) => ({
      filename: file.filename,
      mimeType: file.mimeType,
      bytes: file.bytes,
      }));
    })()`,
  );
}

async function readPageMarkup(client, sessionId) {
  return evaluate(client, sessionId, "document.documentElement.outerHTML");
}

function storageFailureDocumentScript(kind) {
  const errorName = kind === "blocked" ? "SecurityError" : "QuotaExceededError";
  const errorMessage =
    kind === "blocked"
      ? "Private browsing policy detail must stay inside the browser error."
      : "Low quota diagnostic detail must stay inside the browser error.";
  return `(() => {
    const realFactory = window.indexedDB;
    window.__storageFailureMode = ${JSON.stringify(kind)};
    window.__restoreIndexedDB = () => {
      Object.defineProperty(window, "indexedDB", {
        configurable: true,
        value: realFactory,
      });
    };
    if (${JSON.stringify(kind)} === "unavailable") {
      Object.defineProperty(window, "indexedDB", {
        configurable: true,
        value: undefined,
      });
      return;
    }
    const factory = Object.create(realFactory);
    factory.open = (...args) => {
      if (window.__storageFailureMode === "success") {
        return realFactory.open.apply(realFactory, args);
      }
      const request = {
        result: undefined,
        error: new DOMException(
          ${JSON.stringify(errorMessage)},
          ${JSON.stringify(errorName)},
        ),
        transaction: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
        onblocked: null,
      };
      queueMicrotask(() => request.onerror?.({ target: request }));
      return request;
    };
    Object.defineProperty(window, "indexedDB", {
      configurable: true,
      value: factory,
    });
  })()`;
}

function storageRecoveryDocumentScript() {
  return `(() => {
    const realFactory = window.indexedDB;
    const errorMessage = "Retry test storage failure";
    const shouldFail = sessionStorage.getItem("storage-recovery-mode") === "fail";
    window.__storageFailureMode = shouldFail ? "fail" : "success";
    window.__restoreIndexedDB = () => {
      Object.defineProperty(window, "indexedDB", {
        configurable: true,
        value: realFactory,
      });
    };
    if (!shouldFail) return;
    const factory = Object.create(realFactory);
    factory.open = (...args) => {
      if (window.__storageFailureMode === "success") {
        return realFactory.open.apply(realFactory, args);
      }
      const request = {
        result: undefined,
        error: new DOMException(errorMessage, "QuotaExceededError"),
        transaction: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
        onblocked: null,
      };
      queueMicrotask(() => request.onerror?.({ target: request }));
      return request;
    };
    Object.defineProperty(window, "indexedDB", {
      configurable: true,
      value: factory,
    });
  })()`;
}

const workspaceHydrationDelayDocumentScript = `(() => {
  const realTransaction = IDBDatabase.prototype.transaction;
  window.__workspaceHydrationTest = {
    mode: sessionStorage.getItem("workspace-hydration-mode") ?? "success",
    released: false,
    pending: [],
    pendingRequests: [],
    release() {
      this.mode = "success";
      this.released = true;
      sessionStorage.removeItem("workspace-hydration-mode");
      const pending = this.pending.splice(0);
      for (const callback of pending) callback();
      const pendingRequests = this.pendingRequests.splice(0);
      for (const callback of pendingRequests) callback();
    },
  };
  const delayLibraryGetAll = (prototype) => {
    const realGetAll = prototype.getAll;
    prototype.getAll = function (...args) {
      const request = realGetAll.apply(this, args);
      const storeNames = this.transaction?.objectStoreNames;
      if (
        window.__workspaceHydrationTest.mode !== "library-delay" ||
        !storeNames ||
        storeNames.length !== 1
      ) {
        return request;
      }

      let onSuccess;
      return new Proxy(request, {
        get(target, property) {
          if (property === "onsuccess") return onSuccess;
          const value = Reflect.get(target, property, target);
          return typeof value === "function" ? value.bind(target) : value;
        },
        set(target, property, value) {
          if (property === "onsuccess") {
            onSuccess = value;
            target.onsuccess = (event) => {
              const finish = () => value?.(event);
              if (
                window.__workspaceHydrationTest.mode === "library-delay"
              ) {
                if (window.__workspaceHydrationTest.released) {
                  finish();
                } else {
                  window.__workspaceHydrationTest.pendingRequests.push(finish);
                }
              } else {
                finish();
              }
            };
            return true;
          }
          return Reflect.set(target, property, value);
        },
      });
    };
  };
  delayLibraryGetAll(IDBObjectStore.prototype);
  delayLibraryGetAll(IDBIndex.prototype);
  IDBDatabase.prototype.transaction = function (...args) {
    const mode = args[1] ?? "readonly";
    const transaction = realTransaction.apply(this, args);
    const storeNames = Array.isArray(args[0]) ? args[0] : [args[0]];
    const delayLibraryReads =
      window.__workspaceHydrationTest.mode === "library-delay" &&
      storeNames.length === 1;
    if (
      mode !== "readonly" ||
      (window.__workspaceHydrationTest.mode !== "delay" &&
        !delayLibraryReads)
    ) {
      return transaction;
    }

    let oncomplete;
    const proxy = new Proxy(transaction, {
      get(target, property) {
        if (property === "oncomplete") return oncomplete;
        const value = Reflect.get(target, property, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
      set(target, property, value) {
        if (property === "oncomplete") {
          oncomplete = value;
          target.oncomplete = (event) => {
            if (window.__workspaceHydrationTest.released) {
              value?.(event);
            } else {
              window.__workspaceHydrationTest.pending.push(() =>
                value?.(event),
              );
            }
          };
          return true;
        }
        return Reflect.set(target, property, value);
      },
    });
    return proxy;
  };
})()`;

const storageRetryControllerDocumentScript = `(() => {
  const realTransaction = IDBDatabase.prototype.transaction;
  const realPut = IDBObjectStore.prototype.put;
  const realSetItem = Storage.prototype.setItem;
  const realRemoveItem = Storage.prototype.removeItem;
  window.__storageRetryTest = {
    mode: "success",
    autosaveCleanupOperations: 0,
    writeAttempts: 0,
    openedWriteTransactions: 0,
    draftWriteCount: 0,
    abortTriggered: false,
    pendingTransactions: [],
    released: false,
    release() {
      this.mode = "success";
      this.released = true;
      const pending = this.pendingTransactions.splice(0);
      for (const callback of pending) callback();
    },
  };
  Storage.prototype.setItem = function (key, value) {
    if (
      window.__storageRetryTest.mode === "fail-generation-metadata" &&
      key === "draftline-rich-draft-last-saved" &&
      this === window.localStorage
    ) {
      throw new DOMException(
        "Generation metadata is temporarily blocked",
        "QuotaExceededError",
      );
    }
    if (
      window.__storageRetryTest.mode === "block-autosave-cleanup" &&
      (key === "draftline-rich-draft-last-saved" ||
        key === "draftline-rich-draft-save-failures")
    ) {
      window.__storageRetryTest.autosaveCleanupOperations += 1;
      throw new DOMException("Autosave cleanup is temporarily blocked", "QuotaExceededError");
    }
    return realSetItem.call(this, key, value);
  };
  Storage.prototype.removeItem = function (key) {
    if (
      window.__storageRetryTest.mode === "block-autosave-cleanup" &&
      (key === "draftline-rich-draft-last-saved" ||
        key === "draftline-rich-draft-save-failures")
    ) {
      window.__storageRetryTest.autosaveCleanupOperations += 1;
      throw new DOMException("Autosave cleanup is temporarily blocked", "QuotaExceededError");
    }
    return realRemoveItem.call(this, key);
  };
  IDBDatabase.prototype.transaction = function (...args) {
    const mode = args[1] ?? "readonly";
    if (
      mode === "readonly" &&
      window.__storageRetryTest.mode === "fail-library-refresh"
    ) {
      throw new DOMException(
        "Post-selection library refresh failure",
        "QuotaExceededError",
      );
    }
    if (mode !== "readwrite") {
      return realTransaction.apply(this, args);
    }
    const storeNames = Array.isArray(args[0]) ? args[0] : [args[0]];
    if (
      window.__storageRetryTest.mode === "fail" ||
      (window.__storageRetryTest.mode === "fail-workspace-sync" &&
        storeNames.includes("drafts"))
    ) {
      throw new DOMException("Retry test storage failure", "QuotaExceededError");
    }
    const transaction = realTransaction.apply(this, args);
    window.__storageRetryTest.openedWriteTransactions += 1;
    if (window.__storageRetryTest.mode !== "delay") {
      return transaction;
    }
    window.__storageRetryTest.writeAttempts += 1;

    let oncomplete;
    let onerror;
    let onabort;
    const proxy = new Proxy(transaction, {
      get(target, property) {
        if (property === "oncomplete") return oncomplete;
        if (property === "onerror") return onerror;
        if (property === "onabort") return onabort;
        const value = Reflect.get(target, property, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
      set(target, property, value) {
        if (property === "oncomplete") {
          oncomplete = value;
          target.oncomplete = (event) => {
            const finish = () => value?.(event);
            if (
              window.__storageRetryTest.mode === "delay" &&
              !window.__storageRetryTest.released
            ) {
              window.__storageRetryTest.pendingTransactions.push(finish);
            } else {
              finish();
            }
          };
          return true;
        }
        if (property === "onerror") {
          onerror = value;
          target.onerror = value;
          return true;
        }
        if (property === "onabort") {
          onabort = value;
          target.onabort = value;
          return true;
        }
        return Reflect.set(target, property, value);
      },
    });
    return proxy;
  };
  IDBObjectStore.prototype.put = function (...args) {
    const request = realPut.apply(this, args);
    if (this.name === "drafts") {
      window.__storageRetryTest.draftWriteCount += 1;
    }
    if (
      this.name === "drafts" &&
      window.__storageRetryTest.mode === "abort" &&
      !window.__storageRetryTest.abortTriggered
    ) {
      window.__storageRetryTest.abortTriggered = true;
      queueMicrotask(() => this.transaction.abort());
    }
    return request;
  };
})()`;

async function setStorageFailureMode(client, sessionId, mode) {
  await evaluate(
    client,
    sessionId,
    `(() => {
      const mode = ${JSON.stringify(mode)};
      if (mode === "success") {
        window.__restoreIndexedDB?.();
      }
      window.__storageFailureMode = mode;
      return true;
    })()`,
  );
}

async function setStorageRetryMode(client, sessionId, mode) {
  await evaluate(
    client,
    sessionId,
    `(() => {
      if (!window.__storageRetryTest) {
        throw new Error("Storage retry controller is not installed.");
      }
      window.__storageRetryTest.mode = ${JSON.stringify(mode)};
      if (${JSON.stringify(mode)} === "abort") {
        window.__storageRetryTest.abortTriggered = false;
      }
      return true;
    })()`,
  );
}

async function releaseStorageRetry(client, sessionId) {
  await evaluate(
    client,
    sessionId,
    `(() => {
      if (!window.__storageRetryTest) {
        throw new Error("Storage retry controller is not installed.");
      }
      window.__storageRetryTest.release();
      return true;
    })()`,
  );
}

async function runStorageRecoveryScenario({
  kind,
  expectedGuidance,
  rawDetail,
  profilePrefix,
}) {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(join(tmpdir(), `${profilePrefix}-`));
  let browser;
  let client;
  let sessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId } = await launchBrowser(
      appUrl,
      browserProfile,
      storageFailureDocumentScript(kind),
    ));

    await waitForTestId(client, sessionId, "storage-recovery-alert");
    const alertText = await evaluate(
      client,
      sessionId,
      `document.querySelector('[data-testid="storage-recovery-alert"]')?.textContent`,
    );
    assert.match(alertText, expectedGuidance);
    assert.doesNotMatch(alertText, new RegExp(rawDetail, "i"));
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="button-retry-draft-save"]')?.textContent`,
      ),
      "Retry draft save",
    );

    await setStorageFailureMode(client, sessionId, "success");
    await clickTestId(client, sessionId, "button-retry-draft-save");
    await waitForMissingTestId(client, sessionId, "storage-recovery-alert");
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.body.textContent.includes(${JSON.stringify(rawDetail)})`,
      ),
      false,
    );
    const recoveredDraft = await readWorkspaceDraft(client, sessionId);
    assert.ok(recoveredDraft, "retry should complete a successful local write");
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
}

test("gives a safe recovery step when browser storage is blocked", async () => {
  await runStorageRecoveryScenario({
    kind: "blocked",
    expectedGuidance:
      /Close other workspace tabs or allow storage for this site, then retry/,
    rawDetail: "Private browsing policy detail",
    profilePrefix: "blocked-storage-browser",
  });
});

test("gives a safe recovery step when browser storage quota is exhausted", async () => {
  await runStorageRecoveryScenario({
    kind: "quota",
    expectedGuidance:
      /Free space without clearing this site’s data, then retry/,
    rawDetail: "Low quota diagnostic detail",
    profilePrefix: "quota-storage-browser",
  });
});

test("gives a safe recovery step when IndexedDB is unavailable", async () => {
  await runStorageRecoveryScenario({
    kind: "unavailable",
    expectedGuidance: /Enable site storage or use another browser, then retry/,
    rawDetail: "IndexedDB unsupported implementation detail",
    profilePrefix: "unavailable-storage-browser",
  });
});

test("keeps undefined Word styles as plain paragraphs in the browser import flow", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "unknown-style-import-browser-"),
  );
  let browser;
  let client;
  let sessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId } = await launchBrowser(
      appUrl,
      browserProfile,
    ));

    await waitForTestId(client, sessionId, "textarea-resume");
    await waitForTextareas(client, sessionId, {
      resume: "",
      jobDescription: "",
    });
    await evaluate(
      client,
      sessionId,
      `import("/src/lib/resume-import.fixtures.ts").then(({ docxFixture, unknownStyleParagraphs }) => {
        const input = document.querySelector('[data-testid="input-resume-file"]');
        if (!(input instanceof HTMLInputElement)) {
          throw new Error("The resume file input was not mounted.");
        }
        const bytes = docxFixture(
          unknownStyleParagraphs,
          '<w:style w:type="paragraph" w:styleId="Normal"/>',
        );
        const transfer = new DataTransfer();
        transfer.items.add(
          new File(
            [bytes],
            "unknown-style.docx",
            { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" },
          ),
        );
        input.files = transfer.files;
        input.dispatchEvent(new Event("change", { bubbles: true }));
        return true;
      })`,
    );

    await waitForTextareas(client, sessionId, {
      resume: "Plain paragraph",
      jobDescription: "",
    });
    await waitForTestIdText(
      client,
      sessionId,
      "resume-feedback",
      "Formatted DOCX imported and saved locally.",
    );
    const editorState = await evaluate(
      client,
      sessionId,
      `(() => {
        const editor = document.querySelector(
          '[data-testid="rich-source-editor-resume"] [contenteditable="true"]',
        );
        return {
          text: editor?.textContent ?? "",
          html: editor?.innerHTML ?? "",
          headingCount: editor?.querySelectorAll("h1,h2,h3,h4,h5,h6").length ?? 0,
        };
      })()`,
    );
    assert.deepEqual(
      editorState,
      {
        text: "Plain paragraph",
        html: "<p>Plain paragraph</p>",
        headingCount: 0,
      },
      "an undefined Word style must render as a normal paragraph in the visible editor",
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("scopes formatted imported resume line input to the active visual line", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "formatted-import-line-scope-browser-"),
  );
  let browser;
  let client;
  let sessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId } = await launchBrowser(
      appUrl,
      browserProfile,
    ));

    await waitForTestId(client, sessionId, "textarea-resume");
    await waitForTextareas(client, sessionId, {
      resume: "",
      jobDescription: "",
    });
    await evaluate(
      client,
      sessionId,
      `(() => {
        const input = document.querySelector('[data-testid="input-resume-file"]');
        if (!(input instanceof HTMLInputElement)) {
          throw new Error("The resume file input was not mounted.");
        }
        const transfer = new DataTransfer();
        transfer.items.add(
          new File(
            ["<p>First visual line<br>Second visual line<br>Third visual line</p>"],
            "resume.html",
            { type: "text/html" },
          ),
        );
        input.files = transfer.files;
        input.dispatchEvent(new Event("change", { bubbles: true }));
        return true;
      })()`,
    );

    await waitForTextareas(client, sessionId, {
      resume: "First visual line\nSecond visual line\nThird visual line",
      jobDescription: "",
    });
    const importedState = await evaluate(
      client,
      sessionId,
      `(() => {
        const editor = document.querySelector(
          '[data-testid="rich-source-editor-resume"] .ProseMirror',
        );
        if (!(editor instanceof HTMLElement)) {
          throw new Error("The rich source editor was not mounted.");
        }
        return {
          paragraphCount: editor.querySelectorAll(":scope > p").length,
          paragraphs: [...editor.querySelectorAll(":scope > p")].map(
            (paragraph) => paragraph.textContent,
          ),
        };
      })()`,
    );
    assert.deepEqual(importedState, {
      paragraphCount: 3,
      paragraphs: [
        "First visual line",
        "Second visual line",
        "Third visual line",
      ],
    });

    await evaluate(
      client,
      sessionId,
      `(() => {
        const editor = document.querySelector(
          '[data-testid="rich-source-editor-resume"] .ProseMirror',
        );
        if (!(editor instanceof HTMLElement)) {
          throw new Error("The rich source editor was not mounted.");
        }
        const paragraph = editor.querySelectorAll(":scope > p")[1];
        if (!paragraph) throw new Error("The active imported line was not found.");
        const range = document.createRange();
        range.setStart(paragraph, 0);
        range.collapse(true);
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
        editor.focus();
        return true;
      })()`,
    );
    await client.send("Input.insertText", { text: "* " }, sessionId);

    const afterBullet = await evaluate(
      client,
      sessionId,
      `(() => {
        const editor = document.querySelector(
          '[data-testid="rich-source-editor-resume"] .ProseMirror',
        );
        if (!(editor instanceof HTMLElement)) {
          throw new Error("The rich source editor was not mounted.");
        }
        return {
          topLevelParagraphs: editor.querySelectorAll(":scope > p").length,
          topLevelLists: editor.querySelectorAll(":scope > ul").length,
          listItems: editor.querySelectorAll(":scope > ul > li").length,
          listText: editor.querySelector(":scope > ul > li")?.textContent ?? "",
        };
      })()`,
    );
    assert.deepEqual(afterBullet, {
      topLevelParagraphs: 2,
      topLevelLists: 1,
      listItems: 1,
      listText: "Second visual line",
    });
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("preserves safe PDF links and falls back to text-only PDF imports", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "pdf-import-warning-browser-"),
  );
  let browser;
  let client;
  let sessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId } = await launchBrowser(
      appUrl,
      browserProfile,
    ));

    await waitForTestId(client, sessionId, "textarea-resume");
    await waitForTextareas(client, sessionId, {
      resume: "",
      jobDescription: "",
    });
    await evaluate(
      client,
      sessionId,
      `import("/src/lib/resume-import.fixtures.ts").then(({ textPdfFixture }) => {
        const input = document.querySelector('[data-testid="input-resume-file"]');
        if (!(input instanceof HTMLInputElement)) {
          throw new Error("The resume file input was not mounted.");
        }
        const transfer = new DataTransfer();
        transfer.items.add(
          new File(
            [textPdfFixture("Portfolio", "https://example.com/portfolio")],
            "resume.pdf",
            { type: "application/pdf" },
          ),
        );
        input.files = transfer.files;
        input.dispatchEvent(new Event("change", { bubbles: true }));
        return true;
      })`,
    );

    await waitForTestIdText(
      client,
      sessionId,
      "resume-feedback",
      "PDF text imported and saved locally. Formatting is not retained; approved clickable links are retained when their visible labels can be mapped safely.",
    );
    await waitForTextareas(client, sessionId, {
      resume: "Portfolio (https://example.com/portfolio)",
      jobDescription: "",
    });
    const linkedEditor = await evaluate(
      client,
      sessionId,
      `(() => {
        const editor = document.querySelector(
          '[data-testid="rich-source-editor-resume"] .ProseMirror',
        );
        const link = editor?.querySelector("a");
        return {
          text: editor?.textContent ?? "",
          href: link?.getAttribute("href") ?? null,
        };
      })()`,
    );
    assert.deepEqual(linkedEditor, {
      text: "Portfolio",
      href: "https://example.com/portfolio",
    });

    await evaluate(
      client,
      sessionId,
      `import("/src/lib/resume-import.fixtures.ts").then(({ textPdfFixture }) => {
        const input = document.querySelector('[data-testid="input-resume-file"]');
        if (!(input instanceof HTMLInputElement)) {
          throw new Error("The resume file input was not mounted.");
        }
        const transfer = new DataTransfer();
        transfer.items.add(
          new File(
            [textPdfFixture("PDF import fixture")],
            "resume.pdf",
            { type: "application/pdf" },
          ),
        );
        input.files = transfer.files;
        input.dispatchEvent(new Event("change", { bubbles: true }));
        return true;
      })`,
    );
    await waitForTestIdText(
      client,
      sessionId,
      "resume-feedback",
      "PDF text imported and saved locally. Formatting and clickable links are not retained; choose DOCX to keep editable links.",
    );
    await waitForTextareas(client, sessionId, {
      resume: "PDF import fixture",
      jobDescription: "",
    });
    const feedback = await evaluate(
      client,
      sessionId,
      `document.querySelector('[data-testid="resume-feedback"]')?.textContent ?? ""`,
    );
    assert.match(feedback, /Formatting and clickable links are not retained/);
    assert.doesNotMatch(feedback, /PDF import fixture/);
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("keeps formatted import confirmation messages in the browser", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "formatted-import-confirmation-browser-"),
  );
  let browser;
  let client;
  let sessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId } = await launchBrowser(
      appUrl,
      browserProfile,
    ));

    await waitForTestId(client, sessionId, "textarea-resume");
    await waitForTextareas(client, sessionId, {
      resume: "",
      jobDescription: "",
    });
    await evaluate(
      client,
      sessionId,
      `import("/src/lib/resume-import.fixtures.ts").then(({ docxFixture, inheritedHeadingStyles, styledHeadingParagraphs }) => {
        const input = document.querySelector('[data-testid="input-resume-file"]');
        if (!(input instanceof HTMLInputElement)) {
          throw new Error("The resume file input was not mounted.");
        }
        const selectFile = (file) => {
          const transfer = new DataTransfer();
          transfer.items.add(file);
          input.files = transfer.files;
          input.dispatchEvent(new Event("change", { bubbles: true }));
        };
        selectFile(new File(
          [docxFixture(styledHeadingParagraphs, inheritedHeadingStyles)],
          "formatted-resume.docx",
          { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" },
        ));
        return true;
      })`,
    );
    await waitForTestIdText(
      client,
      sessionId,
      "resume-feedback",
      "Formatted DOCX imported and saved locally.",
    );

    await evaluate(
      client,
      sessionId,
      `(() => {
        const input = document.querySelector('[data-testid="input-resume-file"]');
        if (!(input instanceof HTMLInputElement)) {
          throw new Error("The resume file input was not mounted.");
        }
        const transfer = new DataTransfer();
        transfer.items.add(new File(
          ["<h1>Formatted resume</h1><p>Frontend engineer</p>"],
          "formatted-resume.html",
          { type: "text/html" },
        ));
        input.files = transfer.files;
        input.dispatchEvent(new Event("change", { bubbles: true }));
        return true;
      })()`,
    );
    await waitForTestIdText(
      client,
      sessionId,
      "resume-feedback",
      "Formatted HTML imported and saved locally.",
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("restores parsed job insights and generated results after storage retry", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "parsed-job-recovery-browser-"),
  );
  let browser;
  let client;
  let sessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId } = await launchBrowser(
      appUrl,
      browserProfile,
      storageRecoveryDocumentScript(),
    ));

    await waitForTestId(client, sessionId, "textarea-resume");
    await seedGenerationFailureWorkspace(client, sessionId);
    await reloadPage(client, sessionId, {
      resumeText: `Alex Candidate\nFrontend Engineer\n${PRIVATE_BROWSER_INPUT}`,
      jobDescriptionText: `Senior platform engineer ${PRIVATE_BROWSER_INPUT}`,
    });
    await waitForTestId(client, sessionId, "parsed-job-description");
    await waitForTestId(client, sessionId, "textarea-generated-resume");

    await evaluate(
      client,
      sessionId,
      `sessionStorage.setItem("storage-recovery-mode", "fail"); true`,
    );
    await reloadBrowserPage(client, sessionId);
    await waitForTestId(client, sessionId, "storage-recovery-alert");
    const pendingState = await evaluate(
      client,
      sessionId,
      `(() => ({
        restoring: Boolean(document.querySelector('[data-testid="workspace-restoring"]')),
        restoringBusy: document.querySelector('[data-testid="workspace-restoring"]')?.getAttribute("aria-busy"),
        resumeEditor: Boolean(document.querySelector('[data-testid="textarea-resume"]')),
        parsedJob: Boolean(document.querySelector('[data-testid="parsed-job-description"]')),
        generatedResult: Boolean(document.querySelector('[data-testid="textarea-generated-resume"]')),
      }))()`,
    );
    assert.deepEqual(
      pendingState,
      {
        restoring: true,
        restoringBusy: "true",
        resumeEditor: false,
        parsedJob: false,
        generatedResult: false,
      },
      "editing and dependent records must stay unavailable while workspace storage recovery is pending",
    );

    await setStorageFailureMode(client, sessionId, "success");
    await clickTestId(client, sessionId, "button-retry-draft-save");
    await waitForMissingTestId(client, sessionId, "workspace-restoring");
    await waitForMissingTestId(client, sessionId, "storage-recovery-alert");
    await waitForTextareas(client, sessionId, {
      resume: `Alex Candidate\nFrontend Engineer\n${PRIVATE_BROWSER_INPUT}`,
      jobDescription: `Senior platform engineer ${PRIVATE_BROWSER_INPUT}`,
    });
    await waitForTestId(client, sessionId, "parsed-job-description");
    await waitForTestId(client, sessionId, "textarea-generated-resume");

    assert.deepEqual(
      await evaluate(
        client,
        sessionId,
        `(() => ({
          sourceText: document.querySelector('[data-testid="textarea-job-description"]')?.value ?? "",
          industry: document.querySelector('[data-testid="input-jd-industry"]')?.value ?? "",
          seniorityLevel: document.querySelector('[data-testid="input-jd-seniority"]')?.value ?? "",
          requiredKeywords: document.querySelector('[data-testid="textarea-jd-required-keywords"]')?.value ?? "",
          preferredKeywords: document.querySelector('[data-testid="textarea-jd-preferred-keywords"]')?.value ?? "",
          generatedResult: document.querySelector('[data-testid="textarea-generated-resume"]')?.value ?? "",
        }))()`,
      ),
      {
        sourceText: `Senior platform engineer ${PRIVATE_BROWSER_INPUT}`,
        industry: "Technology",
        seniorityLevel: "Senior",
        requiredKeywords: "TypeScript, React",
        preferredKeywords: "GraphQL",
        generatedResult: `Tailored resume ${PRIVATE_GENERATED_CONTENT}`,
      },
      "storage retry must restore the parsed job fields and generated result with the source text",
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("restores a cover letter and its ATS report after storage retry", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "cover-letter-recovery-browser-"),
  );
  let browser;
  let client;
  let sessionId;
  const expectedCoverLetter = `Tailored cover letter ${PRIVATE_GENERATED_COVER_LETTER}`;
  const expectedAtsReport = {
    matchScore: 88,
    missingCritical: ["Kubernetes"],
    missingPreferred: ["GraphQL"],
    inferredIndustryGaps: ["Fintech"],
  };

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId } = await launchBrowser(
      appUrl,
      browserProfile,
      storageRecoveryDocumentScript(),
    ));

    await waitForTestId(client, sessionId, "textarea-resume");
    const sourceRecords = await seedGenerationFailureWorkspace(
      client,
      sessionId,
    );
    await evaluate(
      client,
      sessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) => {
        await createLocalStore().createGeneration({
          profileId: ${JSON.stringify(sourceRecords.profileId)},
          jdId: ${JSON.stringify(sourceRecords.jobId)},
          type: "coverLetter",
          content: ${JSON.stringify(expectedCoverLetter)},
          atsReport: ${JSON.stringify(expectedAtsReport)},
        });
        return true;
      })`,
    );
    await reloadPage(client, sessionId, {
      resumeText: `Alex Candidate\nFrontend Engineer\n${PRIVATE_BROWSER_INPUT}`,
      jobDescriptionText: `Senior platform engineer ${PRIVATE_BROWSER_INPUT}`,
    });
    await waitForTestId(client, sessionId, "parsed-job-description");
    await waitForTestId(client, sessionId, "textarea-generated-coverLetter");
    await waitForTestId(client, sessionId, "ats-panel-coverLetter");

    await evaluate(
      client,
      sessionId,
      `sessionStorage.setItem("storage-recovery-mode", "fail"); true`,
    );
    await reloadBrowserPage(client, sessionId);
    await waitForTestId(client, sessionId, "storage-recovery-alert");
    assert.deepEqual(
      await evaluate(
        client,
        sessionId,
        `(() => ({
          restoring: Boolean(document.querySelector('[data-testid="workspace-restoring"]')),
          restoringBusy: document.querySelector('[data-testid="workspace-restoring"]')?.getAttribute("aria-busy"),
          resumeEditor: Boolean(document.querySelector('[data-testid="textarea-resume"]')),
          parsedJob: Boolean(document.querySelector('[data-testid="parsed-job-description"]')),
          generatedResume: Boolean(document.querySelector('[data-testid="textarea-generated-resume"]')),
          generatedCoverLetter: Boolean(document.querySelector('[data-testid="textarea-generated-coverLetter"]')),
          coverLetterAtsPanel: Boolean(document.querySelector('[data-testid="ats-panel-coverLetter"]')),
        }))()`,
      ),
      {
        restoring: true,
        restoringBusy: "true",
        resumeEditor: false,
        parsedJob: false,
        generatedResume: false,
        generatedCoverLetter: false,
        coverLetterAtsPanel: false,
      },
      "editing, generated results, and ATS reports must stay unavailable while workspace storage recovery is pending",
    );

    await setStorageFailureMode(client, sessionId, "success");
    await clickTestId(client, sessionId, "button-retry-draft-save");
    await waitForMissingTestId(client, sessionId, "workspace-restoring");
    await waitForMissingTestId(client, sessionId, "storage-recovery-alert");
    await waitForTextareas(client, sessionId, {
      resume: `Alex Candidate\nFrontend Engineer\n${PRIVATE_BROWSER_INPUT}`,
      jobDescription: `Senior platform engineer ${PRIVATE_BROWSER_INPUT}`,
    });
    await waitForTestId(client, sessionId, "parsed-job-description");
    await waitForTestId(client, sessionId, "textarea-generated-coverLetter");
    await waitForTestId(client, sessionId, "ats-panel-coverLetter");
    await waitForTestId(client, sessionId, "ats-report");

    assert.deepEqual(
      await evaluate(
        client,
        sessionId,
        `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) => {
          const coverLetter = (await createLocalStore().listGenerations()).find(
            ({ type }) => type === "coverLetter",
          );
          const panel = document.querySelector('[data-testid="ats-panel-coverLetter"]');
          return {
            generatedCoverLetter: document.querySelector(
              '[data-testid="textarea-generated-coverLetter"]',
            )?.value ?? "",
            atsReport: {
              score: panel?.querySelector('[role="progressbar"]')?.getAttribute(
                "aria-valuenow",
              ) ?? null,
              criticalHasKubernetes: panel?.querySelector(
                '[data-testid="ats-gap-group-critical"]',
              )?.textContent.includes("Kubernetes") ?? false,
              advisoryHasGraphQLAndFintech: (() => {
                const text = panel?.querySelector(
                  '[data-testid="ats-gap-group-advisory"]',
                )?.textContent ?? "";
                return text.includes("GraphQL") && text.includes("Fintech");
              })(),
            },
            coverLetterRecord: coverLetter
              ? {
                  profileId: coverLetter.profileId,
                  jdId: coverLetter.jdId,
                  type: coverLetter.type,
                  content: coverLetter.content,
                  atsReport: coverLetter.atsReport ?? null,
                }
              : null,
          };
        })`,
      ),
      {
        generatedCoverLetter: expectedCoverLetter,
        atsReport: {
          score: "88",
          criticalHasKubernetes: true,
          advisoryHasGraphQLAndFintech: true,
        },
        coverLetterRecord: {
          profileId: sourceRecords.profileId,
          jdId: sourceRecords.jobId,
          type: "coverLetter",
          content: expectedCoverLetter,
          atsReport: expectedAtsReport,
        },
      },
      "storage retry must restore the cover letter and ATS report with the parsed job association",
    );

    // The recovery fixture fails the next document while the session flag is
    // present. Clear it before a real reload so this assertion exercises
    // persisted recovery rather than another storage failure.
    await evaluate(
      client,
      sessionId,
      `sessionStorage.removeItem("storage-recovery-mode"); true`,
    );
    await reloadPage(client, sessionId, {
      resumeText: `Alex Candidate\nFrontend Engineer\n${PRIVATE_BROWSER_INPUT}`,
      jobDescriptionText: `Senior platform engineer ${PRIVATE_BROWSER_INPUT}`,
    });
    await waitForTestId(client, sessionId, "textarea-generated-coverLetter");
    await waitForTestId(client, sessionId, "ats-panel-coverLetter");
    await waitForTestId(client, sessionId, "ats-report");

    assert.deepEqual(
      await evaluate(
        client,
        sessionId,
        `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) => {
          const coverLetter = (await createLocalStore().listGenerations()).find(
            ({ type }) => type === "coverLetter",
          );
          const panel = document.querySelector('[data-testid="ats-panel-coverLetter"]');
          return {
            generatedCoverLetter: document.querySelector(
              '[data-testid="textarea-generated-coverLetter"]',
            )?.value ?? "",
            atsReport: {
              score: panel?.querySelector('[role="progressbar"]')?.getAttribute(
                "aria-valuenow",
              ) ?? null,
              criticalHasKubernetes: panel?.querySelector(
                '[data-testid="ats-gap-group-critical"]',
              )?.textContent.includes("Kubernetes") ?? false,
              advisoryHasGraphQLAndFintech: (() => {
                const text = panel?.querySelector(
                  '[data-testid="ats-gap-group-advisory"]',
                )?.textContent ?? "";
                return text.includes("GraphQL") && text.includes("Fintech");
              })(),
            },
            coverLetterRecord: coverLetter
              ? {
                  profileId: coverLetter.profileId,
                  jdId: coverLetter.jdId,
                  type: coverLetter.type,
                  content: coverLetter.content,
                  atsReport: coverLetter.atsReport ?? null,
                }
              : null,
          };
        })`,
      ),
      {
        generatedCoverLetter: expectedCoverLetter,
        atsReport: {
          score: "88",
          criticalHasKubernetes: true,
          advisoryHasGraphQLAndFintech: true,
        },
        coverLetterRecord: {
          profileId: sourceRecords.profileId,
          jdId: sourceRecords.jobId,
          type: "coverLetter",
          content: expectedCoverLetter,
          atsReport: expectedAtsReport,
        },
      },
      "the recovered cover letter and ATS report must remain paired with the parsed job after a full reload",
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("shows a restoring state before saved workspace interactions are available", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "workspace-restoring-browser-"),
  );
  let browser;
  let client;
  let sessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId } = await launchBrowser(
      appUrl,
      browserProfile,
      workspaceHydrationDelayDocumentScript,
    ));

    await seedGenerationFailureWorkspace(client, sessionId);
    await reloadPage(client, sessionId);
    await waitForTextareas(client, sessionId, {
      resume: `Alex Candidate\nFrontend Engineer\n${PRIVATE_BROWSER_INPUT}`,
      jobDescription: `Senior platform engineer ${PRIVATE_BROWSER_INPUT}`,
    });
    await evaluate(
      client,
      sessionId,
      `window.__workspaceHydrationTest.mode = "delay"; true`,
    );

    await clickTestId(client, sessionId, "link-settings");
    await waitForTestId(client, sessionId, "input-api-key");
    await clickTestId(client, sessionId, "link-back-workspace");
    const restoringState = await evaluate(
      client,
      sessionId,
      `new Promise((resolve, reject) => {
        const deadline = Date.now() + 5_000;
        const check = () => {
          const restoring = document.querySelector('[data-testid="workspace-restoring"]');
          if (restoring) {
            resolve({
              busy: restoring.getAttribute("aria-busy"),
              resumeInput: Boolean(document.querySelector('[data-testid="textarea-resume"]')),
              generationAction: Boolean(document.querySelector('[data-testid="button-generate-resume"]')),
            });
            return;
          }
          if (Date.now() >= deadline) {
            reject(new Error("Timed out waiting for workspace restoring state."));
            return;
          }
          setTimeout(check, 20);
        };
        check();
      })`,
    );
    assert.deepEqual(restoringState, {
      busy: "true",
      resumeInput: false,
      generationAction: false,
    });

    await evaluate(
      client,
      sessionId,
      `window.__workspaceHydrationTest.release(); true`,
    );
    await waitForMissingTestId(client, sessionId, "workspace-restoring");
    await waitForTextareas(client, sessionId, {
      resume: `Alex Candidate\nFrontend Engineer\n${PRIVATE_BROWSER_INPUT}`,
      jobDescription: `Senior platform engineer ${PRIVATE_BROWSER_INPUT}`,
    });
    await waitForTestId(client, sessionId, "textarea-generated-resume");
    assert.equal(
      await readGeneratedValue(client, sessionId, "resume"),
      `Tailored resume ${PRIVATE_GENERATED_CONTENT}`,
    );

    const editedResume = `Restored resume edited after hydration ${PRIVATE_BROWSER_INPUT}`;
    await setTextarea(client, sessionId, "textarea-resume", editedResume);
    await waitForWorkspaceDraft(client, sessionId, {
      resumeText: editedResume,
      jobDescriptionText: `Senior platform engineer ${PRIVATE_BROWSER_INPUT}`,
    });
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("restores the active workspace before loading unrelated saved history", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "fast-workspace-hydration-browser-"),
  );
  let browser;
  let client;
  let sessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId } = await launchBrowser(
      appUrl,
      browserProfile,
      workspaceHydrationDelayDocumentScript,
    ));

    await seedGenerationFailureWorkspace(client, sessionId);
    await evaluate(
      client,
      sessionId,
      `sessionStorage.setItem("workspace-hydration-mode", "library-delay"); true`,
    );
    await reloadBrowserPage(client, sessionId);

    await waitForTextareas(client, sessionId, {
      resume: `Alex Candidate\nFrontend Engineer\n${PRIVATE_BROWSER_INPUT}`,
      jobDescription: `Senior platform engineer ${PRIVATE_BROWSER_INPUT}`,
    });
    await waitForTestId(client, sessionId, "textarea-generated-resume");
    assert.equal(
      await readGeneratedValue(client, sessionId, "resume"),
      `Tailored resume ${PRIVATE_GENERATED_CONTENT}`,
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `Boolean(document.querySelector('[data-testid="workspace-restoring"]'))`,
      ),
      false,
      "the active workspace should be interactive while library reads are delayed",
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `Boolean(document.querySelector('[data-testid="select-active-profile"]'))`,
      ),
      false,
      "the secondary profile library should still be waiting",
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `Boolean(document.querySelector('[data-testid="job-description-history"]'))`,
      ),
      false,
      "the secondary job history should still be waiting",
    );

    await evaluate(
      client,
      sessionId,
      `window.__workspaceHydrationTest.release(); true`,
    );
    await waitForTestId(client, sessionId, "select-active-profile");
    await waitForTestId(client, sessionId, "select-saved-resume");
    await waitForTestId(client, sessionId, "job-description-history");
    await waitForTextareas(client, sessionId, {
      resume: `Alex Candidate\nFrontend Engineer\n${PRIVATE_BROWSER_INPUT}`,
      jobDescription: `Senior platform engineer ${PRIVATE_BROWSER_INPUT}`,
    });
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="job-description-history"]')?.textContent.includes("Senior platform engineer ${PRIVATE_BROWSER_INPUT}")`,
      ),
      true,
      "the complete saved job history should appear after the delayed library refresh",
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("protects saved drafts during a slow full-page reload", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "slow-reload-drafts-browser-"),
  );
  let browser;
  let client;
  let sessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId } = await launchBrowser(
      appUrl,
      browserProfile,
      workspaceHydrationDelayDocumentScript,
    ));

    const expectedDraft = {
      resume: `Alex Candidate\nFrontend Engineer\n${PRIVATE_BROWSER_INPUT}`,
      jobDescription: `Senior platform engineer ${PRIVATE_BROWSER_INPUT}`,
    };
    const expectedGenerated = `Tailored resume ${PRIVATE_GENERATED_CONTENT}`;
    const sourceRecords = await seedGenerationFailureWorkspace(
      client,
      sessionId,
    );
    await evaluate(
      client,
      sessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) => {
        await createLocalStore().createGeneration({
          profileId: ${JSON.stringify(sourceRecords.profileId)},
          jdId: ${JSON.stringify(sourceRecords.jobId)},
          type: "coverLetter",
          content: ${JSON.stringify(`Cover letter ${PRIVATE_GENERATED_COVER_LETTER}`)},
          atsReport: {
            matchScore: 87,
            missingCritical: ["Kubernetes"],
            missingPreferred: ["GraphQL"],
            inferredIndustryGaps: ["Fintech"],
          },
        });
        return true;
      })`,
    );
    const expectedCoverLetter = `Cover letter ${PRIVATE_GENERATED_COVER_LETTER}`;
    const expectedParsedJobDescription = {
      industry: "Technology",
      seniorityLevel: "Senior",
      requiredKeywords: "TypeScript, React",
      preferredKeywords: "GraphQL",
    };
    await reloadPage(client, sessionId, {
      resumeText: expectedDraft.resume,
      jobDescriptionText: expectedDraft.jobDescription,
    });
    await evaluate(
      client,
      sessionId,
      `sessionStorage.setItem("workspace-hydration-mode", "delay"); true`,
    );

    await reloadBrowserPage(client, sessionId);
    const restoringState = await evaluate(
      client,
      sessionId,
      `new Promise((resolve, reject) => {
        const deadline = Date.now() + 5_000;
        const check = () => {
          const restoring = document.querySelector('[data-testid="workspace-restoring"]');
          if (restoring) {
            resolve({
              busy: restoring.getAttribute("aria-busy"),
              resumeInput: Boolean(document.querySelector('[data-testid="textarea-resume"]')),
              jobDescriptionInput: Boolean(document.querySelector('[data-testid="textarea-job-description"]')),
              parsedJobDescription: Boolean(document.querySelector('[data-testid="parsed-job-description"]')),
              generatedResumeResult: Boolean(document.querySelector('[data-testid="textarea-generated-resume"]')),
              generatedCoverLetterResult: Boolean(document.querySelector('[data-testid="textarea-generated-coverLetter"]')),
              resumeGenerationAction: Boolean(document.querySelector('[data-testid="button-generate-resume"]')),
              coverLetterGenerationAction: Boolean(document.querySelector('[data-testid="button-generate-coverLetter"]')),
              resumeAtsPanel: Boolean(document.querySelector('[data-testid="ats-panel-resume"]')),
              coverLetterAtsPanel: Boolean(document.querySelector('[data-testid="ats-panel-coverLetter"]')),
              coverLetterAtsAction: Boolean(document.querySelector('[data-testid="button-analyze-ats-coverLetter"]')),
            });
            return;
          }
          if (Date.now() >= deadline) {
            reject(new Error("Timed out waiting for workspace restoring state after reload."));
            return;
          }
          setTimeout(check, 20);
        };
        check();
      })`,
    );
    assert.deepEqual(restoringState, {
      busy: "true",
      resumeInput: false,
      jobDescriptionInput: false,
      parsedJobDescription: false,
      generatedResumeResult: false,
      generatedCoverLetterResult: false,
      resumeGenerationAction: false,
      coverLetterGenerationAction: false,
      resumeAtsPanel: false,
      coverLetterAtsPanel: false,
      coverLetterAtsAction: false,
    });

    await evaluate(
      client,
      sessionId,
      `window.__workspaceHydrationTest.release(); true`,
    );
    await waitForMissingTestId(client, sessionId, "workspace-restoring");
    await waitForTextareas(client, sessionId, expectedDraft);
    await waitForTestId(client, sessionId, "textarea-generated-resume");
    await waitForTestId(client, sessionId, "textarea-generated-coverLetter");
    await waitForTestId(client, sessionId, "ats-panel-coverLetter");
    assert.deepEqual(
      await evaluate(
        client,
        sessionId,
        `(() => ({
          jobDescription: document.querySelector(
            '[data-testid="textarea-job-description"]',
          )?.value ?? "",
          industry: document.querySelector(
            '[data-testid="input-jd-industry"]',
          )?.value ?? "",
          seniorityLevel: document.querySelector(
            '[data-testid="input-jd-seniority"]',
          )?.value ?? "",
          requiredKeywords: document.querySelector(
            '[data-testid="textarea-jd-required-keywords"]',
          )?.value ?? "",
          preferredKeywords: document.querySelector(
            '[data-testid="textarea-jd-preferred-keywords"]',
          )?.value ?? "",
          generatedResume: document.querySelector(
            '[data-testid="textarea-generated-resume"]',
          )?.value ?? "",
          generatedCoverLetter: document.querySelector(
            '[data-testid="textarea-generated-coverLetter"]',
          )?.value ?? "",
          coverLetterAts: (() => {
            const panel = document.querySelector(
              '[data-testid="ats-panel-coverLetter"]',
            );
            return {
              score: panel?.querySelector('[role="progressbar"]')?.getAttribute(
                "aria-valuenow",
              ) ?? null,
              criticalHasKubernetes: panel?.querySelector(
                '[data-testid="ats-gap-group-critical"]',
              )?.textContent.includes("Kubernetes") ?? false,
              advisoryHasGraphQLAndFintech: (() => {
                const text = panel?.querySelector(
                  '[data-testid="ats-gap-group-advisory"]',
                )?.textContent ?? "";
                return text.includes("GraphQL") && text.includes("Fintech");
              })(),
            };
          })(),
        }))()`,
      ),
      {
        jobDescription: expectedDraft.jobDescription,
        ...expectedParsedJobDescription,
        generatedResume: expectedGenerated,
        generatedCoverLetter: expectedCoverLetter,
        coverLetterAts: {
          score: "87",
          criticalHasKubernetes: true,
          advisoryHasGraphQLAndFintech: true,
        },
      },
      "delayed hydration must restore parsed job details, generated results, and cover-letter ATS analysis",
    );

    const persistedDraft = await readWorkspaceDraft(client, sessionId);
    assert.equal(persistedDraft?.resumeText, expectedDraft.resume);
    assert.equal(
      persistedDraft?.jobDescriptionText,
      expectedDraft.jobDescription,
    );

    await reloadBrowserPage(client, sessionId);
    await waitForTextareas(client, sessionId, expectedDraft, 10_000);
    await waitForTestId(client, sessionId, "textarea-generated-resume");
    await waitForTestId(client, sessionId, "textarea-generated-coverLetter");
    await waitForTestId(client, sessionId, "ats-panel-coverLetter");
    assert.deepEqual(
      await evaluate(
        client,
        sessionId,
        `(() => ({
          industry: document.querySelector(
            '[data-testid="input-jd-industry"]',
          )?.value ?? "",
          seniorityLevel: document.querySelector(
            '[data-testid="input-jd-seniority"]',
          )?.value ?? "",
          requiredKeywords: document.querySelector(
            '[data-testid="textarea-jd-required-keywords"]',
          )?.value ?? "",
          preferredKeywords: document.querySelector(
            '[data-testid="textarea-jd-preferred-keywords"]',
          )?.value ?? "",
          generatedResume: document.querySelector(
            '[data-testid="textarea-generated-resume"]',
          )?.value ?? "",
          generatedCoverLetter: document.querySelector(
            '[data-testid="textarea-generated-coverLetter"]',
          )?.value ?? "",
          coverLetterAts: (() => {
            const panel = document.querySelector(
              '[data-testid="ats-panel-coverLetter"]',
            );
            return {
              score: panel?.querySelector('[role="progressbar"]')?.getAttribute(
                "aria-valuenow",
              ) ?? null,
              criticalHasKubernetes: panel?.querySelector(
                '[data-testid="ats-gap-group-critical"]',
              )?.textContent.includes("Kubernetes") ?? false,
              advisoryHasGraphQLAndFintech: (() => {
                const text = panel?.querySelector(
                  '[data-testid="ats-gap-group-advisory"]',
                )?.textContent ?? "";
                return text.includes("GraphQL") && text.includes("Fintech");
              })(),
            };
          })(),
        }))()`,
      ),
      {
        ...expectedParsedJobDescription,
        generatedResume: expectedGenerated,
        generatedCoverLetter: expectedCoverLetter,
        coverLetterAts: {
          score: "87",
          criticalHasKubernetes: true,
          advisoryHasGraphQLAndFintech: true,
        },
      },
      "parsed job details, generated results, and cover-letter ATS analysis must remain paired after reload",
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("recovers a generated library result after a quota-shaped save failure", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "generated-library-recovery-browser-"),
  );
  let browser;
  let client;
  let sessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId } = await launchBrowser(
      appUrl,
      browserProfile,
      storageRetryControllerDocumentScript,
    ));

    const sourceRecords = await seedSourceRecords(client, sessionId);
    await reloadPage(client, sessionId);
    await waitForTestId(client, sessionId, "select-active-profile");
    await installProviderMock(client, sessionId);
    assert.match(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="provider-setup-notice"]')?.textContent`,
      ),
      /Provider setup is required before parsing a role, generating drafts, or checking ATS fit/,
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="button-parse-job-description"]')?.disabled`,
      ),
      true,
    );

    await clickTestId(client, sessionId, "link-settings");
    await waitForTestId(client, sessionId, "input-api-key");
    await setControlValue(client, sessionId, "input-api-key", TEST_API_KEY);
    await clickTestId(client, sessionId, "button-save-settings");
    await waitForPageText(client, sessionId, "Provider settings saved");
    await clickTestId(client, sessionId, "link-back-workspace");
    await waitForTestId(client, sessionId, "button-parse-job-description");

    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="select-active-profile"]')?.value`,
      ),
      sourceRecords.profileId,
    );

    await setTextarea(
      client,
      sessionId,
      "textarea-job-description",
      "Senior frontend engineer building reliable TypeScript and React products.",
    );
    await clickTestId(client, sessionId, "button-parse-job-description");
    await waitForTestId(client, sessionId, "parsed-job-description");
    await waitForTestIdText(
      client,
      sessionId,
      "job-description-feedback",
      "parsed and saved",
    );

    await setStorageRetryMode(client, sessionId, "fail");
    await clickTestId(client, sessionId, "button-generate-resume");
    await waitForTestId(client, sessionId, "storage-recovery-alert");
    await waitForTestIdText(
      client,
      sessionId,
      "storage-recovery-alert",
      "Retry save tailored resume",
    );

    const alertText = await evaluate(
      client,
      sessionId,
      `document.querySelector('[data-testid="storage-recovery-alert"]')?.textContent`,
    );
    assert.match(
      alertText,
      /Your latest changes could not be saved because this browser’s storage is full\. Free space without clearing this site’s data, then retry\./,
    );
    assert.doesNotMatch(alertText, /Retry test storage failure/i);
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="generation-feedback-resume"]')?.textContent`,
      ),
      "This draft could not be saved in this browser.",
    );

    await setStorageRetryMode(client, sessionId, "success");
    await clickTestId(client, sessionId, "button-retry-draft-save");
    await waitForMissingTestId(client, sessionId, "storage-recovery-alert");
    await waitForTestIdText(
      client,
      sessionId,
      "generation-feedback-resume",
      "saved in this browser",
    );
    await clickTestId(client, sessionId, "link-library");
    await waitForTestId(client, sessionId, "button-new-profile");
    await clickTestId(client, sessionId, "library-tab-generations");
    await waitForTestIdText(
      client,
      sessionId,
      "library-tab-generations",
      "Generated results (1)",
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('#library-panel-generations')?.textContent.includes("Generated resume")`,
      ),
      true,
      "the recovered generation should be visible in the saved library",
    );

    const savedRecords = await evaluate(
      client,
      sessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) => {
        const store = createLocalStore();
        return {
          jobs: await store.listJobDescriptions(),
          generations: await store.listGenerations(),
        };
      })`,
    );
    assert.equal(savedRecords.jobs.length, 1);
    assert.equal(savedRecords.generations.length, 1);
    assert.equal(savedRecords.generations[0].type, "resume");
    assert.equal(
      savedRecords.generations[0].content,
      "Generated resume for Alex",
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("recovers a saved ATS report after a temporary generation-store failure", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "ats-report-recovery-browser-"),
  );
  let browser;
  let client;
  let sessionId;
  const submittedText = "PRIVATE ATS INPUT MUST NOT APPEAR IN RECOVERY UI";

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId } = await launchBrowser(
      appUrl,
      browserProfile,
      storageRetryControllerDocumentScript,
    ));

    const sourceRecords = await seedSourceRecords(client, sessionId);
    await reloadPage(client, sessionId);
    await waitForTestId(client, sessionId, "select-active-profile");
    await evaluate(
      client,
      sessionId,
      `new Promise((resolve, reject) => {
        const expected = ${JSON.stringify(sourceRecords.profileId)};
        const deadline = Date.now() + 5_000;
        const check = () => {
          const select = document.querySelector(
            '[data-testid="select-active-profile"]',
          );
          if (select && Array.from(select.options).some(({ value }) => value === expected)) {
            resolve(true);
            return;
          }
          if (Date.now() >= deadline) {
            reject(new Error("Timed out waiting for the saved profile option."));
            return;
          }
          setTimeout(check, 20);
        };
        check();
      })`,
    );
    await installProviderMock(client, sessionId);
    await evaluate(
      client,
      sessionId,
      `import("/src/lib/provider-settings.ts").then(({ providerSettingsStore }) => {
        providerSettingsStore.save({
          provider: "openai",
          apiKey: ${JSON.stringify(TEST_API_KEY)},
        });
        return true;
      })`,
    );
    await waitForMissingTestId(client, sessionId, "provider-setup-notice");
    await setSelectValue(
      client,
      sessionId,
      "select-active-profile",
      sourceRecords.profileId,
    );
    await setTextarea(
      client,
      sessionId,
      "textarea-resume",
      "Alex Candidate\nFrontend Engineer\nTypeScript and React",
    );

    await setTextarea(
      client,
      sessionId,
      "textarea-job-description",
      `Senior frontend engineer building reliable products. ${submittedText}`,
    );
    await clickTestId(client, sessionId, "button-parse-job-description");
    await waitForTestIdText(
      client,
      sessionId,
      "job-description-feedback",
      "parsed and saved",
    );
    await waitForEnabledTestId(
      client,
      sessionId,
      "button-generate-resume",
    );
    await clickTestId(client, sessionId, "button-generate-resume");
    await waitForTestId(client, sessionId, "textarea-generated-resume");
    await waitForTestIdText(
      client,
      sessionId,
      "generation-feedback-resume",
      "saved in this browser",
    );

    // The generated result is already local. Only the later ATS metadata write
    // fails, so recovery must update this record rather than create another one
    // or request a second provider analysis.
    await setStorageRetryMode(client, sessionId, "fail");
    await clickTestId(client, sessionId, "button-analyze-ats-resume");
    await waitForTestIdText(
      client,
      sessionId,
      "storage-recovery-alert",
      "Retry save resume analysis",
    );
    await waitForTestIdText(
      client,
      sessionId,
      "ats-feedback-resume",
      "could not be saved",
    );
    const failedSaveState = await evaluate(
      client,
      sessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) => {
        const generation = (await createLocalStore().listGenerations())[0];
        return {
          atsReport: generation?.atsReport ?? null,
          providerAtsRequests: window.__providerMock.requests.filter(
            ({ operation }) => operation === "ats",
          ).length,
          recoveryText: document.querySelector('[data-testid="storage-recovery-alert"]')?.textContent ?? "",
          atsFeedback: document.querySelector('[data-testid="ats-feedback-resume"]')?.textContent ?? "",
          atsPanel: document.querySelector('[data-testid="ats-panel-resume"]')?.textContent ?? "",
        };
      })`,
    );
    assert.equal(failedSaveState.atsReport, null);
    assert.equal(failedSaveState.providerAtsRequests, 1);
    assert.doesNotMatch(failedSaveState.recoveryText, new RegExp(submittedText));
    assert.doesNotMatch(failedSaveState.atsFeedback, new RegExp(submittedText));
    assert.doesNotMatch(failedSaveState.atsPanel, new RegExp(submittedText));

    await reloadPage(client, sessionId, {
      resumeText: "Alex Candidate\nFrontend Engineer\nTypeScript and React",
      jobDescriptionText: `Senior frontend engineer building reliable products. ${submittedText}`,
    });
    await waitForTestIdText(
      client,
      sessionId,
      "storage-recovery-alert",
      "Retry save resume analysis",
    );
    await installProviderMock(client, sessionId);
    await evaluate(
      client,
      sessionId,
      `import("/src/lib/provider-settings.ts").then(({ providerSettingsStore }) => {
        providerSettingsStore.save({
          provider: "openai",
          apiKey: ${JSON.stringify(TEST_API_KEY)},
        });
        return true;
      })`,
    );
    await waitForMissingTestId(client, sessionId, "provider-setup-notice");
    const restoredRecoveryState = await evaluate(
      client,
      sessionId,
      `(() => {
        const raw = sessionStorage.getItem("draftline-pending-ats-recovery");
        return {
          raw,
          hasResumeText: raw?.includes("Alex Candidate") ?? false,
          hasJobDescriptionText: raw?.includes(${JSON.stringify(submittedText)}) ?? false,
          hasDiscardAction: Boolean(
            document.querySelector('[data-testid="button-discard-ats-recovery"]'),
          ),
        };
      })()`,
    );
    assert.equal(restoredRecoveryState.hasResumeText, false);
    assert.equal(restoredRecoveryState.hasJobDescriptionText, false);
    assert.equal(restoredRecoveryState.hasDiscardAction, true);

    await setStorageRetryMode(client, sessionId, "success");
    await clickTestId(client, sessionId, "button-retry-draft-save");
    await waitForMissingTestId(client, sessionId, "storage-recovery-alert");
    await waitForTestIdText(
      client,
      sessionId,
      "ats-feedback-resume",
      "analysis saved",
    );
    await waitForTestId(client, sessionId, "ats-report");
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `window.__providerMock.requests.filter(({ operation }) => operation === "ats").length`,
      ),
      0,
      "the local retry after refresh must not request another ATS analysis",
    );

    await setStorageRetryMode(client, sessionId, "fail");
    await clickTestId(client, sessionId, "button-analyze-ats-resume");
    await waitForTestId(client, sessionId, "button-discard-ats-recovery");
    await clickTestId(client, sessionId, "button-discard-ats-recovery");
    await waitForMissingTestId(client, sessionId, "storage-recovery-alert");
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `sessionStorage.getItem("draftline-pending-ats-recovery")`,
      ),
      null,
      "discarding ATS recovery must remove the refresh-persistent state",
    );

    const recoveredRecord = await evaluate(
      client,
      sessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) => {
        const generations = await createLocalStore().listGenerations();
        return {
          count: generations.length,
          type: generations[0]?.type,
          content: generations[0]?.content,
          report: generations[0]?.atsReport ?? null,
        };
      })`,
    );
    assert.deepEqual(recoveredRecord, {
      count: 1,
      type: "resume",
      content: "Generated resume for Alex",
      report: {
        matchScore: 87,
        missingCritical: ["Kubernetes"],
        missingPreferred: ["GraphQL"],
        inferredIndustryGaps: ["Fintech"],
      },
    });

    await clickTestId(client, sessionId, "link-library");
    await waitForTestId(client, sessionId, "button-new-profile");
    await clickTestId(client, sessionId, "library-tab-generations");
    await waitForTestIdText(
      client,
      sessionId,
      "library-tab-generations",
      "Generated results (1)",
    );
    await clickTestId(client, sessionId, "link-back-workspace");
    await waitForTestId(client, sessionId, "textarea-generated-resume");
    await waitForTestId(client, sessionId, "ats-report");
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="ats-panel-resume"]')?.textContent.includes("Saved locally")`,
      ),
      true,
    );

    await reloadPage(client, sessionId, {
      resumeText: "Alex Candidate\nFrontend Engineer\nTypeScript and React",
      jobDescriptionText: `Senior frontend engineer building reliable products. ${submittedText}`,
    });
    await waitForTestId(client, sessionId, "textarea-generated-resume");
    await waitForTestId(client, sessionId, "ats-report");
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="ats-panel-resume"]')?.textContent.includes("Saved locally")`,
      ),
      true,
      "the recovered ATS report must remain visible after reload",
    );
    const restoredAtsPanel = await evaluate(
      client,
      sessionId,
      `document.querySelector('[data-testid="ats-panel-resume"]')?.textContent ?? ""`,
    );
    assert.doesNotMatch(restoredAtsPanel, new RegExp(submittedText));
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("clears a saved resume ATS report when the resume is revised", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "resume-ats-revision-browser-"),
  );
  let browser;
  let client;
  let sessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId } = await launchBrowser(
      appUrl,
      browserProfile,
      storageRetryControllerDocumentScript,
    ));

    const sourceRecords = await seedSourceRecords(client, sessionId);
    await reloadPage(client, sessionId);
    await waitForTestId(client, sessionId, "select-active-profile");
    await installProviderMock(client, sessionId);
    await clickTestId(client, sessionId, "link-settings");
    await waitForTestId(client, sessionId, "input-api-key");
    await setControlValue(client, sessionId, "input-api-key", TEST_API_KEY);
    await clickTestId(client, sessionId, "button-save-settings");
    await waitForPageText(client, sessionId, "Provider settings saved");
    await clickTestId(client, sessionId, "link-back-workspace");
    await waitForTestId(client, sessionId, "select-active-profile");
    await waitForTestId(client, sessionId, "button-parse-job-description");

    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="select-active-profile"]')?.value`,
      ),
      sourceRecords.profileId,
    );
    await setTextarea(
      client,
      sessionId,
      "textarea-resume",
      "Alex Candidate\nFrontend Engineer\nTypeScript and React",
    );
    await setTextarea(
      client,
      sessionId,
      "textarea-job-description",
      "Senior frontend engineer building reliable TypeScript and React products.",
    );
    await clickTestId(client, sessionId, "button-parse-job-description");
    await waitForTestId(client, sessionId, "parsed-job-description");
    await waitForTestIdText(
      client,
      sessionId,
      "job-description-feedback",
      "parsed and saved",
    );

    await waitForEnabledTestId(client, sessionId, "button-generate-resume");
    await clickTestId(client, sessionId, "button-generate-resume");
    await waitForTestId(client, sessionId, "textarea-generated-resume");
    await waitForTestIdText(
      client,
      sessionId,
      "generation-feedback-resume",
      "saved in this browser",
    );
    await clickTestId(client, sessionId, "button-analyze-ats-resume");
    await waitForTestId(client, sessionId, "ats-report");
    await waitForTestIdText(
      client,
      sessionId,
      "ats-feedback-resume",
      "analysis saved",
    );

    const originalContent = await readGeneratedValue(
      client,
      sessionId,
      "resume",
    );
    const originalRecord = await evaluate(
      client,
      sessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) => {
        const generations = await createLocalStore().listGenerations();
        const generation = generations.find(({ type }) => type === "resume");
        return {
          content: generation?.content,
          hasReport: Boolean(generation?.atsReport),
        };
      })`,
    );
    assert.deepEqual(originalRecord, {
      content: originalContent,
      hasReport: true,
    });

    const revisedContent =
      "Revised resume with a stronger platform engineering focus.";
    await setControlValue(
      client,
      sessionId,
      "textarea-generated-resume",
      revisedContent,
    );
    await waitForTestId(client, sessionId, "ats-unsaved-resume");
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="ats-report"]') === null`,
      ),
      true,
      "the saved report must be hidden while the revised resume is unsaved",
    );
    await clickTestId(client, sessionId, "button-save-generated-resume");
    await waitForTestIdText(
      client,
      sessionId,
      "generation-feedback-resume",
      "Your edits were saved locally",
    );

    const revisedRecordWithoutAnalysis = await evaluate(
      client,
      sessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) => {
        const generations = await createLocalStore().listGenerations();
        const generation = generations.find(({ type }) => type === "resume");
        return {
          content: generation?.content,
          atsReport: generation?.atsReport ?? null,
          hasReportProperty: generation ? "atsReport" in generation : false,
        };
      })`,
    );
    assert.deepEqual(revisedRecordWithoutAnalysis, {
      content: revisedContent,
      atsReport: null,
      hasReportProperty: false,
    });
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="ats-report"]') === null`,
      ),
      true,
      "the old report must stay hidden until the revised resume is analyzed",
    );

    await clickTestId(client, sessionId, "button-analyze-ats-resume");
    await waitForTestId(client, sessionId, "ats-report");
    await waitForTestIdText(
      client,
      sessionId,
      "ats-feedback-resume",
      "analysis saved",
    );
    const atsRequests = await evaluate(
      client,
      sessionId,
      `window.__providerMock.requests.filter(({ operation }) => operation === "ats")`,
    );
    assert.equal(atsRequests.length, 2);
    assert.equal(
      atsRequests.at(-1).body.generatedContent,
      revisedContent,
      "fresh ATS analysis must use the revised resume",
    );

    const revisedRecordWithAnalysis = await evaluate(
      client,
      sessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) => {
        const generations = await createLocalStore().listGenerations();
        const generation = generations.find(({ type }) => type === "resume");
        return {
          content: generation?.content,
          report: generation?.atsReport ?? null,
        };
      })`,
    );
    assert.deepEqual(revisedRecordWithAnalysis, {
      content: revisedContent,
      report: {
        matchScore: 87,
        missingCritical: ["Kubernetes"],
        missingPreferred: ["GraphQL"],
        inferredIndustryGaps: ["Fintech"],
      },
    });
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("clears a saved cover-letter ATS report when the letter is revised", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "cover-letter-ats-revision-browser-"),
  );
  let browser;
  let client;
  let sessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId } = await launchBrowser(
      appUrl,
      browserProfile,
      storageRetryControllerDocumentScript,
    ));

    const sourceRecords = await seedSourceRecords(client, sessionId);
    await reloadPage(client, sessionId);
    await waitForTestId(client, sessionId, "select-active-profile");
    await installProviderMock(client, sessionId);
    await clickTestId(client, sessionId, "link-settings");
    await waitForTestId(client, sessionId, "input-api-key");
    await setControlValue(client, sessionId, "input-api-key", TEST_API_KEY);
    await clickTestId(client, sessionId, "button-save-settings");
    await waitForPageText(client, sessionId, "Provider settings saved");
    await clickTestId(client, sessionId, "link-back-workspace");
    await waitForTestId(client, sessionId, "select-active-profile");
    await waitForTestId(client, sessionId, "button-parse-job-description");

    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="select-active-profile"]')?.value`,
      ),
      sourceRecords.profileId,
    );
    await setTextarea(
      client,
      sessionId,
      "textarea-resume",
      "Alex Candidate\nFrontend Engineer\nTypeScript and React",
    );
    await setTextarea(
      client,
      sessionId,
      "textarea-job-description",
      "Senior frontend engineer building reliable TypeScript and React products.",
    );
    await clickTestId(client, sessionId, "button-parse-job-description");
    await waitForTestId(client, sessionId, "parsed-job-description");
    await waitForTestIdText(
      client,
      sessionId,
      "job-description-feedback",
      "parsed and saved",
    );

    await waitForEnabledTestId(
      client,
      sessionId,
      "button-generate-coverLetter",
    );
    await clickTestId(client, sessionId, "button-generate-coverLetter");
    await waitForTestId(client, sessionId, "textarea-generated-coverLetter");
    await waitForTestIdText(
      client,
      sessionId,
      "generation-feedback-coverLetter",
      "saved in this browser",
    );
    await clickTestId(client, sessionId, "button-analyze-ats-coverLetter");
    await waitForTestId(client, sessionId, "ats-report");
    await waitForTestIdText(
      client,
      sessionId,
      "ats-feedback-coverLetter",
      "analysis saved",
    );

    const originalContent = await readGeneratedValue(
      client,
      sessionId,
      "coverLetter",
    );
    const originalRecord = await evaluate(
      client,
      sessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) => {
        const generations = await createLocalStore().listGenerations();
        const generation = generations.find(({ type }) => type === "coverLetter");
        return {
          content: generation?.content,
          hasReport: Boolean(generation?.atsReport),
        };
      })`,
    );
    assert.deepEqual(originalRecord, {
      content: originalContent,
      hasReport: true,
    });

    const revisedContent =
      "Revised cover letter with a stronger platform engineering focus.";
    await setControlValue(
      client,
      sessionId,
      "textarea-generated-coverLetter",
      revisedContent,
    );
    await waitForTestId(client, sessionId, "ats-unsaved-coverLetter");
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="ats-report"]') === null`,
      ),
      true,
      "the saved report must be hidden while the revised letter is unsaved",
    );
    await clickTestId(
      client,
      sessionId,
      "button-save-generated-coverLetter",
    );
    await waitForTestIdText(
      client,
      sessionId,
      "generation-feedback-coverLetter",
      "Your edits were saved locally",
    );

    const revisedRecordWithoutAnalysis = await evaluate(
      client,
      sessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) => {
        const generations = await createLocalStore().listGenerations();
        const generation = generations.find(({ type }) => type === "coverLetter");
        return {
          content: generation?.content,
          atsReport: generation?.atsReport ?? null,
          hasReportProperty: generation ? "atsReport" in generation : false,
        };
      })`,
    );
    assert.deepEqual(revisedRecordWithoutAnalysis, {
      content: revisedContent,
      atsReport: null,
      hasReportProperty: false,
    });
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="ats-report"]') === null`,
      ),
      true,
      "the old report must stay hidden until the revised letter is analyzed",
    );

    await reloadPage(client, sessionId, {
      resumeText: "Alex Candidate\nFrontend Engineer\nTypeScript and React",
      jobDescriptionText:
        "Senior frontend engineer building reliable TypeScript and React products.",
    });
    await waitForTestId(client, sessionId, "textarea-generated-coverLetter");
    await waitForMissingTestId(client, sessionId, "ats-report");
    assert.deepEqual(
      await evaluate(
        client,
        sessionId,
        `(() => ({
          content: document.querySelector(
            '[data-testid="textarea-generated-coverLetter"]',
          )?.value ?? null,
          score: document.querySelector(
            '[data-testid="ats-panel-coverLetter"] [role="progressbar"]',
          )?.getAttribute("aria-valuenow") ?? null,
          containsEarlierGap: document.querySelector(
            '[data-testid="ats-panel-coverLetter"]',
          )?.textContent.includes("Kubernetes") ?? false,
        }))()`,
      ),
      {
        content: revisedContent,
        score: null,
        containsEarlierGap: false,
      },
      "reload must keep the revised cover letter without the old ATS report",
    );
    assert.deepEqual(
      await evaluate(
        client,
        sessionId,
        `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) => {
          const generation = (await createLocalStore().listGenerations()).find(
            ({ type }) => type === "coverLetter",
          );
          return {
            content: generation?.content,
            atsReport: generation?.atsReport ?? null,
            hasReportProperty: generation ? "atsReport" in generation : false,
          };
        })`,
      ),
      {
        content: revisedContent,
        atsReport: null,
        hasReportProperty: false,
      },
      "reload must restore the revised cover letter without persisted ATS metadata",
    );

    // Provider settings and the browser mock are intentionally transient, so
    // restore them before proving that a fresh post-reload analysis uses the
    // revised cover-letter content.
    await installProviderMock(client, sessionId);
    await clickTestId(client, sessionId, "link-settings");
    await waitForTestId(client, sessionId, "input-api-key");
    await setControlValue(client, sessionId, "input-api-key", TEST_API_KEY);
    await clickTestId(client, sessionId, "button-save-settings");
    await waitForPageText(client, sessionId, "Provider settings saved");
    await clickTestId(client, sessionId, "link-back-workspace");
    await waitForTestId(client, sessionId, "button-analyze-ats-coverLetter");
    await clickTestId(client, sessionId, "button-analyze-ats-coverLetter");
    await waitForTestId(client, sessionId, "ats-report");
    await waitForTestIdText(
      client,
      sessionId,
      "ats-feedback-coverLetter",
      "analysis saved",
    );
    const atsRequests = await evaluate(
      client,
      sessionId,
      `window.__providerMock.requests.filter(({ operation }) => operation === "ats")`,
    );
    assert.equal(atsRequests.length, 1);
    assert.equal(
      atsRequests.at(-1).body.generatedContent,
      revisedContent,
      "fresh ATS analysis must use the revised cover letter",
    );

    const revisedRecordWithAnalysis = await evaluate(
      client,
      sessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) => {
        const generations = await createLocalStore().listGenerations();
        const generation = generations.find(({ type }) => type === "coverLetter");
        return {
          content: generation?.content,
          report: generation?.atsReport ?? null,
        };
      })`,
    );
    assert.deepEqual(revisedRecordWithAnalysis, {
      content: revisedContent,
      report: {
        matchScore: 87,
        missingCritical: ["Kubernetes"],
        missingPreferred: ["GraphQL"],
        inferredIndustryGaps: ["Fintech"],
      },
    });
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("does not reuse an earlier ATS report when a cover letter is regenerated", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "cover-letter-regeneration-browser-"),
  );
  let browser;
  let client;
  let sessionId;

  const originalContent =
    "Original cover letter with the earlier ATS analysis.";
  const regeneratedContent =
    "Regenerated cover letter with new evidence and no prior ATS analysis.";
  const expectedAtsReport = {
    matchScore: 87,
    missingCritical: ["Kubernetes"],
    missingPreferred: ["GraphQL"],
    inferredIndustryGaps: ["Fintech"],
  };
  const expectedDraft = {
    resumeText: "Alex Candidate\nFrontend Engineer\nTypeScript and React",
    jobDescriptionText:
      "Senior frontend engineer building reliable TypeScript and React products.",
  };

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId } = await launchBrowser(
      appUrl,
      browserProfile,
      storageRetryControllerDocumentScript,
    ));

    const sourceRecords = await seedSourceRecords(client, sessionId);
    await reloadPage(client, sessionId);
    await waitForTestId(client, sessionId, "select-active-profile");
    await installProviderMock(client, sessionId);
    await setProviderMockModes(client, sessionId, {
      generateContents: [originalContent, regeneratedContent],
    });
    await clickTestId(client, sessionId, "link-settings");
    await waitForTestId(client, sessionId, "input-api-key");
    await setControlValue(client, sessionId, "input-api-key", TEST_API_KEY);
    await clickTestId(client, sessionId, "button-save-settings");
    await waitForPageText(client, sessionId, "Provider settings saved");
    await clickTestId(client, sessionId, "link-back-workspace");
    await waitForTestId(client, sessionId, "button-parse-job-description");

    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="select-active-profile"]')?.value`,
      ),
      sourceRecords.profileId,
    );
    await setTextarea(
      client,
      sessionId,
      "textarea-resume",
      expectedDraft.resumeText,
    );
    await setTextarea(
      client,
      sessionId,
      "textarea-job-description",
      expectedDraft.jobDescriptionText,
    );
    await clickTestId(client, sessionId, "button-parse-job-description");
    await waitForTestId(client, sessionId, "parsed-job-description");
    await waitForTestIdText(
      client,
      sessionId,
      "job-description-feedback",
      "parsed and saved",
    );

    await waitForEnabledTestId(
      client,
      sessionId,
      "button-generate-coverLetter",
    );
    await clickTestId(client, sessionId, "button-generate-coverLetter");
    await waitForGeneratedValue(
      client,
      sessionId,
      "coverLetter",
      originalContent,
    );
    await waitForTestIdText(
      client,
      sessionId,
      "generation-feedback-coverLetter",
      "saved in this browser",
    );
    await clickTestId(client, sessionId, "button-analyze-ats-coverLetter");
    await waitForTestId(client, sessionId, "ats-report");
    await waitForTestIdText(
      client,
      sessionId,
      "ats-feedback-coverLetter",
      "analysis saved",
    );

    const originalRecord = await evaluate(
      client,
      sessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) => {
        const generation = (await createLocalStore().listGenerations())
          .find(({ type, content }) =>
            type === "coverLetter" && content === ${JSON.stringify(originalContent)}
          );
        return {
          content: generation?.content,
          report: generation?.atsReport ?? null,
        };
      })`,
    );
    assert.deepEqual(originalRecord, {
      content: originalContent,
      report: expectedAtsReport,
    });

    await clickTestId(
      client,
      sessionId,
      "button-reset-generated-coverLetter",
    );
    await waitForTestId(client, sessionId, "button-generate-coverLetter");
    await clickTestId(client, sessionId, "button-generate-coverLetter");
    await waitForGeneratedValue(
      client,
      sessionId,
      "coverLetter",
      regeneratedContent,
    );
    await waitForMissingTestId(client, sessionId, "ats-report");
    assert.deepEqual(
      await evaluate(
        client,
        sessionId,
        `(() => {
          const panel = document.querySelector('[data-testid="ats-panel-coverLetter"]');
          return {
            content: document.querySelector(
              '[data-testid="textarea-generated-coverLetter"]',
            )?.value ?? null,
            score: panel?.querySelector('[role="progressbar"]')?.getAttribute(
              "aria-valuenow",
            ) ?? null,
            containsEarlierGap: panel?.textContent.includes("Kubernetes") ?? false,
          };
        })()`,
      ),
      {
        content: regeneratedContent,
        score: null,
        containsEarlierGap: false,
      },
      "regeneration must clear the earlier ATS report from the visible draft",
    );

    const generationsAfterRegeneration = await evaluate(
      client,
      sessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) =>
        (await createLocalStore().listGenerations())
          .filter(({ type }) => type === "coverLetter")
          .map(({ content, atsReport }) => ({
            content,
            report: atsReport ?? null,
          }))
          .sort((left, right) => left.content.localeCompare(right.content))
      )`,
    );
    assert.deepEqual(generationsAfterRegeneration, [
      { content: originalContent, report: expectedAtsReport },
      { content: regeneratedContent, report: null },
    ]);

    await reloadPage(client, sessionId, expectedDraft);
    await waitForTestId(client, sessionId, "textarea-generated-coverLetter");
    await waitForMissingTestId(client, sessionId, "ats-report");
    assert.deepEqual(
      await evaluate(
        client,
        sessionId,
        `(() => ({
          content: document.querySelector(
            '[data-testid="textarea-generated-coverLetter"]',
          )?.value ?? null,
          score: document.querySelector(
            '[data-testid="ats-panel-coverLetter"] [role="progressbar"]',
          )?.getAttribute("aria-valuenow") ?? null,
          containsEarlierGap: document.querySelector(
            '[data-testid="ats-panel-coverLetter"]',
          )?.textContent.includes("Kubernetes") ?? false,
        }))()`,
      ),
      {
        content: regeneratedContent,
        score: null,
        containsEarlierGap: false,
      },
      "reload must restore the regenerated content without the earlier ATS report",
    );

    const generationsAfterReload = await evaluate(
      client,
      sessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) =>
        (await createLocalStore().listGenerations())
          .filter(({ type }) => type === "coverLetter")
          .map(({ content, atsReport }) => ({
            content,
            report: atsReport ?? null,
          }))
          .sort((left, right) => left.content.localeCompare(right.content))
      )`,
    );
    assert.deepEqual(
      generationsAfterReload,
      generationsAfterRegeneration,
      "reload must preserve each generation's content/report pairing",
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("does not reuse an earlier ATS report when a resume is regenerated", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "resume-regeneration-browser-"),
  );
  let browser;
  let client;
  let sessionId;

  const originalContent =
    "Original resume with the earlier ATS analysis.";
  const regeneratedContent =
    "Regenerated resume with new evidence and no prior ATS analysis.";
  const expectedAtsReport = {
    matchScore: 87,
    missingCritical: ["Kubernetes"],
    missingPreferred: ["GraphQL"],
    inferredIndustryGaps: ["Fintech"],
  };
  const expectedDraft = {
    resumeText: "Alex Candidate\nFrontend Engineer\nTypeScript and React",
    jobDescriptionText:
      "Senior frontend engineer building reliable TypeScript and React products.",
  };

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId } = await launchBrowser(
      appUrl,
      browserProfile,
      storageRetryControllerDocumentScript,
    ));

    const sourceRecords = await seedSourceRecords(client, sessionId);
    await reloadPage(client, sessionId);
    await waitForTestId(client, sessionId, "select-active-profile");
    await installProviderMock(client, sessionId);
    await setProviderMockModes(client, sessionId, {
      generateContents: [originalContent, regeneratedContent],
    });
    await clickTestId(client, sessionId, "link-settings");
    await waitForTestId(client, sessionId, "input-api-key");
    await setControlValue(client, sessionId, "input-api-key", TEST_API_KEY);
    await clickTestId(client, sessionId, "button-save-settings");
    await waitForPageText(client, sessionId, "Provider settings saved");
    await clickTestId(client, sessionId, "link-back-workspace");
    await waitForTestId(client, sessionId, "button-parse-job-description");

    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="select-active-profile"]')?.value`,
      ),
      sourceRecords.profileId,
    );
    await setTextarea(
      client,
      sessionId,
      "textarea-resume",
      expectedDraft.resumeText,
    );
    await setTextarea(
      client,
      sessionId,
      "textarea-job-description",
      expectedDraft.jobDescriptionText,
    );
    await clickTestId(client, sessionId, "button-parse-job-description");
    await waitForTestId(client, sessionId, "parsed-job-description");
    await waitForTestIdText(
      client,
      sessionId,
      "job-description-feedback",
      "parsed and saved",
    );

    await waitForEnabledTestId(
      client,
      sessionId,
      "button-generate-resume",
    );
    await clickTestId(client, sessionId, "button-generate-resume");
    await waitForGeneratedValue(
      client,
      sessionId,
      "resume",
      originalContent,
    );
    await waitForTestIdText(
      client,
      sessionId,
      "generation-feedback-resume",
      "saved in this browser",
    );
    await clickTestId(client, sessionId, "button-analyze-ats-resume");
    await waitForTestId(client, sessionId, "ats-report");
    await waitForTestIdText(
      client,
      sessionId,
      "ats-feedback-resume",
      "analysis saved",
    );

    const originalRecord = await evaluate(
      client,
      sessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) => {
        const generation = (await createLocalStore().listGenerations())
          .find(({ type, content }) =>
            type === "resume" && content === ${JSON.stringify(originalContent)}
          );
        return {
          content: generation?.content,
          report: generation?.atsReport ?? null,
        };
      })`,
    );
    assert.deepEqual(originalRecord, {
      content: originalContent,
      report: expectedAtsReport,
    });

    await clickTestId(
      client,
      sessionId,
      "button-reset-generated-resume",
    );
    await waitForTestId(client, sessionId, "button-generate-resume");
    await clickTestId(client, sessionId, "button-generate-resume");
    await waitForGeneratedValue(
      client,
      sessionId,
      "resume",
      regeneratedContent,
    );
    await waitForMissingTestId(client, sessionId, "ats-report");
    assert.deepEqual(
      await evaluate(
        client,
        sessionId,
        `(() => {
          const panel = document.querySelector('[data-testid="ats-panel-resume"]');
          return {
            content: document.querySelector(
              '[data-testid="textarea-generated-resume"]',
            )?.value ?? null,
            score: panel?.querySelector('[role="progressbar"]')?.getAttribute(
              "aria-valuenow",
            ) ?? null,
            containsEarlierGap: panel?.textContent.includes("Kubernetes") ?? false,
          };
        })()`,
      ),
      {
        content: regeneratedContent,
        score: null,
        containsEarlierGap: false,
      },
      "regeneration must clear the earlier ATS report from the visible draft",
    );

    const generationsAfterRegeneration = await evaluate(
      client,
      sessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) =>
        (await createLocalStore().listGenerations())
          .filter(({ type }) => type === "resume")
          .map(({ content, atsReport }) => ({
            content,
            report: atsReport ?? null,
          }))
          .sort((left, right) => left.content.localeCompare(right.content))
      )`,
    );
    assert.deepEqual(generationsAfterRegeneration, [
      { content: originalContent, report: expectedAtsReport },
      { content: regeneratedContent, report: null },
    ]);

    await reloadPage(client, sessionId, expectedDraft);
    await waitForTestId(client, sessionId, "textarea-generated-resume");
    await waitForMissingTestId(client, sessionId, "ats-report");
    assert.deepEqual(
      await evaluate(
        client,
        sessionId,
        `(() => ({
          content: document.querySelector(
            '[data-testid="textarea-generated-resume"]',
          )?.value ?? null,
          score: document.querySelector(
            '[data-testid="ats-panel-resume"] [role="progressbar"]',
          )?.getAttribute("aria-valuenow") ?? null,
          containsEarlierGap: document.querySelector(
            '[data-testid="ats-panel-resume"]',
          )?.textContent.includes("Kubernetes") ?? false,
        }))()`,
      ),
      {
        content: regeneratedContent,
        score: null,
        containsEarlierGap: false,
      },
      "reload must restore the regenerated content without the earlier ATS report",
    );

    const generationsAfterReload = await evaluate(
      client,
      sessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) =>
        (await createLocalStore().listGenerations())
          .filter(({ type }) => type === "resume")
          .map(({ content, atsReport }) => ({
            content,
            report: atsReport ?? null,
          }))
          .sort((left, right) => left.content.localeCompare(right.content))
      )`,
    );
    assert.deepEqual(
      generationsAfterReload,
      generationsAfterRegeneration,
      "reload must preserve each generation's content/report pairing",
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("does not duplicate a resume when recovery is clicked repeatedly", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "duplicate-recovery-browser-"),
  );
  let browser;
  let client;
  let sessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId } = await launchBrowser(
      appUrl,
      browserProfile,
      storageRetryControllerDocumentScript,
    ));
    await waitForTestId(client, sessionId, "textarea-resume");

    await seedProfileOnly(client, sessionId);
    await reloadPage(client, sessionId);
    await waitForTestId(client, sessionId, "select-active-profile");
    const resumeText =
      "Alex Candidate\nFrontend Engineer\nTypeScript and React";
    await setTextarea(client, sessionId, "textarea-resume", resumeText);
    await waitForWorkspaceDraft(client, sessionId, {
      resumeText,
      jobDescriptionText: "",
    });
    await setStorageRetryMode(client, sessionId, "fail");
    await clickTestId(client, sessionId, "button-save-resume");
    await waitForTestId(client, sessionId, "storage-recovery-alert");
    await waitForTestIdText(
      client,
      sessionId,
      "storage-recovery-alert",
      "Retry resume save",
    );

    await setStorageRetryMode(client, sessionId, "delay");
    await evaluate(
      client,
      sessionId,
      `(() => {
        const button = document.querySelector('[data-testid="button-retry-draft-save"]');
        if (!button) throw new Error("Recovery button was not found.");
        button.click();
        button.click();
        return true;
      })()`,
    );
    await evaluate(
      client,
      sessionId,
      `new Promise((resolve, reject) => {
        const deadline = Date.now() + 5_000;
        const check = () => {
          if (window.__storageRetryTest?.pendingTransactions.length) {
            resolve(true);
            return;
          }
          if (Date.now() >= deadline) {
            reject(new Error("Timed out waiting for the delayed recovery save."));
            return;
          }
          setTimeout(check, 20);
        };
        check();
      })`,
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `window.__storageRetryTest.writeAttempts`,
      ),
      1,
      "repeated recovery clicks must share one write attempt",
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `Boolean(document.querySelector('[data-testid="storage-recovery-alert"]'))`,
      ),
      true,
      "the recovery banner must remain until the retry succeeds",
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="button-retry-draft-save"]')?.textContent`,
      ),
      "Retrying…",
      "the recovery action should show that the retry is in progress",
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="button-retry-draft-save"]')?.disabled`,
      ),
      true,
      "the recovery action should be disabled while retrying",
    );

    await releaseStorageRetry(client, sessionId);
    await waitForMissingTestId(client, sessionId, "storage-recovery-alert");
    const records = await evaluate(
      client,
      sessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) => {
        const store = createLocalStore();
        return {
          profiles: await store.listProfiles(),
          resumes: await store.listResumes(),
          jobs: await store.listJobDescriptions(),
          generations: await store.listGenerations(),
        };
      })`,
    );
    assert.equal(records.profiles.length, 1);
    assert.equal(records.resumes.length, 1);
    assert.equal(records.jobs.length, 0);
    assert.equal(records.generations.length, 0);
    assert.equal(records.resumes[0].rawText, resumeText);
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

const disableBroadcastChannelDocumentScript = `(() => {
  Object.defineProperty(window, "BroadcastChannel", {
    configurable: true,
    value: undefined,
  });
})()`;

async function runDraftConflictScenario({
  disableBroadcastChannel = false,
} = {}) {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(
      tmpdir(),
      disableBroadcastChannel
        ? "draft-conflict-storage-browser-"
        : "draft-conflict-browser-",
    ),
  );
  const documentScript = disableBroadcastChannel
    ? disableBroadcastChannelDocumentScript
    : undefined;
  let browser;
  let client;
  let firstSessionId;
  let secondSessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({
      browser,
      client,
      sessionId: firstSessionId,
    } = await launchBrowser(appUrl, browserProfile, documentScript));
    assert.equal(
      await evaluate(client, firstSessionId, "typeof BroadcastChannel"),
      disableBroadcastChannel ? "undefined" : "function",
    );

    // Seed both the source record and the initial committed draft before the
    // second tab opens, so both tabs hydrate from the same browser-local base.
    await seedSourceRecords(client, firstSessionId);
    await reloadPage(client, firstSessionId);
    await waitForTestId(client, firstSessionId, "select-active-profile");
    const initialDraft = {
      resume: "Alex Candidate\nFrontend Engineer\nTypeScript and React",
      jobDescription: "",
    };
    await waitForTextareas(client, firstSessionId, initialDraft);

    ({ sessionId: secondSessionId } = await openBrowserTab(
      client,
      appUrl,
      documentScript,
    ));
    await waitForTestId(client, secondSessionId, "select-active-profile");
    await waitForTextareas(client, secondSessionId, initialDraft);
    assert.equal(
      await evaluate(client, secondSessionId, "typeof BroadcastChannel"),
      disableBroadcastChannel ? "undefined" : "function",
    );
    // Hydration must establish the existing draft as the committed baseline,
    // rather than scheduling a redundant save that could race another tab.
    await waitForMissingTestId(
      client,
      secondSessionId,
      "button-use-newer-draft",
    );
    if (disableBroadcastChannel) {
      await evaluate(
        client,
        secondSessionId,
        `(() => {
          window.__draftStorageSignal = new Promise((resolve) => {
            window.addEventListener("storage", (event) => {
              if (
                event.key === "draftline-local:workspace-draft:updated" &&
                event.newValue
              ) {
                resolve(event.newValue);
              }
            });
          });
          return true;
        })()`,
      );
    } else {
      await evaluate(
        client,
        secondSessionId,
        `(() => {
          window.__draftBroadcastMessages = [];
          window.__draftBroadcastSpy = new BroadcastChannel("draftline-local:workspace-draft");
          window.__draftBroadcastSpy.onmessage = (event) => {
            window.__draftBroadcastMessages.push(event.data);
          };
          return true;
        })()`,
      );
    }

    // An edit in the first tab is committed through the same local-store API
    // used by the app and reaches the idle second tab through the real
    // The preferred BroadcastChannel path is covered alongside the storage
    // signal fallback when the channel is unavailable.
    const committedFromFirstTab = {
      resume: "Committed from the first workspace tab",
      jobDescription: "",
    };
    await setTextarea(
      client,
      firstSessionId,
      "textarea-resume",
      committedFromFirstTab.resume,
    );
    await saveWorkspaceDraftFromTab(client, firstSessionId, {
      resumeText: committedFromFirstTab.resume,
      jobDescriptionText: committedFromFirstTab.jobDescription,
    });
    await waitForWorkspaceDraft(client, firstSessionId, {
      resumeText: committedFromFirstTab.resume,
      jobDescriptionText: committedFromFirstTab.jobDescription,
    });
    if (disableBroadcastChannel) {
      await evaluate(client, secondSessionId, "window.__draftStorageSignal");
    } else {
      assert.ok(
        await evaluate(
          client,
          secondSessionId,
          "window.__draftBroadcastMessages.length",
        ),
        "the second tab must receive the committed draft snapshot",
      );
      await evaluate(
        client,
        secondSessionId,
        "window.__draftBroadcastSpy.close(); true",
      );
    }
    await waitForTextareas(client, secondSessionId, committedFromFirstTab);

    // Keep the second tab's edit inside its debounce window. The direct save
    // from the first tab represents its already-edited, committed snapshot and
    // makes the race deterministic without waiting for the second tab to save.
    const localEditsForNewerChoice = {
      resume: "Unsaved edits in the second workspace tab",
      jobDescription: "",
    };
    await setTextarea(
      client,
      secondSessionId,
      "textarea-resume",
      localEditsForNewerChoice.resume,
    );

    const newerSnapshot = {
      resume: "Newer committed version from the first tab",
      jobDescription: "",
    };
    await setTextarea(
      client,
      firstSessionId,
      "textarea-resume",
      newerSnapshot.resume,
    );
    await saveWorkspaceDraftFromTab(client, firstSessionId, {
      resumeText: newerSnapshot.resume,
      jobDescriptionText: newerSnapshot.jobDescription,
    });
    await waitForTestId(client, secondSessionId, "button-use-newer-draft");
    assert.deepEqual(
      await readTextareas(client, secondSessionId),
      localEditsForNewerChoice,
      "an incoming committed snapshot must not replace unsaved local text",
    );

    await clickTestId(client, secondSessionId, "button-use-newer-draft");
    await waitForMissingTestId(
      client,
      secondSessionId,
      "button-use-newer-draft",
    );
    await waitForTextareas(client, secondSessionId, newerSnapshot);
    const adoptedDraft = await readWorkspaceDraft(client, secondSessionId);
    assert.equal(adoptedDraft?.resumeText, newerSnapshot.resume);
    assert.equal(
      adoptedDraft?.jobDescriptionText,
      newerSnapshot.jobDescription,
    );

    // Repeat the conflict with the other explicit choice. This time the local
    // text must win the compare-and-swap write after the user keeps it.
    const localEditsToKeep = {
      resume: "Keep these edits from the second workspace tab",
      jobDescription: "",
    };
    await setTextarea(
      client,
      secondSessionId,
      "textarea-resume",
      localEditsToKeep.resume,
    );
    const newerSnapshotToReject = {
      resume: "Another newer version from the first tab",
      jobDescription: "",
    };
    await setTextarea(
      client,
      firstSessionId,
      "textarea-resume",
      newerSnapshotToReject.resume,
    );
    await saveWorkspaceDraftFromTab(client, firstSessionId, {
      resumeText: newerSnapshotToReject.resume,
      jobDescriptionText: newerSnapshotToReject.jobDescription,
    });
    await waitForTestId(client, secondSessionId, "button-keep-local-draft");
    assert.deepEqual(
      await readTextareas(client, secondSessionId),
      localEditsToKeep,
      "the conflict must preserve the second tab's unsaved text",
    );

    await clickTestId(client, secondSessionId, "button-keep-local-draft");
    await waitForMissingTestId(
      client,
      secondSessionId,
      "button-keep-local-draft",
    );
    await waitForWorkspaceDraft(client, secondSessionId, {
      resumeText: localEditsToKeep.resume,
      jobDescriptionText: localEditsToKeep.jobDescription,
    });
    await waitForTextareas(client, secondSessionId, localEditsToKeep);
    const finalDraft = await readWorkspaceDraft(client, firstSessionId);
    assert.equal(finalDraft?.resumeText, localEditsToKeep.resume);
    assert.equal(
      finalDraft?.jobDescriptionText,
      localEditsToKeep.jobDescription,
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
}

test("preserves unsaved edits while resolving a newer draft from another live tab", async () => {
  await runDraftConflictScenario();
});

test("preserves unsaved edits through the storage fallback when BroadcastChannel is unavailable", async () => {
  await runDraftConflictScenario({ disableBroadcastChannel: true });
});

test("keeps resume filter choices synchronized across open library tabs", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "library-resume-filter-browser-"),
  );
  let browser;
  let client;
  let firstSessionId;
  let secondSessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({
      browser,
      client,
      sessionId: firstSessionId,
    } = await launchBrowser(appUrl, browserProfile));

    const sourceRecords = await seedSourceRecords(client, firstSessionId);
    const unassignedResume = await evaluate(
      client,
      firstSessionId,
      `import("/src/lib/indexed-db.ts").then(({ createLocalStore }) =>
        createLocalStore().createResume({
          rawText: "Unassigned resume that should follow the filter",
          source: "paste",
        })
      )`,
    );
    await reloadPage(client, firstSessionId);
    await clickTestId(client, firstSessionId, "link-library");
    await waitForTestId(client, firstSessionId, "button-new-profile");
    await clickTestId(client, firstSessionId, "library-tab-resumes");
    await waitForTestId(client, firstSessionId, "select-resume-filter");

    ({ sessionId: secondSessionId } = await openBrowserTab(client, appUrl));
    await waitForTestId(client, secondSessionId, "link-library");
    await clickTestId(client, secondSessionId, "link-library");
    await waitForTestId(client, secondSessionId, "button-new-profile");
    await clickTestId(client, secondSessionId, "library-tab-resumes");
    await waitForTestId(client, secondSessionId, "select-resume-filter");

    await evaluate(
      client,
      secondSessionId,
      `(() => {
        window.__resumeFilterStorageSignal = new Promise((resolve) => {
          window.addEventListener("storage", (event) => {
            if (event.key === "draftline-library-resume-filter") {
              resolve(event.newValue);
            }
          }, { once: true });
        });
        return true;
      })()`,
    );
    await evaluate(
      client,
      firstSessionId,
      `(() => {
        const filter = document.querySelector('[data-testid="select-resume-filter"]');
        if (!(filter instanceof HTMLSelectElement)) {
          throw new Error("Resume filter control was not found.");
        }
        filter.value = "assigned";
        filter.dispatchEvent(new Event("input", { bubbles: true }));
        filter.dispatchEvent(new Event("change", { bubbles: true }));
        return filter.value;
      })()`,
    );
    assert.equal(
      await evaluate(client, secondSessionId, "window.__resumeFilterStorageSignal"),
      "assigned",
      "the second library tab must receive the resume filter storage event",
    );
    await evaluate(
      client,
      secondSessionId,
      `new Promise((resolve, reject) => {
        const deadline = Date.now() + 5_000;
        const check = () => {
          const filter = document.querySelector('[data-testid="select-resume-filter"]');
          if (filter?.value === "assigned") {
            resolve(true);
            return;
          }
          if (Date.now() >= deadline) {
            reject(new Error("Timed out waiting for the synchronized resume filter."));
            return;
          }
          setTimeout(check, 20);
        };
        check();
      })`,
    );
    assert.equal(
      await evaluate(
        client,
        secondSessionId,
        `document.querySelector("#library-panel-resumes")?.textContent.includes("Unassigned Persona resume")`,
      ),
      false,
      "the synchronized assigned filter must hide the unassigned resume",
    );

    await evaluate(
      client,
      firstSessionId,
      `import("/src/lib/indexed-db.ts").then(({ createLocalStore }) =>
        createLocalStore().updateResume(
          ${JSON.stringify(unassignedResume.id)},
          { profileId: ${JSON.stringify(sourceRecords.profileId)} },
        )
      )`,
    );
    await waitForTestId(
      client,
      secondSessionId,
      `button-use-resume-${unassignedResume.id}`,
    );
    assert.equal(
      await evaluate(
        client,
        secondSessionId,
        `document.querySelector('[data-testid="select-resume-filter"]')?.value`,
      ),
      "assigned",
      "an IndexedDB library refresh must preserve the selected resume filter",
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("keeps combined Persona and resume search results correct after another tab changes a resume", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "library-combined-filter-browser-"),
  );
  let browser;
  let client;
  let firstSessionId;
  let secondSessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({
      browser,
      client,
      sessionId: firstSessionId,
    } = await launchBrowser(appUrl, browserProfile));

    const records = await evaluate(
      client,
      firstSessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) => {
        const store = createLocalStore();
        const profile = await store.createProfile({
          name: "Combined filter Persona",
          skills: [],
          workHistory: [],
          achievements: [],
          education: [],
        });
        const assignedMatch = await store.createResume({
          profileId: profile.id,
          label: "Assigned platform candidate",
          rawText: "Resume with the platform match",
          source: "paste",
        });
        const assignedNonMatch = await store.createResume({
          profileId: profile.id,
          label: "Assigned design candidate",
          rawText: "Resume with a design-only focus",
          source: "paste",
        });
        const unassignedMatch = await store.createResume({
          label: "Unassigned platform candidate",
          rawText: "Resume with the platform match",
          source: "upload",
        });
        return {
          profileId: profile.id,
          assignedMatchId: assignedMatch.id,
          assignedNonMatchId: assignedNonMatch.id,
          unassignedMatchId: unassignedMatch.id,
        };
      })`,
    );

    await reloadPage(client, firstSessionId);
    await clickTestId(client, firstSessionId, "link-library");
    await waitForTestId(client, firstSessionId, "button-new-profile");
    await clickTestId(client, firstSessionId, "library-tab-resumes");
    await waitForTestId(client, firstSessionId, "select-resume-filter");
    await waitForTestId(client, firstSessionId, "input-resumes-search");

    await setSelectValue(
      client,
      firstSessionId,
      "select-resume-filter",
      "assigned",
    );
    await setControlValue(
      client,
      firstSessionId,
      "input-resumes-search",
      "platform match",
    );
    await waitForTestId(
      client,
      firstSessionId,
      `button-use-resume-${records.assignedMatchId}`,
    );
    await waitForMissingTestId(
      client,
      firstSessionId,
      `button-use-resume-${records.assignedNonMatchId}`,
    );
    await waitForMissingTestId(
      client,
      firstSessionId,
      `button-use-resume-${records.unassignedMatchId}`,
    );

    ({ sessionId: secondSessionId } = await openBrowserTab(client, appUrl));
    await waitForTestId(client, secondSessionId, "link-library");
    await clickTestId(client, secondSessionId, "link-library");
    await waitForTestId(client, secondSessionId, "button-new-profile");

    await evaluate(
      client,
      secondSessionId,
      `import("/src/lib/indexed-db.ts").then(({ createLocalStore }) =>
        createLocalStore().updateResume(
          ${JSON.stringify(records.unassignedMatchId)},
          { profileId: ${JSON.stringify(records.profileId)} },
        )
      )`,
    );
    await waitForTestId(
      client,
      firstSessionId,
      `button-use-resume-${records.unassignedMatchId}`,
    );
    assert.deepEqual(
      await evaluate(
        client,
        firstSessionId,
        `({
          filter: document.querySelector('[data-testid="select-resume-filter"]')?.value,
          search: document.querySelector('[data-testid="input-resumes-search"]')?.value,
        })`,
      ),
      { filter: "assigned", search: "platform match" },
      "assigning a matching resume in another tab must preserve both active controls",
    );
    await waitForTestId(
      client,
      firstSessionId,
      `button-use-resume-${records.assignedMatchId}`,
    );
    await waitForMissingTestId(
      client,
      firstSessionId,
      `button-use-resume-${records.assignedNonMatchId}`,
    );

    await evaluate(
      client,
      secondSessionId,
      `import("/src/lib/indexed-db.ts").then(({ createLocalStore }) =>
        createLocalStore().updateResume(
          ${JSON.stringify(records.assignedMatchId)},
          { profileId: null },
        )
      )`,
    );
    await waitForMissingTestId(
      client,
      firstSessionId,
      `button-use-resume-${records.assignedMatchId}`,
    );
    await waitForTestId(
      client,
      firstSessionId,
      `button-use-resume-${records.unassignedMatchId}`,
    );
    assert.deepEqual(
      await evaluate(
        client,
        firstSessionId,
        `({
          filter: document.querySelector('[data-testid="select-resume-filter"]')?.value,
          search: document.querySelector('[data-testid="input-resumes-search"]')?.value,
        })`,
      ),
      { filter: "assigned", search: "platform match" },
      "unassigning a matching resume in another tab must not reset the combined filter",
    );
    await waitForMissingTestId(
      client,
      firstSessionId,
      `button-use-resume-${records.assignedNonMatchId}`,
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("keeps filtered job results current when another tab edits a saved job", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "library-job-cross-tab-browser-"),
  );
  let browser;
  let client;
  let firstSessionId;
  let secondSessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId: firstSessionId } = await launchBrowser(
      appUrl,
      browserProfile,
    ));

    await waitForTestId(client, firstSessionId, "link-library");
    await clickTestId(client, firstSessionId, "link-library");
    await waitForTestId(client, firstSessionId, "button-new-profile");
    const records = await seedLibrarySearchScenario(client, firstSessionId);
    await reloadBrowserPage(client, firstSessionId);
    await waitForTestId(client, firstSessionId, "button-new-profile");
    await clickTestId(client, firstSessionId, "library-tab-jobs");
    await waitForTestId(client, firstSessionId, "input-jobs-search");
    await setControlValue(
      client,
      firstSessionId,
      "input-jobs-search",
      "distributed systems",
    );
    await waitForTestId(
      client,
      firstSessionId,
      `button-use-job-${records.labeledJobId}`,
    );
    await waitForMissingTestId(
      client,
      firstSessionId,
      `button-use-job-${records.unlabeledJobId}`,
    );
    await waitForMissingTestId(
      client,
      firstSessionId,
      `button-use-job-${records.legacyJobId}`,
    );

    ({ sessionId: secondSessionId } = await openBrowserTab(client, appUrl));
    await waitForTestId(client, secondSessionId, "link-library");
    await clickTestId(client, secondSessionId, "link-library");
    await waitForTestId(client, secondSessionId, "input-jobs-search");
    await clickTestId(client, secondSessionId, "library-tab-jobs");
    await waitForTestId(client, secondSessionId, "input-jobs-search");
    assert.equal(
      await evaluate(
        client,
        secondSessionId,
        `document.querySelector('[data-testid="input-jobs-search"]')?.value`,
      ),
      "distributed systems",
      "the second library tab must start with the same saved job search",
    );
    await waitForTestId(
      client,
      secondSessionId,
      `button-use-job-${records.labeledJobId}`,
    );

    const visibleJobIds = (sessionId) =>
      evaluate(
        client,
        sessionId,
        `Array.from(document.querySelectorAll('[data-testid^="button-use-job-"]')).map((element) => element.getAttribute("data-testid")?.replace("button-use-job-", ""))`,
      );

    await evaluate(
      client,
      secondSessionId,
      `import("/src/lib/indexed-db.ts").then(({ createLocalStore }) =>
        createLocalStore().updateJobDescription(
          ${JSON.stringify(records.labeledJobId)},
          { label: "Renamed platform role" },
        )
      )`,
    );
    await waitForPageText(client, firstSessionId, "Renamed platform role");
    assert.deepEqual(
      {
        search: await evaluate(
          client,
          firstSessionId,
          `document.querySelector('[data-testid="input-jobs-search"]')?.value`,
        ),
        ids: await visibleJobIds(firstSessionId),
      },
      {
        search: "distributed systems",
        ids: [records.labeledJobId],
      },
      "a cross-tab label edit must preserve the job search and visible result IDs",
    );

    await evaluate(
      client,
      secondSessionId,
      `import("/src/lib/indexed-db.ts").then(({ createLocalStore }) =>
        createLocalStore().updateJobDescription(
          ${JSON.stringify(records.labeledJobId)},
          { jdText: "Updated distributed systems and observability role" },
        )
      )`,
    );
    await waitForPageText(
      client,
      firstSessionId,
      "Updated distributed systems and observability role",
    );
    assert.deepEqual(
      {
        search: await evaluate(
          client,
          firstSessionId,
          `document.querySelector('[data-testid="input-jobs-search"]')?.value`,
        ),
        ids: await visibleJobIds(firstSessionId),
      },
      {
        search: "distributed systems",
        ids: [records.labeledJobId],
      },
      "a cross-tab source edit must preserve the job search and visible result IDs",
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("keeps saved library searches synchronized across open tabs and reloads", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "library-search-cross-tab-browser-"),
  );
  let browser;
  let client;
  let firstSessionId;
  let secondSessionId;

  const waitForInputValue = (sessionId, testId, expected, message) =>
    evaluate(
      client,
      sessionId,
      `new Promise((resolve, reject) => {
        const deadline = Date.now() + 5_000;
        const check = () => {
          const input = document.querySelector('[data-testid="${testId}"]');
          if (input?.value === ${JSON.stringify(expected)}) {
            resolve(true);
            return;
          }
          if (Date.now() >= deadline) {
            reject(new Error(${JSON.stringify(message)}));
            return;
          }
          setTimeout(check, 20);
        };
        check();
      })`,
    );

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId: firstSessionId } = await launchBrowser(
      appUrl,
      browserProfile,
    ));

    await waitForTestId(client, firstSessionId, "link-library");
    await clickTestId(client, firstSessionId, "link-library");
    await waitForTestId(client, firstSessionId, "button-new-profile");
    const records = await seedLibrarySearchScenario(client, firstSessionId);
    await reloadBrowserPage(client, firstSessionId);
    await waitForTestId(client, firstSessionId, "button-new-profile");
    await clickTestId(client, firstSessionId, "library-tab-resumes");
    await waitForTestId(client, firstSessionId, "input-resumes-search");

    ({ sessionId: secondSessionId } = await openBrowserTab(
      client,
      `${appUrl}library`,
    ));
    await waitForTestId(client, secondSessionId, "input-resumes-search");

    await setControlValue(
      client,
      firstSessionId,
      "input-resumes-search",
      "Platform master resume",
    );
    await waitForTestId(
      client,
      firstSessionId,
      `button-use-resume-${records.labeledResumeId}`,
    );
    await waitForInputValue(
      secondSessionId,
      "input-resumes-search",
      "Platform master resume",
      "the second tab must receive the first resume search",
    );
    await waitForTestId(
      client,
      secondSessionId,
      `button-use-resume-${records.labeledResumeId}`,
    );

    await setControlValue(
      client,
      secondSessionId,
      "input-resumes-search",
      "accessibility and design systems",
    );
    await waitForInputValue(
      firstSessionId,
      "input-resumes-search",
      "accessibility and design systems",
      "the first tab must receive the newer resume search",
    );
    await reloadBrowserPage(client, firstSessionId);
    await waitForTestId(client, firstSessionId, "input-resumes-search");
    assert.equal(
      await evaluate(
        client,
        firstSessionId,
        `document.querySelector('[data-testid="input-resumes-search"]')?.value`,
      ),
      "accessibility and design systems",
      "reloading a tab must keep the newer resume search from the other tab",
    );
    await waitForTestId(
      client,
      firstSessionId,
      `button-use-resume-${records.labeledResumeId}`,
    );

    await clickTestId(client, firstSessionId, "library-tab-jobs");
    await waitForTestId(client, firstSessionId, "input-jobs-search");
    await clickTestId(client, secondSessionId, "library-tab-jobs");
    await waitForTestId(client, secondSessionId, "input-jobs-search");

    await setControlValue(
      client,
      firstSessionId,
      "input-jobs-search",
      "Platform role",
    );
    await waitForInputValue(
      secondSessionId,
      "input-jobs-search",
      "Platform role",
      "the second tab must receive the first job search",
    );
    await waitForTestId(
      client,
      secondSessionId,
      `button-use-job-${records.labeledJobId}`,
    );

    await setControlValue(
      client,
      secondSessionId,
      "input-jobs-search",
      "distributed systems and observability",
    );
    await waitForInputValue(
      firstSessionId,
      "input-jobs-search",
      "distributed systems and observability",
      "the first tab must receive the newer job search",
    );
    await reloadBrowserPage(client, firstSessionId);
    await waitForTestId(client, firstSessionId, "input-jobs-search");
    assert.equal(
      await evaluate(
        client,
        firstSessionId,
        `document.querySelector('[data-testid="input-jobs-search"]')?.value`,
      ),
      "distributed systems and observability",
      "reloading a tab must keep the newer job search from the other tab",
    );
    await waitForTestId(
      client,
      firstSessionId,
      `button-use-job-${records.labeledJobId}`,
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("keeps the active paginated job results current when another tab edits a saved job", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "library-job-pagination-cross-tab-browser-"),
  );
  let browser;
  let client;
  let firstSessionId;
  let secondSessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId: firstSessionId } = await launchBrowser(
      appUrl,
      browserProfile,
    ));

    await waitForTestId(client, firstSessionId, "link-library");
    await clickTestId(client, firstSessionId, "link-library");
    await waitForTestId(client, firstSessionId, "button-new-profile");
    const archive = await seedLargeLibrarySearchScenario(client, firstSessionId);
    await reloadBrowserPage(client, firstSessionId);
    await waitForTestId(client, firstSessionId, "button-new-profile");
    await clickTestId(client, firstSessionId, "library-tab-jobs");
    await waitForTestId(client, firstSessionId, "input-jobs-search");
    await setControlValue(
      client,
      firstSessionId,
      "input-jobs-search",
      "Archive",
    );
    await waitForTestId(client, firstSessionId, "select-jobs-page");
    await setSelectValue(
      client,
      firstSessionId,
      "select-jobs-page",
      "1",
    );
    await waitForTestIdText(
      client,
      firstSessionId,
      "status-jobs-pagination",
      "Showing 51–100 of 100 job descriptions",
    );

    const visibleJobIds = (sessionId) =>
      evaluate(
        client,
        sessionId,
        `Array.from(document.querySelectorAll('[data-testid^="button-use-job-"]')).map((element) => element.getAttribute("data-testid")?.replace("button-use-job-", ""))`,
      );
    assert.deepEqual(
      await visibleJobIds(firstSessionId),
      archive.jobSecondPageIds,
      "the first tab must show the expected filtered second-page job IDs",
    );

    ({ sessionId: secondSessionId } = await openBrowserTab(client, appUrl));
    await waitForTestId(client, secondSessionId, "link-library");
    await clickTestId(client, secondSessionId, "link-library");
    await waitForTestId(client, secondSessionId, "input-jobs-search");
    await waitForTestId(client, secondSessionId, "select-jobs-page");
    assert.deepEqual(
      {
        search: await evaluate(
          client,
          secondSessionId,
          `document.querySelector('[data-testid="input-jobs-search"]')?.value`,
        ),
        page: await evaluate(
          client,
          secondSessionId,
          `document.querySelector('[data-testid="select-jobs-page"]')?.value`,
        ),
        ids: await visibleJobIds(secondSessionId),
      },
      {
        search: "Archive",
        page: "1",
        ids: archive.jobSecondPageIds,
      },
      "the second tab must open on the same filtered job page",
    );

    const editedJobId = archive.jobSecondPageIds[0];
    await evaluate(
      client,
      secondSessionId,
      `import("/src/lib/indexed-db.ts").then(({ createLocalStore }) =>
        createLocalStore().updateJobDescription(
          ${JSON.stringify(editedJobId)},
          {
            label: "Updated page-two job",
            jdText: "Archive page-two distributed systems role",
          },
        )
      )`,
    );
    await waitForPageText(client, firstSessionId, "Updated page-two job");
    assert.deepEqual(
      {
        search: await evaluate(
          client,
          firstSessionId,
          `document.querySelector('[data-testid="input-jobs-search"]')?.value`,
        ),
        page: await evaluate(
          client,
          firstSessionId,
          `document.querySelector('[data-testid="select-jobs-page"]')?.value`,
        ),
        pagination: await evaluate(
          client,
          firstSessionId,
          `document.querySelector('[data-testid="status-jobs-pagination"]')?.textContent ?? ""`,
        ),
        ids: await visibleJobIds(firstSessionId),
      },
      {
        search: "Archive",
        page: "1",
        pagination: "Showing 51–100 of 100 job descriptions",
        ids: archive.jobSecondPageIds,
      },
      "a cross-tab edit must preserve the filtered query, active page, page indicator, and visible job IDs",
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("warns before a stale saved-profile edit can replace another tab's version", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "library-conflict-browser-"),
  );
  let browser;
  let client;
  let firstSessionId;
  let secondSessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({
      browser,
      client,
      sessionId: firstSessionId,
    } = await launchBrowser(appUrl, browserProfile));

    const sourceRecords = await seedSourceRecords(client, firstSessionId);
    await reloadPage(client, firstSessionId);
    await waitForTestId(client, firstSessionId, "link-library");
    await clickTestId(client, firstSessionId, "link-library");
    await waitForTestId(client, firstSessionId, "button-new-profile");

    ({ sessionId: secondSessionId } = await openBrowserTab(client, appUrl));
    await waitForTestId(client, secondSessionId, "link-library");
    await clickTestId(client, secondSessionId, "link-library");
    await waitForTestId(client, secondSessionId, "button-new-profile");

    const editTestId = `button-edit-profile-${sourceRecords.profileId}`;
    await clickTestId(client, secondSessionId, editTestId);
    await waitForTestId(client, secondSessionId, "library-dialog");
    const localEdits = "Unsaved edits from the second tab";
    await setControlValue(
      client,
      secondSessionId,
      "input-profile-name",
      localEdits,
    );
    // Let the edit dialog's subscription effect finish before the other tab
    // commits. Otherwise a very fast headless run can save during React's
    // effect transition and miss the cross-tab notification.
    await new Promise((resolve) => setTimeout(resolve, 100));

    await evaluate(
      client,
      secondSessionId,
      `(() => {
        window.__librarySignal = new Promise((resolve) => {
          const channel = new BroadcastChannel("draftline-local:library");
          channel.onmessage = (event) => {
            if (event.data?.recordType === "profile") {
              channel.close();
              resolve(event.data);
            }
          };
        });
        return true;
      })()`,
    );

    await clickTestId(client, firstSessionId, editTestId);
    await waitForTestId(client, firstSessionId, "library-dialog");
    const newerSavedName = "Newer saved profile from the first tab";
    await setControlValue(
      client,
      firstSessionId,
      "input-profile-name",
      newerSavedName,
    );
    await clickTestId(client, firstSessionId, "button-save-profile");
    await waitForMissingTestId(client, firstSessionId, "library-dialog");
    assert.equal(
      (await evaluate(client, secondSessionId, "window.__librarySignal"))?.id,
      sourceRecords.profileId,
      "the second tab must receive the committed profile change",
    );

    await waitForTestIdText(
      client,
      secondSessionId,
      "library-dialog",
      "This saved item changed in another tab.",
    );
    assert.equal(
      await evaluate(
        client,
        secondSessionId,
        `document.querySelector('[data-testid="input-profile-name"]')?.value`,
      ),
      localEdits,
      "the incoming library change must not replace unsaved form values",
    );

    await clickTestId(client, secondSessionId, "button-save-profile");
    await waitForTestIdText(
      client,
      secondSessionId,
      "library-dialog",
      "This saved item was changed in another browser tab.",
    );
    assert.equal(
      await evaluate(
        client,
        secondSessionId,
        `document.querySelector('[data-testid="input-profile-name"]')?.value`,
      ),
      localEdits,
      "a rejected stale save must keep the user's local form value",
    );
    assert.equal(
      (await readProfile(client, secondSessionId, sourceRecords.profileId))
        ?.name,
      newerSavedName,
      "the newer saved profile must remain intact after the stale save is rejected",
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("rejects stale saved cover-letter edits across open tabs", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "generation-conflict-browser-"),
  );
  let browser;
  let client;
  let firstSessionId;
  let secondSessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId: firstSessionId } = await launchBrowser(
      appUrl,
      browserProfile,
    ));

    const generatedRecord = await evaluate(
      client,
      firstSessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) => {
        const store = createLocalStore();
        const profile = await store.createProfile({
          name: "Alex Candidate",
          skills: ["TypeScript"],
          workHistory: [],
          achievements: [],
          education: [],
        });
        const resume = await store.createResume({
          profileId: profile.id,
          rawText: "Alex Candidate\\nFrontend Engineer",
          source: "paste",
        });
        const job = await store.createJobDescription({
          jdText: "Senior platform engineer",
          parsedResult: {
            requiredKeywords: ["TypeScript"],
            preferredKeywords: [],
            industry: "Technology",
            seniorityLevel: "Senior",
          },
        });
        const generation = await store.createGeneration({
          profileId: profile.id,
          jdId: job.id,
          type: "coverLetter",
          content: "Original saved cover letter",
        });
        await store.saveWorkspaceDraft({
          profileId: profile.id,
          resumeId: resume.id,
          jdId: job.id,
          resumeText: resume.rawText,
          jobDescriptionText: job.jdText,
        });
        return { generationId: generation.id };
      })`,
    );

    await reloadPage(client, firstSessionId, {
      resumeText: "Alex Candidate\nFrontend Engineer",
      jobDescriptionText: "Senior platform engineer",
    });
    await waitForTestId(client, firstSessionId, "textarea-generated-coverLetter");

    ({ sessionId: secondSessionId } = await openBrowserTab(client, appUrl));
    await waitForTestId(client, secondSessionId, "textarea-generated-coverLetter");
    assert.equal(
      await readGeneratedValue(client, secondSessionId, "coverLetter"),
      "Original saved cover letter",
    );

    const staleEdits = "Edits from the stale cover-letter tab";
    await setControlValue(
      client,
      secondSessionId,
      "textarea-generated-coverLetter",
      staleEdits,
    );
    assert.equal(
      await readGeneratedValue(client, secondSessionId, "coverLetter"),
      staleEdits,
      "the second tab should show its local edits before the newer save",
    );
    await new Promise((resolve) => setTimeout(resolve, 100));

    const newerEdits = "Newer cover-letter edits from the first tab";
    await setControlValue(
      client,
      firstSessionId,
      "textarea-generated-coverLetter",
      newerEdits,
    );
    await clickTestId(
      client,
      firstSessionId,
      "button-save-generated-coverLetter",
    );
    await waitForTestIdText(
      client,
      firstSessionId,
      "generation-feedback-coverLetter",
      "Your edits were saved locally.",
    );

    await waitForTestIdText(
      client,
      secondSessionId,
      "generation-feedback-coverLetter",
      "This saved result changed in another browser tab.",
    );
    assert.equal(
      await readGeneratedValue(client, secondSessionId, "coverLetter"),
      staleEdits,
      "the stale tab must keep its local edits visible after the newer save",
    );
    await waitForTestId(
      client,
      secondSessionId,
      "button-review-newer-generated-coverLetter",
    );
    await clickTestId(
      client,
      secondSessionId,
      "button-review-newer-generated-coverLetter",
    );
    await waitForTestId(
      client,
      secondSessionId,
      "generation-newer-preview-coverLetter",
    );
    assert.match(
      await evaluate(
        client,
        secondSessionId,
        `document.querySelector('[data-testid="generation-newer-preview-coverLetter"]')?.textContent ?? ""`,
      ),
      new RegExp(newerEdits),
      "the conflict review must show the newer persisted result",
    );
    assert.equal(
      await readGeneratedValue(client, secondSessionId, "coverLetter"),
      staleEdits,
      "reviewing the newer result must keep the local edits recoverable",
    );

    await clickTestId(
      client,
      secondSessionId,
      "button-use-newer-generated-coverLetter",
    );
    await waitForGeneratedValue(
      client,
      secondSessionId,
      "coverLetter",
      newerEdits,
    );
    await waitForMissingTestId(
      client,
      secondSessionId,
      "generation-conflict-coverLetter",
    );
    assert.equal(
      await evaluate(
        client,
        secondSessionId,
        `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) =>
          (await createLocalStore().getGeneration(${JSON.stringify(
            generatedRecord.generationId,
          )}))?.content)`,
      ),
      newerEdits,
      "adopting the newer result must not write stale local edits over it",
    );

    await reloadBrowserPage(client, firstSessionId);
    await waitForTestId(client, firstSessionId, "textarea-generated-coverLetter");
    await reloadBrowserPage(client, secondSessionId);
    await waitForTestId(client, secondSessionId, "textarea-generated-coverLetter");
    assert.equal(
      await readGeneratedValue(client, firstSessionId, "coverLetter"),
      newerEdits,
      "the first tab must restore the newest persisted generation",
    );
    assert.equal(
      await readGeneratedValue(client, secondSessionId, "coverLetter"),
      newerEdits,
      "the stale tab must restore the newest persisted generation after reload",
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("keeps rich cover-letter edits safe across open tabs", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "rich-generation-conflict-browser-"),
  );
  let browser;
  let client;
  let firstSessionId;
  let secondSessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId: firstSessionId } = await launchBrowser(
      appUrl,
      browserProfile,
    ));

    const generatedRecord = await evaluate(
      client,
      firstSessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) => {
        const store = createLocalStore();
        const profile = await store.createProfile({
          name: "Alex Candidate",
          skills: ["TypeScript"],
          workHistory: [],
          achievements: [],
          education: [],
        });
        const resume = await store.createResume({
          profileId: profile.id,
          rawText: "Alex Candidate\\nFrontend Engineer",
          source: "paste",
        });
        const job = await store.createJobDescription({
          jdText: "Senior platform engineer",
          parsedResult: {
            requiredKeywords: ["TypeScript"],
            preferredKeywords: [],
            industry: "Technology",
            seniorityLevel: "Senior",
          },
        });
        const generation = await store.createGeneration({
          profileId: profile.id,
          jdId: job.id,
          type: "coverLetter",
          content: "Original saved cover letter",
        });
        await store.saveWorkspaceDraft({
          profileId: profile.id,
          resumeId: resume.id,
          jdId: job.id,
          resumeText: resume.rawText,
          jobDescriptionText: job.jdText,
        });
        return { generationId: generation.id };
      })`,
    );

    await reloadPage(client, firstSessionId, {
      resumeText: "Alex Candidate\nFrontend Engineer",
      jobDescriptionText: "Senior platform engineer",
    });
    await waitForTestId(client, firstSessionId, "button-open-editor-coverLetter");
    await clickTestId(
      client,
      firstSessionId,
      "button-open-editor-coverLetter",
    );
    await waitForTestId(client, firstSessionId, "rich-editor-coverLetter");

    ({ sessionId: secondSessionId } = await openBrowserTab(client, appUrl));
    await waitForTestId(client, secondSessionId, "button-open-editor-coverLetter");
    await clickTestId(
      client,
      secondSessionId,
      "button-open-editor-coverLetter",
    );
    await waitForTestId(client, secondSessionId, "rich-editor-coverLetter");

    const localDraftHtml =
      "<p>Local unsaved cover-letter edits from the second tab.</p>";
    await evaluate(
      client,
      secondSessionId,
      `(() => {
        const editor = document.querySelector(".ProseMirror");
        if (!(editor instanceof HTMLElement)) throw new Error("Rich editor was not mounted");
        editor.innerHTML = ${JSON.stringify(localDraftHtml)};
        editor.dispatchEvent(new InputEvent("input", {
          bubbles: true,
          inputType: "insertText",
          data: "Local unsaved cover-letter edits from the second tab.",
        }));
        return editor.innerHTML;
      })()`,
    );
    await waitForEnabledTestId(
      client,
      secondSessionId,
      "button-save-rich-editor-coverLetter",
    );

    const newerFormattedHtml =
      "<p><strong>Newer formatted cover-letter version from the first tab.</strong></p><p>It keeps the saved formatting.</p>";
    await evaluate(
      client,
      firstSessionId,
      `(() => {
        const editor = document.querySelector(".ProseMirror");
        if (!(editor instanceof HTMLElement)) throw new Error("Rich editor was not mounted");
        editor.innerHTML = ${JSON.stringify(newerFormattedHtml)};
        editor.dispatchEvent(new InputEvent("input", {
          bubbles: true,
          inputType: "insertText",
          data: "Newer formatted cover-letter version from the first tab.",
        }));
        return editor.innerHTML;
      })()`,
    );
    await clickTestId(
      client,
      firstSessionId,
      "button-save-rich-editor-coverLetter",
    );
    await waitForTestIdText(
      client,
      firstSessionId,
      "generation-feedback-coverLetter",
      "Your edits were saved locally.",
    );

    await waitForTestId(
      client,
      secondSessionId,
      "rich-editor-conflict-coverLetter",
    );
    assert.equal(
      await evaluate(
        client,
        secondSessionId,
        `document.querySelector(".ProseMirror")?.innerHTML`,
      ),
      localDraftHtml,
      "the rich editor must preserve local unsaved edits after another tab saves",
    );
    assert.match(
      await evaluate(
        client,
        secondSessionId,
        `document.querySelector('[data-testid="rich-editor-newer-preview-coverLetter"]')?.textContent ?? ""`,
      ),
      /Newer formatted cover-letter version from the first tab/,
      "the rich editor must surface the newer saved version for review",
    );

    await clickTestId(
      client,
      secondSessionId,
      "button-use-newer-rich-editor-coverLetter",
    );
    await waitForMissingTestId(
      client,
      secondSessionId,
      "rich-editor-conflict-coverLetter",
    );
    assert.equal(
      await evaluate(
        client,
        secondSessionId,
        `document.querySelector(".ProseMirror")?.innerHTML`,
      ),
      newerFormattedHtml,
      "adopting the newer version must replace the rich editor only after an explicit choice",
    );
    const persistedContent = await evaluate(
      client,
      secondSessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) =>
        (await createLocalStore().getGeneration(${JSON.stringify(
          generatedRecord.generationId,
        )}))?.content)`,
    );
    assert.match(
      persistedContent,
      /^<!-- draftline-rich-document:v1 -->/,
      "adopting the newer version must keep the rich-document format",
    );
    assert.match(
      persistedContent,
      /<strong>Newer formatted cover-letter version from the first tab\.<\/strong>/,
      "adopting the newer version must not write the stale local draft over it",
    );
    assert.match(persistedContent, /It keeps the saved formatting\./);
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("rejects stale ATS saves across open tabs", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "ats-generation-conflict-browser-"),
  );
  let browser;
  let client;
  let firstSessionId;
  let secondSessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId: firstSessionId } = await launchBrowser(
      appUrl,
      browserProfile,
    ));

    const generatedRecord = await evaluate(
      client,
      firstSessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) => {
        const store = createLocalStore();
        const profile = await store.createProfile({
          name: "Alex Candidate",
          skills: ["TypeScript"],
          workHistory: [],
          achievements: [],
          education: [],
        });
        const resume = await store.createResume({
          profileId: profile.id,
          rawText: "Alex Candidate\\nFrontend Engineer",
          source: "paste",
        });
        const job = await store.createJobDescription({
          jdText: "Senior platform engineer",
          parsedResult: {
            requiredKeywords: ["TypeScript"],
            preferredKeywords: [],
            industry: "Technology",
            seniorityLevel: "Senior",
          },
        });
        const generation = await store.createGeneration({
          profileId: profile.id,
          jdId: job.id,
          type: "resume",
          content: "Original saved resume",
          atsReport: {
            matchScore: 61,
            missingCritical: ["Original critical"],
            missingPreferred: [],
            inferredIndustryGaps: [],
          },
        });
        await store.saveWorkspaceDraft({
          profileId: profile.id,
          resumeId: resume.id,
          jdId: job.id,
          resumeText: resume.rawText,
          jobDescriptionText: job.jdText,
        });
        return { generationId: generation.id };
      })`,
    );

    await reloadPage(client, firstSessionId, {
      resumeText: "Alex Candidate\nFrontend Engineer",
      jobDescriptionText: "Senior platform engineer",
    });
    await waitForTestId(client, firstSessionId, "textarea-generated-resume");

    ({ sessionId: secondSessionId } = await openBrowserTab(client, appUrl));
    await waitForTestId(client, secondSessionId, "textarea-generated-resume");
    assert.equal(
      await readGeneratedValue(client, secondSessionId, "resume"),
      "Original saved resume",
    );

    await installProviderMock(client, firstSessionId);
    await installProviderMock(client, secondSessionId);
    for (const sessionId of [firstSessionId, secondSessionId]) {
      await evaluate(
        client,
        sessionId,
        `import("/src/lib/provider-settings.ts").then(({ providerSettingsStore }) => {
          providerSettingsStore.save({
            provider: "openai",
            apiKey: ${JSON.stringify(TEST_API_KEY)},
          });
          return true;
        })`,
      );
    }

    // Keep the second tab's request on the original record while the first
    // tab commits a newer content/report pair.
    await setProviderMockModes(client, secondSessionId, {
      atsMode: "loading",
      atsMissingCritical: ["Stale ATS report"],
    });
    await waitForEnabledTestId(
      client,
      secondSessionId,
      "button-analyze-ats-resume",
    );
    await clickTestId(client, secondSessionId, "button-analyze-ats-resume");
    await waitForTestIdText(
      client,
      secondSessionId,
      "button-analyze-ats-resume",
      "Analyzing…",
    );

    const newerContent = "Newer resume saved from the first tab";
    await setControlValue(
      client,
      firstSessionId,
      "textarea-generated-resume",
      newerContent,
    );
    await clickTestId(
      client,
      firstSessionId,
      "button-save-generated-resume",
    );
    await waitForTestIdText(
      client,
      firstSessionId,
      "generation-feedback-resume",
      "Your edits were saved locally.",
    );

    await setProviderMockModes(client, firstSessionId, {
      atsMissingCritical: ["Newer ATS report"],
    });
    await waitForEnabledTestId(
      client,
      firstSessionId,
      "button-analyze-ats-resume",
    );
    await clickTestId(client, firstSessionId, "button-analyze-ats-resume");
    await waitForTestIdText(
      client,
      firstSessionId,
      "ats-feedback-resume",
      "analysis saved",
    );

    await releaseDelayedAts(client, secondSessionId);
    await waitForTestIdText(
      client,
      secondSessionId,
      "ats-feedback-resume",
      "This saved result changed in another browser tab. Review the latest version before saving ATS analysis again.",
    );

    const persistedGeneration = await evaluate(
      client,
      secondSessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) => {
        const generation = await createLocalStore().getGeneration(${JSON.stringify(
          generatedRecord.generationId,
        )});
        return {
          content: generation?.content,
          report: generation?.atsReport
            ? {
                matchScore: generation.atsReport.matchScore,
                missingCritical: generation.atsReport.missingCritical,
              }
            : null,
        };
      })`,
    );
    assert.deepEqual(
      persistedGeneration,
      {
        content: newerContent,
        report: {
          matchScore: 87,
          missingCritical: ["Newer ATS report"],
        },
      },
      "the stale ATS save must not replace the newer content or ATS report",
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("removes profile and job-description cascades from every open library tab", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "library-cascade-browser-"),
  );
  let browser;
  let client;
  let firstSessionId;
  let secondSessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({
      browser,
      client,
      sessionId: firstSessionId,
    } = await launchBrowser(appUrl, browserProfile));

    const sourceRecords = await seedSourceRecords(client, firstSessionId);
    await seedGeneratedResume(client, firstSessionId, sourceRecords.profileId);
    await seedJobDescriptionScenario(
      client,
      firstSessionId,
      sourceRecords.profileId,
    );
    await reloadPage(client, firstSessionId);
    await waitForTestId(client, firstSessionId, "link-library");
    await clickTestId(client, firstSessionId, "link-library");
    await waitForTestId(client, firstSessionId, "button-new-profile");

    ({ sessionId: secondSessionId } = await openBrowserTab(client, appUrl));
    await waitForTestId(client, secondSessionId, "link-library");
    await clickTestId(client, secondSessionId, "link-library");
    await waitForTestId(client, secondSessionId, "button-new-profile");

    await clickTestId(client, secondSessionId, "library-tab-profiles");
    const profileDeleteTestId = `button-delete-profile-${sourceRecords.profileId}`;
    await waitForTestId(client, secondSessionId, profileDeleteTestId);
    await clickTestId(client, secondSessionId, profileDeleteTestId);
    await waitForTestId(client, secondSessionId, "library-dialog");

    await evaluate(
      client,
      firstSessionId,
      `import("/src/lib/indexed-db.ts").then(({ createLocalStore }) =>
        createLocalStore().deleteProfile(${JSON.stringify(sourceRecords.profileId)})
      )`,
    );
    await waitForMissingTestId(client, secondSessionId, "library-dialog");
    await waitForTestIdText(
      client,
      secondSessionId,
      "library-tab-profiles",
      "Profiles (0)",
    );
    await clickTestId(client, secondSessionId, "library-tab-resumes");
    await waitForTestIdText(
      client,
      secondSessionId,
      "library-tab-resumes",
      "Resumes (0)",
    );
    await clickTestId(client, secondSessionId, "library-tab-generations");
    await waitForTestIdText(
      client,
      secondSessionId,
      "library-tab-generations",
      "Generated results (0)",
    );
    await clickTestId(client, secondSessionId, "library-tab-jobs");
    await waitForTestIdText(
      client,
      secondSessionId,
      "library-tab-jobs",
      "Job descriptions (3)",
    );

    const jobCascadeRecords = await evaluate(
      client,
      firstSessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) => {
        const store = createLocalStore();
        const profile = await store.createProfile({
          name: "Job cascade profile",
          skills: [],
          workHistory: [],
          achievements: [],
          education: [],
        });
        const job = await store.createJobDescription({
          jdText: "Job cascade description",
          parsedResult: {
            requiredKeywords: ["TypeScript"],
            preferredKeywords: [],
            industry: "Technology",
            seniorityLevel: "Senior",
          },
        });
        const generation = await store.createGeneration({
          profileId: profile.id,
          jdId: job.id,
          type: "coverLetter",
          content: "Job cascade generated result",
        });
        return { jobId: job.id, generationId: generation.id };
      })`,
    );
    await waitForTestIdText(
      client,
      secondSessionId,
      "library-tab-jobs",
      "Job descriptions (4)",
    );
    const jobDeleteTestId = `button-delete-job-${jobCascadeRecords.jobId}`;
    await waitForTestId(client, secondSessionId, jobDeleteTestId);
    await clickTestId(client, secondSessionId, jobDeleteTestId);
    await waitForTestId(client, secondSessionId, "library-dialog");

    await evaluate(
      client,
      firstSessionId,
      `import("/src/lib/indexed-db.ts").then(({ createLocalStore }) =>
        createLocalStore().deleteJobDescription(${JSON.stringify(jobCascadeRecords.jobId)})
      )`,
    );
    await waitForMissingTestId(client, secondSessionId, "library-dialog");
    await waitForTestIdText(
      client,
      secondSessionId,
      "library-tab-jobs",
      "Job descriptions (3)",
    );
    await clickTestId(client, secondSessionId, "library-tab-generations");
    await waitForTestIdText(
      client,
      secondSessionId,
      "library-tab-generations",
      "Generated results (0)",
    );
    assert.equal(
      await evaluate(
        client,
        secondSessionId,
        `Boolean(document.querySelector('[data-testid="button-delete-generation-${jobCascadeRecords.generationId}"]'))`,
      ),
      false,
      "the generated result linked to the deleted job must disappear",
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("keeps an unassigned resume after Persona deletion and lets the library reassign it", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "unassigned-resume-reassignment-browser-"),
  );
  let browser;
  let client;
  let sessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId } = await launchBrowser(
      appUrl,
      browserProfile,
    ));

    const sourceRecords = await evaluate(
      client,
      sessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) => {
        const store = createLocalStore();
        const deletedProfile = await store.createProfile({
          name: "Temporary Persona",
          skills: [],
          workHistory: [],
          achievements: [],
          education: [],
        });
        const replacementProfile = await store.createProfile({
          name: "Replacement Persona",
          skills: [],
          workHistory: [],
          achievements: [],
          education: [],
        });
        const resume = await store.createResume({
          rawText: "Unassigned candidate\\nProduct Designer",
          source: "upload",
        });
        return {
          deletedProfileId: deletedProfile.id,
          replacementProfileId: replacementProfile.id,
          resumeId: resume.id,
        };
      })`,
    );

    await reloadPage(client, sessionId);
    await waitForTestId(client, sessionId, "link-library");
    await clickTestId(client, sessionId, "link-library");
    await waitForTestId(client, sessionId, "button-new-profile");

    await clickTestId(client, sessionId, "library-tab-resumes");
    await waitForTestIdText(
      client,
      sessionId,
      "library-tab-resumes",
      "Resumes (1)",
    );
    await waitForTestId(
      client,
      sessionId,
      `button-edit-resume-${sourceRecords.resumeId}`,
    );
    assert.deepEqual(
      await evaluate(
        client,
        sessionId,
        `(() => {
          const panel = document.querySelector('#library-panel-resumes');
          return {
            hasUnassignedLabel: panel?.textContent.includes("Unassigned Persona resume") ?? false,
            hasImportedSource: panel?.textContent.includes("Imported file") ?? false,
            hasOriginalText: panel?.textContent.includes("Unassigned candidate Product Designer") ?? false,
          };
        })()`,
      ),
      {
        hasUnassignedLabel: true,
        hasImportedSource: true,
        hasOriginalText: true,
      },
    );

    await clickTestId(client, sessionId, "library-tab-profiles");
    await waitForTestId(
      client,
      sessionId,
      `button-delete-profile-${sourceRecords.deletedProfileId}`,
    );
    await clickTestId(
      client,
      sessionId,
      `button-delete-profile-${sourceRecords.deletedProfileId}`,
    );
    await waitForTestId(client, sessionId, "library-dialog");
    await clickTestId(client, sessionId, "button-confirm-delete");
    await waitForMissingTestId(client, sessionId, "library-dialog");
    await waitForTestIdText(
      client,
      sessionId,
      "library-tab-profiles",
      "Personas (1)",
    );

    await clickTestId(client, sessionId, "library-tab-resumes");
    await waitForTestIdText(
      client,
      sessionId,
      "library-tab-resumes",
      "Resumes (1)",
    );
    await clickTestId(
      client,
      sessionId,
      `button-edit-resume-${sourceRecords.resumeId}`,
    );
    await waitForTestId(client, sessionId, "library-dialog");
    assert.deepEqual(
      await evaluate(
        client,
        sessionId,
        `(() => ({
          rawText: document.querySelector('[data-testid="textarea-edit-resume-${sourceRecords.resumeId}"]')?.value,
          source: document.querySelector('[data-testid="select-edit-resume-source-${sourceRecords.resumeId}"]')?.value,
          profile: document.querySelector('[data-testid="select-edit-resume-profile-${sourceRecords.resumeId}"]')?.value,
        }))()`,
      ),
      {
        rawText: "Unassigned candidate\nProduct Designer",
        source: "upload",
        profile: "",
      },
    );
    await evaluate(
      client,
      sessionId,
      `(() => {
        const select = document.querySelector('[data-testid="select-edit-resume-profile-${sourceRecords.resumeId}"]');
        if (!(select instanceof HTMLSelectElement)) throw new Error("Resume Persona selector was not found.");
        select.value = ${JSON.stringify(sourceRecords.replacementProfileId)};
        select.dispatchEvent(new Event("change", { bubbles: true }));
        return select.value;
      })()`,
    );
    await clickTestId(
      client,
      sessionId,
      `button-save-resume-${sourceRecords.resumeId}`,
    );
    await waitForMissingTestId(client, sessionId, "library-dialog");
    await waitForPageText(client, sessionId, "Replacement Persona resume");

    assert.deepEqual(
      await evaluate(
        client,
        sessionId,
        `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) => {
          const resume = await createLocalStore().getResume(${JSON.stringify(sourceRecords.resumeId)});
          return {
            profileId: resume?.profileId,
            rawText: resume?.rawText,
            source: resume?.source,
          };
        })`,
      ),
      {
        profileId: sourceRecords.replacementProfileId,
        rawText: "Unassigned candidate\nProduct Designer",
        source: "upload",
      },
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("filters saved resumes by Persona assignment and remembers combined choices", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "resume-library-filter-browser-"),
  );
  let browser;
  let client;
  let sessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId } = await launchBrowser(
      appUrl,
      browserProfile,
    ));

    const records = await evaluate(
      client,
      sessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) => {
        const store = createLocalStore();
        const profile = await store.createProfile({
          name: "Assigned Persona",
          skills: [],
          workHistory: [],
          achievements: [],
          education: [],
        });
        const assigned = await store.createResume({
          profileId: profile.id,
          label: "Assigned candidate resume",
          rawText: "Assigned resume source for platform role",
          source: "paste",
        });
        const unassigned = await store.createResume({
          label: "Unassigned candidate resume",
          rawText: "Unassigned resume source for platform role",
          source: "upload",
        });
        return { assignedId: assigned.id, unassignedId: unassigned.id };
      })`,
    );

    await reloadPage(client, sessionId);
    await waitForTestId(client, sessionId, "link-library");
    await clickTestId(client, sessionId, "link-library");
    await waitForTestId(client, sessionId, "button-new-profile");
    await clickTestId(client, sessionId, "library-tab-resumes");
    await waitForTestId(client, sessionId, "select-resume-filter");
    await waitForTestId(
      client,
      sessionId,
      `button-edit-resume-${records.assignedId}`,
    );
    await waitForTestId(
      client,
      sessionId,
      `button-edit-resume-${records.unassignedId}`,
    );

    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="select-resume-filter"]')?.value`,
      ),
      "all",
    );

    await setSelectValue(
      client,
      sessionId,
      "select-resume-filter",
      "assigned",
    );
    await waitForTestId(
      client,
      sessionId,
      `button-use-resume-${records.assignedId}`,
    );
    await waitForTestId(
      client,
      sessionId,
      `button-edit-resume-${records.assignedId}`,
    );
    await waitForTestId(
      client,
      sessionId,
      `button-delete-resume-${records.assignedId}`,
    );
    await waitForMissingTestId(
      client,
      sessionId,
      `button-edit-resume-${records.unassignedId}`,
    );

    await setControlValue(
      client,
      sessionId,
      "input-resumes-search",
      "platform role",
    );
    await waitForTestId(
      client,
      sessionId,
      `button-use-resume-${records.assignedId}`,
    );
    await waitForMissingTestId(
      client,
      sessionId,
      `button-use-resume-${records.unassignedId}`,
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="select-resume-filter"]')?.value`,
      ),
      "assigned",
      "searching must preserve the assigned Persona filter",
    );

    await clickTestId(client, sessionId, "link-back-workspace");
    await waitForTestId(client, sessionId, "select-active-profile");
    await clickTestId(client, sessionId, "link-library");
    await waitForTestId(client, sessionId, "button-new-profile");
    await clickTestId(client, sessionId, "library-tab-resumes");
    await waitForTestId(client, sessionId, "select-resume-filter");
    await waitForTestId(client, sessionId, "input-resumes-search");
    await waitForTestId(
      client,
      sessionId,
      `button-use-resume-${records.assignedId}`,
    );
    await waitForMissingTestId(
      client,
      sessionId,
      `button-use-resume-${records.unassignedId}`,
    );
    assert.deepEqual(
      await evaluate(
        client,
        sessionId,
        `({
          filter: document.querySelector('[data-testid="select-resume-filter"]')?.value,
          search: document.querySelector('[data-testid="input-resumes-search"]')?.value,
        })`,
      ),
      { filter: "assigned", search: "platform role" },
      "returning to the library must preserve the Persona filter and source-text search together",
    );

    await reloadBrowserPage(client, sessionId);
    await waitForTestId(client, sessionId, "button-new-profile");
    await clickTestId(client, sessionId, "library-tab-resumes");
    await waitForTestId(client, sessionId, "select-resume-filter");
    await waitForTestId(client, sessionId, "input-resumes-search");
    await waitForTestId(
      client,
      sessionId,
      `button-use-resume-${records.assignedId}`,
    );
    await waitForMissingTestId(
      client,
      sessionId,
      `button-use-resume-${records.unassignedId}`,
    );
    assert.deepEqual(
      await evaluate(
        client,
        sessionId,
        `({
          filter: document.querySelector('[data-testid="select-resume-filter"]')?.value,
          search: document.querySelector('[data-testid="input-resumes-search"]')?.value,
        })`,
      ),
      { filter: "assigned", search: "platform role" },
      "reloading the library must preserve the Persona filter and source-text search together",
    );

    await clickTestId(client, sessionId, "button-clear-resumes-search");
    await waitForMissingTestId(client, sessionId, "button-clear-resumes-search");
    await waitForTestId(
      client,
      sessionId,
      `button-use-resume-${records.assignedId}`,
    );
    await waitForMissingTestId(
      client,
      sessionId,
      `button-use-resume-${records.unassignedId}`,
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="select-resume-filter"]')?.value`,
      ),
      "assigned",
      "clearing the search must keep the assigned Persona filter",
    );

    await clickTestId(client, sessionId, "link-back-workspace");
    await waitForTestId(client, sessionId, "select-active-profile");
    await clickTestId(client, sessionId, "link-library");
    await clickTestId(client, sessionId, "library-tab-resumes");
    await waitForTestId(client, sessionId, "select-resume-filter");
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="select-resume-filter"]')?.value`,
      ),
      "assigned",
    );

    await reloadBrowserPage(client, sessionId);
    await waitForTestId(client, sessionId, "button-new-profile");
    await clickTestId(client, sessionId, "library-tab-resumes");
    await waitForTestId(client, sessionId, "select-resume-filter");
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="select-resume-filter"]')?.value`,
      ),
      "assigned",
    );

    await setSelectValue(
      client,
      sessionId,
      "select-resume-filter",
      "unassigned",
    );
    await waitForTestId(
      client,
      sessionId,
      `button-use-resume-${records.unassignedId}`,
    );
    await waitForTestId(
      client,
      sessionId,
      `button-edit-resume-${records.unassignedId}`,
    );
    await waitForTestId(
      client,
      sessionId,
      `button-delete-resume-${records.unassignedId}`,
    );
    await waitForMissingTestId(
      client,
      sessionId,
      `button-edit-resume-${records.assignedId}`,
    );

    await setControlValue(
      client,
      sessionId,
      "input-resumes-search",
      "platform role",
    );
    await waitForTestId(
      client,
      sessionId,
      `button-use-resume-${records.unassignedId}`,
    );
    await waitForMissingTestId(
      client,
      sessionId,
      `button-use-resume-${records.assignedId}`,
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="select-resume-filter"]')?.value`,
      ),
      "unassigned",
      "searching must preserve the unassigned Persona filter",
    );

    await clickTestId(client, sessionId, "button-clear-resumes-search");
    await waitForMissingTestId(client, sessionId, "button-clear-resumes-search");
    await waitForTestId(
      client,
      sessionId,
      `button-use-resume-${records.unassignedId}`,
    );
    await waitForMissingTestId(
      client,
      sessionId,
      `button-use-resume-${records.assignedId}`,
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="select-resume-filter"]')?.value`,
      ),
      "unassigned",
      "clearing the search must keep the unassigned Persona filter",
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("keeps library sections synchronized across open tabs", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "library-section-cross-tab-browser-"),
  );
  let browser;
  let client;
  let firstSessionId;
  let secondSessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId: firstSessionId } = await launchBrowser(
      appUrl,
      browserProfile,
    ));

    const sourceRecords = await seedSourceRecords(client, firstSessionId);
    await reloadPage(client, firstSessionId);
    await clickTestId(client, firstSessionId, "link-library");
    await waitForTestId(client, firstSessionId, "button-new-profile");

    ({ sessionId: secondSessionId } = await openBrowserTab(client, appUrl));
    await clickTestId(client, secondSessionId, "link-library");
    await waitForTestId(client, secondSessionId, "button-new-profile");

    for (const tabId of ["profiles", "resumes", "jobs", "generations"]) {
      await clickTestId(client, firstSessionId, `library-tab-${tabId}`);
      await waitForSelectedLibraryTab(client, secondSessionId, tabId);
    }

    await clickTestId(client, firstSessionId, "library-tab-jobs");
    await waitForSelectedLibraryTab(client, secondSessionId, "jobs");
    await evaluate(
      client,
      firstSessionId,
      `localStorage.setItem("draftline-library-resume-page", "1")`,
    );
    await evaluate(
      client,
      firstSessionId,
      `localStorage.setItem("draftline-library-job-page", "1")`,
    );
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(
      await evaluate(
        client,
        secondSessionId,
        `document.querySelector('[role="tab"][aria-selected="true"]')?.id`,
      ),
      "library-tab-jobs",
      "unrelated pagination preference changes must not change the selected section",
    );

    await evaluate(
      client,
      firstSessionId,
      `localStorage.setItem("draftline-library-tab", "not-a-section")`,
    );
    await waitForSelectedLibraryTab(client, secondSessionId, "profiles");
    assert.equal(
      await evaluate(
        client,
        secondSessionId,
        `document.querySelector('[data-testid="button-edit-profile-${sourceRecords.profileId}"]') !== null`,
      ),
      true,
      "an invalid section event must keep the existing library available",
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("tracks saved-library section selection and restoration without saved content", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "library-analytics-browser-"),
  );
  const analyticsDocumentScript = `
    window.__libraryAnalyticsEvents = [];
    window.umami = {
      track(name, data) {
        window.__libraryAnalyticsEvents.push({ name, data });
      },
    };
  `;
  let browser;
  let client;
  let sessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId } = await launchBrowser(
      appUrl,
      browserProfile,
      analyticsDocumentScript,
    ));

    await waitForTestId(client, sessionId, "link-library");
    await clickTestId(client, sessionId, "link-library");
    await waitForTestId(client, sessionId, "button-new-profile");
    assert.deepEqual(
      await evaluate(
        client,
        sessionId,
        `window.__libraryAnalyticsEvents`,
      ),
      [],
      "a first library visit must not be reported as a restoration",
    );

    await clickTestId(client, sessionId, "library-tab-resumes");
    assert.deepEqual(
      await evaluate(
        client,
        sessionId,
        `window.__libraryAnalyticsEvents`,
      ),
      [
        {
          name: "library_section_selected",
          data: { section: "resumes" },
        },
      ],
      "section selection must report only the selected section",
    );

    await clickTestId(client, sessionId, "library-tab-resumes");
    assert.deepEqual(
      await evaluate(
        client,
        sessionId,
        `window.__libraryAnalyticsEvents`,
      ),
      [
        {
          name: "library_section_selected",
          data: { section: "resumes" },
        },
      ],
      "reselecting the current section must not report a change",
    );

    await reloadBrowserPage(client, sessionId);
    await waitForSelectedLibraryTab(client, sessionId, "resumes");
    assert.deepEqual(
      await evaluate(
        client,
        sessionId,
        `window.__libraryAnalyticsEvents`,
      ),
      [
        {
          name: "library_section_restored",
          data: { section: "resumes" },
        },
      ],
      "a saved section visit must report restoration with only its category",
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("searches mounted saved-library labels, source text, and legacy records", async () => {
  const appPort = await getFreePort();
  const basePath = "/candidate-review/";
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: basePath,
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "mounted-library-search-browser-"),
  );
  let browser;
  let client;
  let sessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}${basePath}`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId } = await launchBrowser(
      appUrl,
      browserProfile,
    ));

    await waitForTestId(client, sessionId, "link-library");
    await clickTestId(client, sessionId, "link-library");
    await waitForTestId(client, sessionId, "button-new-profile");

    const records = await seedLibrarySearchScenario(
      client,
      sessionId,
      basePath,
    );
    // The library is already mounted, so reload after the external fixture
    // writes to make its initial list read include every seeded record.
    await reloadBrowserPage(client, sessionId);
    await waitForTestId(client, sessionId, "button-new-profile");
    await clickTestId(client, sessionId, "library-tab-resumes");
    await waitForTestId(client, sessionId, "input-resumes-search");
    await waitForTestId(
      client,
      sessionId,
      `button-use-resume-${records.labeledResumeId}`,
    );

    const visibleRecordIds = async (kind) =>
      evaluate(
        client,
        sessionId,
        `Array.from(document.querySelectorAll('[data-testid^="button-use-${kind}-"]')).map((element) => element.getAttribute("data-testid")?.replace("button-use-${kind}-", ""))`,
      );
    const navigateToNextPage = async (kind) => {
      const nextPageTestId = `button-next-${kind}-page`;
      const recordKind = kind === "resumes" ? "resume" : "job";
      const currentPage = await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="status-${kind}-page"]')?.textContent ?? ""`,
      );
      assert.equal(
        await evaluate(
          client,
          sessionId,
          `document.querySelector('[data-testid="${nextPageTestId}"]')?.disabled ?? true`,
        ),
        false,
        `the ${kind} archive must offer a next page`,
      );
      await clickTestId(client, sessionId, nextPageTestId);
      await evaluate(
        client,
        sessionId,
        `new Promise((resolve, reject) => {
          const deadline = Date.now() + 2_000;
          const check = () => {
            const nextPage = document.querySelector('[data-testid="status-${kind}-page"]')?.textContent ?? "";
            if (nextPage && nextPage !== ${JSON.stringify(currentPage)}) {
              resolve(true);
              return;
            }
            if (Date.now() >= deadline) {
              reject(new Error("Timed out waiting for the library page to change."));
              return;
            }
            setTimeout(check, 20);
          };
          check();
        })`,
      );
      await evaluate(
        client,
        sessionId,
        `new Promise((resolve, reject) => {
          const deadline = Date.now() + 2_000;
          const check = () => {
            if (document.querySelectorAll('[data-testid^="button-use-${recordKind}-"]').length > 0) {
              resolve(true);
              return;
            }
            if (Date.now() >= deadline) {
              reject(new Error("Timed out waiting for records on the next library page."));
              return;
            }
            setTimeout(check, 20);
          };
          check();
        })`,
      );
    };

    assert.deepEqual(
      new Set(await visibleRecordIds("resume")),
      new Set([
        records.labeledResumeId,
        records.unlabeledResumeId,
        records.legacyResumeId,
      ]),
      "the mounted resume library must include labeled, unlabeled, and legacy records",
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector("#library-panel-resumes")?.textContent.includes("Unlabeled resume")`,
      ),
      true,
      "legacy and unlabeled resumes must retain their fallback label",
    );

    await setControlValue(
      client,
      sessionId,
      "input-resumes-search",
      "Platform master resume",
    );
    await waitForTestId(
      client,
      sessionId,
      `button-use-resume-${records.labeledResumeId}`,
    );
    await waitForMissingTestId(
      client,
      sessionId,
      `button-use-resume-${records.unlabeledResumeId}`,
    );
    await waitForMissingTestId(
      client,
      sessionId,
      `button-use-resume-${records.legacyResumeId}`,
    );
    const labeledResumeRow = await evaluate(
      client,
      sessionId,
      `document.querySelector('[data-testid="button-use-resume-${records.labeledResumeId}"]')?.closest("article")?.textContent ?? ""`,
    );
    assert.match(labeledResumeRow, /Search Persona resume · Café Platform master resume/);
    const labeledResumeCreatedAt = await evaluate(
      client,
      sessionId,
      `import(${JSON.stringify(`${basePath}src/lib/indexed-db.ts`)}).then(async ({ createLocalStore }) => (await createLocalStore().getResume(${JSON.stringify(records.labeledResumeId)}))?.createdAt)`,
    );
    const labeledResumeDate = await evaluate(
      client,
      sessionId,
      `new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" }).format(new Date(${JSON.stringify(labeledResumeCreatedAt)}))`,
    );
    assert.match(
      labeledResumeRow,
      new RegExp(`Saved ${labeledResumeDate.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`),
      "searching by resume label must retain Persona and saved-date metadata",
    );

    await setControlValue(
      client,
      sessionId,
      "input-resumes-search",
      "cafe\u0301 pLaTfOrM",
    );
    await waitForTestId(
      client,
      sessionId,
      `button-use-resume-${records.labeledResumeId}`,
    );
    assert.match(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="button-use-resume-${records.labeledResumeId}"]')?.closest("article")?.textContent ?? ""`,
      ),
      /Café Platform master resume/,
      "mixed-case decomposed accents must match the saved resume label without changing its display",
    );

    await setControlValue(
      client,
      sessionId,
      "input-resumes-search",
      "accessibility and design systems",
    );
    await waitForTestId(
      client,
      sessionId,
      `button-use-resume-${records.labeledResumeId}`,
    );
    await waitForMissingTestId(
      client,
      sessionId,
      `button-use-resume-${records.unlabeledResumeId}`,
    );

    await setControlValue(
      client,
      sessionId,
      "input-resumes-search",
      "resume text that does not exist",
    );
    await waitForPageText(client, sessionId, "No matching sources.");
    await waitForMissingTestId(
      client,
      sessionId,
      `button-use-resume-${records.labeledResumeId}`,
    );

    await clickTestId(client, sessionId, "button-clear-resumes-search");
    await waitForMissingTestId(client, sessionId, "button-clear-resumes-search");
    for (const resumeId of [
      records.labeledResumeId,
      records.unlabeledResumeId,
      records.legacyResumeId,
    ]) {
      await waitForTestId(client, sessionId, `button-use-resume-${resumeId}`);
    }

    await clickTestId(client, sessionId, "library-tab-jobs");
    await waitForTestId(client, sessionId, "input-jobs-search");
    assert.deepEqual(
      new Set(await visibleRecordIds("job")),
      new Set([
        records.labeledJobId,
        records.unlabeledJobId,
        records.legacyJobId,
      ]),
      "the mounted job library must include labeled, unlabeled, and legacy records",
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector("#library-panel-jobs")?.textContent.includes("Unlabeled job description")`,
      ),
      true,
      "legacy and unlabeled jobs must retain their fallback label",
    );

    await setControlValue(
      client,
      sessionId,
      "input-jobs-search",
      "Platform role",
    );
    await waitForTestId(
      client,
      sessionId,
      `button-use-job-${records.labeledJobId}`,
    );
    await waitForMissingTestId(
      client,
      sessionId,
      `button-use-job-${records.unlabeledJobId}`,
    );
    await waitForMissingTestId(
      client,
      sessionId,
      `button-use-job-${records.legacyJobId}`,
    );

    await setControlValue(
      client,
      sessionId,
      "input-jobs-search",
      "cafe\u0301 pLaTfOrM",
    );
    await waitForTestId(
      client,
      sessionId,
      `button-use-job-${records.labeledJobId}`,
    );
    assert.match(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="button-use-job-${records.labeledJobId}"]')?.closest("article")?.textContent ?? ""`,
      ),
      /Café Platform role/,
      "mixed-case decomposed accents must match the saved job label without changing its display",
    );

    await setControlValue(
      client,
      sessionId,
      "input-jobs-search",
      "distributed systems and observability",
    );
    await waitForTestId(
      client,
      sessionId,
      `button-use-job-${records.labeledJobId}`,
    );
    await waitForMissingTestId(
      client,
      sessionId,
      `button-use-job-${records.unlabeledJobId}`,
    );

    await setControlValue(
      client,
      sessionId,
      "input-jobs-search",
      "job text that does not exist",
    );
    await waitForPageText(client, sessionId, "No matching sources.");
    await waitForMissingTestId(
      client,
      sessionId,
      `button-use-job-${records.labeledJobId}`,
    );

    await clickTestId(client, sessionId, "button-clear-jobs-search");
    await waitForMissingTestId(client, sessionId, "button-clear-jobs-search");
    for (const jobId of [
      records.labeledJobId,
      records.unlabeledJobId,
      records.legacyJobId,
    ]) {
      await waitForTestId(client, sessionId, `button-use-job-${jobId}`);
    }

    await clickTestId(client, sessionId, "library-tab-resumes");
    await waitForTestId(client, sessionId, "input-resumes-search");
    await setControlValue(
      client,
      sessionId,
      "input-resumes-search",
      "Platform master resume",
    );
    await waitForTestId(
      client,
      sessionId,
      `button-use-resume-${records.labeledResumeId}`,
    );
    await waitForMissingTestId(
      client,
      sessionId,
      `button-use-resume-${records.unlabeledResumeId}`,
    );
    await waitForMissingTestId(
      client,
      sessionId,
      `button-use-resume-${records.legacyResumeId}`,
    );
    await clickTestId(client, sessionId, "button-clear-resumes-search");
    await waitForMissingTestId(
      client,
      sessionId,
      "button-clear-resumes-search",
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="input-resumes-search"]')?.value`,
      ),
      "",
      "clearing the resume search must update the in-memory query when localStorage fails",
    );
    assert.deepEqual(
      (
        await evaluate(
          client,
          sessionId,
          `Array.from(document.querySelectorAll('[data-testid^="button-use-resume-"]')).map((element) => element.getAttribute("data-testid")?.replace("button-use-resume-", "")).sort()`,
        )
      ),
      [
        records.labeledResumeId,
        records.unlabeledResumeId,
        records.legacyResumeId,
      ].sort(),
      "clearing the resume search must show every matching record again",
    );

    await clickTestId(client, sessionId, "library-tab-jobs");
    await waitForTestId(client, sessionId, "input-jobs-search");
    await setControlValue(
      client,
      sessionId,
      "input-jobs-search",
      "Platform role",
    );
    await waitForTestId(
      client,
      sessionId,
      `button-use-job-${records.labeledJobId}`,
    );
    await waitForMissingTestId(
      client,
      sessionId,
      `button-use-job-${records.unlabeledJobId}`,
    );
    await waitForMissingTestId(
      client,
      sessionId,
      `button-use-job-${records.legacyJobId}`,
    );

    await clickTestId(client, sessionId, "library-tab-resumes");
    await waitForTestId(client, sessionId, "input-resumes-search");
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="input-resumes-search"]')?.value`,
      ),
      "",
      "clearing the resume search must persist when switching back to resumes",
    );
    for (const resumeId of [
      records.labeledResumeId,
      records.unlabeledResumeId,
      records.legacyResumeId,
    ]) {
      await waitForTestId(client, sessionId, `button-use-resume-${resumeId}`);
    }

    await clickTestId(client, sessionId, "library-tab-jobs");
    await waitForTestId(client, sessionId, "input-jobs-search");
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="input-jobs-search"]')?.value`,
      ),
      "Platform role",
      "clearing the resume search must preserve the job search query",
    );
    await waitForTestId(
      client,
      sessionId,
      `button-use-job-${records.labeledJobId}`,
    );
    await waitForMissingTestId(
      client,
      sessionId,
      `button-use-job-${records.unlabeledJobId}`,
    );
    await waitForMissingTestId(
      client,
      sessionId,
      `button-use-job-${records.legacyJobId}`,
    );

    await clickTestId(client, sessionId, "button-clear-jobs-search");
    await waitForMissingTestId(client, sessionId, "button-clear-jobs-search");
    for (const jobId of [
      records.labeledJobId,
      records.unlabeledJobId,
      records.legacyJobId,
    ]) {
      await waitForTestId(client, sessionId, `button-use-job-${jobId}`);
    }

    await clickTestId(client, sessionId, "library-tab-resumes");
    await waitForTestId(client, sessionId, "input-resumes-search");
    await setControlValue(
      client,
      sessionId,
      "input-resumes-search",
      "Platform master resume",
    );
    await setSelectValue(
      client,
      sessionId,
      "select-resume-filter",
      "assigned",
    );
    await clickTestId(client, sessionId, "library-tab-jobs");
    await waitForTestId(client, sessionId, "input-jobs-search");
    await setControlValue(
      client,
      sessionId,
      "input-jobs-search",
      "Platform role",
    );
    await clickTestId(client, sessionId, "link-back-workspace");
    await waitForTestId(client, sessionId, "select-active-profile");
    await clickTestId(client, sessionId, "link-library");
    await waitForTestId(client, sessionId, "button-new-profile");
    await clickTestId(client, sessionId, "library-tab-resumes");
    await waitForTestId(client, sessionId, "input-resumes-search");
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="input-resumes-search"]')?.value`,
      ),
      "Platform master resume",
      "leaving and returning must restore the saved resume search",
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="select-resume-filter"]')?.value`,
      ),
      "assigned",
      "leaving and returning must preserve the Persona filter",
    );
    await clickTestId(client, sessionId, "library-tab-jobs");
    await waitForTestId(client, sessionId, "input-jobs-search");
    await waitForTestId(
      client,
      sessionId,
      `button-use-job-${records.labeledJobId}`,
    );
    await waitForMissingTestId(
      client,
      sessionId,
      `button-use-job-${records.unlabeledJobId}`,
    );
    await waitForMissingTestId(
      client,
      sessionId,
      `button-use-job-${records.legacyJobId}`,
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="input-jobs-search"]')?.value`,
      ),
      "Platform role",
      "leaving and returning must restore the saved job-description search",
    );
    assert.deepEqual(
      new Set(await visibleRecordIds("job")),
      new Set([records.labeledJobId]),
      "leaving and returning must preserve the filtered saved job IDs",
    );

    await reloadBrowserPage(client, sessionId);
    await waitForTestId(client, sessionId, "link-library");
    await clickTestId(client, sessionId, "link-library");
    await waitForTestId(client, sessionId, "button-new-profile");
    await clickTestId(client, sessionId, "library-tab-resumes");
    await waitForTestId(client, sessionId, "input-resumes-search");
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="input-resumes-search"]')?.value`,
      ),
      "Platform master resume",
      "reloading must restore the saved resume search",
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="select-resume-filter"]')?.value`,
      ),
      "assigned",
      "reloading must preserve the Persona filter",
    );
    await waitForTestId(
      client,
      sessionId,
      `button-use-resume-${records.labeledResumeId}`,
    );
    await waitForMissingTestId(
      client,
      sessionId,
      `button-use-resume-${records.unlabeledResumeId}`,
    );
    await waitForMissingTestId(
      client,
      sessionId,
      `button-use-resume-${records.legacyResumeId}`,
    );
    await clickTestId(client, sessionId, "button-clear-resumes-search");
    await waitForMissingTestId(client, sessionId, "button-clear-resumes-search");
    await clickTestId(client, sessionId, "library-tab-jobs");
    await waitForTestId(client, sessionId, "input-jobs-search");
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="input-jobs-search"]')?.value`,
      ),
      "Platform role",
      "reloading must restore the saved job-description search",
    );
    await waitForTestId(
      client,
      sessionId,
      `button-use-job-${records.labeledJobId}`,
    );
    await waitForMissingTestId(
      client,
      sessionId,
      `button-use-job-${records.unlabeledJobId}`,
    );
    await waitForMissingTestId(
      client,
      sessionId,
      `button-use-job-${records.legacyJobId}`,
    );
    assert.deepEqual(
      new Set(await visibleRecordIds("job")),
      new Set([records.labeledJobId]),
      "reloading must preserve the filtered saved job IDs",
    );
    await clickTestId(client, sessionId, "button-clear-jobs-search");
    await waitForMissingTestId(client, sessionId, "button-clear-jobs-search");
    await clickTestId(client, sessionId, "library-tab-resumes");
    await waitForTestId(client, sessionId, "input-resumes-search");
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="input-resumes-search"]')?.value`,
      ),
      "",
      "clearing the resume search must remove only the resume search",
    );

    const archive = await seedLargeLibrarySearchScenario(
      client,
      sessionId,
      basePath,
    );
    await reloadBrowserPage(client, sessionId);
    await waitForTestId(client, sessionId, "button-new-profile");
    await clickTestId(client, sessionId, "library-tab-resumes");
    await waitForTestId(client, sessionId, "input-resumes-search");

    const archiveResumeIds = await visibleRecordIds("resume");
    assert.ok(
      archiveResumeIds.length <= 50,
      "the large resume archive must render a bounded page",
    );
    assert.ok(
      archiveResumeIds.includes(archive.firstResumeId),
      "the first resume page must include the newest archive record",
    );
    assert.ok(
      archiveResumeIds[0] && archiveResumeIds.at(-1),
      "the first resume page must expose both its first and last visible records",
    );
    assert.match(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="status-resumes-pagination"]')?.textContent ?? ""`,
      ),
      /Showing 1–50 of \d+ resumes/,
      "the resume archive must expose its bounded page range",
    );

    await setControlValue(
      client,
      sessionId,
      "input-resumes-search",
      "Unique archive target resume",
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="input-resumes-search"]')?.value`,
      ),
      "Unique archive target resume",
      "typing in a large archive must update the search input immediately",
    );
    await waitForTestId(
      client,
      sessionId,
      `button-use-resume-${archive.resumeTargetId}`,
      2_000,
    );
    assert.deepEqual(
      await visibleRecordIds("resume"),
      [archive.resumeTargetId],
      "the large archive search must settle on the matching resume without stale rows",
    );

    await setControlValue(
      client,
      sessionId,
      "input-resumes-search",
      "archive resume query with no matches",
    );
    await waitForPageText(client, sessionId, "No matching sources.", 2_000);
    assert.deepEqual(
      await visibleRecordIds("resume"),
      [],
      "a large archive no-match search must remove the previous resume result",
    );
    await clickTestId(client, sessionId, "button-clear-resumes-search");
    await waitForTestId(client, sessionId, "library-pagination-resumes", 2_000);
    assert.ok(
      (await visibleRecordIds("resume")).length <= 50,
      "clearing a large archive search must keep resume rendering bounded",
    );
    await setControlValue(
      client,
      sessionId,
      "input-resumes-search",
      "Archive",
    );
    await waitForTestId(client, sessionId, "select-resumes-page");
    await setSelectValue(
      client,
      sessionId,
      "select-resumes-page",
      "1",
    );
    await waitForTestIdText(
      client,
      sessionId,
      "status-resumes-pagination",
      "Showing 51–100 of 100 resumes",
    );
    assert.deepEqual(
      await visibleRecordIds("resume"),
      archive.resumeSecondPageIds,
      "the filtered resume archive must show the expected IDs on its second page",
    );
    assert.ok(
      (await visibleRecordIds("resume")).length <= 50,
      "resume page jumps must keep rendering bounded",
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="select-resumes-page"]')?.value`,
      ),
      "1",
      "the resume page selector must reflect the direct page jump",
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="button-previous-resumes-page"]')?.disabled`,
      ),
      false,
      "the final resume page must offer navigation back through the archive",
    );

    await clickTestId(client, sessionId, "library-tab-jobs");
    await waitForTestId(client, sessionId, "input-jobs-search");
    const archiveJobIds = await visibleRecordIds("job");
    assert.ok(
      archiveJobIds.length <= 50,
      "the large job archive must render a bounded page",
    );
    assert.ok(
      archiveJobIds.includes(archive.firstJobId),
      "the first job page must include the newest archive record",
    );
    assert.ok(
      archiveJobIds[0] && archiveJobIds.at(-1),
      "the first job page must expose both its first and last visible records",
    );
    assert.match(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="status-jobs-pagination"]')?.textContent ?? ""`,
      ),
      /Showing 1–50 of \d+ job descriptions/,
      "the job archive must expose its bounded page range",
    );
    await setControlValue(
      client,
      sessionId,
      "input-jobs-search",
      "Unique archive target job",
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="input-jobs-search"]')?.value`,
      ),
      "Unique archive target job",
      "typing in a large job archive must update the search input immediately",
    );
    await waitForTestId(
      client,
      sessionId,
      `button-use-job-${archive.jobTargetId}`,
      2_000,
    );
    assert.deepEqual(
      await visibleRecordIds("job"),
      [archive.jobTargetId],
      "the large archive search must settle on the matching job without stale rows",
    );

    await setControlValue(
      client,
      sessionId,
      "input-jobs-search",
      "archive job query with no matches",
    );
    await waitForPageText(client, sessionId, "No matching sources.", 2_000);
    assert.deepEqual(
      await visibleRecordIds("job"),
      [],
      "a large archive no-match search must remove the previous job result",
    );
    await clickTestId(client, sessionId, "button-clear-jobs-search");
    await waitForTestId(client, sessionId, "library-pagination-jobs", 2_000);
    assert.ok(
      (await visibleRecordIds("job")).length <= 50,
      "clearing a large archive search must keep job rendering bounded",
    );
    await setSelectValue(
      client,
      sessionId,
      "select-jobs-page",
      "1",
    );
    assert.ok(
      (await visibleRecordIds("job")).length <= 50,
      "job page jumps must keep rendering bounded",
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="select-jobs-page"]')?.value`,
      ),
      "1",
      "the job page selector must reflect the direct page jump",
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="button-previous-jobs-page"]')?.disabled`,
      ),
      false,
      "the final job page must offer navigation back through the archive",
    );

    await setControlValue(
      client,
      sessionId,
      "input-jobs-search",
      "Archive",
    );
    await waitForTestId(client, sessionId, "select-jobs-page");
    await setSelectValue(
      client,
      sessionId,
      "select-jobs-page",
      "1",
    );
    await waitForTestIdText(
      client,
      sessionId,
      "status-jobs-pagination",
      "Showing 51–100 of 100 job descriptions",
    );
    assert.deepEqual(
      await visibleRecordIds("job"),
      archive.jobSecondPageIds,
      "the filtered job archive must show the expected IDs on its second page",
    );

    await clickTestId(client, sessionId, "link-back-workspace");
    await waitForTestId(client, sessionId, "select-active-profile");
    await clickTestId(client, sessionId, "link-library");
    await waitForTestId(client, sessionId, "button-new-profile");
    await clickTestId(client, sessionId, "library-tab-resumes");
    await waitForTestId(client, sessionId, "input-resumes-search");
    await waitForTestIdText(
      client,
      sessionId,
      "status-resumes-pagination",
      "Showing 51–100 of 100 resumes",
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="input-resumes-search"]')?.value`,
      ),
      "Archive",
      "returning to the library must restore the filtered resume query",
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="select-resumes-page"]')?.value`,
      ),
      "1",
      "returning to the library must restore the filtered resume page",
    );
    assert.deepEqual(
      await visibleRecordIds("resume"),
      archive.resumeSecondPageIds,
      "returning to the library must preserve the filtered second-page resume IDs",
    );
    await clickTestId(client, sessionId, "library-tab-jobs");
    await waitForTestId(client, sessionId, "input-jobs-search");
    await waitForTestIdText(
      client,
      sessionId,
      "status-jobs-pagination",
      "Showing 51–100 of 100 job descriptions",
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="input-jobs-search"]')?.value`,
      ),
      "Archive",
      "returning to the library must restore the filtered job query",
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="select-jobs-page"]')?.value`,
      ),
      "1",
      "returning to the library must restore the filtered job page",
    );
    assert.deepEqual(
      await visibleRecordIds("job"),
      archive.jobSecondPageIds,
      "returning to the library must preserve the filtered second-page job IDs",
    );

    await reloadBrowserPage(client, sessionId);
    await waitForTestId(client, sessionId, "button-new-profile");
    await clickTestId(client, sessionId, "library-tab-resumes");
    await waitForTestId(client, sessionId, "input-resumes-search");
    await waitForTestId(client, sessionId, "select-resumes-page");
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="input-resumes-search"]')?.value`,
      ),
      "Archive",
      "reloading must restore the filtered resume query",
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="select-resumes-page"]')?.value`,
      ),
      "1",
      "reloading must restore the selected resume archive page",
    );
    await waitForTestIdText(
      client,
      sessionId,
      "status-resumes-pagination",
      "Showing 51–100 of 100 resumes",
    );
    assert.deepEqual(
      await visibleRecordIds("resume"),
      archive.resumeSecondPageIds,
      "reloading must preserve the filtered second-page resume IDs",
    );
    await clickTestId(client, sessionId, "library-tab-jobs");
    await waitForTestId(client, sessionId, "select-jobs-page");
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="select-jobs-page"]')?.value`,
      ),
      "1",
      "reloading must restore the filtered job-description archive page",
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="input-jobs-search"]')?.value`,
      ),
      "Archive",
      "reloading must restore the filtered job query",
    );
    await waitForTestIdText(
      client,
      sessionId,
      "status-jobs-pagination",
      "Showing 51–100 of 100 job descriptions",
    );
    assert.deepEqual(
      await visibleRecordIds("job"),
      archive.jobSecondPageIds,
      "reloading must preserve the filtered second-page job IDs",
    );

    await evaluate(
      client,
      sessionId,
      `import(${JSON.stringify(`${basePath}src/lib/indexed-db.ts`)}).then(async ({ createLocalStore }) => {
        const store = createLocalStore();
        const resumes = await store.listResumes();
        const jobs = await store.listJobDescriptions();
        for (const resume of resumes.slice(40)) await store.deleteResume(resume.id);
        for (const job of jobs.slice(40)) await store.deleteJobDescription(job.id);
        return { resumesRemaining: (await store.listResumes()).length, jobsRemaining: (await store.listJobDescriptions()).length };
      })`,
    );
    await waitForMissingTestId(client, sessionId, "library-pagination-jobs");
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `localStorage.getItem("draftline-library-job-page")`,
      ),
      "0",
      "shrinking the job archive must clamp and persist its restored page",
    );
    await clickTestId(client, sessionId, "library-tab-resumes");
    await waitForMissingTestId(client, sessionId, "library-pagination-resumes");
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `localStorage.getItem("draftline-library-resume-page")`,
      ),
      "0",
      "shrinking the resume archive must clamp and persist its restored page",
    );

    await clickTestId(client, sessionId, "library-tab-generations");
    await waitForPageText(client, sessionId, "Nothing saved here yet.");
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("keeps mounted saved-library searches usable when localStorage fails", async () => {
  const appPort = await getFreePort();
  const basePath = "/candidate-review/";
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: basePath,
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "mounted-library-storage-failure-browser-"),
  );
  const documentScript = `(() => {
    const storage = window.localStorage;
    const prototype = Object.getPrototypeOf(storage);
    const counts = { getItem: 0, setItem: 0, removeItem: 0 };
    const state = {
      blocked: window.sessionStorage.getItem("__libraryStorageBlocked") !== "false",
    };
    for (const method of Object.keys(counts)) {
      const original = prototype[method];
      prototype[method] = function (...args) {
        if (this === storage && state.blocked) {
          counts[method] += 1;
          throw new DOMException("Temporary localStorage failure", "SecurityError");
        }
        return original.apply(this, args);
      };
    }
    window.__libraryStorageFailureState = state;
    window.__libraryStorageFailureCounts = counts;
  })();`;
  let browser;
  let client;
  let sessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}${basePath}`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId } = await launchBrowser(
      appUrl,
      browserProfile,
      documentScript,
    ));

    await waitForTestId(client, sessionId, "link-library");
    await clickTestId(client, sessionId, "link-library");
    await waitForTestId(client, sessionId, "button-new-profile");

    const records = await seedLibrarySearchScenario(
      client,
      sessionId,
      basePath,
    );
    // The fixture writes happen after the initial library load. Reload while
    // storage is still blocked so the library must recover with empty queries.
    await reloadBrowserPage(client, sessionId);
    await waitForTestId(client, sessionId, "button-new-profile");
    await clickTestId(client, sessionId, "library-tab-resumes");
    await waitForTestId(client, sessionId, "input-resumes-search");

    await setControlValue(
      client,
      sessionId,
      "input-resumes-search",
      "Platform master resume",
    );
    await waitForTestId(
      client,
      sessionId,
      `button-use-resume-${records.labeledResumeId}`,
    );
    await waitForMissingTestId(
      client,
      sessionId,
      `button-use-resume-${records.unlabeledResumeId}`,
    );
    await waitForMissingTestId(
      client,
      sessionId,
      `button-use-resume-${records.legacyResumeId}`,
    );

    await clickTestId(client, sessionId, "library-tab-jobs");
    await waitForTestId(client, sessionId, "input-jobs-search");
    await setControlValue(
      client,
      sessionId,
      "input-jobs-search",
      "Platform role",
    );
    await waitForTestId(
      client,
      sessionId,
      `button-use-job-${records.labeledJobId}`,
    );
    await waitForMissingTestId(
      client,
      sessionId,
      `button-use-job-${records.unlabeledJobId}`,
    );
    await waitForMissingTestId(
      client,
      sessionId,
      `button-use-job-${records.legacyJobId}`,
    );
    await clickTestId(client, sessionId, "button-clear-jobs-search");
    await waitForMissingTestId(
      client,
      sessionId,
      "button-clear-jobs-search",
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="input-jobs-search"]')?.value`,
      ),
      "",
      "clearing the job search must update the in-memory query when localStorage fails",
    );
    assert.deepEqual(
      (
        await evaluate(
          client,
          sessionId,
          `Array.from(document.querySelectorAll('[data-testid^="button-use-job-"]')).map((element) => element.getAttribute("data-testid")?.replace("button-use-job-", "")).sort()`,
        )
      ),
      [records.labeledJobId, records.unlabeledJobId, records.legacyJobId].sort(),
      "clearing the job search must show every matching record again",
    );

    const storageFailureState = await evaluate(
      client,
      sessionId,
      `window.__libraryStorageFailureCounts`,
    );
    assert.ok(
      storageFailureState.getItem > 0,
      "the mounted library test must exercise a localStorage read failure",
    );
    assert.ok(
      storageFailureState.setItem > 0,
      "the mounted library test must exercise a localStorage write failure",
    );
    assert.ok(
      storageFailureState.removeItem > 0,
      "the mounted library test must exercise a localStorage clear failure",
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.body?.textContent?.includes("Temporary localStorage failure") ?? false`,
      ),
      false,
      "the library must not expose the localStorage exception",
    );

    await clickTestId(client, sessionId, "library-tab-resumes");
    await waitForTestId(client, sessionId, "input-resumes-search");
    await setControlValue(
      client,
      sessionId,
      "input-resumes-search",
      "Platform master resume",
    );
    await waitForTestId(
      client,
      sessionId,
      `button-use-resume-${records.labeledResumeId}`,
    );
    await clickTestId(client, sessionId, "library-tab-jobs");
    await waitForTestId(client, sessionId, "input-jobs-search");
    await setControlValue(
      client,
      sessionId,
      "input-jobs-search",
      "Platform role",
    );
    await waitForTestId(
      client,
      sessionId,
      `button-use-job-${records.labeledJobId}`,
    );

    await evaluate(
      client,
      sessionId,
      `(() => {
        window.__libraryStorageFailureState.blocked = false;
        sessionStorage.setItem("__libraryStorageBlocked", "false");
        return true;
      })()`,
    );
    await reloadBrowserPage(client, sessionId);
    await waitForTestId(client, sessionId, "button-new-profile");
    await clickTestId(client, sessionId, "library-tab-resumes");
    await waitForTestId(client, sessionId, "input-resumes-search");
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="input-resumes-search"]')?.value`,
      ),
      "Platform master resume",
      "recovering localStorage must restore the saved resume search after reload",
    );
    await waitForTestId(
      client,
      sessionId,
      `button-use-resume-${records.labeledResumeId}`,
    );
    await waitForMissingTestId(
      client,
      sessionId,
      `button-use-resume-${records.unlabeledResumeId}`,
    );
    await waitForMissingTestId(
      client,
      sessionId,
      `button-use-resume-${records.legacyResumeId}`,
    );

    await clickTestId(client, sessionId, "library-tab-jobs");
    await waitForTestId(client, sessionId, "input-jobs-search");
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="input-jobs-search"]')?.value`,
      ),
      "Platform role",
      "recovering localStorage must restore the saved job search after reload",
    );
    await waitForTestId(
      client,
      sessionId,
      `button-use-job-${records.labeledJobId}`,
    );
    await waitForMissingTestId(
      client,
      sessionId,
      `button-use-job-${records.unlabeledJobId}`,
    );
    await waitForMissingTestId(
      client,
      sessionId,
      `button-use-job-${records.legacyJobId}`,
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.body?.textContent?.includes("Temporary localStorage failure") ?? false`,
      ),
      false,
      "the recovered library must not expose the localStorage exception",
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("keeps malformed and unavailable saved-library pages usable", async () => {
  const appPort = await getFreePort();
  const documentScript = `(() => {
    const storage = window.localStorage;
    const prototype = Object.getPrototypeOf(storage);
    const state = {
      blocked: window.sessionStorage.getItem("__libraryPageStorageBlocked") !== "false",
    };
    for (const method of ["getItem", "setItem", "removeItem"]) {
      const original = prototype[method];
      prototype[method] = function (...args) {
        if (this === storage && state.blocked) {
          throw new DOMException("Temporary localStorage failure", "SecurityError");
        }
        return original.apply(this, args);
      };
    }
    window.__libraryPageStorageState = state;
  })();`;
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "resume-library-page-storage-browser-"),
  );
  let browser;
  let client;
  let sessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId } = await launchBrowser(
      appUrl,
      browserProfile,
      documentScript,
    ));

    await waitForTestId(client, sessionId, "link-library");
    await clickTestId(client, sessionId, "link-library");
    await waitForTestId(client, sessionId, "button-new-profile");
    const archive = await seedLargeLibrarySearchScenario(
      client,
      sessionId,
      "/",
    );
    await reloadBrowserPage(client, sessionId);
    await waitForTestId(client, sessionId, "button-new-profile");
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[role="tab"][aria-selected="true"]')?.id`,
      ),
      "library-tab-profiles",
      "an unavailable section preference must fall back to Personas",
    );

    await evaluate(
      client,
      sessionId,
      `(() => {
        window.__libraryPageStorageState.blocked = false;
        sessionStorage.setItem("__libraryPageStorageBlocked", "false");
        localStorage.setItem("draftline-library-tab", "not-a-section");
        localStorage.setItem("draftline-library-resume-page", "not-a-page");
        localStorage.setItem("draftline-library-job-page", "-1");
        return true;
      })()`,
    );
    await reloadBrowserPage(client, sessionId);
    await waitForTestId(client, sessionId, "library-tab-profiles");
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[role="tab"][aria-selected="true"]')?.id`,
      ),
      "library-tab-profiles",
      "an invalid section preference must fall back to Personas",
    );
    for (const tabId of [
      "profiles",
      "resumes",
      "jobs",
      "generations",
    ]) {
      await clickTestId(client, sessionId, `library-tab-${tabId}`);
      await reloadBrowserPage(client, sessionId);
      await waitForTestId(client, sessionId, "library-tab-profiles");
      assert.equal(
        await evaluate(
          client,
          sessionId,
          `document.querySelector('[role="tab"][aria-selected="true"]')?.id`,
        ),
        `library-tab-${tabId}`,
        `${tabId} section preference must restore after reload`,
      );
    }
    await clickTestId(client, sessionId, "library-tab-resumes");
    await waitForTestId(client, sessionId, "select-resumes-page");
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="select-resumes-page"]')?.value`,
      ),
      "0",
      "malformed resume page preferences must fall back to page one",
    );
    assert.ok(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="button-use-resume-${archive.firstResumeId}"]') !== null`,
      ),
      "the first resume page must remain visible after a malformed preference",
    );

    await clickTestId(client, sessionId, "library-tab-jobs");
    await waitForTestId(client, sessionId, "select-jobs-page");
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="select-jobs-page"]')?.value`,
      ),
      "0",
      "negative job page preferences must fall back to page one",
    );
    assert.ok(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="button-use-job-${archive.firstJobId}"]') !== null`,
      ),
      "the first job page must remain visible after an invalid preference",
    );

    await evaluate(
      client,
      sessionId,
      `(() => {
        window.__libraryPageStorageState.blocked = true;
        sessionStorage.removeItem("__libraryPageStorageBlocked");
        return true;
      })()`,
    );
    await reloadBrowserPage(client, sessionId);
    await waitForTestId(client, sessionId, "library-tab-profiles");
    await clickTestId(client, sessionId, "library-tab-resumes");
    await waitForTestId(client, sessionId, "select-resumes-page");
    await setSelectValue(client, sessionId, "select-resumes-page", "1");
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="select-resumes-page"]')?.value`,
      ),
      "1",
      "pagination must remain usable while localStorage is unavailable",
    );
    await evaluate(
      client,
      sessionId,
      `(() => {
        window.__libraryPageStorageState.blocked = false;
        sessionStorage.setItem("__libraryPageStorageBlocked", "false");
        return true;
      })()`,
    );
    await reloadBrowserPage(client, sessionId);
    await waitForTestId(client, sessionId, "library-tab-profiles");
    await clickTestId(client, sessionId, "library-tab-resumes");
    await waitForTestId(client, sessionId, "select-resumes-page");
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="select-resumes-page"]')?.value`,
      ),
      "1",
      "a valid page preference must restore after storage recovers",
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("keeps saved resume confirmation separate from workspace Persona sync failures", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "resume-workspace-sync-browser-"),
  );
  let browser;
  let client;
  let sessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId } = await launchBrowser(
      appUrl,
      browserProfile,
      storageRetryControllerDocumentScript,
    ));

    const sourceRecords = await seedWorkspaceResumeSyncScenario(
      client,
      sessionId,
    );
    await reloadPage(client, sessionId, {
      resumeText: "Workspace resume text that must stay unchanged",
      jobDescriptionText: "Workspace job description that must stay unchanged",
    });
    await waitForTestId(client, sessionId, "select-active-profile");

    await clickTestId(client, sessionId, "link-library");
    await waitForTestId(client, sessionId, "button-new-profile");
    await clickTestId(client, sessionId, "library-tab-resumes");
    await clickTestId(
      client,
      sessionId,
      `button-edit-resume-${sourceRecords.resumeId}`,
    );
    await waitForTestId(client, sessionId, "library-dialog");
    await setTextarea(
      client,
      sessionId,
      `textarea-edit-resume-${sourceRecords.resumeId}`,
      "Updated saved resume",
    );

    await setStorageRetryMode(client, sessionId, "fail-workspace-sync");
    await clickTestId(
      client,
      sessionId,
      `button-save-resume-${sourceRecords.resumeId}`,
    );
    await waitForMissingTestId(client, sessionId, "library-dialog");
    await waitForTestId(client, sessionId, "resume-workspace-sync-status");
    await waitForPageText(client, sessionId, "Resume saved.");
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="resume-workspace-sync-status"]')?.textContent.includes("without saving the resume again")`,
      ),
      true,
      "sync recovery must not ask the user to resubmit the saved resume",
    );

    const savedAfterSyncFailure = await evaluate(
      client,
      sessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) => {
        const store = createLocalStore();
        const resume = await store.getResume(${JSON.stringify(sourceRecords.resumeId)});
        const draft = await store.getWorkspaceDraft();
        return {
          resumeText: resume?.rawText,
          draftResumeText: draft?.resumeText,
          draftJobDescriptionText: draft?.jobDescriptionText,
        };
      })`,
    );
    assert.deepEqual(
      savedAfterSyncFailure,
      {
        resumeText: "Updated saved resume",
        draftResumeText: "Workspace resume text that must stay unchanged",
        draftJobDescriptionText:
          "Workspace job description that must stay unchanged",
      },
      "the resume must stay saved while the workspace draft remains unchanged",
    );

    await setStorageRetryMode(client, sessionId, "success");
    await clickTestId(
      client,
      sessionId,
      "button-retry-resume-workspace-sync",
    );
    await waitForMissingTestId(
      client,
      sessionId,
      "resume-workspace-sync-status",
    );
    await waitForWorkspaceDraft(client, sessionId, {
      resumeText: "Workspace resume text that must stay unchanged",
      jobDescriptionText: "Workspace job description that must stay unchanged",
    });

    const savedAfterRetry = await readWorkspaceDraft(client, sessionId);
    assert.deepEqual(
      {
        profileId: savedAfterRetry?.profileId,
        resumeId: savedAfterRetry?.resumeId,
        resumeText: savedAfterRetry?.resumeText,
        jobDescriptionText: savedAfterRetry?.jobDescriptionText,
      },
      {
        profileId: sourceRecords.profileId,
        resumeId: sourceRecords.resumeId,
        resumeText: "Workspace resume text that must stay unchanged",
        jobDescriptionText:
          "Workspace job description that must stay unchanged",
      },
      "retrying the Persona sync must preserve both workspace text fields",
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("recovers after saving an unassigned resume when the workspace Persona clear fails", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "resume-unassignment-recovery-browser-"),
  );
  let browser;
  let client;
  let sessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId } = await launchBrowser(
      appUrl,
      browserProfile,
      storageRetryControllerDocumentScript,
    ));

    const sourceRecords = await seedWorkspaceResumeSyncScenario(
      client,
      sessionId,
    );
    await reloadPage(client, sessionId, {
      resumeText: "Workspace resume text that must stay unchanged",
      jobDescriptionText: "Workspace job description that must stay unchanged",
    });
    await waitForTestId(client, sessionId, "select-active-profile");

    await clickTestId(client, sessionId, "link-library");
    await waitForTestId(client, sessionId, "button-new-profile");
    await clickTestId(client, sessionId, "library-tab-resumes");
    await clickTestId(
      client,
      sessionId,
      `button-edit-resume-${sourceRecords.resumeId}`,
    );
    await waitForTestId(client, sessionId, "library-dialog");
    await setSelectValue(
      client,
      sessionId,
      `select-edit-resume-profile-${sourceRecords.resumeId}`,
      "",
    );
    await setTextarea(
      client,
      sessionId,
      `textarea-edit-resume-${sourceRecords.resumeId}`,
      "Updated unassigned resume",
    );

    await setStorageRetryMode(client, sessionId, "fail-workspace-sync");
    await clickTestId(
      client,
      sessionId,
      `button-save-resume-${sourceRecords.resumeId}`,
    );
    await waitForMissingTestId(client, sessionId, "library-dialog");
    await waitForTestId(client, sessionId, "resume-workspace-sync-status");
    await waitForPageText(client, sessionId, "Resume saved.");

    const savedAfterFailure = await evaluate(
      client,
      sessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) => {
        const store = createLocalStore();
        const resume = await store.getResume(${JSON.stringify(sourceRecords.resumeId)});
        const draft = await store.getWorkspaceDraft();
        return {
          resumeProfileId: resume?.profileId ?? null,
          resumeText: resume?.rawText,
          draftProfileId: draft?.profileId,
          draftResumeId: draft?.resumeId,
          draftResumeText: draft?.resumeText,
          draftJobDescriptionText: draft?.jobDescriptionText,
        };
      })`,
    );
    assert.deepEqual(
      savedAfterFailure,
      {
        resumeProfileId: null,
        resumeText: "Updated unassigned resume",
        draftProfileId: sourceRecords.profileId,
        draftResumeId: sourceRecords.resumeId,
        draftResumeText: "Workspace resume text that must stay unchanged",
        draftJobDescriptionText:
          "Workspace job description that must stay unchanged",
      },
      "the completed No Persona library edit must survive a failed workspace write",
    );

    await setStorageRetryMode(client, sessionId, "success");
    await clickTestId(
      client,
      sessionId,
      "button-retry-resume-workspace-sync",
    );
    await waitForMissingTestId(
      client,
      sessionId,
      "resume-workspace-sync-status",
    );
    await waitForWorkspaceDraft(client, sessionId, {
      resumeText: "Workspace resume text that must stay unchanged",
      jobDescriptionText: "Workspace job description that must stay unchanged",
    });

    const savedAfterRetry = await readWorkspaceDraft(client, sessionId);
    assert.deepEqual(
      {
        profileId: savedAfterRetry?.profileId,
        resumeId: savedAfterRetry?.resumeId,
        resumeText: savedAfterRetry?.resumeText,
        jobDescriptionText: savedAfterRetry?.jobDescriptionText,
      },
      {
        profileId: undefined,
        resumeId: sourceRecords.resumeId,
        resumeText: "Workspace resume text that must stay unchanged",
        jobDescriptionText:
          "Workspace job description that must stay unchanged",
      },
      "retrying the Persona clear must preserve both workspace text fields",
    );

    await clickTestId(client, sessionId, "link-back-workspace");
    await waitForTestId(client, sessionId, "select-active-profile");
    await waitForTextareas(client, sessionId, {
      resume: "Workspace resume text that must stay unchanged",
      jobDescription: "Workspace job description that must stay unchanged",
    });
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="select-active-profile"]')?.value`,
      ),
      "",
      "the recovered workspace must have no active Persona",
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("keeps the active workspace Persona synced after reassigning its saved resume", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "workspace-resume-reassignment-browser-"),
  );
  let browser;
  let client;
  let sessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId } = await launchBrowser(
      appUrl,
      browserProfile,
    ));

    const sourceRecords = await evaluate(
      client,
      sessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) => {
        const store = createLocalStore();
        const currentProfile = await store.createProfile({
          name: "Current Persona",
          skills: [],
          workHistory: [],
          achievements: [],
          education: [],
        });
        const replacementProfile = await store.createProfile({
          name: "Replacement Persona",
          skills: [],
          workHistory: [],
          achievements: [],
          education: [],
        });
        const resume = await store.createResume({
          profileId: currentProfile.id,
          rawText: "Saved resume source text",
          source: "paste",
        });
        const job = await store.createJobDescription({
          jdText: "Saved job description text",
          parsedResult: {
            requiredKeywords: ["TypeScript"],
            preferredKeywords: ["React"],
            industry: "Technology",
            seniorityLevel: "Senior",
          },
        });
        await store.saveWorkspaceDraft({
          profileId: currentProfile.id,
          resumeId: resume.id,
          jdId: job.id,
          resumeText: "Workspace resume text that must stay unchanged",
          jobDescriptionText: "Workspace job description that must stay unchanged",
        });
        return {
          currentProfileId: currentProfile.id,
          replacementProfileId: replacementProfile.id,
          resumeId: resume.id,
        };
      })`,
    );

    await reloadPage(client, sessionId, {
      resumeText: "Workspace resume text that must stay unchanged",
      jobDescriptionText: "Workspace job description that must stay unchanged",
    });
    await waitForTestId(client, sessionId, "select-active-profile");
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="select-active-profile"]')?.value`,
      ),
      sourceRecords.currentProfileId,
    );

    await clickTestId(client, sessionId, "link-library");
    await waitForTestId(client, sessionId, "button-new-profile");
    await clickTestId(client, sessionId, "library-tab-resumes");
    await waitForTestId(
      client,
      sessionId,
      `button-edit-resume-${sourceRecords.resumeId}`,
    );
    await clickTestId(
      client,
      sessionId,
      `button-edit-resume-${sourceRecords.resumeId}`,
    );
    await waitForTestId(client, sessionId, "library-dialog");
    await setSelectValue(
      client,
      sessionId,
      `select-edit-resume-profile-${sourceRecords.resumeId}`,
      sourceRecords.replacementProfileId,
    );
    await clickTestId(
      client,
      sessionId,
      `button-save-resume-${sourceRecords.resumeId}`,
    );
    await waitForMissingTestId(client, sessionId, "library-dialog");
    await waitForPageText(client, sessionId, "Replacement Persona resume");

    const reassignedDraft = await readWorkspaceDraft(client, sessionId);
    assert.deepEqual(
      {
        profileId: reassignedDraft?.profileId,
        resumeId: reassignedDraft?.resumeId,
        resumeText: reassignedDraft?.resumeText,
        jobDescriptionText: reassignedDraft?.jobDescriptionText,
      },
      {
        profileId: sourceRecords.replacementProfileId,
        resumeId: sourceRecords.resumeId,
        resumeText: "Workspace resume text that must stay unchanged",
        jobDescriptionText:
          "Workspace job description that must stay unchanged",
      },
      "reassigning the saved resume must update only the active Persona association",
    );

    await clickTestId(client, sessionId, "link-back-workspace");
    await waitForTestId(client, sessionId, "select-active-profile");
    await waitForTextareas(client, sessionId, {
      resume: "Workspace resume text that must stay unchanged",
      jobDescription: "Workspace job description that must stay unchanged",
    });
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="select-active-profile"]')?.value`,
      ),
      sourceRecords.replacementProfileId,
      "returning to the workspace must show the reassigned Persona",
    );

    await reloadBrowserPage(client, sessionId);
    await waitForTestId(client, sessionId, "select-active-profile");
    await waitForTextareas(client, sessionId, {
      resume: "Workspace resume text that must stay unchanged",
      jobDescription: "Workspace job description that must stay unchanged",
    });
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="select-active-profile"]')?.value`,
      ),
      sourceRecords.replacementProfileId,
      "the reassigned Persona must remain selected after refresh",
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("clears the active workspace Persona when its saved resume is unassigned", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "workspace-resume-unassignment-browser-"),
  );
  let browser;
  let client;
  let sessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId } = await launchBrowser(
      appUrl,
      browserProfile,
    ));

    const sourceRecords = await evaluate(
      client,
      sessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) => {
        const store = createLocalStore();
        const profile = await store.createProfile({
          name: "Current Persona",
          skills: [],
          workHistory: [],
          achievements: [],
          education: [],
        });
        const resume = await store.createResume({
          profileId: profile.id,
          rawText: "Saved resume source text",
          source: "paste",
        });
        const job = await store.createJobDescription({
          jdText: "Saved job description text",
          parsedResult: {
            requiredKeywords: ["TypeScript"],
            preferredKeywords: ["React"],
            industry: "Technology",
            seniorityLevel: "Senior",
          },
        });
        await store.saveWorkspaceDraft({
          profileId: profile.id,
          resumeId: resume.id,
          jdId: job.id,
          resumeText: "Workspace resume text that must stay unchanged",
          jobDescriptionText: "Workspace job description that must stay unchanged",
        });
        return { resumeId: resume.id };
      })`,
    );

    await reloadPage(client, sessionId, {
      resumeText: "Workspace resume text that must stay unchanged",
      jobDescriptionText: "Workspace job description that must stay unchanged",
    });
    await waitForTestId(client, sessionId, "select-active-profile");

    await clickTestId(client, sessionId, "link-library");
    await waitForTestId(client, sessionId, "button-new-profile");
    await clickTestId(client, sessionId, "library-tab-resumes");
    await clickTestId(
      client,
      sessionId,
      `button-edit-resume-${sourceRecords.resumeId}`,
    );
    await waitForTestId(client, sessionId, "library-dialog");
    await setSelectValue(
      client,
      sessionId,
      `select-edit-resume-profile-${sourceRecords.resumeId}`,
      "",
    );
    await clickTestId(
      client,
      sessionId,
      `button-save-resume-${sourceRecords.resumeId}`,
    );
    await waitForMissingTestId(client, sessionId, "library-dialog");
    await waitForPageText(client, sessionId, "Unassigned Persona resume");

    const unassignedDraft = await readWorkspaceDraft(client, sessionId);
    assert.deepEqual(
      {
        profileId: unassignedDraft?.profileId,
        resumeId: unassignedDraft?.resumeId,
        resumeText: unassignedDraft?.resumeText,
        jobDescriptionText: unassignedDraft?.jobDescriptionText,
      },
      {
        profileId: undefined,
        resumeId: sourceRecords.resumeId,
        resumeText: "Workspace resume text that must stay unchanged",
        jobDescriptionText:
          "Workspace job description that must stay unchanged",
      },
      "unassigning the saved resume must clear only the active Persona association",
    );

    await clickTestId(client, sessionId, "link-back-workspace");
    await waitForTestId(client, sessionId, "select-active-profile");
    await waitForTextareas(client, sessionId, {
      resume: "Workspace resume text that must stay unchanged",
      jobDescription: "Workspace job description that must stay unchanged",
    });
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="select-active-profile"]')?.value`,
      ),
      "",
      "returning to the workspace must clear the active Persona",
    );

    await reloadBrowserPage(client, sessionId);
    await waitForTestId(client, sessionId, "select-active-profile");
    await waitForTextareas(client, sessionId, {
      resume: "Workspace resume text that must stay unchanged",
      jobDescription: "Workspace job description that must stay unchanged",
    });
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="select-active-profile"]')?.value`,
      ),
      "",
      "the cleared Persona must remain unselected after refresh",
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("clears the Persona in another workspace tab when its saved resume is unassigned", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "workspace-resume-unassignment-tabs-browser-"),
  );
  let browser;
  let client;
  let firstSessionId;
  let secondSessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId: firstSessionId } = await launchBrowser(
      appUrl,
      browserProfile,
    ));

    const sourceRecords = await evaluate(
      client,
      firstSessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) => {
        const store = createLocalStore();
        const profile = await store.createProfile({
          name: "Current Persona",
          skills: [],
          workHistory: [],
          achievements: [],
          education: [],
        });
        const resume = await store.createResume({
          profileId: profile.id,
          rawText: "Saved resume source text",
          source: "paste",
        });
        const job = await store.createJobDescription({
          jdText: "Saved job description text",
          parsedResult: {
            requiredKeywords: ["TypeScript"],
            preferredKeywords: ["React"],
            industry: "Technology",
            seniorityLevel: "Senior",
          },
        });
        await store.saveWorkspaceDraft({
          profileId: profile.id,
          resumeId: resume.id,
          jdId: job.id,
          resumeText: "Workspace resume text that must stay unchanged",
          jobDescriptionText: "Workspace job description that must stay unchanged",
        });
        return { resumeId: resume.id };
      })`,
    );

    await reloadPage(client, firstSessionId, {
      resumeText: "Workspace resume text that must stay unchanged",
      jobDescriptionText: "Workspace job description that must stay unchanged",
    });
    await waitForTestId(client, firstSessionId, "select-active-profile");
    ({ sessionId: secondSessionId } = await openBrowserTab(client, appUrl));
    await waitForTestId(client, secondSessionId, "select-active-profile");
    await waitForTextareas(client, secondSessionId, {
      resume: "Workspace resume text that must stay unchanged",
      jobDescription: "Workspace job description that must stay unchanged",
    });
    assert.notEqual(
      await evaluate(
        client,
        secondSessionId,
        `document.querySelector('[data-testid="select-active-profile"]')?.value`,
      ),
      "",
      "both tabs must start with the saved Persona selected",
    );
    const initialSecondTabDraft = await readWorkspaceDraft(
      client,
      secondSessionId,
    );
    assert.deepEqual(
      {
        profileId: initialSecondTabDraft?.profileId,
        resumeId: initialSecondTabDraft?.resumeId,
      },
      {
        profileId: initialSecondTabDraft?.profileId,
        resumeId: sourceRecords.resumeId,
      },
      "both tabs must start with the same saved resume",
    );

    await clickTestId(client, firstSessionId, "link-library");
    await waitForTestId(client, firstSessionId, "button-new-profile");
    await clickTestId(client, firstSessionId, "library-tab-resumes");
    await clickTestId(
      client,
      firstSessionId,
      `button-edit-resume-${sourceRecords.resumeId}`,
    );
    await waitForTestId(client, firstSessionId, "library-dialog");
    await setSelectValue(
      client,
      firstSessionId,
      `select-edit-resume-profile-${sourceRecords.resumeId}`,
      "",
    );
    await clickTestId(
      client,
      firstSessionId,
      `button-save-resume-${sourceRecords.resumeId}`,
    );
    await waitForMissingTestId(client, firstSessionId, "library-dialog");
    await waitForPageText(client, firstSessionId, "Unassigned Persona resume");

    const deadline = Date.now() + 5_000;
    let secondTabProfileId;
    while (Date.now() < deadline) {
      secondTabProfileId = await evaluate(
        client,
        secondSessionId,
        `document.querySelector('[data-testid="select-active-profile"]')?.value`,
      );
      if (secondTabProfileId === "") break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.equal(
      secondTabProfileId,
      "",
      "the other workspace tab must clear only its Persona association",
    );
    await waitForTextareas(client, secondSessionId, {
      resume: "Workspace resume text that must stay unchanged",
      jobDescription: "Workspace job description that must stay unchanged",
    });
    const unassignedDraft = await readWorkspaceDraft(client, secondSessionId);
    assert.deepEqual(
      {
        profileId: unassignedDraft?.profileId,
        resumeId: unassignedDraft?.resumeId,
      },
      {
        profileId: undefined,
        resumeId: sourceRecords.resumeId,
      },
      "the shared draft must keep the resume while clearing its Persona",
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("preserves unsaved workspace edits while deleting a copied generated result", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "unsaved-generation-delete-browser-"),
  );
  let browser;
  let client;
  let sessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId } = await launchBrowser(
      appUrl,
      browserProfile,
    ));

    const sourceRecords = await seedSourceRecords(client, sessionId);
    const generatedRecord = await seedGeneratedResume(
      client,
      sessionId,
      sourceRecords.profileId,
    );
    await reloadPage(client, sessionId);
    await waitForTestId(client, sessionId, "textarea-resume");

    await clickTestId(client, sessionId, "link-library");
    await waitForTestId(client, sessionId, "button-new-profile");
    await clickTestId(client, sessionId, "library-tab-generations");

    const useTestId = `button-use-generation-${generatedRecord.generationId}`;
    const deleteTestId = `button-delete-generation-${generatedRecord.generationId}`;
    await waitForTestId(client, sessionId, useTestId);
    await clickTestId(client, sessionId, useTestId);
    await waitForTestId(client, sessionId, "link-back-workspace");
    await clickTestId(client, sessionId, "link-back-workspace");
    await waitForTextareas(client, sessionId, {
      resume: "Generated resume copied from the saved library",
      jobDescription: "Senior frontend engineer for a reliable web platform",
    });

    const unsavedWorkspace = {
      resume: "Unsaved resume edits must survive generated-result deletion",
      jobDescription:
        "Unsaved job-description edits must survive generated-result deletion",
    };
    await setTextarea(
      client,
      sessionId,
      "textarea-resume",
      unsavedWorkspace.resume,
    );
    await setTextarea(
      client,
      sessionId,
      "textarea-job-description",
      unsavedWorkspace.jobDescription,
    );
    assert.deepEqual(await readTextareas(client, sessionId), unsavedWorkspace);

    // Leave the workspace with the edited text and delete only the copied
    // generated result through the library confirmation flow.
    await clickTestId(client, sessionId, "link-library");
    await waitForTestId(client, sessionId, "button-new-profile");
    await clickTestId(client, sessionId, "library-tab-generations");
    await waitForTestId(client, sessionId, deleteTestId);
    await clickTestId(client, sessionId, deleteTestId);
    await waitForTestIdText(
      client,
      sessionId,
      "library-dialog",
      "This removes only this generated result",
    );
    await clickTestId(client, sessionId, "button-confirm-delete");
    await waitForMissingTestId(client, sessionId, "library-dialog");
    await waitForMissingTestId(client, sessionId, deleteTestId);

    await clickTestId(client, sessionId, "link-back-workspace");
    await waitForTextareas(client, sessionId, unsavedWorkspace);
    await reloadPage(client, sessionId, {
      resumeText: unsavedWorkspace.resume,
      jobDescriptionText: unsavedWorkspace.jobDescription,
    });
    await waitForTextareas(client, sessionId, unsavedWorkspace);
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("autosaves rich edits after a pause and recovers from a failed write", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "rich-editor-autosave-browser-"),
  );
  let browser;
  let client;
  let sessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId } = await launchBrowser(
      appUrl,
      browserProfile,
      storageRetryControllerDocumentScript,
    ));

    const seeded = await seedMalformedGenerationWorkspace(client, sessionId);
    await reloadBrowserPage(client, sessionId);
    await waitForTestId(client, sessionId, "button-open-editor-resume");
    await waitForGeneratedValue(
      client,
      sessionId,
      "resume",
      "Existing saved resume draft",
    );
    await clickTestId(client, sessionId, "button-open-editor-resume");
    await waitForTestId(client, sessionId, "rich-editor-resume");
    const compactResumeEditorState = await evaluate(
      client,
      sessionId,
      `(() => {
        const root = document.querySelector('[data-testid="rich-editor-resume"]');
        const editor = root?.querySelector('.ProseMirror');
        if (!(root instanceof HTMLElement) || !(editor instanceof HTMLElement)) {
          throw new Error("The generated resume editor modal was not mounted.");
        }
        const bounds = root.getBoundingClientRect();
        const hit = document.elementFromPoint(
          window.innerWidth / 2,
          window.innerHeight / 2,
        );
        return {
          parentIsBody: root.parentElement === document.body,
          position: getComputedStyle(root).position,
          width: bounds.width,
          height: bounds.height,
          viewportWidth: window.innerWidth,
          viewportHeight: window.innerHeight,
          visible: editor.getBoundingClientRect().height > 0,
          viewportCovered: hit instanceof Node && root.contains(hit),
          bodyOverflow: document.body.style.overflow,
        };
      })()`,
    );
    assert.equal(
      compactResumeEditorState.parentIsBody,
      true,
      "the generated resume editor modal should escape the animated workspace layer",
    );
    assert.equal(compactResumeEditorState.position, "fixed");
    assert.equal(compactResumeEditorState.bodyOverflow, "hidden");
    assert.ok(
      compactResumeEditorState.visible &&
        compactResumeEditorState.viewportCovered &&
        compactResumeEditorState.width >= compactResumeEditorState.viewportWidth &&
        compactResumeEditorState.height >= compactResumeEditorState.viewportHeight,
      `the generated resume editor modal should visibly cover the workspace: ${JSON.stringify(compactResumeEditorState)}`,
    );

    const firstAutosavedHtml = "<p>Autosaved after the typing pause.</p>";
    await evaluate(
      client,
      sessionId,
      `(() => {
        const editor = document.querySelector(
          '[data-testid="rich-editor-resume"] .ProseMirror',
        );
        if (!(editor instanceof HTMLElement)) throw new Error("Rich editor was not mounted");
        editor.innerHTML = ${JSON.stringify(firstAutosavedHtml)};
        editor.dispatchEvent(new InputEvent("input", {
          bubbles: true,
          inputType: "insertText",
          data: "Autosaved after the typing pause.",
        }));
        return true;
      })()`,
    );
    await waitForTestIdText(
      client,
      sessionId,
      "rich-editor-save-status-resume",
      "Saved",
    );
    assert.match(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="rich-editor-last-saved-resume"]')?.textContent`,
      ),
      /^Last saved \d{1,2}:\d{2}/,
      "a confirmed autosave should show when the rich resume was last saved",
    );
    assert.match(
      await evaluate(
        client,
        sessionId,
        `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) =>
          (await createLocalStore().getGeneration(${JSON.stringify(
            seeded.generationIds.resume,
          )}))?.content
        )`,
      ),
      /Autosaved after the typing pause/,
      "a paused rich edit should be persisted without pressing Save changes",
    );

    await setStorageRetryMode(client, sessionId, "fail");
    const failedAutosaveHtml = "<p>Keep this content while storage is unavailable.</p>";
    await evaluate(
      client,
      sessionId,
      `(() => {
        const editor = document.querySelector(
          '[data-testid="rich-editor-resume"] .ProseMirror',
        );
        if (!(editor instanceof HTMLElement)) throw new Error("Rich editor was not mounted");
        editor.innerHTML = ${JSON.stringify(failedAutosaveHtml)};
        editor.dispatchEvent(new InputEvent("input", {
          bubbles: true,
          inputType: "insertText",
          data: "Keep this content while storage is unavailable.",
        }));
        return true;
      })()`,
    );
    await waitForTestIdText(
      client,
      sessionId,
      "rich-editor-save-status-resume",
      "Save failed",
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="rich-editor-last-saved-resume"]')?.textContent`,
      ),
      "Last saved: unavailable",
      "a failed autosave must clear the last-saved time",
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="rich-editor-resume"] .ProseMirror')?.innerHTML`,
      ),
      failedAutosaveHtml,
      "a failed autosave must keep the current rich content in the editor",
    );

    await reloadBrowserPage(client, sessionId);
    await waitForTestId(client, sessionId, "button-open-editor-resume");
    await waitForGeneratedValue(
      client,
      sessionId,
      "resume",
      "Autosaved after the typing pause.",
    );
    await clickTestId(client, sessionId, "button-open-editor-resume");
    await waitForTestId(client, sessionId, "rich-editor-resume");
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="rich-editor-last-saved-resume"]')?.textContent`,
      ),
      "Last saved: unavailable",
      "a failed autosave must remain unavailable after a refresh",
    );

    await setStorageRetryMode(client, sessionId, "success");
    const retryHtml = "<p>Recovered after the refresh.</p>";
    await evaluate(
      client,
      sessionId,
      `(() => {
        const editor = document.querySelector(
          '[data-testid="rich-editor-resume"] .ProseMirror',
        );
        if (!(editor instanceof HTMLElement)) throw new Error("Rich editor was not mounted");
        editor.innerHTML = ${JSON.stringify(retryHtml)};
        editor.dispatchEvent(new InputEvent("input", {
          bubbles: true,
          inputType: "insertText",
          data: "Recovered after the refresh.",
        }));
        return true;
      })()`,
    );
    await waitForTestIdText(
      client,
      sessionId,
      "rich-editor-save-status-resume",
      "Saved",
    );
    assert.match(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="rich-editor-last-saved-resume"]')?.textContent`,
      ),
      /^Last saved \d{1,2}:\d{2}/,
      "a successful retry should restore the confirmed last-saved time",
    );
    assert.match(
      await evaluate(
        client,
        sessionId,
        `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) =>
          (await createLocalStore().getGeneration(${JSON.stringify(
            seeded.generationIds.resume,
          )}))?.content
        )`,
      ),
      /Recovered after the refresh/,
      "retrying a failed autosave should persist the recovered editor content",
    );

    await reloadBrowserPage(client, sessionId);
    await waitForTestId(client, sessionId, "button-open-editor-resume");
    await waitForGeneratedValue(
      client,
      sessionId,
      "resume",
      "Recovered after the refresh.",
    );
    await clickTestId(client, sessionId, "button-open-editor-resume");
    await waitForTestId(client, sessionId, "rich-editor-resume");
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="rich-editor-resume"] .ProseMirror')?.innerHTML`,
      ),
      retryHtml,
      "autosaved rich content should survive a refresh",
    );
    assert.match(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="rich-editor-last-saved-resume"]')?.textContent`,
      ),
      /^Last saved \d{1,2}:\d{2}/,
      "a confirmed rich resume save time should survive a refresh",
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("removes autosave metadata when saved generations are deleted", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "rich-editor-autosave-delete-browser-"),
  );
  let browser;
  let client;
  let sessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId } = await launchBrowser(
      appUrl,
      browserProfile,
      storageRetryControllerDocumentScript,
    ));

    const seeded = await seedMalformedGenerationWorkspace(client, sessionId);
    await evaluate(
      client,
      sessionId,
      `(() => {
        localStorage.setItem(
          "draftline-rich-draft-last-saved",
          ${JSON.stringify(
            JSON.stringify({
              [seeded.generationIds.resume]: "2026-09-15T10:00:00.000Z",
              [seeded.generationIds.coverLetter]: "2026-09-15T10:01:00.000Z",
            }),
          )},
        );
        sessionStorage.setItem(
          "draftline-rich-draft-save-failures",
          ${JSON.stringify(
            JSON.stringify({
              [seeded.generationIds.resume]: "2026-09-15T10:02:00.000Z",
              [seeded.generationIds.coverLetter]: "2026-09-15T10:03:00.000Z",
            }),
          )},
        );
        return true;
      })()`,
    );
    await reloadBrowserPage(client, sessionId);
    await waitForTestId(client, sessionId, "textarea-resume");
    await clickTestId(client, sessionId, "link-library");
    await waitForTestId(client, sessionId, "button-new-profile");
    await clickTestId(client, sessionId, "library-tab-generations");

    const readAutosaveMetadata = () =>
      evaluate(
        client,
        sessionId,
        `(() => ({
          times: JSON.parse(
            localStorage.getItem("draftline-rich-draft-last-saved") || "{}",
          ),
          failures: JSON.parse(
            sessionStorage.getItem("draftline-rich-draft-save-failures") || "{}",
          ),
        }))()`,
      );

    for (const type of ["resume", "coverLetter"]) {
      const generationId = seeded.generationIds[type];
      const deleteTestId = `button-delete-generation-${generationId}`;
      if (type === "resume") {
        await setStorageRetryMode(
          client,
          sessionId,
          "block-autosave-cleanup",
        );
      }
      await waitForTestId(client, sessionId, deleteTestId);
      await clickTestId(client, sessionId, deleteTestId);
      await waitForTestIdText(
        client,
        sessionId,
        "library-dialog",
        "This removes only this generated result",
      );
      await clickTestId(client, sessionId, "button-confirm-delete");
      await waitForMissingTestId(client, sessionId, "library-dialog");
      await waitForMissingTestId(client, sessionId, deleteTestId);

      let metadata = await readAutosaveMetadata();
      if (type === "resume") {
        assert.equal(
          await evaluate(
            client,
            sessionId,
            `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) =>
              (await createLocalStore().getGeneration(${JSON.stringify(
                generationId,
              )}))
            )`,
          ),
          undefined,
          "the generation should be deleted even while metadata cleanup is blocked",
        );
        assert.equal(
          metadata.times[generationId],
          "2026-09-15T10:00:00.000Z",
          "a blocked cleanup should leave the autosave time until retry",
        );
        assert.equal(
          metadata.failures[generationId],
          "2026-09-15T10:02:00.000Z",
          "a blocked cleanup should leave the failure marker until retry",
        );
        const cleanupOperationsBeforePause = await evaluate(
          client,
          sessionId,
          `window.__storageRetryTest.autosaveCleanupOperations`,
        );
        await evaluate(
          client,
          sessionId,
          `new Promise((resolve) => setTimeout(resolve, 2_250))`,
        );
        const cleanupOperationsAfterPause = await evaluate(
          client,
          sessionId,
          `window.__storageRetryTest.autosaveCleanupOperations`,
        );
        assert.ok(
          cleanupOperationsAfterPause > cleanupOperationsBeforePause,
          "a blocked cleanup should make bounded background retry attempts",
        );
        await evaluate(
          client,
          sessionId,
          `new Promise((resolve) => setTimeout(resolve, 500))`,
        );
        assert.equal(
          await evaluate(
            client,
            sessionId,
            `window.__storageRetryTest.autosaveCleanupOperations`,
          ),
          cleanupOperationsAfterPause,
          "persistent storage blocking should pause autosave cleanup retries",
        );
        await releaseStorageRetry(client, sessionId);
        await evaluate(
          client,
          sessionId,
          `(() => {
            window.dispatchEvent(new Event("focus"));
            document.dispatchEvent(new Event("visibilitychange"));
            window.dispatchEvent(new Event("pageshow"));
            return true;
          })()`,
        );
        await evaluate(
          client,
          sessionId,
          `import("/src/lib/indexed-db.ts").then(({ retryRichDraftAutosaveMetadataCleanup }) => {
            retryRichDraftAutosaveMetadataCleanup();
          })`,
        );
        await evaluate(
          client,
          sessionId,
          `new Promise((resolve, reject) => {
            const deadline = Date.now() + 5_000;
            const check = () => {
              const times = JSON.parse(
                localStorage.getItem("draftline-rich-draft-last-saved") || "{}",
              );
              const failures = JSON.parse(
                sessionStorage.getItem("draftline-rich-draft-save-failures") || "{}",
              );
              if (!((${JSON.stringify(generationId)}) in times) &&
                  !((${JSON.stringify(generationId)}) in failures)) {
                resolve(true);
                return;
              }
              if (Date.now() >= deadline) {
                reject(new Error("Timed out waiting for autosave cleanup retry."));
                return;
              }
              setTimeout(check, 25);
            };
            check();
          })`,
        );
        metadata = await readAutosaveMetadata();
      }
      assert.equal(
        metadata.times[generationId],
        undefined,
        `${type} deletion must remove its autosave time`,
      );
      assert.equal(
        metadata.failures[generationId],
        undefined,
        `${type} deletion must remove its autosave failure marker`,
      );
    }

    assert.deepEqual(
      await readAutosaveMetadata(),
      { times: {}, failures: {} },
      "deleting both saved generations must leave no autosave metadata behind",
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("importing a workspace clears omitted autosave metadata in the same tab", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "workspace-import-autosave-browser-"),
  );
  let browser;
  let client;
  let sessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId } = await launchBrowser(
      appUrl,
      browserProfile,
    ));

    const seeded = await seedMalformedGenerationWorkspace(client, sessionId);
    await reloadBrowserPage(client, sessionId);
    const backup = await evaluate(
      client,
      sessionId,
      `import("/src/lib/indexed-db.ts").then(({ exportWorkspaceBackup }) =>
        exportWorkspaceBackup()
      )`,
    );
    const importedGeneration = backup.generations.find(
      ({ type }) => type === "coverLetter",
    );
    assert.ok(
      importedGeneration,
      "the backup must contain a generation to restore",
    );

    await evaluate(
      client,
      sessionId,
      `(() => {
        localStorage.setItem(
          "draftline-rich-draft-last-saved",
          ${JSON.stringify(
            JSON.stringify({
              [seeded.generationIds.resume]: "2026-09-15T10:00:00.000Z",
              [seeded.generationIds.coverLetter]: "2026-09-15T10:01:00.000Z",
            }),
          )},
        );
        sessionStorage.setItem(
          "draftline-rich-draft-save-failures",
          ${JSON.stringify(
            JSON.stringify({
              [seeded.generationIds.resume]: "2026-09-15T10:02:00.000Z",
              [seeded.generationIds.coverLetter]: "2026-09-15T10:03:00.000Z",
            }),
          )},
        );
        return true;
      })()`,
    );

    const imported = {
      ...backup,
      generations: backup.generations.filter(
        ({ id }) => id === importedGeneration.id,
      ),
    };
    await clickTestId(client, sessionId, "link-settings");
    await waitForTestId(client, sessionId, "input-import-workspace-backup");
    await evaluate(
      client,
      sessionId,
      `(() => {
        const input = document.querySelector(
          '[data-testid="input-import-workspace-backup"]',
        );
        if (!(input instanceof HTMLInputElement)) {
          throw new Error("The workspace backup input was not mounted.");
        }
        const transfer = new DataTransfer();
        transfer.items.add(
          new File(
            [${JSON.stringify(JSON.stringify(imported))}],
            "draftline-workspace-backup.json",
            { type: "application/json" },
          ),
        );
        input.files = transfer.files;
        input.dispatchEvent(new Event("change", { bubbles: true }));
        return true;
      })()`,
    );
    await waitForPageText(client, sessionId, "Workspace restored.");

    const importedState = await evaluate(
      client,
      sessionId,
      `import("/src/lib/indexed-db.ts").then(async ({
        getRichDraftLastSavedAt,
        getRichDraftSaveFailureAt,
        createLocalStore,
      }) => {
        const generations = await createLocalStore().listGenerations();
        return {
          generations,
          omittedLastSavedAt: getRichDraftLastSavedAt(${JSON.stringify(
            seeded.generationIds.resume,
          )}),
          omittedFailureAt: getRichDraftSaveFailureAt(${JSON.stringify(
            seeded.generationIds.resume,
          )}),
          restoredLastSavedAt: getRichDraftLastSavedAt(${JSON.stringify(
            seeded.generationIds.coverLetter,
          )}),
          restoredFailureAt: getRichDraftSaveFailureAt(${JSON.stringify(
            seeded.generationIds.coverLetter,
          )}),
        };
      })`,
    );

    assert.equal(
      importedState.generations.some(
        ({ id }) => id === seeded.generationIds.resume,
      ),
      false,
      "an omitted generation must stay deleted after import",
    );
    assert.deepEqual(
      importedState.generations,
      [importedGeneration],
      "the imported generation record and metadata must be restored unchanged",
    );
    assert.equal(importedState.omittedLastSavedAt, undefined);
    assert.equal(importedState.omittedFailureAt, undefined);
    assert.equal(
      importedState.restoredLastSavedAt,
      "2026-09-15T10:01:00.000Z",
      "importing must preserve autosave metadata for a restored generation",
    );
    assert.equal(
      importedState.restoredFailureAt,
      "2026-09-15T10:03:00.000Z",
      "importing must preserve failure metadata for a restored generation",
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("restores imported resume provenance and authored hard breaks from a workspace backup", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "workspace-rich-provenance-browser-"),
  );
  let browser;
  let client;
  let sessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId } = await launchBrowser(
      appUrl,
      browserProfile,
    ));

    const seeded = await seedSourceRecords(client, sessionId);
    const restoredValues = await evaluate(
      client,
      sessionId,
      `Promise.all([
        import("/src/lib/indexed-db.ts"),
        import("/src/lib/rich-document.ts"),
      ]).then(async ([{ createLocalStore, exportWorkspaceBackup }, {
        richDocumentToPlainText,
        serializeRichDocument,
      }]) => {
        const store = createLocalStore();
        const importedRichText = serializeRichDocument(
          "<p>First visual line<br>Second visual line<br>Third visual line</p>",
          { provenance: "imported" },
        );
        const authoredRichText = serializeRichDocument(
          "<p>Authored line one<br>Authored line two</p>",
          { provenance: "authored" },
        );
        const importedResume = await store.updateResume(
          ${JSON.stringify(seeded.resumeId)},
          {
            rawText: richDocumentToPlainText(importedRichText),
            richText: importedRichText,
            source: "upload",
          },
        );
        const job = await store.createJobDescription({
          jdText: richDocumentToPlainText(authoredRichText),
          richText: authoredRichText,
          parsedResult: {
            requiredKeywords: ["TypeScript"],
            preferredKeywords: [],
            industry: "Technology",
            seniorityLevel: "Senior",
          },
        });
        await store.saveWorkspaceDraft({
          profileId: ${JSON.stringify(seeded.profileId)},
          resumeId: importedResume.id,
          jdId: job.id,
          resumeText: importedResume.rawText,
          jobDescriptionText: job.jdText,
          resumeRichText: importedRichText,
          jobDescriptionRichText: authoredRichText,
        });
        const backup = await exportWorkspaceBackup();
        await store.importWorkspaceBackup(backup);
        const restoredResume = await store.getResume(importedResume.id);
        const restoredDraft = await store.getWorkspaceDraft();
        return {
          importedRichText,
          authoredRichText,
          restoredResumeRichText: restoredResume?.richText,
          restoredDraftResumeRichText: restoredDraft?.resumeRichText,
          restoredDraftJobDescriptionRichText:
            restoredDraft?.jobDescriptionRichText,
        };
      })`,
    );

    assert.equal(
      restoredValues.restoredResumeRichText,
      restoredValues.importedRichText,
      "backup restore must keep the imported resume provenance marker",
    );
    assert.equal(
      restoredValues.restoredDraftResumeRichText,
      restoredValues.importedRichText,
      "backup restore must keep imported provenance in the active draft",
    );
    assert.equal(
      restoredValues.restoredDraftJobDescriptionRichText,
      restoredValues.authoredRichText,
      "backup restore must keep authored rich content unchanged",
    );

    await reloadBrowserPage(client, sessionId);
    await waitForTestId(client, sessionId, "rich-source-editor-resume");
    const editorState = await evaluate(
      client,
      sessionId,
      `(() => {
        const resumeEditor = document.querySelector(
          '[data-testid="rich-source-editor-resume"] .ProseMirror',
        );
        const jobEditor = document.querySelector(
          '[data-testid="rich-source-editor-job-description"] .ProseMirror',
        );
        if (
          !(resumeEditor instanceof HTMLElement) ||
          !(jobEditor instanceof HTMLElement)
        ) {
          throw new Error("Restored source editors were not mounted.");
        }
        return {
          resumeParagraphs: [...resumeEditor.querySelectorAll(":scope > p")].map(
            (paragraph) => paragraph.textContent,
          ),
          resumeBreakCount: resumeEditor.querySelectorAll(":scope > p > br").length,
          jobParagraphs: [...jobEditor.querySelectorAll(":scope > p")].map(
            (paragraph) => paragraph.textContent,
          ),
          jobBreakCount: jobEditor.querySelectorAll(":scope > p > br").length,
        };
      })()`,
    );
    assert.deepEqual(editorState.resumeParagraphs, [
      "First visual line",
      "Second visual line",
      "Third visual line",
    ]);
    assert.equal(
      editorState.resumeBreakCount,
      0,
      "imported visual lines should remain separate paragraphs after restore",
    );
    assert.deepEqual(editorState.jobParagraphs, [
      "Authored line oneAuthored line two",
    ]);
    assert.equal(
      editorState.jobBreakCount,
      1,
      "authored hard breaks should remain inline after restore",
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("keeps rich autosave times synchronized across open tabs", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "rich-editor-autosave-cross-tab-browser-"),
  );
  let browser;
  let client;
  let firstSessionId;
  let secondSessionId;
  let thirdSessionId;
  let fourthSessionId;

  const waitForRichSavedTime = (sessionId, type) =>
    evaluate(
      client,
      sessionId,
      `new Promise((resolve, reject) => {
        const deadline = Date.now() + 5_000;
        const check = () => {
          const value = document.querySelector(
            '[data-testid="rich-editor-last-saved-${type}"]',
          )?.textContent ?? "";
          if (/^Last saved \\d{1,2}:\\d{2}/.test(value)) {
            resolve(value);
            return;
          }
          if (Date.now() >= deadline) {
            reject(new Error("Timed out waiting for ${type} autosave time."));
            return;
          }
          setTimeout(check, 25);
        };
        check();
      })`,
    );

  const editRichDraft = (sessionId, type, html, text) =>
    evaluate(
      client,
      sessionId,
      `(() => {
        const editor = document.querySelector(
          '[data-testid="rich-editor-${type}"] .ProseMirror',
        );
        if (!(editor instanceof HTMLElement)) {
          throw new Error("Rich editor was not mounted");
        }
        editor.innerHTML = ${JSON.stringify(html)};
        editor.dispatchEvent(new InputEvent("input", {
          bubbles: true,
          inputType: "insertText",
          data: ${JSON.stringify(text)},
        }));
        return true;
      })()`,
    );

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId: firstSessionId } = await launchBrowser(
      appUrl,
      browserProfile,
      storageRetryControllerDocumentScript,
    ));

    const seeded = await seedMalformedGenerationWorkspace(client, firstSessionId);
    await reloadBrowserPage(client, firstSessionId);
    await waitForTestId(client, firstSessionId, "button-open-editor-resume");
    await waitForTestId(
      client,
      firstSessionId,
      "button-open-editor-coverLetter",
    );
    await clickTestId(client, firstSessionId, "button-open-editor-resume");
    await waitForTestId(client, firstSessionId, "rich-editor-resume");

    ({ sessionId: secondSessionId } = await openBrowserTab(
      client,
      appUrl,
      storageRetryControllerDocumentScript,
    ));
    await waitForTestId(client, secondSessionId, "button-open-editor-resume");
    await clickTestId(client, secondSessionId, "button-open-editor-resume");
    await waitForTestId(client, secondSessionId, "rich-editor-resume");

    await editRichDraft(
      firstSessionId,
      "resume",
      "<p>Resume saved from the first tab.</p>",
      "Resume saved from the first tab.",
    );
    await waitForRichSavedTime(firstSessionId, "resume");
    await waitForRichSavedTime(secondSessionId, "resume");

    await waitForTestId(
      client,
      secondSessionId,
      "button-use-newer-rich-editor-resume",
    );
    await clickTestId(
      client,
      secondSessionId,
      "button-use-newer-rich-editor-resume",
    );

    await setStorageRetryMode(client, firstSessionId, "fail");
    await editRichDraft(
      firstSessionId,
      "resume",
      "<p>Resume save failed in the first tab.</p>",
      "Resume save failed in the first tab.",
    );
    await waitForTestIdText(
      client,
      firstSessionId,
      "rich-editor-save-status-resume",
      "Save failed",
    );
    assert.equal(
      await evaluate(
        client,
        firstSessionId,
        `document.querySelector('[data-testid="rich-editor-last-saved-resume"]')?.textContent`,
      ),
      "Last saved: unavailable",
      "a failed save must hide the previous resume autosave time",
    );

    await editRichDraft(
      secondSessionId,
      "resume",
      "<p>Resume saved newer from the second tab.</p>",
      "Resume saved newer from the second tab.",
    );
    await waitForRichSavedTime(secondSessionId, "resume");
    await waitForRichSavedTime(firstSessionId, "resume");
    assert.equal(
      await evaluate(
        client,
        firstSessionId,
        `document.querySelector('[data-testid="rich-editor-resume"] .ProseMirror')?.textContent`,
      ),
      "Resume save failed in the first tab.",
      "a newer cross-tab save must not replace the failed tab's local edits",
    );

    ({ sessionId: thirdSessionId } = await openBrowserTab(
      client,
      appUrl,
      storageRetryControllerDocumentScript,
    ));
    await waitForTestId(
      client,
      thirdSessionId,
      "button-open-editor-coverLetter",
    );
    await clickTestId(
      client,
      thirdSessionId,
      "button-open-editor-coverLetter",
    );
    await waitForTestId(client, thirdSessionId, "rich-editor-coverLetter");

    ({ sessionId: fourthSessionId } = await openBrowserTab(
      client,
      appUrl,
      storageRetryControllerDocumentScript,
    ));
    await waitForTestId(
      client,
      fourthSessionId,
      "button-open-editor-coverLetter",
    );
    await clickTestId(
      client,
      fourthSessionId,
      "button-open-editor-coverLetter",
    );
    await waitForTestId(client, fourthSessionId, "rich-editor-coverLetter");

    await editRichDraft(
      thirdSessionId,
      "coverLetter",
      "<p>Cover letter saved from the first tab.</p>",
      "Cover letter saved from the first tab.",
    );
    await waitForRichSavedTime(thirdSessionId, "coverLetter");
    await waitForRichSavedTime(fourthSessionId, "coverLetter");

    assert.equal(
      await evaluate(
        client,
        fourthSessionId,
        `import("/src/lib/indexed-db.ts").then(({ getRichDraftLastSavedAt }) =>
          getRichDraftLastSavedAt(${JSON.stringify(seeded.generationIds.coverLetter)})
        )`,
      ).then((value) => Boolean(value)),
      true,
      "the cover-letter autosave timestamp must remain available across tabs",
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("preserves rich source paste while keeping visible text for workspace consumers", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "rich-source-browser-"),
  );
  let browser;
  let client;
  let sessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId } = await launchBrowser(
      appUrl,
      browserProfile,
    ));
    await waitForTestId(client, sessionId, "rich-source-editor-resume");
    await waitForTestId(client, sessionId, "rich-source-editor-job-description");

    await evaluate(
      client,
      sessionId,
      `(() => {
        const editors = [...document.querySelectorAll(".ProseMirror")];
        if (editors.length < 2) throw new Error("Source editors were not mounted.");
        const values = [
          "<h2>Candidate</h2><p><strong>Engineer</strong> <a href=\\"https://example.com\\">portfolio</a><br>with measurable results<script>alert(1)</script></p><ul><li>Built products</li></ul>",
          "<h2>Role</h2><p>Build <em>reliable</em> systems</p><ol><li>Lead delivery</li></ol>",
        ];
        editors.slice(0, 2).forEach((editor, index) => {
          editor.innerHTML = values[index];
          editor.dispatchEvent(new InputEvent("input", {
            bubbles: true,
            inputType: "insertText",
            data: "rich source",
          }));
        });
        return true;
      })()`,
    );
    await evaluate(
      client,
      sessionId,
      "new Promise((resolve) => setTimeout(resolve, 1200))",
    );

    const stored = await evaluate(
      client,
      sessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) => {
        const draft = await createLocalStore().getWorkspaceDraft();
        return {
          resumeText: draft?.resumeText,
          jobDescriptionText: draft?.jobDescriptionText,
          resumeRichText: draft?.resumeRichText,
          jobDescriptionRichText: draft?.jobDescriptionRichText,
        };
      })`,
    );
    assert.equal(
      stored.resumeText,
      "Candidate\nEngineer portfolio (https://example.com)\nwith measurable results\n- Built products",
    );
    assert.equal(
      stored.jobDescriptionText,
      "Role\nBuild reliable systems\n- Lead delivery",
    );
    assert.match(stored.resumeRichText, /<strong>Engineer<\/strong>/);
    assert.match(stored.resumeRichText, /https:\/\/example\.com/);
    assert.doesNotMatch(stored.resumeRichText, /script|alert/);
    assert.match(stored.jobDescriptionRichText, /<em>reliable<\/em>/);

    await reloadBrowserPage(client, sessionId);
    await waitForTestId(client, sessionId, "rich-source-editor-resume");
    await waitForTestId(client, sessionId, "rich-source-editor-job-description");
    const restored = await evaluate(
      client,
      sessionId,
      `([...document.querySelectorAll(".ProseMirror")].slice(0, 2)).map((editor) => editor.innerHTML)`,
    );
    assert.match(restored[0], /<strong>Engineer<\/strong>/);
    assert.match(
      restored[0],
      /<a [^>]*href="https:\/\/example.com"[^>]*>portfolio<\/a>/,
    );
    assert.match(
      restored[0],
      /portfolio<\/a><br>with measurable results/,
      "authored rich hard breaks should remain inline after reload",
    );
    assert.doesNotMatch(restored[0], /script|alert/);
    assert.match(restored[1], /<em>reliable<\/em>/);
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("keeps source editors compact and scopes saved-resume bullet input to one line", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "compact-rich-editor-browser-"),
  );
  let browser;
  let client;
  let sessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId } = await launchBrowser(
      appUrl,
      browserProfile,
    ));

    const seeded = await seedSourceRecords(client, sessionId);
    const longResume = Array.from(
      { length: 14 },
      (_, index) => `Resume line ${index + 1}`,
    ).join("\n");
    await evaluate(
      client,
      sessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) => {
        const store = createLocalStore();
        await store.updateResume(
          ${JSON.stringify(seeded.resumeId)},
          { rawText: ${JSON.stringify(longResume)}, source: "paste" },
        );
        await store.saveWorkspaceDraft({
          profileId: ${JSON.stringify(seeded.profileId)},
          resumeId: ${JSON.stringify(seeded.resumeId)},
          resumeText: ${JSON.stringify(longResume)},
        });
        return true;
      })`,
    );
    await reloadBrowserPage(client, sessionId);
    await waitForTestId(client, sessionId, "rich-source-editor-resume");

    const compactState = await evaluate(
      client,
      sessionId,
      `(() => {
        const root = document.querySelector('[data-testid="rich-source-editor-resume"]');
        const scroll = root?.querySelector(".rich-source-editor-scroll");
        const editor = root?.querySelector(".ProseMirror");
        if (!(root instanceof HTMLElement) || !(scroll instanceof HTMLElement) || !(editor instanceof HTMLElement)) {
          throw new Error("The compact source editor was not mounted.");
        }
        return {
          position: getComputedStyle(root).position,
          clientHeight: scroll.clientHeight,
          scrollHeight: scroll.scrollHeight,
          paragraphCount: editor.querySelectorAll(":scope > p").length,
        };
      })()`,
    );
    assert.notEqual(
      compactState.position,
      "fixed",
      "source editors should start embedded instead of fullscreen",
    );
    assert.ok(
      compactState.scrollHeight > compactState.clientHeight,
      `long source content should scroll inside its compact editor region: ${JSON.stringify(compactState)}`,
    );
    assert.ok(
      compactState.clientHeight <= 260,
      "the compact source editor should stay near ten lines tall",
    );
    assert.equal(
      compactState.paragraphCount,
      14,
      "saved plain-text lines should hydrate as separate paragraphs",
    );

    await clickTestId(
      client,
      sessionId,
      "rich-source-editor-resume-fullscreen-toggle",
    );
    const fullscreenState = await evaluate(
      client,
      sessionId,
      `(() => {
        const root = document.querySelector('[data-testid="rich-source-editor-resume"]');
        if (!(root instanceof HTMLElement)) throw new Error("Source editor root was not found.");
        return {
          position: getComputedStyle(root).position,
          height: root.getBoundingClientRect().height,
          viewportHeight: window.innerHeight,
          role: root.getAttribute("role"),
          ariaModal: root.getAttribute("aria-modal"),
          appRootInert: document.getElementById("root")?.hasAttribute("inert") ?? false,
          parentIsBody: root.parentElement === document.body,
          viewportCovered: (() => {
            const hit = document.elementFromPoint(
              window.innerWidth / 2,
              window.innerHeight / 2,
            );
            return hit instanceof Node && root.contains(hit);
          })(),
        };
      })()`,
    );
    assert.equal(fullscreenState.position, "fixed");
    assert.equal(fullscreenState.role, "dialog");
    assert.equal(fullscreenState.ariaModal, "true");
    assert.equal(
      fullscreenState.appRootInert,
      true,
      "fullscreen source editing should make the underlying workspace inert",
    );
    assert.equal(
      fullscreenState.parentIsBody,
      true,
      "fullscreen source editing should escape animated workspace stacking contexts",
    );
    assert.equal(
      fullscreenState.viewportCovered,
      true,
      "fullscreen source editing should own the viewport hit target",
    );
    assert.ok(
      fullscreenState.height >= fullscreenState.viewportHeight - 2,
      "fullscreen source editing should use the viewport",
    );
    await clickTestId(
      client,
      sessionId,
      "rich-source-editor-resume-fullscreen-toggle",
    );

    const listState = await evaluate(
      client,
      sessionId,
      `(() => {
        const editor = document.querySelector(
          '[data-testid="rich-source-editor-resume"] .ProseMirror',
        );
        if (!(editor instanceof HTMLElement)) throw new Error("Source editor was not found.");
        const paragraph = editor.querySelectorAll(":scope > p")[1];
        if (!paragraph) throw new Error("The second saved resume line was not found.");
        const range = document.createRange();
        range.setStart(paragraph, 0);
        range.collapse(true);
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
        editor.focus();
        return true;
      })()`,
    );
    assert.equal(listState, true);
    await client.send("Input.insertText", { text: "* " }, sessionId);
    const afterBullet = await evaluate(
      client,
      sessionId,
      `(() => {
        const editor = document.querySelector(
          '[data-testid="rich-source-editor-resume"] .ProseMirror',
        );
        if (!(editor instanceof HTMLElement)) throw new Error("Source editor was not found.");
        return {
          topLevelParagraphs: editor.querySelectorAll(":scope > p").length,
          topLevelLists: editor.querySelectorAll(":scope > ul").length,
          listItems: editor.querySelectorAll(":scope > ul > li").length,
          nestedListItems: editor.querySelectorAll(":scope > ul > li > ul > li").length,
        };
      })()`,
    );
    assert.equal(afterBullet.topLevelLists, 1);
    assert.equal(afterBullet.listItems, 1);
    assert.equal(afterBullet.nestedListItems, 0);
    assert.equal(
      afterBullet.topLevelParagraphs,
      13,
      "only the active saved-resume line should move into a bullet list",
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("keeps compact editors usable on narrow mobile screens", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "mobile-compact-rich-editor-browser-"),
  );
  let browser;
  let client;
  let sessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId } = await launchBrowser(
      appUrl,
      browserProfile,
    ));
    await setViewport(client, sessionId, { width: 375, height: 667 });

    const seeded = await seedMalformedGenerationWorkspace(client, sessionId);
    const formattedResumeHtml = Array.from({ length: 8 }, (_, index) =>
      [
        `<h2>Experience ${index + 1}</h2>`,
        `<p>Frontend Engineer <a href="https://resume.example/role-${index + 1}">role details</a> with measurable results.</p>`,
        `<ul><li>Built reliable product ${index + 1}</li><li>Improved delivery quality</li></ul>`,
      ].join(""),
    ).join("");
    const existingGeneratedUrl = "https://generated.example/work-1";
    const secondExistingGeneratedUrl = "https://generated.example/work-2";
    const formattedGeneratedResumeHtml = Array.from(
      { length: 8 },
      (_, index) =>
        [
          `<h2>Tailored achievement ${index + 1}</h2>`,
          `<p>Delivered platform improvements with <a href="${index === 0 ? existingGeneratedUrl : `https://generated.example/work-${index + 1}`}">supporting work</a>.</p>`,
          `<ol><li>Led cross-functional delivery</li><li>Measured the outcome</li></ol>`,
        ].join(""),
    ).join("");
    const longVisibleCoverLetterLinkLabel =
      "LongVisibleCoverLetterLinkLabelThatMustWrapOnNarrowScreens";
    const formattedCoverLetterHtml = [
      "<h2>Application introduction</h2>",
      "<p>Existing saved cover-letter draft</p>",
      `<p>I am excited to bring <a href="https://cover-letter.example/portfolio">${longVisibleCoverLetterLinkLabel}</a> to this role.</p>`,
      "<ul><li>Built reliable product experiences</li><li>Improved delivery quality</li></ul>",
      ...Array.from(
        { length: 7 },
        (_, index) =>
          [
            `<h2>Why this role ${index + 1}</h2>`,
            `<p>I have led cross-functional work with measurable outcomes in section ${index + 1}.</p>`,
            "<ol><li>Led platform delivery</li><li>Measured the outcome</li></ol>",
          ].join(""),
      ),
    ].join("");
    await evaluate(
      client,
      sessionId,
      `Promise.all([
        import("/src/lib/indexed-db.ts"),
        import("/src/lib/rich-document.ts"),
      ]).then(async ([{ createLocalStore }, { richDocumentToPlainText, serializeRichDocument }]) => {
        const store = createLocalStore();
        const resumeRichText = serializeRichDocument(${JSON.stringify(formattedResumeHtml)});
        const generatedRichText = serializeRichDocument(${JSON.stringify(formattedGeneratedResumeHtml)});
        const coverLetterRichText = serializeRichDocument(${JSON.stringify(formattedCoverLetterHtml)});
        const resumeText = richDocumentToPlainText(resumeRichText);
        await store.updateResume(
          ${JSON.stringify(seeded.resumeId)},
          { rawText: resumeText, richText: resumeRichText, source: "paste" },
        );
        await store.updateGeneration(
          ${JSON.stringify(seeded.generationIds.resume)},
          { content: generatedRichText },
        );
        await store.updateGeneration(
          ${JSON.stringify(seeded.generationIds.coverLetter)},
          { content: coverLetterRichText },
        );
        await store.saveWorkspaceDraft({
          profileId: ${JSON.stringify(seeded.profileId)},
          resumeId: ${JSON.stringify(seeded.resumeId)},
          jdId: ${JSON.stringify(seeded.jobId)},
          resumeText,
          jobDescriptionText: "Senior frontend engineer for a reliable web platform",
          resumeRichText,
        });
        return {
          resumeText,
          generatedText: richDocumentToPlainText(generatedRichText),
          coverLetterText: richDocumentToPlainText(coverLetterRichText),
        };
      })`,
    );
    await reloadBrowserPage(client, sessionId);
    await waitForTestId(client, sessionId, "rich-source-editor-resume");
    await waitForTestId(client, sessionId, "textarea-generated-resume");
    assert.match(
      await readGeneratedValue(client, sessionId, "resume"),
      /Tailored achievement 1/,
      "formatted generated content should be restored before fullscreen changes",
    );
    assert.match(
      await readGeneratedValue(client, sessionId, "coverLetter"),
      /Application introduction/,
      "formatted cover-letter content should be restored before fullscreen changes",
    );

    const compactSourceState = await evaluate(
      client,
      sessionId,
      `(() => {
        const root = document.querySelector('[data-testid="rich-source-editor-resume"]');
        const scroll = root?.querySelector(".rich-source-editor-scroll");
        const editor = root?.querySelector(".ProseMirror");
        if (
          !(root instanceof HTMLElement) ||
          !(scroll instanceof HTMLElement) ||
          !(editor instanceof HTMLElement)
        ) {
          throw new Error("The mobile compact source editor was not mounted.");
        }
        return {
          viewportWidth: window.innerWidth,
          rootWidth: root.getBoundingClientRect().width,
          clientHeight: scroll.clientHeight,
          scrollHeight: scroll.scrollHeight,
          headingCount: editor.querySelectorAll(":scope > h2").length,
          listCount: editor.querySelectorAll(":scope > ul").length,
          linkCount: editor.querySelectorAll(":scope > p a").length,
          rootScrollWidth: root.scrollWidth,
          rootClientWidth: root.clientWidth,
          documentScrollWidth: document.documentElement.scrollWidth,
        };
      })()`,
    );
    assert.equal(compactSourceState.viewportWidth, 375);
    assert.ok(
      compactSourceState.scrollHeight > compactSourceState.clientHeight,
      `long source content should scroll inside the mobile compact editor: ${JSON.stringify(compactSourceState)}`,
    );
    assert.ok(
      compactSourceState.headingCount > 0 &&
        compactSourceState.listCount > 0 &&
        compactSourceState.linkCount > 0,
      `formatted source content should mount before fullscreen changes: ${JSON.stringify(compactSourceState)}`,
    );
    assert.ok(
      compactSourceState.rootWidth <= compactSourceState.viewportWidth,
      "the mobile compact source editor should stay within the viewport",
    );
    assert.ok(
      compactSourceState.rootScrollWidth <= compactSourceState.rootClientWidth,
      "the mobile compact source editor should not overflow horizontally",
    );
    assert.ok(
      compactSourceState.documentScrollWidth <= compactSourceState.viewportWidth,
      "the mobile source editor should not widen the document",
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `Boolean(document.querySelector('[data-testid="button-open-editor-resume"]'))`,
      ),
      true,
      "the generated editor action should remain available beside the formatted source editor",
    );

    await evaluate(
      client,
      sessionId,
      `(() => {
        const root = document.querySelector('[data-testid="rich-source-editor-resume"]');
        const linkButton = root?.querySelector('[aria-label="Add or edit link"]');
        if (!(linkButton instanceof HTMLButtonElement)) {
          throw new Error("The mobile source link control was not mounted.");
        }
        linkButton.click();
        return true;
      })()`,
    );
    const mobileSourceUrl =
      "https://example.com/jobs/senior-frontend-platform-engineer/"
      + "application-materials/resume-source-review-and-interview-preparation";
    await setControlValue(
      client,
      sessionId,
      "input-rich-source-editor-resume-link",
      mobileSourceUrl,
    );
    const sourceLinkState = await evaluate(
      client,
      sessionId,
      `(() => {
        const root = document.querySelector('[data-testid="rich-source-editor-resume"]');
        const input = root?.querySelector('input[aria-label="Link URL"]');
        const panel = input?.parentElement;
        const apply = panel?.querySelector('button');
        if (
          !(input instanceof HTMLElement) ||
          !(panel instanceof HTMLElement) ||
          !(apply instanceof HTMLElement)
        ) {
          throw new Error("The mobile source link popover did not open.");
        }
        const rect = (element) => {
          const bounds = element.getBoundingClientRect();
          return {
            left: bounds.left,
            right: bounds.right,
            width: bounds.width,
            height: bounds.height,
          };
        };
        return {
          panel: rect(panel),
          input: rect(input),
          apply: rect(apply),
          inputValue: input.value,
          documentScrollWidth: document.documentElement.scrollWidth,
          viewportWidth: window.innerWidth,
        };
      })()`,
    );
    assert.ok(
      sourceLinkState.panel.left >= 0 &&
        sourceLinkState.panel.right <= sourceLinkState.viewportWidth,
      `the mobile source link popover should stay inside the viewport: ${JSON.stringify(sourceLinkState)}`,
    );
    assert.ok(
      sourceLinkState.input.width > 0 &&
        sourceLinkState.input.left >= sourceLinkState.panel.left &&
        sourceLinkState.input.right <= sourceLinkState.panel.right,
      `the mobile source link URL field should remain reachable: ${JSON.stringify(sourceLinkState)}`,
    );
    assert.equal(
      sourceLinkState.inputValue,
      mobileSourceUrl,
      "the mobile source fixture should enter the long URL",
    );
    assert.ok(
      sourceLinkState.apply.width > 0 &&
        sourceLinkState.apply.left >= sourceLinkState.panel.left &&
        sourceLinkState.apply.right <= sourceLinkState.panel.right,
      `the mobile source link Apply action should remain reachable: ${JSON.stringify(sourceLinkState)}`,
    );
    assert.ok(
      sourceLinkState.documentScrollWidth <= sourceLinkState.viewportWidth,
      "the mobile source link popover should not widen the document after entering a long URL",
    );
    await evaluate(
      client,
      sessionId,
      `document.querySelector('[data-testid="rich-source-editor-resume"] [aria-label="Add or edit link"]')?.click()`,
    );

    const sourceScrollBeforeFullscreen = await evaluate(
      client,
      sessionId,
      `(() => {
        const root = document.querySelector('[data-testid="rich-source-editor-resume"]');
        const scroll = root?.querySelector('[data-testid="rich-source-editor-resume-scroll"]');
        const editor = root?.querySelector('.ProseMirror');
        if (
          !(scroll instanceof HTMLElement) ||
          !(editor instanceof HTMLElement)
        ) {
          throw new Error("The mobile source editor continuity controls were not mounted.");
        }
        const maxScrollTop = Math.max(0, scroll.scrollHeight - scroll.clientHeight);
        editor.focus();
        scroll.scrollTop = Math.min(160, maxScrollTop);
        return {
          scrollTop: scroll.scrollTop,
          maxScrollTop,
          focused: document.activeElement === editor,
        };
      })()`,
    );
    assert.ok(
      sourceScrollBeforeFullscreen.maxScrollTop > 0 &&
        sourceScrollBeforeFullscreen.scrollTop > 0,
      `the mobile source editor should record a nonzero compact scroll position: ${JSON.stringify(sourceScrollBeforeFullscreen)}`,
    );
    assert.equal(
      sourceScrollBeforeFullscreen.focused,
      true,
      "the mobile source editor should accept focus before fullscreen changes",
    );
    await clickTestId(
      client,
      sessionId,
      "rich-source-editor-resume-fullscreen-toggle",
    );
    await evaluate(
      client,
      sessionId,
      `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))`,
    );
    const fullscreenSourceState = await evaluate(
      client,
      sessionId,
      `(() => {
        const root = document.querySelector('[data-testid="rich-source-editor-resume"]');
        const toggle = root?.querySelector('[data-testid="rich-source-editor-resume-fullscreen-toggle"]');
        const scroll = root?.querySelector('[data-testid="rich-source-editor-resume-scroll"]');
        const editor = root?.querySelector('.ProseMirror');
        if (
          !(root instanceof HTMLElement) ||
          !(toggle instanceof HTMLButtonElement) ||
          !(scroll instanceof HTMLElement) ||
          !(editor instanceof HTMLElement)
        ) {
          throw new Error("The mobile fullscreen source editor was not mounted.");
        }
        return {
          position: getComputedStyle(root).position,
          parentIsBody: root.parentElement === document.body,
          exitLabel: toggle.getAttribute("aria-label"),
          scrollTop: scroll.scrollTop,
          maxScrollTop: Math.max(0, scroll.scrollHeight - scroll.clientHeight),
          focused: document.activeElement === editor,
          documentScrollWidth: document.documentElement.scrollWidth,
          viewportWidth: window.innerWidth,
        };
      })()`,
    );
    assert.equal(fullscreenSourceState.position, "fixed");
    assert.equal(
      fullscreenSourceState.parentIsBody,
      true,
      "source fullscreen editing should remain outside the animated workspace layer",
    );
    assert.equal(fullscreenSourceState.exitLabel, "Exit fullscreen editor");
    assert.equal(
      fullscreenSourceState.scrollTop,
      Math.min(
        sourceScrollBeforeFullscreen.scrollTop,
        fullscreenSourceState.maxScrollTop,
      ),
      "fullscreen source editing should preserve the compact scroll position within the new bounds",
    );
    assert.equal(
      fullscreenSourceState.focused,
      true,
      "fullscreen source editing should restore focus to the editing surface",
    );
    assert.ok(
      fullscreenSourceState.documentScrollWidth <= fullscreenSourceState.viewportWidth,
      "mobile source fullscreen should not overflow horizontally",
    );
    await clickTestId(
      client,
      sessionId,
      "rich-source-editor-resume-fullscreen-toggle",
    );
    await evaluate(
      client,
      sessionId,
      `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))`,
    );
    const compactSourceAfterFullscreen = await evaluate(
      client,
      sessionId,
      `(() => {
        const root = document.querySelector('[data-testid="rich-source-editor-resume"]');
        const scroll = root?.querySelector('[data-testid="rich-source-editor-resume-scroll"]');
        const editor = root?.querySelector('.ProseMirror');
        if (!(scroll instanceof HTMLElement) || !(editor instanceof HTMLElement)) {
          throw new Error("The mobile compact source editor was not restored.");
        }
        return {
          scrollTop: scroll.scrollTop,
          maxScrollTop: Math.max(0, scroll.scrollHeight - scroll.clientHeight),
          focused: document.activeElement === editor,
          appRootInert: document.getElementById("root")?.hasAttribute("inert") ?? false,
        };
      })()`,
    );
    assert.equal(
      compactSourceAfterFullscreen.scrollTop,
      Math.min(
        fullscreenSourceState.scrollTop,
        compactSourceAfterFullscreen.maxScrollTop,
      ),
      "compact source editing should restore the fullscreen scroll position within the compact bounds",
    );
    assert.equal(
      compactSourceAfterFullscreen.focused,
      true,
      "leaving fullscreen should restore focus to the source editing surface",
    );
    assert.equal(
      compactSourceAfterFullscreen.appRootInert,
      false,
      "leaving fullscreen should restore workspace interaction",
    );

    assert.match(
      await readGeneratedValue(client, sessionId, "resume"),
      /Tailored achievement 1/,
      "formatted generated content should remain available after source fullscreen changes",
    );
    await clickTestId(client, sessionId, "button-open-editor-resume");
    await waitForTestId(client, sessionId, "rich-editor-resume");
    await clickTestId(
      client,
      sessionId,
      "button-toggle-fullscreen-rich-editor-resume",
    );
    await evaluate(
      client,
      sessionId,
      `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))`,
    );
    await evaluate(
      client,
      sessionId,
      `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))`,
    );
    const generatedFullscreenState = await evaluate(
      client,
      sessionId,
      `(() => {
        const root = document.querySelector('[data-testid="rich-editor-resume"]');
        if (!(root instanceof HTMLElement)) {
          throw new Error("Generated resume editor was not mounted.");
        }
        const hit = document.elementFromPoint(
          window.innerWidth / 2,
          window.innerHeight / 2,
        );
        return {
          position: getComputedStyle(root).position,
          appRootInert: document.getElementById("root")?.hasAttribute("inert") ?? false,
          parentIsBody: root.parentElement === document.body,
          viewportCovered: hit instanceof Node && root.contains(hit),
          documentScrollWidth: document.documentElement.scrollWidth,
          viewportWidth: window.innerWidth,
        };
      })()`,
    );
    assert.equal(generatedFullscreenState.position, "fixed");
    assert.equal(
      generatedFullscreenState.appRootInert,
      true,
      "fullscreen generated editing should make the underlying workspace inert",
    );
    assert.equal(
      generatedFullscreenState.parentIsBody,
      true,
      "fullscreen generated editing should escape animated workspace stacking contexts",
    );
    assert.equal(
      generatedFullscreenState.viewportCovered,
      true,
      "fullscreen generated editing should own the viewport hit target",
    );
    assert.ok(
      generatedFullscreenState.documentScrollWidth <=
        generatedFullscreenState.viewportWidth,
      "fullscreen generated editing should not overflow horizontally",
    );
    await clickTestId(
      client,
      sessionId,
      "button-toggle-fullscreen-rich-editor-resume",
    );
    await clickTestId(
      client,
      sessionId,
      "button-close-rich-editor-resume",
    );
    const postFullscreenCloseState = await evaluate(
      client,
      sessionId,
      `new Promise((resolve, reject) => {
        const deadline = Date.now() + 5_000;
        const check = () => {
          if (!document.querySelector('[data-testid="rich-editor-resume"]')) {
            resolve("closed");
            return;
          }
          if (
            document.querySelector(
              '[data-testid="rich-editor-close-dialog-resume"]',
            )
          ) {
            resolve("prompt");
            return;
          }
          if (Date.now() >= deadline) {
            reject(new Error("Timed out waiting for the generated editor to close."));
            return;
          }
          setTimeout(check, 20);
        };
        check();
      })`,
    );
    if (postFullscreenCloseState === "prompt") {
      await clickTestId(
        client,
        sessionId,
        "button-discard-rich-editor-resume",
      );
    }
    await waitForMissingTestId(client, sessionId, "rich-editor-resume");
    await clickTestId(client, sessionId, "button-open-editor-resume");
    await waitForTestId(client, sessionId, "rich-editor-resume");
    await evaluate(
      client,
      sessionId,
      `(() => {
        const root = document.querySelector('[data-testid="rich-editor-resume"]');
        const editor = root?.querySelector('.ProseMirror');
        const linkButton = root?.querySelector('[aria-label="Add or edit link"]');
        const link = editor?.querySelector('a[href="${existingGeneratedUrl}"]');
        if (
          !(editor instanceof HTMLElement) ||
          !(link instanceof HTMLElement) ||
          !(linkButton instanceof HTMLButtonElement)
        ) {
          throw new Error("The mobile generated link control was not mounted.");
        }
        const selection = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(link);
        selection?.removeAllRanges();
        selection?.addRange(range);
        editor.focus();
        document.dispatchEvent(new Event("selectionchange"));
        return selection?.toString();
      })()`,
    );
    await evaluate(
      client,
      sessionId,
      `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))`,
    );
    await evaluate(
      client,
      sessionId,
      `document.querySelector('[data-testid="rich-editor-resume"] [aria-label="Add or edit link"]')?.click()`,
    );
    const generatedLinkState = await evaluate(
      client,
      sessionId,
      `(() => {
        const root = document.querySelector('[data-testid="rich-editor-resume"]');
        const input = root?.querySelector('input[aria-label="Link URL"]');
        const panel = input?.parentElement;
        const apply = panel?.querySelector('button');
        if (
          !(input instanceof HTMLElement) ||
          !(panel instanceof HTMLElement) ||
          !(apply instanceof HTMLElement)
        ) {
          throw new Error("The mobile generated link popover did not open.");
        }
        const rect = (element) => {
          const bounds = element.getBoundingClientRect();
          return {
            left: bounds.left,
            right: bounds.right,
            width: bounds.width,
            height: bounds.height,
          };
        };
        return {
          inputValue: input.value,
          panel: rect(panel),
          input: rect(input),
          apply: rect(apply),
          documentScrollWidth: document.documentElement.scrollWidth,
          viewportWidth: window.innerWidth,
        };
      })()`,
    );
    assert.equal(
      generatedLinkState.inputValue,
      existingGeneratedUrl,
      "the mobile generated link control should load the existing URL before replacement",
    );
    assert.ok(
      generatedLinkState.panel.left >= 0 &&
        generatedLinkState.panel.right <= generatedLinkState.viewportWidth,
      `the mobile generated link popover should stay inside the viewport: ${JSON.stringify(generatedLinkState)}`,
    );
    assert.ok(
      generatedLinkState.input.width > 0 &&
        generatedLinkState.input.left >= generatedLinkState.panel.left &&
        generatedLinkState.input.right <= generatedLinkState.panel.right,
      `the mobile generated link URL field should remain reachable: ${JSON.stringify(generatedLinkState)}`,
    );
    assert.ok(
      generatedLinkState.apply.width > 0 &&
        generatedLinkState.apply.left >= generatedLinkState.panel.left &&
        generatedLinkState.apply.right <= generatedLinkState.panel.right,
      `the mobile generated link Apply action should remain reachable: ${JSON.stringify(generatedLinkState)}`,
    );
    assert.ok(
      generatedLinkState.documentScrollWidth <= generatedLinkState.viewportWidth,
      "the mobile generated link popover should not widen the document",
    );
    const secondGeneratedLinkState = await evaluate(
      client,
      sessionId,
      `(() => {
        const root = document.querySelector('[data-testid="rich-editor-resume"]');
        const editor = root?.querySelector('.ProseMirror');
        const link = editor?.querySelector('a[href="${secondExistingGeneratedUrl}"]');
        if (!(editor instanceof HTMLElement) || !(link instanceof HTMLElement)) {
          throw new Error("The second mobile generated link was not mounted.");
        }
        const selection = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(link);
        selection?.removeAllRanges();
        selection?.addRange(range);
        editor.focus();
        document.dispatchEvent(new Event("selectionchange"));
        return selection?.toString();
      })()`,
    );
    assert.equal(
      secondGeneratedLinkState,
      "supporting work",
      "the second generated link should be selectable while the link control is open",
    );
    await evaluate(
      client,
      sessionId,
      `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))`,
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="rich-editor-resume"] input[aria-label="Link URL"]')?.value`,
      ),
      secondExistingGeneratedUrl,
      "switching generated links should update the open link control to the selected URL",
    );
    const mobileGeneratedUrl = "https://example.com/mobile-generated-resume";
    await setControlValue(
      client,
      sessionId,
      "input-rich-editor-link-resume",
      mobileGeneratedUrl,
    );
    await clickTestId(
      client,
      sessionId,
      "button-apply-rich-editor-link-resume",
    );
    const generatedLinkAfterApply = await evaluate(
      client,
      sessionId,
      `(() => {
        const root = document.querySelector('[data-testid="rich-editor-resume"]');
        const links = Array.from(root?.querySelectorAll("a") ?? []);
        return {
          links: links.map((link) => ({
            href: link.getAttribute("href"),
            text: link.textContent,
          })),
          documentScrollWidth: document.documentElement.scrollWidth,
          viewportWidth: window.innerWidth,
        };
      })()`,
    );
    const replacementLinks = generatedLinkAfterApply.links.filter(
      (link) => link.href === mobileGeneratedUrl,
    );
    assert.equal(replacementLinks.length, 1);
    assert.equal(
      generatedLinkAfterApply.links.some(
        (link) => link.href === existingGeneratedUrl,
      ),
      true,
      "replacing the second mobile generated link should preserve the first URL",
    );
    assert.equal(
      generatedLinkAfterApply.links.some(
        (link) => link.href === secondExistingGeneratedUrl,
      ),
      false,
      "replacing a mobile generated link should remove only its selected old URL",
    );
    assert.equal(
      replacementLinks[0].text,
      "supporting work",
      "applying a mobile link should preserve the selected generated content",
    );
    assert.ok(
      generatedLinkAfterApply.documentScrollWidth <=
        generatedLinkAfterApply.viewportWidth,
      "applying a mobile link should not widen the document",
    );
    await clickTestId(
      client,
      sessionId,
      "button-close-rich-editor-resume",
    );
    const closeState = await evaluate(
      client,
      sessionId,
      `new Promise((resolve, reject) => {
        const deadline = Date.now() + 5_000;
        const check = () => {
          if (!document.querySelector('[data-testid="rich-editor-resume"]')) {
            resolve("closed");
            return;
          }
          if (
            document.querySelector(
              '[data-testid="rich-editor-close-dialog-resume"]',
            )
          ) {
            resolve("prompt");
            return;
          }
          if (Date.now() >= deadline) {
            reject(new Error("Timed out waiting for the generated editor to close."));
            return;
          }
          setTimeout(check, 20);
        };
        check();
      })`,
    );
    if (closeState === "prompt") {
      await waitForEnabledTestId(
        client,
        sessionId,
        "button-save-and-close-resume",
      );
      await clickTestId(
        client,
        sessionId,
        "button-save-and-close-resume",
      );
    }
    await waitForMissingTestId(client, sessionId, "rich-editor-resume");
    await clickTestId(client, sessionId, "button-open-editor-resume");
    await waitForTestId(client, sessionId, "rich-editor-resume");
    const reopenedGeneratedLink = await evaluate(
      client,
      sessionId,
      `(() => {
        const root = document.querySelector('[data-testid="rich-editor-resume"]');
        const link = root?.querySelector('a[href="${mobileGeneratedUrl}"]');
        const preservedLink = root?.querySelector('a[href="${existingGeneratedUrl}"]');
        const oldLink = root?.querySelector('a[href="${secondExistingGeneratedUrl}"]');
        const editor = root?.querySelector('.ProseMirror');
        if (
          !(editor instanceof HTMLElement) ||
          !(link instanceof HTMLElement) ||
          !(preservedLink instanceof HTMLElement)
        ) {
          throw new Error("The saved mobile generated link was not restored.");
        }
        const selection = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(link);
        selection?.removeAllRanges();
        selection?.addRange(range);
        document.dispatchEvent(new Event("selectionchange"));
        return {
          href: link.getAttribute("href"),
          text: link.textContent,
          preservedLinkHref: preservedLink.getAttribute("href"),
          oldLinkPresent: Boolean(oldLink),
        };
      })()`,
    );
    assert.equal(reopenedGeneratedLink.href, mobileGeneratedUrl);
    assert.equal(
      reopenedGeneratedLink.preservedLinkHref,
      existingGeneratedUrl,
      "reopening the editor should preserve the other generated link URL",
    );
    assert.equal(reopenedGeneratedLink.oldLinkPresent, false);
    assert.equal(
      reopenedGeneratedLink.text,
      "supporting work",
      "reopening the editor should restore the linked generated content",
    );
    await evaluate(
      client,
      sessionId,
      `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))`,
    );
    await evaluate(
      client,
      sessionId,
      `document.querySelector('[data-testid="rich-editor-resume"] [aria-label="Add or edit link"]')?.click()`,
    );
    const reopenedLinkUrl = await evaluate(
      client,
      sessionId,
      `document.querySelector('[data-testid="rich-editor-resume"] input[aria-label="Link URL"]')?.value`,
    );
    assert.equal(
      reopenedLinkUrl,
      mobileGeneratedUrl,
      "reopening the editor should restore the saved link URL in the link control",
    );
    await clickTestId(
      client,
      sessionId,
      "button-close-rich-editor-resume",
    );
    await waitForMissingTestId(client, sessionId, "rich-editor-resume");
    await clickTestId(client, sessionId, "button-open-editor-coverLetter");
    await waitForTestId(client, sessionId, "rich-editor-coverLetter");
    await evaluate(
      client,
      sessionId,
      `(() => {
        const root = document.querySelector('[data-testid="rich-editor-coverLetter"]');
        const editor = root?.querySelector('.ProseMirror');
        const linkButton = root?.querySelector('[aria-label="Add or edit link"]');
        const paragraph = editor?.querySelector(':scope > p');
        if (
          !(editor instanceof HTMLElement) ||
          !(paragraph instanceof HTMLElement) ||
          !(linkButton instanceof HTMLButtonElement)
        ) {
          throw new Error("The mobile cover-letter link control was not mounted.");
        }
        const selection = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(paragraph);
        selection?.removeAllRanges();
        selection?.addRange(range);
        editor.focus();
        document.dispatchEvent(new Event("selectionchange"));
        return selection?.toString();
      })()`,
    );
    await evaluate(
      client,
      sessionId,
      `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))`,
    );
    await evaluate(
      client,
      sessionId,
      `document.querySelector('[data-testid="rich-editor-coverLetter"] [aria-label="Add or edit link"]')?.click()`,
    );
    const mobileCoverLetterUrl =
      "https://example.com/jobs/senior-frontend-platform-engineer/"
      + "application-materials/cover-letter-review-and-interview-preparation";
    await setControlValue(
      client,
      sessionId,
      "input-rich-editor-link-coverLetter",
      mobileCoverLetterUrl,
    );
    const coverLetterLinkState = await evaluate(
      client,
      sessionId,
      `(() => {
        const root = document.querySelector('[data-testid="rich-editor-coverLetter"]');
        const input = root?.querySelector('input[aria-label="Link URL"]');
        const panel = input?.parentElement;
        const apply = panel?.querySelector('button');
        if (
          !(input instanceof HTMLElement) ||
          !(panel instanceof HTMLElement) ||
          !(apply instanceof HTMLElement)
        ) {
          throw new Error("The mobile cover-letter link popover did not open.");
        }
        const rect = (element) => {
          const bounds = element.getBoundingClientRect();
          return {
            left: bounds.left,
            right: bounds.right,
            width: bounds.width,
            height: bounds.height,
          };
        };
        return {
          panel: rect(panel),
          input: rect(input),
          apply: rect(apply),
          inputValue: input.value,
          documentScrollWidth: document.documentElement.scrollWidth,
          viewportWidth: window.innerWidth,
        };
      })()`,
    );
    assert.ok(
      coverLetterLinkState.panel.left >= 0 &&
        coverLetterLinkState.panel.right <= coverLetterLinkState.viewportWidth,
      `the mobile cover-letter link popover should stay inside the viewport: ${JSON.stringify(coverLetterLinkState)}`,
    );
    assert.ok(
      coverLetterLinkState.input.width > 0 &&
        coverLetterLinkState.input.left >= coverLetterLinkState.panel.left &&
        coverLetterLinkState.input.right <= coverLetterLinkState.panel.right,
      `the mobile cover-letter link URL field should remain reachable: ${JSON.stringify(coverLetterLinkState)}`,
    );
    assert.equal(
      coverLetterLinkState.inputValue,
      mobileCoverLetterUrl,
      "the mobile cover-letter fixture should enter the long URL",
    );
    assert.ok(
      coverLetterLinkState.apply.width > 0 &&
        coverLetterLinkState.apply.left >= coverLetterLinkState.panel.left &&
        coverLetterLinkState.apply.right <= coverLetterLinkState.panel.right,
      `the mobile cover-letter link Apply action should remain reachable: ${JSON.stringify(coverLetterLinkState)}`,
    );
    assert.ok(
      coverLetterLinkState.documentScrollWidth <=
        coverLetterLinkState.viewportWidth,
      "the mobile cover-letter link popover should not widen the document after entering a long URL",
    );
    await clickTestId(
      client,
      sessionId,
      "button-apply-rich-editor-link-coverLetter",
    );
    const coverLetterLinkAfterApply = await evaluate(
      client,
      sessionId,
      `(() => {
        const root = document.querySelector('[data-testid="rich-editor-coverLetter"]');
        const link = root?.querySelector('a[href="${mobileCoverLetterUrl}"]');
        return {
          href: link?.getAttribute("href"),
          text: link?.textContent,
          documentScrollWidth: document.documentElement.scrollWidth,
          viewportWidth: window.innerWidth,
        };
      })()`,
    );
    assert.equal(coverLetterLinkAfterApply.href, mobileCoverLetterUrl);
    assert.equal(
      coverLetterLinkAfterApply.text,
      "Existing saved cover-letter draft",
      "applying a mobile cover-letter link should preserve the selected content",
    );
    assert.ok(
      coverLetterLinkAfterApply.documentScrollWidth <=
        coverLetterLinkAfterApply.viewportWidth,
      `applying a long mobile cover-letter link should not widen the document: ${JSON.stringify(coverLetterLinkAfterApply)}`,
    );
    const compactCoverLetterState = await evaluate(
      client,
      sessionId,
      `(() => {
        const root = document.querySelector('[data-testid="rich-editor-coverLetter"]');
        const scroll = root?.querySelector('[data-testid="rich-editor-coverLetter-scroll"]');
        const editor = root?.querySelector('.ProseMirror');
        if (
          !(root instanceof HTMLElement) ||
          !(scroll instanceof HTMLElement) ||
          !(editor instanceof HTMLElement)
        ) {
          throw new Error("The mobile compact cover-letter editor was not mounted.");
        }
        return {
          clientHeight: scroll.clientHeight,
          scrollHeight: scroll.scrollHeight,
          headingCount: editor.querySelectorAll(":scope > h2").length,
          listCount: editor.querySelectorAll(":scope > ul, :scope > ol").length,
          linkCount: editor.querySelectorAll("a").length,
          longLinkText: editor.querySelector(
            'a[href="https://cover-letter.example/portfolio"]',
          )?.textContent,
          editorScrollWidth: editor.scrollWidth,
          editorClientWidth: editor.clientWidth,
          documentScrollWidth: document.documentElement.scrollWidth,
          viewportWidth: window.innerWidth,
        };
      })()`,
    );
    assert.ok(
      compactCoverLetterState.scrollHeight > compactCoverLetterState.clientHeight,
      `long cover-letter content should scroll inside the mobile compact editor: ${JSON.stringify(compactCoverLetterState)}`,
    );
    assert.ok(
      compactCoverLetterState.headingCount > 0 &&
        compactCoverLetterState.listCount > 0 &&
        compactCoverLetterState.linkCount > 0,
      `formatted cover-letter content should retain its rich structure before fullscreen changes: ${JSON.stringify(compactCoverLetterState)}`,
    );
    assert.equal(
      compactCoverLetterState.longLinkText,
      longVisibleCoverLetterLinkLabel,
      "the mobile cover-letter fixture should render the long visible link label",
    );
    assert.ok(
      compactCoverLetterState.editorScrollWidth <=
        compactCoverLetterState.editorClientWidth,
      `the mobile cover-letter editor should wrap long visible link text instead of overflowing: ${JSON.stringify(compactCoverLetterState)}`,
    );
    assert.ok(
      compactCoverLetterState.documentScrollWidth <=
        compactCoverLetterState.viewportWidth,
      `long visible cover-letter link text should not widen the document: ${JSON.stringify(compactCoverLetterState)}`,
    );
    const coverLetterScrollBeforeFullscreen = await evaluate(
      client,
      sessionId,
      `(() => {
        const root = document.querySelector('[data-testid="rich-editor-coverLetter"]');
        const scroll = root?.querySelector('[data-testid="rich-editor-coverLetter-scroll"]');
        const editor = root?.querySelector('.ProseMirror');
        if (
          !(scroll instanceof HTMLElement) ||
          !(editor instanceof HTMLElement)
        ) {
          throw new Error("The mobile cover-letter continuity controls were not mounted.");
        }
        scroll.scrollTop = Math.min(160, scroll.scrollHeight - scroll.clientHeight);
        editor.focus();
        return {
          scrollTop: scroll.scrollTop,
          focused: document.activeElement === editor,
        };
      })()`,
    );
    assert.equal(
      coverLetterScrollBeforeFullscreen.focused,
      true,
      "the mobile cover-letter editor should accept focus before fullscreen changes",
    );
    await clickTestId(
      client,
      sessionId,
      "button-toggle-fullscreen-rich-editor-coverLetter",
    );
    await evaluate(
      client,
      sessionId,
      `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))`,
    );
    const fullscreenCoverLetterState = await evaluate(
      client,
      sessionId,
      `(() => {
        const root = document.querySelector('[data-testid="rich-editor-coverLetter"]');
        const toggle = root?.querySelector('[data-testid="button-toggle-fullscreen-rich-editor-coverLetter"]');
        const scroll = root?.querySelector('[data-testid="rich-editor-coverLetter-scroll"]');
        const editor = root?.querySelector('.ProseMirror');
        if (
          !(root instanceof HTMLElement) ||
          !(toggle instanceof HTMLButtonElement) ||
          !(scroll instanceof HTMLElement) ||
          !(editor instanceof HTMLElement)
        ) {
          throw new Error("The mobile fullscreen cover-letter editor was not mounted.");
        }
        return {
          position: getComputedStyle(root).position,
          exitLabel: toggle.getAttribute("aria-label"),
          scrollTop: scroll.scrollTop,
          maxScrollTop: Math.max(0, scroll.scrollHeight - scroll.clientHeight),
          focused: document.activeElement === editor,
          headingCount: editor.querySelectorAll(":scope > h2").length,
          listCount: editor.querySelectorAll(":scope > ul, :scope > ol").length,
          linkCount: editor.querySelectorAll("a").length,
        };
      })()`,
    );
    assert.equal(fullscreenCoverLetterState.position, "fixed");
    assert.equal(
      fullscreenCoverLetterState.exitLabel,
      "Exit fullscreen editor",
    );
    assert.equal(
      fullscreenCoverLetterState.scrollTop,
      Math.min(
        coverLetterScrollBeforeFullscreen.scrollTop,
        fullscreenCoverLetterState.maxScrollTop,
      ),
      "fullscreen cover-letter editing should preserve the compact scroll position within the new bounds",
    );
    assert.equal(
      fullscreenCoverLetterState.focused,
      true,
      "fullscreen cover-letter editing should restore focus to the editing surface",
    );
    assert.ok(
      fullscreenCoverLetterState.headingCount > 0 &&
        fullscreenCoverLetterState.listCount > 0 &&
        fullscreenCoverLetterState.linkCount > 0,
      `fullscreen cover-letter editing should retain headings, lists, and links: ${JSON.stringify(fullscreenCoverLetterState)}`,
    );
    await clickTestId(
      client,
      sessionId,
      "button-toggle-fullscreen-rich-editor-coverLetter",
    );
    await evaluate(
      client,
      sessionId,
      `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))`,
    );
    const compactCoverLetterAfterFullscreen = await evaluate(
      client,
      sessionId,
      `(() => {
        const root = document.querySelector('[data-testid="rich-editor-coverLetter"]');
        const scroll = root?.querySelector('[data-testid="rich-editor-coverLetter-scroll"]');
        const editor = root?.querySelector('.ProseMirror');
        if (!(scroll instanceof HTMLElement) || !(editor instanceof HTMLElement)) {
          throw new Error("The mobile compact cover-letter editor was not restored.");
        }
        return {
          scrollTop: scroll.scrollTop,
          maxScrollTop: Math.max(0, scroll.scrollHeight - scroll.clientHeight),
          focused: document.activeElement === editor,
          headingCount: editor.querySelectorAll(":scope > h2").length,
          listCount: editor.querySelectorAll(":scope > ul, :scope > ol").length,
          linkCount: editor.querySelectorAll("a").length,
        };
      })()`,
    );
    assert.equal(
      compactCoverLetterAfterFullscreen.scrollTop,
      Math.min(
        fullscreenCoverLetterState.scrollTop,
        compactCoverLetterAfterFullscreen.maxScrollTop,
      ),
      "compact cover-letter editing should restore the fullscreen scroll position within the compact bounds",
    );
    assert.equal(
      compactCoverLetterAfterFullscreen.focused,
      true,
      "leaving fullscreen should restore focus to the cover-letter editing surface",
    );
    assert.ok(
      compactCoverLetterAfterFullscreen.headingCount > 0 &&
        compactCoverLetterAfterFullscreen.listCount > 0 &&
        compactCoverLetterAfterFullscreen.linkCount > 0,
      `leaving fullscreen should retain cover-letter headings, lists, and links: ${JSON.stringify(compactCoverLetterAfterFullscreen)}`,
    );
    await clickTestId(
      client,
      sessionId,
      "button-close-rich-editor-coverLetter",
    );
    const coverLetterCloseState = await evaluate(
      client,
      sessionId,
      `new Promise((resolve, reject) => {
        const deadline = Date.now() + 5_000;
        const check = () => {
          if (!document.querySelector('[data-testid="rich-editor-coverLetter"]')) {
            resolve("closed");
            return;
          }
          if (
            document.querySelector(
              '[data-testid="rich-editor-close-dialog-coverLetter"]',
            )
          ) {
            resolve("prompt");
            return;
          }
          if (Date.now() >= deadline) {
            reject(new Error("Timed out waiting for the cover-letter editor to close."));
            return;
          }
          setTimeout(check, 20);
        };
        check();
      })`,
    );
    if (coverLetterCloseState === "prompt") {
      await waitForEnabledTestId(
        client,
        sessionId,
        "button-save-and-close-coverLetter",
      );
      await clickTestId(
        client,
        sessionId,
        "button-save-and-close-coverLetter",
      );
    }
    await waitForMissingTestId(client, sessionId, "rich-editor-coverLetter");
    const savedCoverLetterContent = await evaluate(
      client,
      sessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) =>
        (await createLocalStore().getGeneration(${JSON.stringify(
          seeded.generationIds.coverLetter,
        )}))?.content
      )`,
    );
    assert.ok(
      savedCoverLetterContent?.includes(`href="${mobileCoverLetterUrl}"`),
      "closing the cover-letter editor should persist the applied link",
    );
    await reloadBrowserPage(client, sessionId);
    await waitForTestId(client, sessionId, "button-open-editor-coverLetter");
    await clickTestId(client, sessionId, "button-open-editor-coverLetter");
    await waitForTestId(client, sessionId, "rich-editor-coverLetter");
    const reopenedCoverLetterLink = await evaluate(
      client,
      sessionId,
      `(() => {
        const root = document.querySelector('[data-testid="rich-editor-coverLetter"]');
        const link = root?.querySelector('a[href="${mobileCoverLetterUrl}"]');
        if (!(link instanceof HTMLElement)) {
          throw new Error("The saved mobile cover-letter link was not restored.");
        }
        return {
          href: link.getAttribute("href"),
          text: link.textContent,
        };
      })()`,
    );
    assert.equal(reopenedCoverLetterLink.href, mobileCoverLetterUrl);
    assert.equal(
      reopenedCoverLetterLink.text,
      "Existing saved cover-letter draft",
      "reloading should restore the linked cover-letter content",
    );
    await clickTestId(
      client,
      sessionId,
      "button-close-rich-editor-coverLetter",
    );
    await waitForMissingTestId(client, sessionId, "rich-editor-coverLetter");
    await clickTestId(client, sessionId, "button-open-editor-resume");
    await waitForTestId(client, sessionId, "rich-editor-resume");
    const compactGeneratedState = await evaluate(
      client,
      sessionId,
      `(() => {
        const root = document.querySelector('[data-testid="rich-editor-resume"]');
        const scroll = root?.querySelector(".rich-draft-editor-scroll");
        const editor = root?.querySelector(".ProseMirror");
        if (
          !(root instanceof HTMLElement) ||
          !(scroll instanceof HTMLElement) ||
          !(editor instanceof HTMLElement)
        ) {
          throw new Error("The mobile compact generated editor was not mounted.");
        }
        return {
          clientHeight: scroll.clientHeight,
          scrollHeight: scroll.scrollHeight,
          headingCount: editor.querySelectorAll(":scope > h2").length,
          listCount: editor.querySelectorAll(":scope > ol").length,
          linkCount: editor.querySelectorAll(":scope > p a").length,
          rootScrollWidth: root.scrollWidth,
          rootClientWidth: root.clientWidth,
          documentScrollWidth: document.documentElement.scrollWidth,
          viewportWidth: window.innerWidth,
        };
      })()`,
    );
    assert.ok(
      compactGeneratedState.scrollHeight > compactGeneratedState.clientHeight,
      `long generated content should scroll inside the mobile compact editor: ${JSON.stringify(compactGeneratedState)}`,
    );
    assert.ok(
      compactGeneratedState.headingCount > 0 &&
        compactGeneratedState.listCount > 0 &&
        compactGeneratedState.linkCount > 0,
      `formatted generated content should mount before fullscreen changes: ${JSON.stringify(compactGeneratedState)}`,
    );
    assert.ok(
      compactGeneratedState.rootScrollWidth <= compactGeneratedState.rootClientWidth,
      "the mobile compact generated editor should not overflow horizontally",
    );
    assert.ok(
      compactGeneratedState.documentScrollWidth <= compactGeneratedState.viewportWidth,
      "the mobile generated editor should not widen the document",
    );

    const generatedScrollBeforeFullscreen = await evaluate(
      client,
      sessionId,
      `(() => {
        const root = document.querySelector('[data-testid="rich-editor-resume"]');
        const scroll = root?.querySelector('[data-testid="rich-editor-resume-scroll"]');
        const editor = root?.querySelector('.ProseMirror');
        if (
          !(scroll instanceof HTMLElement) ||
          !(editor instanceof HTMLElement)
        ) {
          throw new Error("The mobile generated editor continuity controls were not mounted.");
        }
        scroll.scrollTop = Math.min(160, scroll.scrollHeight - scroll.clientHeight);
        editor.focus();
        return {
          scrollTop: scroll.scrollTop,
          focused: document.activeElement === editor,
        };
      })()`,
    );
    assert.equal(
      generatedScrollBeforeFullscreen.focused,
      true,
      "the mobile generated editor should accept focus before fullscreen changes",
    );
    await clickTestId(
      client,
      sessionId,
      "button-toggle-fullscreen-rich-editor-resume",
    );
    await evaluate(
      client,
      sessionId,
      `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))`,
    );
    const fullscreenGeneratedState = await evaluate(
      client,
      sessionId,
      `(() => {
        const root = document.querySelector('[data-testid="rich-editor-resume"]');
        const toggle = root?.querySelector('[data-testid="button-toggle-fullscreen-rich-editor-resume"]');
        const scroll = root?.querySelector('[data-testid="rich-editor-resume-scroll"]');
        const editor = root?.querySelector('.ProseMirror');
        if (
          !(root instanceof HTMLElement) ||
          !(toggle instanceof HTMLButtonElement) ||
          !(scroll instanceof HTMLElement) ||
          !(editor instanceof HTMLElement)
        ) {
          throw new Error("The mobile fullscreen generated editor was not mounted.");
        }
        return {
          position: getComputedStyle(root).position,
          exitLabel: toggle.getAttribute("aria-label"),
          scrollTop: scroll.scrollTop,
          maxScrollTop: Math.max(0, scroll.scrollHeight - scroll.clientHeight),
          focused: document.activeElement === editor,
          documentScrollWidth: document.documentElement.scrollWidth,
          viewportWidth: window.innerWidth,
        };
      })()`,
    );
    assert.equal(fullscreenGeneratedState.position, "fixed");
    assert.equal(fullscreenGeneratedState.exitLabel, "Exit fullscreen editor");
    assert.equal(
      fullscreenGeneratedState.scrollTop,
      Math.min(
        generatedScrollBeforeFullscreen.scrollTop,
        fullscreenGeneratedState.maxScrollTop,
      ),
      "fullscreen generated editing should preserve the compact scroll position within the new bounds",
    );
    assert.equal(
      fullscreenGeneratedState.focused,
      true,
      "fullscreen generated editing should restore focus to the editing surface",
    );
    assert.ok(
      fullscreenGeneratedState.documentScrollWidth <=
        fullscreenGeneratedState.viewportWidth,
      "mobile generated fullscreen should not overflow horizontally",
    );
    await clickTestId(
      client,
      sessionId,
      "button-toggle-fullscreen-rich-editor-resume",
    );
    await evaluate(
      client,
      sessionId,
      `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))`,
    );
    const compactGeneratedAfterFullscreen = await evaluate(
      client,
      sessionId,
      `(() => {
        const root = document.querySelector('[data-testid="rich-editor-resume"]');
        const scroll = root?.querySelector('[data-testid="rich-editor-resume-scroll"]');
        const editor = root?.querySelector('.ProseMirror');
        if (!(scroll instanceof HTMLElement) || !(editor instanceof HTMLElement)) {
          throw new Error("The mobile compact generated editor was not restored.");
        }
        return {
          scrollTop: scroll.scrollTop,
          maxScrollTop: Math.max(0, scroll.scrollHeight - scroll.clientHeight),
          focused: document.activeElement === editor,
        };
      })()`,
    );
    assert.equal(
      compactGeneratedAfterFullscreen.scrollTop,
      Math.min(
        fullscreenGeneratedState.scrollTop,
        compactGeneratedAfterFullscreen.maxScrollTop,
      ),
      "compact generated editing should restore the fullscreen scroll position within the compact bounds",
    );
    assert.equal(
      compactGeneratedAfterFullscreen.focused,
      true,
      "leaving fullscreen should restore focus to the generated editing surface",
    );

    await clickTestId(
      client,
      sessionId,
      "button-close-rich-editor-resume",
    );
    await waitForMissingTestId(client, sessionId, "rich-editor-resume");
    const sourceSelection = await evaluate(
      client,
      sessionId,
      `(() => {
        const root = document.querySelector('[data-testid="rich-source-editor-resume"]');
        const editor = root?.querySelector('.ProseMirror');
        const link = root?.querySelector('.ProseMirror a');
        const linkButton = root?.querySelector('[aria-label="Add or edit link"]');
        if (
          !(editor instanceof HTMLElement) ||
          !(link instanceof HTMLElement) ||
          !(linkButton instanceof HTMLButtonElement)
        ) {
          throw new Error("The mobile source link control was not mounted.");
        }
        editor.focus();
        const selection = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(link);
        selection?.removeAllRanges();
        selection?.addRange(range);
        document.dispatchEvent(new Event("selectionchange"));
        linkButton.click();
        return selection?.toString();
      })()`,
    );
    assert.ok(
      sourceSelection,
      "the mobile source fixture should select existing linked content",
    );
    await setControlValue(
      client,
      sessionId,
      "input-rich-source-editor-resume-link",
      mobileSourceUrl,
    );
    await clickTestId(
      client,
      sessionId,
      "button-apply-rich-source-editor-resume-link",
    );
    const sourceLinkAfterApply = await evaluate(
      client,
      sessionId,
      `(() => {
        const root = document.querySelector('[data-testid="rich-source-editor-resume"]');
        const link = root?.querySelector('a[href="${mobileSourceUrl}"]');
        return {
          href: link?.getAttribute("href"),
          text: link?.textContent,
          documentScrollWidth: document.documentElement.scrollWidth,
          viewportWidth: window.innerWidth,
        };
      })()`,
    );
    assert.equal(sourceLinkAfterApply.href, mobileSourceUrl);
    assert.equal(
      sourceLinkAfterApply.text,
      sourceSelection,
      "applying a mobile source link should preserve the selected content",
    );
    assert.ok(
      sourceLinkAfterApply.documentScrollWidth <=
        sourceLinkAfterApply.viewportWidth,
      `applying a long mobile source link should not widen the document: ${JSON.stringify(sourceLinkAfterApply)}`,
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("keeps generated editors usable across viewport resizes", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "resized-generated-editor-browser-"),
  );
  let browser;
  let client;
  let sessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId } = await launchBrowser(
      appUrl,
      browserProfile,
    ));
    await setViewport(client, sessionId, {
      width: 1440,
      height: 900,
      mobile: false,
    });

    await seedMalformedGenerationWorkspace(client, sessionId);
    await reloadBrowserPage(client, sessionId);
    await waitForTestId(client, sessionId, "button-open-editor-resume");
    await waitForTestId(client, sessionId, "button-open-editor-coverLetter");

    const originalOverflow = await evaluate(
      client,
      sessionId,
      `(() => {
        document.body.style.overflow = "scroll";
        return document.body.style.overflow;
      })()`,
    );
    assert.equal(originalOverflow, "scroll");

    const waitForResize = () =>
      evaluate(
        client,
        sessionId,
        `new Promise((resolve) =>
          requestAnimationFrame(() =>
            requestAnimationFrame(() => resolve(true)),
          ),
        )`,
      );

    const readEditorState = (type) =>
      evaluate(
        client,
        sessionId,
        `(() => {
          const root = document.querySelector('[data-testid="rich-editor-${type}"]');
          const editor = root?.querySelector(".ProseMirror");
          const toolbar = root?.querySelector('[role="toolbar"]');
          const close = root?.querySelector('[data-testid="button-close-rich-editor-${type}"]');
          const fullscreen = root?.querySelector('[data-testid="button-toggle-fullscreen-rich-editor-${type}"]');
          const bold = root?.querySelector('[aria-label="Bold"]');
          if (
            !(root instanceof HTMLElement) ||
            !(editor instanceof HTMLElement) ||
            !(toolbar instanceof HTMLElement) ||
            !(close instanceof HTMLElement) ||
            !(fullscreen instanceof HTMLElement) ||
            !(bold instanceof HTMLElement)
          ) {
            throw new Error("The resized generated editor controls were not mounted.");
          }
          const rect = (element) => {
            const bounds = element.getBoundingClientRect();
            return {
              left: bounds.left,
              right: bounds.right,
              top: bounds.top,
              bottom: bounds.bottom,
              width: bounds.width,
              height: bounds.height,
            };
          };
          return {
            viewport: {
              width: window.innerWidth,
              height: window.innerHeight,
            },
            root: rect(root),
            editor: rect(editor),
            toolbar: rect(toolbar),
            close: rect(close),
            fullscreen: rect(fullscreen),
            bold: rect(bold),
            content: editor.textContent ?? "",
            bodyOverflow: document.body.style.overflow,
            documentScrollWidth: document.documentElement.scrollWidth,
            rootScrollWidth: root.scrollWidth,
            rootClientWidth: root.clientWidth,
            fullscreenExpanded: fullscreen.getAttribute("aria-expanded"),
          };
        })()`,
      );

    const assertEditorState = (state, type, viewportLabel) => {
      const withinViewport = (bounds) =>
        bounds.width > 0 &&
        bounds.height > 0 &&
        bounds.left >= -1 &&
        bounds.right <= state.viewport.width + 1 &&
        bounds.top >= -1 &&
        bounds.bottom <= state.viewport.height + 1;
      assert.ok(
        state.content.includes(
          type === "resume"
            ? "Existing saved resume draft"
            : "Existing saved cover-letter draft",
        ),
        `${type} content should remain mounted after the ${viewportLabel} resize`,
      );
      assert.ok(
        withinViewport(state.editor) &&
          withinViewport(state.toolbar) &&
          withinViewport(state.close) &&
          withinViewport(state.fullscreen) &&
          withinViewport(state.bold),
        `${type} editor controls should remain visible after the ${viewportLabel} resize: ${JSON.stringify(state)}`,
      );
      assert.ok(
        state.rootScrollWidth <= state.rootClientWidth &&
          state.documentScrollWidth <= state.viewport.width,
        `${type} editor should not overflow horizontally after the ${viewportLabel} resize: ${JSON.stringify(state)}`,
      );
      assert.equal(
        state.bodyOverflow,
        "hidden",
        `${type} editor should keep the host page scroll-locked while open`,
      );
    };

    const exerciseEditor = async (type) => {
      await clickTestId(client, sessionId, `button-open-editor-${type}`);
      await waitForTestId(client, sessionId, `rich-editor-${type}`);

      const desktopState = await readEditorState(type);
      assertEditorState(desktopState, type, "desktop");

      await setViewport(client, sessionId, {
        width: 375,
        height: 667,
        mobile: true,
      });
      await waitForResize();
      const narrowState = await readEditorState(type);
      assert.equal(narrowState.viewport.width, 375);
      assertEditorState(narrowState, type, "narrow");

      // Click a toolbar control and the fullscreen control while the modal is
      // narrow; these interactions catch stale hit targets after a resize.
      await evaluate(
        client,
        sessionId,
        `(() => {
          const editor = document.querySelector(
            '[data-testid="rich-editor-${type}"] .ProseMirror',
          );
          if (!(editor instanceof HTMLElement)) {
            throw new Error("The resized generated editor content was not mounted.");
          }
          const selection = window.getSelection();
          const range = document.createRange();
          range.selectNodeContents(editor);
          selection?.removeAllRanges();
          selection?.addRange(range);
          editor.focus();
          return true;
        })()`,
      );
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="rich-editor-${type}"] [aria-label="Bold"]')?.click()`,
      );
      await waitForResize();
      assert.equal(
        await evaluate(
          client,
          sessionId,
          `document.querySelector('[data-testid="rich-editor-${type}"] [aria-label="Bold"]')?.getAttribute("aria-pressed")`,
        ),
        "true",
        `${type} toolbar should remain interactive after the narrow resize`,
      );
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="rich-editor-${type}"] [aria-label="Bold"]')?.click()`,
      );
      await waitForResize();
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="button-toggle-fullscreen-rich-editor-${type}"]')?.click()`,
      );
      await waitForResize();
      const fullscreenState = await readEditorState(type);
      assert.equal(
        fullscreenState.fullscreenExpanded,
        "true",
        `${type} fullscreen control should remain interactive after the narrow resize`,
      );
      assert.ok(
        fullscreenState.documentScrollWidth <= fullscreenState.viewport.width,
        `${type} fullscreen editor should not overflow horizontally after the narrow resize`,
      );

      await clickTestId(
        client,
        sessionId,
        `button-toggle-fullscreen-rich-editor-${type}`,
      );
      await waitForResize();

      await setViewport(client, sessionId, {
        width: 1440,
        height: 900,
        mobile: false,
      });
      await waitForResize();
      const restoredDesktopState = await readEditorState(type);
      assertEditorState(restoredDesktopState, type, "restored desktop");

      await clickTestId(client, sessionId, `button-close-rich-editor-${type}`);
      await waitForMissingTestId(client, sessionId, `rich-editor-${type}`);
      assert.equal(
        await evaluate(client, sessionId, "document.body.style.overflow"),
        originalOverflow,
        `${type} editor close should restore the host page overflow style after resizing`,
      );
    };

    await exerciseEditor("resume");
    await waitForTestId(client, sessionId, "button-open-editor-coverLetter");
    await exerciseEditor("coverLetter");
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("supports full-screen rich editing with save, reset, close protection, and reload persistence", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "rich-editor-browser-"),
  );
  let browser;
  let client;
  let sessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId } = await launchBrowser(
      appUrl,
      browserProfile,
    ));

    const seeded = await seedMalformedGenerationWorkspace(client, sessionId);
    await reloadBrowserPage(client, sessionId);
    await waitForTestId(client, sessionId, "textarea-generated-resume");
    const discardOverflow = await evaluate(
      client,
      sessionId,
      `(() => {
        document.body.style.overflow = "scroll";
        return document.body.style.overflow;
      })()`,
    );
    assert.equal(
      discardOverflow,
      "scroll",
      "the discard fixture should start with a non-empty host page overflow style",
    );
    await clickTestId(client, sessionId, "button-open-editor-resume");
    await waitForTestId(client, sessionId, "rich-editor-resume");

    await evaluate(
      client,
      sessionId,
      `(() => {
        const editor = document.querySelector(
          '[data-testid="rich-editor-resume"] .ProseMirror',
        );
        if (!(editor instanceof HTMLElement)) throw new Error("Rich editor was not mounted");
        const paragraph = editor.querySelector("p");
        if (!paragraph?.firstChild) throw new Error("Rich editor has no seeded paragraph");
        const selection = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(paragraph);
        selection?.removeAllRanges();
        selection?.addRange(range);
        document
          .querySelector('[data-testid="rich-editor-resume"] [aria-label="Bold"]')
          ?.click();
        return editor.innerHTML;
      })()`,
    );
    await evaluate(
      client,
      sessionId,
      `(() => {
        const editor = document.querySelector(
          '[data-testid="rich-editor-resume"] .ProseMirror',
        );
        return Boolean(
          editor &&
            document.querySelector(
              '[data-testid="rich-editor-resume"] [aria-label="Bold"]',
            ),
        );
      })()`,
    ).then((hasToolbar) => assert.equal(hasToolbar, true));

    await evaluate(
      client,
      sessionId,
      `(() => {
        const editor = document.querySelector(
          '[data-testid="rich-editor-resume"] .ProseMirror',
        );
        if (!(editor instanceof HTMLElement)) throw new Error("Rich editor was not mounted");
        editor.innerHTML = '<p><strong>Existing saved resume draft</strong> with <a href="https://example.com">portfolio</a></p>';
        editor.dispatchEvent(new InputEvent("input", {
          bubbles: true,
          inputType: "insertText",
          data: "portfolio",
        }));
        return editor.innerHTML;
      })()`,
    );

    await clickTestId(client, sessionId, "button-save-rich-editor-resume");
    await waitForTestIdText(
      client,
      sessionId,
      "generation-feedback-resume",
      "Your edits were saved locally.",
    );
    const persisted = await evaluate(
      client,
      sessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) =>
        (await createLocalStore().getGeneration(${JSON.stringify(seeded.generationIds.resume)}))?.content
      )`,
    );
    assert.match(persisted, /draftline-rich-document:v1/);
    assert.match(persisted, /<strong>/);
    assert.match(persisted, /https:\/\/example.com/);

    // Export the saved rich resume rather than the compact preview. Each local
    // artifact must retain both the bold run and its link.
    await clickTestId(client, sessionId, "button-close-rich-editor-resume");
    await waitForMissingTestId(client, sessionId, "rich-editor-resume");
    assert.equal(
      await evaluate(client, sessionId, "document.body.style.overflow"),
      "scroll",
      "closing the generated resume editor should restore the host page overflow style",
    );
    await installDownloadMock(client, sessionId);
    const richExportExpectations = {
      markdown: {
        filename: "tailored-resume.md",
        assertBody: (body) => {
          assert.match(body, /\*\*Existing saved resume draft\*\*/);
          assert.match(body, /\[portfolio\]\(https:\/\/example\.com\)/);
        },
      },
      pdf: {
        filename: "tailored-resume.pdf",
        assertBody: (body) => {
          assert.match(
            body,
            /F2 10 Tf [\s\S]*?\(Existing saved resume draft\)/,
          );
          assert.match(body, /\/Subtype \/Link/);
          assert.match(body, /\/URI \(https:\/\/example\.com\)/);
        },
      },
      docx: {
        filename: "tailored-resume.docx",
        assertBody: (body) => {
          assert.match(body, /<w:b\/>/);
          assert.match(body, /Existing saved resume draft/);
          assert.match(body, /Target="https:\/\/example\.com"/);
        },
      },
    };
    for (const [format, expectation] of Object.entries(
      richExportExpectations,
    )) {
      await clearDownloadedFiles(client, sessionId);
      await clickTestId(
        client,
        sessionId,
        `button-export-resume-${format}`,
      );
      await waitForTestIdText(
        client,
        sessionId,
        "export-feedback-resume",
        `${format.toUpperCase()} downloaded`,
      );

      const files = await readDownloadedFiles(client, sessionId);
      assert.equal(files.length, 1);
      const file = files[0];
      const body = Buffer.from(file.bytes).toString("utf8");
      assert.equal(file.filename, expectation.filename);
      assert.match(
        body,
        /Existing saved resume draft/,
        `${format} export must contain the saved resume text`,
      );
      assert.match(
        body,
        /portfolio/,
        `${format} export must contain the saved resume link label`,
      );
      expectation.assertBody(body);
    }

    // A dismissed browser save dialog must not create an artifact or mutate
    // the saved rich resume. Saving the rich draft clears the stale ATS
    // report, so each format reaches the picker directly.
    await installDownloadMock(client, sessionId);
    await setDownloadMockMode(client, sessionId, "cancel");
    for (const format of ["markdown", "pdf", "docx"]) {
      await clearDownloadedFiles(client, sessionId);
      await clickTestId(
        client,
        sessionId,
        `button-export-resume-${format}`,
      );
      await waitForTestIdText(
        client,
        sessionId,
        "export-feedback-resume",
        "Export canceled. Your draft remains unchanged.",
      );
      assert.equal(
        (await readDownloadedFiles(client, sessionId)).length,
        0,
        `${format} cancellation must not record a file`,
      );
      assert.equal(
        await readGeneratedValue(client, sessionId, "resume"),
        "Existing saved resume draft with portfolio (https://example.com)",
        `${format} cancellation must preserve the saved resume preview`,
      );
      assert.equal(
        await evaluate(
          client,
          sessionId,
          `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) =>
            (await createLocalStore().getGeneration(${JSON.stringify(seeded.generationIds.resume)}))?.content
          )`,
        ),
        persisted,
        `${format} cancellation must preserve the saved rich resume`,
      );
    }
    await setDownloadMockMode(client, sessionId, "success");

    await clickTestId(client, sessionId, "button-open-editor-resume");
    await waitForTestId(client, sessionId, "rich-editor-resume");
    await evaluate(
      client,
      sessionId,
      `(() => {
        const editor = document.querySelector(
          '[data-testid="rich-editor-resume"] .ProseMirror',
        );
        if (!(editor instanceof HTMLElement)) throw new Error("Rich editor was not mounted");
        editor.innerHTML = "<p>Temporary unsaved text</p>";
        editor.dispatchEvent(new InputEvent("input", {
          bubbles: true,
          inputType: "insertText",
          data: "Temporary unsaved text",
        }));
        return true;
      })()`,
    );
    await waitForEnabledTestId(
      client,
      sessionId,
      "button-reset-rich-editor-resume",
    );
    await clickTestId(client, sessionId, "button-reset-rich-editor-resume");
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `Boolean(document.querySelector('[data-testid="rich-editor-resume"] .ProseMirror strong') && document.querySelector('[data-testid="rich-editor-resume"] .ProseMirror a[href="https://example.com"]'))`,
      ),
      true,
      "reset should restore the last saved formatted document",
    );

    await evaluate(
      client,
      sessionId,
      `(() => {
        const editor = document.querySelector(
          '[data-testid="rich-editor-resume"] .ProseMirror',
        );
        if (!(editor instanceof HTMLElement)) throw new Error("Rich editor was not mounted");
        editor.innerHTML = "<p>Unsaved before close</p>";
        editor.dispatchEvent(new InputEvent("input", {
          bubbles: true,
          inputType: "insertText",
          data: "Unsaved before close",
        }));
        return true;
      })()`,
    );
    await clickTestId(client, sessionId, "button-close-rich-editor-resume");
    await waitForTestId(client, sessionId, "rich-editor-close-dialog-resume");
    await clickTestId(client, sessionId, "button-discard-rich-editor-resume");
    await waitForMissingTestId(client, sessionId, "rich-editor-resume");
    assert.equal(
      await evaluate(
        client,
        sessionId,
        "document.body.style.overflow",
      ),
      discardOverflow,
      "discarding unsaved edits should restore the host page overflow style",
    );

    const saveAndCloseOverflow = await evaluate(
      client,
      sessionId,
      `(() => {
        document.body.style.overflow = "auto";
        return document.body.style.overflow;
      })()`,
    );
    assert.equal(
      saveAndCloseOverflow,
      "auto",
      "the save-and-close fixture should start with a non-empty host page overflow style",
    );
    await clickTestId(client, sessionId, "button-open-editor-resume");
    await waitForTestId(client, sessionId, "rich-editor-resume");
    await evaluate(
      client,
      sessionId,
      `(() => {
        const editor = document.querySelector(
          '[data-testid="rich-editor-resume"] .ProseMirror',
        );
        if (!(editor instanceof HTMLElement)) throw new Error("Rich editor was not mounted");
        editor.innerHTML = '<p><strong>Existing saved resume draft</strong> with <a href="https://example.com">portfolio</a> and <em>saved on close</em></p>';
        editor.dispatchEvent(new InputEvent("input", {
          bubbles: true,
          inputType: "insertText",
          data: "saved on close",
        }));
        return true;
      })()`,
    );
    await clickTestId(client, sessionId, "button-close-rich-editor-resume");
    await waitForTestId(client, sessionId, "rich-editor-close-dialog-resume");
    await clickTestId(client, sessionId, "button-save-and-close-resume");
    await waitForMissingTestId(client, sessionId, "rich-editor-resume");
    const savedAfterClose = await evaluate(
      client,
      sessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) =>
        (await createLocalStore().getGeneration(${JSON.stringify(seeded.generationIds.resume)}))?.content
      )`,
    );
    assert.match(
      savedAfterClose,
      /saved on close/,
      "save-and-close should finish saving the unsaved rich edit before closing",
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        "document.body.style.overflow",
      ),
      saveAndCloseOverflow,
      "saving and closing unsaved edits should restore the host page overflow style",
    );

    await reloadBrowserPage(client, sessionId);
    await waitForTestId(client, sessionId, "button-open-editor-resume");
    await clickTestId(client, sessionId, "button-open-editor-resume");
    await waitForTestId(client, sessionId, "rich-editor-resume");
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `Boolean(document.querySelector('[data-testid="rich-editor-resume"] .ProseMirror strong') && document.querySelector('[data-testid="rich-editor-resume"] .ProseMirror a[href="https://example.com"]'))`,
      ),
      true,
      "saved formatting should survive reload",
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("keeps cover-letter fullscreen editing stable on desktop", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "desktop-cover-letter-fullscreen-browser-"),
  );
  let browser;
  let client;
  let sessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId } = await launchBrowser(
      appUrl,
      browserProfile,
    ));
    await setViewport(client, sessionId, {
      width: 1440,
      height: 900,
      mobile: false,
    });

    const seeded = await seedMalformedGenerationWorkspace(client, sessionId);
    const formattedCoverLetterHtml = [
      "<h2>Application introduction</h2>",
      '<p>I am excited to bring <a href="https://cover-letter.example/portfolio">portfolio experience</a> to this role.</p>',
      "<ul><li>Built reliable product experiences</li><li>Improved delivery quality</li></ul>",
      ...Array.from(
        { length: 14 },
        (_, index) =>
          [
            `<h2>Why this role ${index + 1}</h2>`,
            `<p>I have led cross-functional work with measurable outcomes in section ${index + 1}.</p>`,
            `<ol><li>Led platform delivery</li><li>Measured the outcome</li></ol>`,
          ].join(""),
      ),
    ].join("");
    await evaluate(
      client,
      sessionId,
      `Promise.all([
        import("/src/lib/indexed-db.ts"),
        import("/src/lib/rich-document.ts"),
      ]).then(async ([{ createLocalStore }, { serializeRichDocument }]) => {
        await createLocalStore().updateGeneration(
          ${JSON.stringify(seeded.generationIds.coverLetter)},
          { content: serializeRichDocument(${JSON.stringify(formattedCoverLetterHtml)}) },
        );
        return true;
      })`,
    );
    await reloadBrowserPage(client, sessionId);
    await waitForTestId(client, sessionId, "textarea-generated-coverLetter");
    await clickTestId(client, sessionId, "button-open-editor-coverLetter");
    await waitForTestId(client, sessionId, "rich-editor-coverLetter");

    const compactState = await evaluate(
      client,
      sessionId,
      `(() => {
        const root = document.querySelector('[data-testid="rich-editor-coverLetter"]');
        const scroll = root?.querySelector('[data-testid="rich-editor-coverLetter-scroll"]');
        const editor = root?.querySelector('.ProseMirror');
        if (
          !(root instanceof HTMLElement) ||
          !(scroll instanceof HTMLElement) ||
          !(editor instanceof HTMLElement)
        ) {
          throw new Error("The desktop compact cover-letter editor was not mounted.");
        }
        return {
          viewportWidth: window.innerWidth,
          viewportHeight: window.innerHeight,
          clientHeight: scroll.clientHeight,
          scrollHeight: scroll.scrollHeight,
          headingCount: editor.querySelectorAll(":scope > h2").length,
          listCount: editor.querySelectorAll(":scope > ul, :scope > ol").length,
          linkCount: editor.querySelectorAll("a").length,
        };
      })()`,
    );
    assert.ok(
      compactState.viewportWidth >= 1024,
      `the continuity fixture must use a desktop viewport: ${JSON.stringify(compactState)}`,
    );
    assert.ok(
      compactState.scrollHeight > compactState.clientHeight,
      `the desktop compact cover-letter editor should scroll: ${JSON.stringify(compactState)}`,
    );
    assert.ok(
      compactState.headingCount > 0 &&
        compactState.listCount > 0 &&
        compactState.linkCount > 0,
      `the desktop fixture should retain headings, lists, and links before fullscreen changes: ${JSON.stringify(compactState)}`,
    );

    const compactBeforeFullscreen = await evaluate(
      client,
      sessionId,
      `(() => {
        const root = document.querySelector('[data-testid="rich-editor-coverLetter"]');
        const scroll = root?.querySelector('[data-testid="rich-editor-coverLetter-scroll"]');
        const editor = root?.querySelector('.ProseMirror');
        const link = editor?.querySelector('a[href="https://cover-letter.example/portfolio"]');
        if (
          !(scroll instanceof HTMLElement) ||
          !(editor instanceof HTMLElement) ||
          !(link instanceof HTMLElement)
        ) {
          throw new Error("The desktop cover-letter continuity controls were not mounted.");
        }
        const maxScrollTop = Math.max(0, scroll.scrollHeight - scroll.clientHeight);
        scroll.scrollTop = Math.min(240, maxScrollTop);
        const selection = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(link);
        selection?.removeAllRanges();
        selection?.addRange(range);
        editor.focus();
        document.dispatchEvent(new Event("selectionchange"));
        return {
          scrollTop: scroll.scrollTop,
          maxScrollTop,
          focused: document.activeElement === editor,
          selectedText: selection?.toString(),
          selectionInsideEditor:
            Boolean(selection?.anchorNode) && editor.contains(selection.anchorNode),
        };
      })()`,
    );
    assert.ok(
      compactBeforeFullscreen.scrollTop > 0 &&
        compactBeforeFullscreen.scrollTop <= compactBeforeFullscreen.maxScrollTop,
      `the desktop cover-letter editor should record a bounded scroll position: ${JSON.stringify(compactBeforeFullscreen)}`,
    );
    assert.equal(
      compactBeforeFullscreen.focused,
      true,
      "the desktop cover-letter editor should accept focus before fullscreen changes",
    );
    assert.equal(
      compactBeforeFullscreen.selectedText,
      "portfolio experience",
      "the desktop cover-letter fixture should select the linked content before fullscreen changes",
    );
    assert.equal(
      compactBeforeFullscreen.selectionInsideEditor,
      true,
      "the desktop cover-letter selection should start inside the editing surface",
    );

    await clickTestId(
      client,
      sessionId,
      "button-toggle-fullscreen-rich-editor-coverLetter",
    );
    await evaluate(
      client,
      sessionId,
      `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))`,
    );
    const fullscreenState = await evaluate(
      client,
      sessionId,
      `(() => {
        const root = document.querySelector('[data-testid="rich-editor-coverLetter"]');
        const toggle = root?.querySelector('[data-testid="button-toggle-fullscreen-rich-editor-coverLetter"]');
        const scroll = root?.querySelector('[data-testid="rich-editor-coverLetter-scroll"]');
        const editor = root?.querySelector('.ProseMirror');
        if (
          !(root instanceof HTMLElement) ||
          !(toggle instanceof HTMLButtonElement) ||
          !(scroll instanceof HTMLElement) ||
          !(editor instanceof HTMLElement)
        ) {
          throw new Error("The desktop fullscreen cover-letter editor was not mounted.");
        }
        return {
          position: getComputedStyle(root).position,
          exitLabel: toggle.getAttribute("aria-label"),
          scrollTop: scroll.scrollTop,
          maxScrollTop: Math.max(0, scroll.scrollHeight - scroll.clientHeight),
          focused: document.activeElement === editor,
          selectedText: window.getSelection()?.toString(),
          selectionInsideEditor:
            Boolean(window.getSelection()?.anchorNode) &&
            editor.contains(window.getSelection()?.anchorNode),
          headingCount: editor.querySelectorAll(":scope > h2").length,
          listCount: editor.querySelectorAll(":scope > ul, :scope > ol").length,
          linkCount: editor.querySelectorAll("a").length,
          viewportWidth: window.innerWidth,
          viewportHeight: window.innerHeight,
        };
      })()`,
    );
    assert.equal(fullscreenState.position, "fixed");
    assert.equal(fullscreenState.exitLabel, "Exit fullscreen editor");
    assert.equal(
      fullscreenState.scrollTop,
      Math.min(
        compactBeforeFullscreen.scrollTop,
        fullscreenState.maxScrollTop,
      ),
      "desktop fullscreen cover-letter editing should restore the saved scroll position within the new bounds",
    );
    assert.equal(
      fullscreenState.focused,
      true,
      "desktop fullscreen cover-letter editing should restore focus to the editing surface",
    );
    assert.equal(
      fullscreenState.selectedText,
      "portfolio experience",
      "fullscreen cover-letter editing should preserve the selected linked content",
    );
    assert.equal(
      fullscreenState.selectionInsideEditor,
      true,
      "fullscreen cover-letter editing should keep the selection inside the editing surface",
    );
    assert.ok(
      fullscreenState.headingCount > 0 &&
        fullscreenState.listCount > 0 &&
        fullscreenState.linkCount > 0,
      `desktop fullscreen cover-letter editing should retain headings, lists, and links: ${JSON.stringify(fullscreenState)}`,
    );
    assert.equal(fullscreenState.viewportWidth, 1440);
    assert.equal(fullscreenState.viewportHeight, 900);

    await clickTestId(
      client,
      sessionId,
      "button-toggle-fullscreen-rich-editor-coverLetter",
    );
    await evaluate(
      client,
      sessionId,
      `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))`,
    );
    const compactAfterFullscreen = await evaluate(
      client,
      sessionId,
      `(() => {
        const root = document.querySelector('[data-testid="rich-editor-coverLetter"]');
        const scroll = root?.querySelector('[data-testid="rich-editor-coverLetter-scroll"]');
        const editor = root?.querySelector('.ProseMirror');
        if (!(scroll instanceof HTMLElement) || !(editor instanceof HTMLElement)) {
          throw new Error("The desktop compact cover-letter editor was not restored.");
        }
        return {
          scrollTop: scroll.scrollTop,
          maxScrollTop: Math.max(0, scroll.scrollHeight - scroll.clientHeight),
          focused: document.activeElement === editor,
          selectedText: window.getSelection()?.toString(),
          selectionInsideEditor:
            Boolean(window.getSelection()?.anchorNode) &&
            editor.contains(window.getSelection()?.anchorNode),
          headingCount: editor.querySelectorAll(":scope > h2").length,
          listCount: editor.querySelectorAll(":scope > ul, :scope > ol").length,
          linkCount: editor.querySelectorAll("a").length,
        };
      })()`,
    );
    assert.equal(
      compactAfterFullscreen.scrollTop,
      Math.min(
        fullscreenState.scrollTop,
        compactAfterFullscreen.maxScrollTop,
      ),
      "desktop compact cover-letter editing should restore the fullscreen scroll position within the compact bounds",
    );
    assert.equal(
      compactAfterFullscreen.focused,
      true,
      "leaving fullscreen should restore focus to the desktop cover-letter editing surface",
    );
    assert.equal(
      compactAfterFullscreen.selectedText,
      "portfolio experience",
      "leaving fullscreen should preserve the selected linked content",
    );
    assert.equal(
      compactAfterFullscreen.selectionInsideEditor,
      true,
      "leaving fullscreen should keep the selection inside the editing surface",
    );
    assert.ok(
      compactAfterFullscreen.headingCount > 0 &&
        compactAfterFullscreen.listCount > 0 &&
        compactAfterFullscreen.linkCount > 0,
      `leaving fullscreen should retain desktop cover-letter headings, lists, and links: ${JSON.stringify(compactAfterFullscreen)}`,
    );

    const fullscreenSelectionLinkUrl =
      "https://cover-letter.example/fullscreen-selection";
    await evaluate(
      client,
      sessionId,
      `document.querySelector('[data-testid="rich-editor-coverLetter"] [aria-label="Add or edit link"]')?.click()`,
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="rich-editor-coverLetter"] input[aria-label="Link URL"]')?.value`,
      ),
      "https://cover-letter.example/portfolio",
      "the link control should open for the content selected before fullscreen changes",
    );
    await setControlValue(
      client,
      sessionId,
      "input-rich-editor-link-coverLetter",
      fullscreenSelectionLinkUrl,
    );
    await clickTestId(
      client,
      sessionId,
      "button-apply-rich-editor-link-coverLetter",
    );
    const fullscreenSelectionLink = await evaluate(
      client,
      sessionId,
      `(() => {
        const link = document.querySelector(
          '[data-testid="rich-editor-coverLetter"] .ProseMirror a[href="${fullscreenSelectionLinkUrl}"]',
        );
        return {
          href: link?.getAttribute("href"),
          text: link?.textContent,
        };
      })()`,
    );
    assert.equal(
      fullscreenSelectionLink.href,
      fullscreenSelectionLinkUrl,
      "the link action after fullscreen changes should update the originally selected content",
    );
    assert.equal(
      fullscreenSelectionLink.text,
      "portfolio experience",
      "the link action after fullscreen changes should preserve the originally selected text",
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("keeps cover-letter fullscreen scroll lock stable on mobile", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "mobile-cover-letter-fullscreen-browser-"),
  );
  let browser;
  let client;
  let sessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId } = await launchBrowser(
      appUrl,
      browserProfile,
    ));
    await setViewport(client, sessionId, {
      width: 375,
      height: 740,
      mobile: true,
    });

    const seeded = await seedMalformedGenerationWorkspace(client, sessionId);
    const formattedCoverLetterHtml = [
      "<h2>Application introduction</h2>",
      "<p>Experienced product engineer ready to contribute.</p>",
      "<ul><li>Built reliable product experiences</li><li>Improved delivery quality</li></ul>",
      ...Array.from(
        { length: 12 },
        (_, index) =>
          [
            `<h2>Why this role ${index + 1}</h2>`,
            `<p>I have led cross-functional work with measurable outcomes in section ${index + 1}.</p>`,
            "<ol><li>Led platform delivery</li><li>Measured the outcome</li></ol>",
          ].join(""),
      ),
    ].join("");
    await evaluate(
      client,
      sessionId,
      `Promise.all([
        import("/src/lib/indexed-db.ts"),
        import("/src/lib/rich-document.ts"),
      ]).then(async ([{ createLocalStore }, { serializeRichDocument }]) => {
        await createLocalStore().updateGeneration(
          ${JSON.stringify(seeded.generationIds.coverLetter)},
          { content: serializeRichDocument(${JSON.stringify(formattedCoverLetterHtml)}) },
        );
        return true;
      })`,
    );
    await reloadBrowserPage(client, sessionId);
    await waitForTestId(client, sessionId, "textarea-generated-coverLetter");

    const initialBodyOverflow = await evaluate(
      client,
      sessionId,
      `(() => {
        document.body.style.overflow = "scroll";
        return {
          overflow: document.body.style.overflow,
          viewportWidth: window.innerWidth,
          viewportHeight: window.innerHeight,
        };
      })()`,
    );
    assert.deepEqual(initialBodyOverflow, {
      overflow: "scroll",
      viewportWidth: 375,
      viewportHeight: 740,
    });

    await clickTestId(client, sessionId, "button-open-editor-coverLetter");
    await waitForTestId(client, sessionId, "rich-editor-coverLetter");

    const openedState = await evaluate(
      client,
      sessionId,
      `(() => {
        const root = document.querySelector('[data-testid="rich-editor-coverLetter"]');
        const scroll = root?.querySelector('[data-testid="rich-editor-coverLetter-scroll"]');
        const editor = root?.querySelector('.ProseMirror');
        if (
          !(root instanceof HTMLElement) ||
          !(scroll instanceof HTMLElement) ||
          !(editor instanceof HTMLElement)
        ) {
          throw new Error("The mobile saved cover-letter editor was not mounted.");
        }
        return {
          bodyOverflow: document.body.style.overflow,
          scrollHeight: scroll.scrollHeight,
          clientHeight: scroll.clientHeight,
          editorVisible:
            editor.getBoundingClientRect().width > 0 &&
            editor.getBoundingClientRect().height > 0,
          headingCount: editor.querySelectorAll(":scope > h2").length,
          listCount: editor.querySelectorAll(":scope > ul, :scope > ol").length,
        };
      })()`,
    );
    assert.equal(openedState.bodyOverflow, "hidden");
    assert.ok(
      openedState.scrollHeight > openedState.clientHeight,
      `the saved mobile cover-letter editor should scroll internally: ${JSON.stringify(openedState)}`,
    );
    assert.equal(openedState.editorVisible, true);
    assert.ok(
      openedState.headingCount > 0 && openedState.listCount > 0,
      `the saved mobile cover-letter content should remain usable: ${JSON.stringify(openedState)}`,
    );

    const toggleAndWait = async () => {
      await clickTestId(
        client,
        sessionId,
        "button-toggle-fullscreen-rich-editor-coverLetter",
      );
      await evaluate(
        client,
        sessionId,
        `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))`,
      );
    };
    const fullscreenStates = [];
    for (let index = 0; index < 6; index += 1) {
      await toggleAndWait();
      fullscreenStates.push(
        await evaluate(
          client,
          sessionId,
          `(() => {
            const root = document.querySelector('[data-testid="rich-editor-coverLetter"]');
            const toggle = root?.querySelector(
              '[data-testid="button-toggle-fullscreen-rich-editor-coverLetter"]',
            );
            const editor = root?.querySelector('.ProseMirror');
            return {
              position: root instanceof HTMLElement ? getComputedStyle(root).position : null,
              exitLabel: toggle?.getAttribute("aria-label"),
              bodyOverflow: document.body.style.overflow,
              editorVisible:
                editor instanceof HTMLElement &&
                editor.getBoundingClientRect().width > 0 &&
                editor.getBoundingClientRect().height > 0,
            };
          })()`,
        ),
      );
    }
    assert.deepEqual(
      fullscreenStates.map(({ position, exitLabel, editorVisible }) => ({
        position,
        exitLabel,
        editorVisible,
      })),
      [
        {
          position: "fixed",
          exitLabel: "Exit fullscreen editor",
          editorVisible: true,
        },
        {
          position: "fixed",
          exitLabel: "Expand editor to fullscreen",
          editorVisible: true,
        },
        {
          position: "fixed",
          exitLabel: "Exit fullscreen editor",
          editorVisible: true,
        },
        {
          position: "fixed",
          exitLabel: "Expand editor to fullscreen",
          editorVisible: true,
        },
        {
          position: "fixed",
          exitLabel: "Exit fullscreen editor",
          editorVisible: true,
        },
        {
          position: "fixed",
          exitLabel: "Expand editor to fullscreen",
          editorVisible: true,
        },
      ],
      "repeated mobile cover-letter fullscreen transitions should keep the editor usable",
    );
    assert.deepEqual(
      fullscreenStates.map(({ bodyOverflow }) => bodyOverflow),
      ["hidden", "hidden", "hidden", "hidden", "hidden", "hidden"],
      "mobile cover-letter fullscreen transitions should retain the modal scroll lock",
    );

    await clickTestId(
      client,
      sessionId,
      "button-close-rich-editor-coverLetter",
    );
    const closeState = await evaluate(
      client,
      sessionId,
      `new Promise((resolve, reject) => {
        const deadline = Date.now() + 5_000;
        const check = () => {
          if (!document.querySelector('[data-testid="rich-editor-coverLetter"]')) {
            resolve("closed");
            return;
          }
          if (
            document.querySelector(
              '[data-testid="rich-editor-close-dialog-coverLetter"]',
            )
          ) {
            resolve("prompt");
            return;
          }
          if (Date.now() >= deadline) {
            reject(new Error("Timed out waiting for the mobile cover-letter editor to close."));
            return;
          }
          setTimeout(check, 20);
        };
        check();
      })`,
    );
    if (closeState === "prompt") {
      await clickTestId(
        client,
        sessionId,
        "button-discard-rich-editor-coverLetter",
      );
      await waitForMissingTestId(client, sessionId, "rich-editor-coverLetter");
    }
    assert.equal(
      await evaluate(client, sessionId, "document.body.style.overflow"),
      initialBodyOverflow.overflow,
      "closing the mobile cover-letter editor should restore the exact host page overflow style",
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("restores mobile cover-letter scroll style when fullscreen editor unmounts during workspace navigation", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "mobile-cover-letter-navigation-browser-"),
  );
  let browser;
  let client;
  let sessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId } = await launchBrowser(
      appUrl,
      browserProfile,
    ));
    await setViewport(client, sessionId, {
      width: 375,
      height: 740,
      mobile: true,
    });

    await seedMalformedGenerationWorkspace(client, sessionId);
    await reloadBrowserPage(client, sessionId);
    await waitForTestId(client, sessionId, "textarea-generated-coverLetter");

    const initialBodyOverflow = await evaluate(
      client,
      sessionId,
      `(() => {
        document.body.style.overflow = "scroll";
        return document.body.style.overflow;
      })()`,
    );
    assert.notEqual(
      initialBodyOverflow,
      "",
      "the mobile navigation fixture must record a non-empty host page overflow style",
    );

    await clickTestId(client, sessionId, "button-open-editor-coverLetter");
    await waitForTestId(client, sessionId, "rich-editor-coverLetter");
    await clickTestId(
      client,
      sessionId,
      "button-toggle-fullscreen-rich-editor-coverLetter",
    );
    await evaluate(
      client,
      sessionId,
      `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))`,
    );
    assert.deepEqual(
      await evaluate(
        client,
        sessionId,
        `(() => {
          const root = document.querySelector('[data-testid="rich-editor-coverLetter"]');
          return {
            editorMounted: Boolean(root),
            position: root instanceof HTMLElement
              ? getComputedStyle(root).position
              : null,
            bodyOverflow: document.body.style.overflow,
          };
        })()`,
      ),
      {
        editorMounted: true,
        position: "fixed",
        bodyOverflow: "hidden",
      },
      "the mobile saved cover-letter editor must be fullscreen before navigation",
    );

    await evaluate(
      client,
      sessionId,
      `(() => {
        const link = document.querySelector('[data-testid="link-library"]');
        if (!(link instanceof HTMLAnchorElement)) {
          throw new Error("The saved library navigation link was not found.");
        }
        window.history.pushState({}, "", link.href);
        window.dispatchEvent(new PopStateEvent("popstate"));
        return window.location.pathname;
      })()`,
    );
    await waitForTestId(client, sessionId, "button-new-profile");
    await waitForMissingTestId(client, sessionId, "rich-editor-coverLetter");

    assert.equal(
      await evaluate(client, sessionId, "document.body.style.overflow"),
      initialBodyOverflow,
      "workspace navigation must restore the exact host page overflow style after the fullscreen cover-letter editor unmounts",
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("keeps the workspace usable after rapid source and generated fullscreen toggles", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "rapid-fullscreen-toggle-browser-"),
  );
  let browser;
  let client;
  let sessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId } = await launchBrowser(
      appUrl,
      browserProfile,
    ));

    await seedMalformedGenerationWorkspace(client, sessionId);
    await reloadBrowserPage(client, sessionId);
    await waitForTestId(client, sessionId, "rich-source-editor-resume");
    await waitForTestId(client, sessionId, "textarea-generated-resume");
    await waitForTestId(client, sessionId, "textarea-generated-coverLetter");
    await waitForGeneratedValue(
      client,
      sessionId,
      "resume",
      "Existing saved resume draft",
    );
    await waitForGeneratedValue(
      client,
      sessionId,
      "coverLetter",
      "Existing saved cover-letter draft",
    );

    const initialBodyOverflow = await evaluate(
      client,
      sessionId,
      `(() => {
        document.body.style.overflow = "auto";
        return document.body.style.overflow;
      })()`,
    );
    assert.equal(
      initialBodyOverflow,
      "auto",
      "the fullscreen fixture should start with a non-empty host page overflow style",
    );
    const initialHostScrollTop = await evaluate(
      client,
      sessionId,
      `(() => {
        const scrollingElement = document.scrollingElement;
        if (!(scrollingElement instanceof HTMLElement)) {
          throw new Error("The host page scrolling element was not available.");
        }
        const maxScrollTop = Math.max(
          0,
          scrollingElement.scrollHeight - scrollingElement.clientHeight,
        );
        const targetScrollTop = Math.min(180, maxScrollTop);
        scrollingElement.scrollTop = targetScrollTop;
        window.scrollTo(0, targetScrollTop);
        return window.scrollY;
      })()`,
    );
    const toggleAndWait = async (testId) => {
      await clickTestId(client, sessionId, testId);
      await evaluate(
        client,
        sessionId,
        `new Promise((resolve) => requestAnimationFrame(resolve))`,
      );
    };

    const sourceFullscreenStates = [];
    for (let index = 0; index < 6; index += 1) {
      await toggleAndWait("rich-source-editor-resume-fullscreen-toggle");
      sourceFullscreenStates.push(
        await evaluate(
          client,
          sessionId,
          `(() => {
            const root = document.querySelector('[data-testid="rich-source-editor-resume"]');
            const toggle = root?.querySelector('[data-testid="rich-source-editor-resume-fullscreen-toggle"]');
            return {
              position: root instanceof HTMLElement ? getComputedStyle(root).position : null,
              exitLabel: toggle?.getAttribute("aria-label"),
              appRootInert: document.getElementById("root")?.hasAttribute("inert") ?? false,
              bodyOverflow: document.body.style.overflow,
            };
          })()`,
        ),
      );
    }
    assert.deepEqual(
      sourceFullscreenStates.map(({ position, exitLabel, appRootInert }) => ({
        position,
        exitLabel,
        appRootInert,
      })),
      [
        {
          position: "fixed",
          exitLabel: "Exit fullscreen editor",
          appRootInert: true,
        },
        {
          position: "static",
          exitLabel: "Expand editor to fullscreen",
          appRootInert: false,
        },
        {
          position: "fixed",
          exitLabel: "Exit fullscreen editor",
          appRootInert: true,
        },
        {
          position: "static",
          exitLabel: "Expand editor to fullscreen",
          appRootInert: false,
        },
        {
          position: "fixed",
          exitLabel: "Exit fullscreen editor",
          appRootInert: true,
        },
        {
          position: "static",
          exitLabel: "Expand editor to fullscreen",
          appRootInert: false,
        },
      ],
      "rapid source fullscreen toggles should alternate between an inert portal and the interactive workspace",
    );
    assert.deepEqual(
      sourceFullscreenStates.map(({ bodyOverflow }) => bodyOverflow),
      ["hidden", "auto", "hidden", "auto", "hidden", "auto"],
      "source fullscreen cleanup should restore the host page overflow after every collapse",
    );

    await clickTestId(
      client,
      sessionId,
      "button-open-editor-resume",
    );
    await waitForTestId(client, sessionId, "rich-editor-resume");

    const generatedFullscreenStates = [];
    for (let index = 0; index < 6; index += 1) {
      await toggleAndWait("button-toggle-fullscreen-rich-editor-resume");
      generatedFullscreenStates.push(
        await evaluate(
          client,
          sessionId,
          `(() => {
            const root = document.querySelector('[data-testid="rich-editor-resume"]');
            const toggle = root?.querySelector('[data-testid="button-toggle-fullscreen-rich-editor-resume"]');
            const editor = root?.querySelector('.ProseMirror');
            return {
              position: root instanceof HTMLElement ? getComputedStyle(root).position : null,
              exitLabel: toggle?.getAttribute("aria-label"),
              appRootInert: document.getElementById("root")?.hasAttribute("inert") ?? false,
              bodyOverflow: document.body.style.overflow,
              parentIsBody: root?.parentElement === document.body,
              editorVisible:
                editor instanceof HTMLElement &&
                editor.getBoundingClientRect().width > 0 &&
                editor.getBoundingClientRect().height > 0,
            };
          })()`,
        ),
      );
    }
    assert.deepEqual(
      generatedFullscreenStates.map(
        ({ position, exitLabel, appRootInert, parentIsBody, editorVisible }) => ({
          position,
          exitLabel,
          appRootInert,
          parentIsBody,
          editorVisible,
        }),
      ),
      [
        {
          position: "fixed",
          exitLabel: "Exit fullscreen editor",
          appRootInert: true,
          parentIsBody: true,
          editorVisible: true,
        },
        {
          position: "fixed",
          exitLabel: "Expand editor to fullscreen",
          appRootInert: false,
          parentIsBody: false,
          editorVisible: true,
        },
        {
          position: "fixed",
          exitLabel: "Exit fullscreen editor",
          appRootInert: true,
          parentIsBody: true,
          editorVisible: true,
        },
        {
          position: "fixed",
          exitLabel: "Expand editor to fullscreen",
          appRootInert: false,
          parentIsBody: false,
          editorVisible: true,
        },
        {
          position: "fixed",
          exitLabel: "Exit fullscreen editor",
          appRootInert: true,
          parentIsBody: true,
          editorVisible: true,
        },
        {
          position: "fixed",
          exitLabel: "Expand editor to fullscreen",
          appRootInert: false,
          parentIsBody: false,
          editorVisible: true,
        },
      ],
      "rapid generated fullscreen toggles should keep the active editor visible while restoring workspace interaction",
    );
    assert.deepEqual(
      generatedFullscreenStates.map(({ bodyOverflow }) => bodyOverflow),
      ["hidden", "hidden", "hidden", "hidden", "hidden", "hidden"],
      "the open generated editor should retain its modal scroll lock across fullscreen changes",
    );

    const finalEditorState = await evaluate(
      client,
      sessionId,
      `(() => {
        const root = document.querySelector('[data-testid="rich-editor-resume"]');
        const editor = root?.querySelector('.ProseMirror');
        const rootElement = document.getElementById("root");
        if (!(root instanceof HTMLElement) || !(editor instanceof HTMLElement)) {
          throw new Error("The generated editor was not usable after rapid fullscreen toggles.");
        }
        editor.focus();
        return {
          editorVisible:
            editor.getBoundingClientRect().width > 0 &&
            editor.getBoundingClientRect().height > 0,
          editorContent: editor.textContent,
          editorFocused: document.activeElement === editor,
          editorEditable: editor.contentEditable === "true",
          appRootInert: rootElement?.hasAttribute("inert") ?? false,
          bodyOverflow: document.body.style.overflow,
        };
      })()`,
    );
    assert.equal(finalEditorState.editorVisible, true);
    assert.match(finalEditorState.editorContent, /Existing saved resume draft/);
    assert.equal(
      finalEditorState.editorFocused,
      true,
      "the generated editor should remain focusable after rapid fullscreen toggles",
    );
    assert.equal(finalEditorState.editorEditable, true);
    assert.equal(finalEditorState.appRootInert, false);
    assert.equal(
      finalEditorState.bodyOverflow,
      "hidden",
      "the open generated modal should keep its scroll lock until the editor closes",
    );

    await clickTestId(client, sessionId, "button-close-rich-editor-resume");
    await waitForMissingTestId(client, sessionId, "rich-editor-resume");
    assert.equal(
      await evaluate(client, sessionId, "document.body.style.overflow"),
      "scroll",
      "closing the generated resume editor should restore the host page overflow style",
    );
    assert.equal(
      await readGeneratedValue(client, sessionId, "resume"),
      "Existing saved resume draft",
      "the generated output panel should remain available after rapid fullscreen toggles",
    );
    const finalWorkspaceState = await evaluate(
      client,
      sessionId,
      `(() => {
        const root = document.getElementById("root");
        const sourceToggle = document.querySelector(
          '[data-testid="rich-source-editor-resume-fullscreen-toggle"]',
        );
        const generatedOutput = document.querySelector(
          '[data-testid="textarea-generated-resume"]',
        );
        return {
          appRootInert: root?.hasAttribute("inert") ?? false,
          bodyOverflow: document.body.style.overflow,
          sourceToggleUsable:
            sourceToggle instanceof HTMLButtonElement && !sourceToggle.disabled,
          generatedOutputAvailable: generatedOutput instanceof HTMLTextAreaElement,
        };
      })()`,
    );
    assert.equal(finalWorkspaceState.appRootInert, false);
    assert.equal(finalWorkspaceState.bodyOverflow, initialBodyOverflow);
    assert.equal(finalWorkspaceState.sourceToggleUsable, true);
    assert.equal(finalWorkspaceState.generatedOutputAvailable, true);

    await clickTestId(client, sessionId, "button-open-editor-coverLetter");
    await waitForTestId(client, sessionId, "rich-editor-coverLetter");

    const coverLetterFullscreenStates = [];
    for (let index = 0; index < 6; index += 1) {
      await toggleAndWait("button-toggle-fullscreen-rich-editor-coverLetter");
      if (index === 1) {
        await evaluate(
          client,
          sessionId,
          `(() => {
            const editor = document.querySelector(
              '[data-testid="rich-editor-coverLetter"] .ProseMirror',
            );
            if (!(editor instanceof HTMLElement)) {
              throw new Error("The cover-letter editor was not mounted for editing.");
            }
            editor.innerHTML =
              "<p>Edited cover letter survives repeated fullscreen changes.</p>";
            editor.dispatchEvent(new InputEvent("input", {
              bubbles: true,
              inputType: "insertText",
              data: "Edited cover letter survives repeated fullscreen changes.",
            }));
            return editor.textContent;
          })()`,
        );
      }
      coverLetterFullscreenStates.push(
        await evaluate(
          client,
          sessionId,
          `(() => {
            const root = document.querySelector('[data-testid="rich-editor-coverLetter"]');
            const toggle = root?.querySelector(
              '[data-testid="button-toggle-fullscreen-rich-editor-coverLetter"]',
            );
            const editor = root?.querySelector('.ProseMirror');
            return {
              position: root instanceof HTMLElement ? getComputedStyle(root).position : null,
              exitLabel: toggle?.getAttribute("aria-label"),
              editorVisible:
                editor instanceof HTMLElement &&
                editor.getBoundingClientRect().width > 0 &&
                editor.getBoundingClientRect().height > 0,
              editorContent: editor?.textContent,
              editorEditable:
                editor instanceof HTMLElement && editor.contentEditable === "true",
              bodyOverflow: document.body.style.overflow,
            };
          })()`,
        ),
      );
    }
    assert.deepEqual(
      coverLetterFullscreenStates.map(({ position, exitLabel, editorVisible }) => ({
        position,
        exitLabel,
        editorVisible,
      })),
      [
        {
          position: "fixed",
          exitLabel: "Exit fullscreen editor",
          editorVisible: true,
        },
        {
          position: "fixed",
          exitLabel: "Expand editor to fullscreen",
          editorVisible: true,
        },
        {
          position: "fixed",
          exitLabel: "Exit fullscreen editor",
          editorVisible: true,
        },
        {
          position: "fixed",
          exitLabel: "Expand editor to fullscreen",
          editorVisible: true,
        },
        {
          position: "fixed",
          exitLabel: "Exit fullscreen editor",
          editorVisible: true,
        },
        {
          position: "fixed",
          exitLabel: "Expand editor to fullscreen",
          editorVisible: true,
        },
      ],
      "repeated cover-letter fullscreen toggles should keep the editor visible",
    );
    assert.deepEqual(
      coverLetterFullscreenStates.slice(2).map(
        ({ editorContent, editorEditable }) => ({
          editorContent,
          editorEditable,
        }),
      ),
      [
        {
          editorContent:
            "Edited cover letter survives repeated fullscreen changes.",
          editorEditable: true,
        },
        {
          editorContent:
            "Edited cover letter survives repeated fullscreen changes.",
          editorEditable: true,
        },
        {
          editorContent:
            "Edited cover letter survives repeated fullscreen changes.",
          editorEditable: true,
        },
        {
          editorContent:
            "Edited cover letter survives repeated fullscreen changes.",
          editorEditable: true,
        },
      ],
      "cover-letter edits must remain visible and editable after repeated fullscreen transitions",
    );
    assert.deepEqual(
      coverLetterFullscreenStates.map(({ bodyOverflow }) => bodyOverflow),
      ["hidden", "hidden", "hidden", "hidden", "hidden", "hidden"],
      "the open cover-letter editor should retain its modal scroll lock across fullscreen changes",
    );

    await waitForEnabledTestId(
      client,
      sessionId,
      "button-save-rich-editor-coverLetter",
    );
    await clickTestId(
      client,
      sessionId,
      "button-save-rich-editor-coverLetter",
    );
    await waitForTestIdText(
      client,
      sessionId,
      "generation-feedback-coverLetter",
      "Your edits were saved locally.",
    );
    assert.equal(
      await readGeneratedValue(client, sessionId, "coverLetter"),
      "Edited cover letter survives repeated fullscreen changes.",
      "saving after repeated fullscreen transitions must persist the edited cover letter",
    );

    await clickTestId(client, sessionId, "button-close-rich-editor-coverLetter");
    await waitForMissingTestId(client, sessionId, "rich-editor-coverLetter");
    assert.equal(
      await readGeneratedValue(client, sessionId, "coverLetter"),
      "Edited cover letter survives repeated fullscreen changes.",
      "the cover-letter output should remain available after rapid fullscreen toggles",
    );
    assert.equal(
      await evaluate(client, sessionId, "document.body.style.overflow"),
      initialBodyOverflow,
      "closing the cover-letter editor should restore the exact host page overflow style",
    );
    assert.equal(
      await evaluate(client, sessionId, "window.scrollY"),
      initialHostScrollTop,
      "closing the cover-letter editor should restore the host page scroll position",
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("supports full-screen rich editing for cover letters with save, reset, close protection, and reload persistence", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "cover-letter-rich-editor-browser-"),
  );
  let browser;
  let client;
  let sessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId } = await launchBrowser(
      appUrl,
      browserProfile,
    ));

    const seeded = await seedMalformedGenerationWorkspace(client, sessionId);
    await reloadBrowserPage(client, sessionId);
    await waitForTestId(client, sessionId, "textarea-generated-coverLetter");
    await waitForGeneratedValue(
      client,
      sessionId,
      "coverLetter",
      "Existing saved cover-letter draft",
    );
    assert.equal(
      await readGeneratedValue(client, sessionId, "coverLetter"),
      "Existing saved cover-letter draft",
      "the compact cover-letter preview must load from the saved generation",
    );
    await waitForTestId(client, sessionId, "ats-panel-coverLetter");
    await waitForTestId(
      client,
      sessionId,
      "button-export-coverLetter-markdown",
    );

    await clickTestId(client, sessionId, "button-open-editor-coverLetter");
    await waitForTestId(client, sessionId, "rich-editor-coverLetter");
    const compactCoverLetterEditorState = await evaluate(
      client,
      sessionId,
      `(() => {
        const root = document.querySelector('[data-testid="rich-editor-coverLetter"]');
        const editor = root?.querySelector('.ProseMirror');
        if (!(root instanceof HTMLElement) || !(editor instanceof HTMLElement)) {
          throw new Error("The generated cover-letter editor modal was not mounted.");
        }
        const bounds = root.getBoundingClientRect();
        const hit = document.elementFromPoint(
          window.innerWidth / 2,
          window.innerHeight / 2,
        );
        return {
          parentIsBody: root.parentElement === document.body,
          position: getComputedStyle(root).position,
          width: bounds.width,
          height: bounds.height,
          viewportWidth: window.innerWidth,
          viewportHeight: window.innerHeight,
          visible: editor.getBoundingClientRect().height > 0,
          viewportCovered: hit instanceof Node && root.contains(hit),
          bodyOverflow: document.body.style.overflow,
        };
      })()`,
    );
    assert.equal(
      compactCoverLetterEditorState.parentIsBody,
      true,
      "the generated cover-letter editor modal should escape the animated workspace layer",
    );
    assert.equal(compactCoverLetterEditorState.position, "fixed");
    assert.equal(compactCoverLetterEditorState.bodyOverflow, "hidden");
    assert.ok(
      compactCoverLetterEditorState.visible &&
        compactCoverLetterEditorState.viewportCovered &&
        compactCoverLetterEditorState.width >= compactCoverLetterEditorState.viewportWidth &&
        compactCoverLetterEditorState.height >= compactCoverLetterEditorState.viewportHeight,
      `the generated cover-letter editor modal should visibly cover the workspace: ${JSON.stringify(compactCoverLetterEditorState)}`,
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="rich-editor-last-saved-coverLetter"]')?.textContent`,
      ),
      "Last saved: unavailable",
      "the cover-letter editor should expose its unavailable saved-time state",
    );
    await evaluate(
      client,
      sessionId,
      `(() => {
        const editor = document.querySelector(
          '[data-testid="rich-editor-coverLetter"] .ProseMirror',
        );
        if (!(editor instanceof HTMLElement)) throw new Error("Rich editor was not mounted");
        editor.innerHTML = '<p><strong>Existing saved cover-letter draft</strong> with <a href="https://example.com">portfolio</a></p>';
        editor.dispatchEvent(new InputEvent("input", {
          bubbles: true,
          inputType: "insertText",
          data: "portfolio",
        }));
        return editor.innerHTML;
      })()`,
    );

    await installDownloadMock(client, sessionId);
    // The full-screen editor keeps its changes local until Save changes is
    // pressed. Export attempts must use the same save-before-export feedback
    // as compact editor changes, even when the saved generation itself is
    // otherwise exportable.
    for (const format of ["markdown", "pdf", "docx"]) {
      await clearDownloadedFiles(client, sessionId);
      await clickTestId(
        client,
        sessionId,
        `button-export-coverLetter-${format}`,
      );
      await waitForTestIdText(
        client,
        sessionId,
        "export-feedback-coverLetter",
        "Save your draft edits before exporting this version.",
      );
      assert.equal(
        (await readDownloadedFiles(client, sessionId)).length,
        0,
        `${format} export must remain blocked while the rich edit is unsaved`,
      );
    }

    await clickTestId(client, sessionId, "button-save-rich-editor-coverLetter");
    await waitForTestIdText(
      client,
      sessionId,
      "generation-feedback-coverLetter",
      "Your edits were saved locally.",
    );
    assert.equal(
      await readGeneratedValue(client, sessionId, "coverLetter"),
      "Existing saved cover-letter draft with portfolio (https://example.com)",
      "the compact preview must expose the saved rich content as exportable text",
    );
    await waitForTestId(client, sessionId, "ats-panel-coverLetter");
    await waitForTestId(
      client,
      sessionId,
      "button-export-coverLetter-markdown",
    );
    await waitForTestId(client, sessionId, "button-analyze-ats-coverLetter");

    const persisted = await evaluate(
      client,
      sessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) =>
        (await createLocalStore().getGeneration(${JSON.stringify(seeded.generationIds.coverLetter)}))?.content
      )`,
    );
    assert.match(persisted, /draftline-rich-document:v1/);
    assert.match(persisted, /<strong>/);
    assert.match(persisted, /https:\/\/example.com/);

    // Once the rich edit is saved, every supported export must contain the
    // newly saved text rather than the previous generation baseline.
    await setDownloadMockMode(client, sessionId, "success");
    for (const format of ["markdown", "pdf", "docx"]) {
      await clearDownloadedFiles(client, sessionId);
      await clickTestId(
        client,
        sessionId,
        `button-export-coverLetter-${format}`,
      );
      await waitForTestIdText(
        client,
        sessionId,
        "export-feedback-coverLetter",
        `${format.toUpperCase()} downloaded`,
      );
      const file = (await readDownloadedFiles(client, sessionId))[0];
      const body = Buffer.from(file.bytes).toString("utf8");
      assert.match(
        body,
        /Existing saved cover/,
        `${format} export must contain the newly saved cover-letter text`,
      );
      assert.match(
        body,
        /portfolio/,
        `${format} export must contain the newly saved link label`,
      );
    }

    // A dismissed browser save dialog must not create an artifact or mutate
    // the saved rich document. Saving the rich draft clears the stale ATS
    // report, so each format reaches the picker directly.
    await installDownloadMock(client, sessionId);
    await setDownloadMockMode(client, sessionId, "cancel");
    for (const format of ["markdown", "pdf", "docx"]) {
      await clearDownloadedFiles(client, sessionId);
      await clickTestId(
        client,
        sessionId,
        `button-export-coverLetter-${format}`,
      );
      await waitForTestIdText(
        client,
        sessionId,
        "export-feedback-coverLetter",
        "Export canceled. Your draft remains unchanged.",
      );
      assert.equal(
        (await readDownloadedFiles(client, sessionId)).length,
        0,
        `${format} cancellation must not record a file`,
      );
      assert.equal(
        await readGeneratedValue(client, sessionId, "coverLetter"),
        "Existing saved cover-letter draft with portfolio (https://example.com)",
        `${format} cancellation must preserve the saved cover-letter preview`,
      );
      assert.equal(
        await evaluate(
          client,
          sessionId,
          `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) =>
            (await createLocalStore().getGeneration(${JSON.stringify(seeded.generationIds.coverLetter)}))?.content
          )`,
        ),
        persisted,
        `${format} cancellation must preserve the saved rich document`,
      );
    }
    await setDownloadMockMode(client, sessionId, "success");

    await evaluate(
      client,
      sessionId,
      `(() => {
        const editor = document.querySelector(
          '[data-testid="rich-editor-coverLetter"] .ProseMirror',
        );
        if (!(editor instanceof HTMLElement)) throw new Error("Rich editor was not mounted");
        editor.innerHTML = "<p>Temporary unsaved cover-letter text</p>";
        editor.dispatchEvent(new InputEvent("input", {
          bubbles: true,
          inputType: "insertText",
          data: "Temporary unsaved cover-letter text",
        }));
        return true;
      })()`,
    );
    await waitForEnabledTestId(
      client,
      sessionId,
      "button-reset-rich-editor-coverLetter",
    );
    await clickTestId(client, sessionId, "button-reset-rich-editor-coverLetter");
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `Boolean(document.querySelector('[data-testid="rich-editor-coverLetter"] .ProseMirror strong') && document.querySelector('[data-testid="rich-editor-coverLetter"] .ProseMirror a[href="https://example.com"]'))`,
      ),
      true,
      "reset should restore the last saved formatted cover letter",
    );

    await evaluate(
      client,
      sessionId,
      `(() => {
        const editor = document.querySelector(
          '[data-testid="rich-editor-coverLetter"] .ProseMirror',
        );
        if (!(editor instanceof HTMLElement)) throw new Error("Rich editor was not mounted");
        editor.innerHTML = "<p>Unsaved cover letter before close</p>";
        editor.dispatchEvent(new InputEvent("input", {
          bubbles: true,
          inputType: "insertText",
          data: "Unsaved cover letter before close",
        }));
        return true;
      })()`,
    );
    await clickTestId(client, sessionId, "button-close-rich-editor-coverLetter");
    await waitForTestId(
      client,
      sessionId,
      "rich-editor-close-dialog-coverLetter",
    );
    await clickTestId(
      client,
      sessionId,
      "button-discard-rich-editor-coverLetter",
    );
    await waitForMissingTestId(client, sessionId, "rich-editor-coverLetter");

    await reloadBrowserPage(client, sessionId);
    await waitForTestId(client, sessionId, "textarea-generated-coverLetter");
    await waitForGeneratedValue(
      client,
      sessionId,
      "coverLetter",
      "Existing saved cover-letter draft with portfolio (https://example.com)",
    );
    assert.equal(
      await readGeneratedValue(client, sessionId, "coverLetter"),
      "Existing saved cover-letter draft with portfolio (https://example.com)",
      "the saved cover-letter preview must survive reload",
    );
    await clickTestId(client, sessionId, "button-open-editor-coverLetter");
    await waitForTestId(client, sessionId, "rich-editor-coverLetter");
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `Boolean(document.querySelector('[data-testid="rich-editor-coverLetter"] .ProseMirror strong') && document.querySelector('[data-testid="rich-editor-coverLetter"] .ProseMirror a[href="https://example.com"]'))`,
      ),
      true,
      "saved cover-letter formatting should survive reload",
    );
    assert.match(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="rich-editor-last-saved-coverLetter"]')?.textContent`,
      ),
      /^Last saved \d{1,2}:\d{2}/,
      "a confirmed cover-letter save time should survive a refresh",
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("preserves unrelated workspace content while deleting a restored saved job description", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "saved-job-delete-browser-"),
  );
  let browser;
  let client;
  let sessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId } = await launchBrowser(
      appUrl,
      browserProfile,
    ));

    const sourceRecords = await seedSourceRecords(client, sessionId);
    const savedRecords = await seedJobDescriptionScenario(
      client,
      sessionId,
      sourceRecords.profileId,
    );
    await reloadPage(client, sessionId);
    await waitForTestId(client, sessionId, "textarea-resume");

    await clickTestId(client, sessionId, "link-library");
    await waitForTestId(client, sessionId, "button-new-profile");
    await clickTestId(client, sessionId, "library-tab-jobs");

    const useJobTestId = `button-use-job-${savedRecords.targetJobId}`;
    const deleteJobTestId = `button-delete-job-${savedRecords.targetJobId}`;
    await waitForTestId(client, sessionId, useJobTestId);
    await clickTestId(client, sessionId, useJobTestId);
    await clickTestId(client, sessionId, "link-back-workspace");
    await waitForTestId(client, sessionId, "textarea-resume");
    await waitForTextareas(client, sessionId, {
      resume: "Alex Candidate\nFrontend Engineer\nTypeScript and React",
      jobDescription: "Senior frontend engineer for a reliable web platform",
    });
    await waitForTestId(client, sessionId, "textarea-generated-resume");

    const workspaceBeforeDelete = await readTextareas(client, sessionId);
    const generatedBeforeDelete = await readGeneratedValue(
      client,
      sessionId,
      "resume",
    );
    assert.equal(
      workspaceBeforeDelete.resume,
      "Alex Candidate\nFrontend Engineer\nTypeScript and React",
    );
    assert.equal(
      generatedBeforeDelete,
      "Generated resume tied to the saved frontend job",
    );

    // Delete only the restored job description through the library confirmation
    // flow. Its linked generation and active JD fields are intentionally removed.
    await clickTestId(client, sessionId, "link-library");
    await waitForTestId(client, sessionId, "button-new-profile");
    await clickTestId(client, sessionId, "library-tab-jobs");
    await waitForTestId(client, sessionId, deleteJobTestId);
    await clickTestId(client, sessionId, deleteJobTestId);
    await waitForTestIdText(
      client,
      sessionId,
      "library-dialog",
      "Your profile, saved resume, other job descriptions, and unrelated generated results stay available.",
    );
    await clickTestId(client, sessionId, "button-confirm-delete");
    await waitForMissingTestId(client, sessionId, "library-dialog");
    await waitForMissingTestId(client, sessionId, deleteJobTestId);

    const recordsAfterDelete = await evaluate(
      client,
      sessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) => {
        const store = createLocalStore();
        return {
          jobs: await store.listJobDescriptions(),
          generations: await store.listGenerations(),
        };
      })`,
    );
    assert.equal(
      recordsAfterDelete.jobs.some(({ id }) => id === savedRecords.targetJobId),
      false,
    );
    assert.equal(
      recordsAfterDelete.jobs.some(
        ({ id }) => id === savedRecords.unrelatedJobId,
      ),
      true,
    );
    assert.equal(
      recordsAfterDelete.generations.some(
        ({ id }) => id === savedRecords.targetGenerationId,
      ),
      false,
    );
    assert.equal(
      recordsAfterDelete.generations.some(
        ({ id }) => id === savedRecords.unrelatedGenerationId,
      ),
      true,
    );

    await clickTestId(client, sessionId, "link-back-workspace");
    await waitForTestId(client, sessionId, "textarea-resume");
    await waitForTextareas(client, sessionId, {
      resume: workspaceBeforeDelete.resume,
      jobDescription: "",
    });
    await waitForMissingTestId(client, sessionId, "textarea-generated-resume");

    const draftAfterDelete = await readWorkspaceDraft(client, sessionId);
    assert.equal(draftAfterDelete.resumeText, workspaceBeforeDelete.resume);
    assert.equal(draftAfterDelete.jobDescriptionText, "");
    assert.equal(draftAfterDelete.jdId, undefined);

    await reloadPage(client, sessionId, {
      resumeText: workspaceBeforeDelete.resume,
      jobDescriptionText: "",
    });
    await waitForTextareas(client, sessionId, {
      resume: workspaceBeforeDelete.resume,
      jobDescription: "",
    });
    await waitForMissingTestId(client, sessionId, "textarea-generated-resume");

    const recordsAfterReload = await evaluate(
      client,
      sessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) => ({
        jobs: await createLocalStore().listJobDescriptions(),
        generations: await createLocalStore().listGenerations(),
      }))`,
    );
    assert.deepEqual(
      recordsAfterReload.jobs.map(({ id }) => id),
      [savedRecords.unrelatedJobId],
    );
    assert.deepEqual(
      recordsAfterReload.generations.map(({ id }) => id),
      [savedRecords.unrelatedGenerationId],
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("keeps parsed job details and cover letters paired when switching saved jobs from the library", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "saved-job-switch-browser-"),
  );
  let browser;
  let client;
  let sessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId } = await launchBrowser(
      appUrl,
      browserProfile,
    ));

    await waitForTestId(client, sessionId, "textarea-resume");
    await clickTestId(client, sessionId, "link-library");
    await waitForTestId(client, sessionId, "button-new-profile");
    const sourceRecords = await seedSourceRecords(client, sessionId);
    const savedJobs = await seedJobSwitchScenario(
      client,
      sessionId,
      sourceRecords.profileId,
    );
    await waitForWorkspaceDraft(client, sessionId, {
      resumeText: "Alex Candidate\nFrontend Engineer\nTypeScript and React",
      jobDescriptionText: "",
    });

    const assertWorkspaceJob = async ({
      jobDescription,
      industry,
      seniority,
      requiredKeywords,
      preferredKeywords,
      generatedResume,
      generatedCoverLetter,
    }) => {
      await waitForTextareas(client, sessionId, {
        resume: "Alex Candidate\nFrontend Engineer\nTypeScript and React",
        jobDescription,
      });
      await waitForTestId(client, sessionId, "parsed-job-description");
      await waitForTestId(client, sessionId, "textarea-generated-resume");
      await waitForTestId(client, sessionId, "textarea-generated-coverLetter");
      assert.deepEqual(
        await evaluate(
          client,
          sessionId,
          `(() => ({
            industry: document.querySelector('[data-testid="input-jd-industry"]')?.value ?? "",
            seniority: document.querySelector('[data-testid="input-jd-seniority"]')?.value ?? "",
            requiredKeywords: document.querySelector('[data-testid="textarea-jd-required-keywords"]')?.value ?? "",
            preferredKeywords: document.querySelector('[data-testid="textarea-jd-preferred-keywords"]')?.value ?? "",
            generatedResume: document.querySelector('[data-testid="textarea-generated-resume"]')?.value ?? "",
            generatedCoverLetter: document.querySelector('[data-testid="textarea-generated-coverLetter"]')?.value ?? "",
          }))()`,
        ),
        {
          industry,
          seniority,
          requiredKeywords,
          preferredKeywords,
          generatedResume,
          generatedCoverLetter,
        },
      );
    };

    await clickTestId(client, sessionId, "library-tab-jobs");
    await waitForTestId(
      client,
      sessionId,
      `button-use-job-${savedJobs.firstJobId}`,
    );
    await clickTestId(
      client,
      sessionId,
      `button-use-job-${savedJobs.firstJobId}`,
    );
    assert.equal(
      (await waitForWorkspaceDraft(client, sessionId, {
        resumeText: "Alex Candidate\nFrontend Engineer\nTypeScript and React",
        jobDescriptionText:
          "Senior frontend engineer for a reliable web platform",
      })).jdId,
      savedJobs.firstJobId,
    );
    await clickTestId(client, sessionId, "link-back-workspace");
    await waitForTestId(client, sessionId, "textarea-resume");
    await assertWorkspaceJob({
      jobDescription: "Senior frontend engineer for a reliable web platform",
      industry: "Technology",
      seniority: "Senior",
      requiredKeywords: "TypeScript, React",
      preferredKeywords: "GraphQL",
      generatedResume: "Tailored resume for the frontend platform role",
      generatedCoverLetter:
        "Tailored cover letter for the frontend platform role",
    });

    await setControlValue(
      client,
      sessionId,
      "input-jd-industry",
      "Climate Tech",
    );
    await setControlValue(client, sessionId, "input-jd-seniority", "Lead");
    await setControlValue(
      client,
      sessionId,
      "textarea-jd-required-keywords",
      "TypeScript, React, Kubernetes",
    );
    await setControlValue(
      client,
      sessionId,
      "textarea-jd-preferred-keywords",
      "GraphQL, AWS",
    );
    await clickTestId(client, sessionId, "button-save-jd-corrections");
    await waitForTestIdText(
      client,
      sessionId,
      "job-description-feedback",
      "corrections were saved",
    );
    await assertWorkspaceJob({
      jobDescription: "Senior frontend engineer for a reliable web platform",
      industry: "Climate Tech",
      seniority: "Lead",
      requiredKeywords: "TypeScript, React, Kubernetes",
      preferredKeywords: "GraphQL, AWS",
      generatedResume: "Tailored resume for the frontend platform role",
      generatedCoverLetter:
        "Tailored cover letter for the frontend platform role",
    });

    await clickTestId(client, sessionId, "link-library");
    await waitForTestId(client, sessionId, "button-new-profile");
    await clickTestId(client, sessionId, "library-tab-jobs");
    await clickTestId(
      client,
      sessionId,
      `button-use-job-${savedJobs.secondJobId}`,
    );
    assert.equal(
      (await waitForWorkspaceDraft(client, sessionId, {
        resumeText: "Alex Candidate\nFrontend Engineer\nTypeScript and React",
        jobDescriptionText: "Staff financial systems architect for a global bank",
      })).jdId,
      savedJobs.secondJobId,
    );
    await clickTestId(client, sessionId, "link-back-workspace");
    await waitForTestId(client, sessionId, "textarea-resume");
    await assertWorkspaceJob({
      jobDescription: "Staff financial systems architect for a global bank",
      industry: "Finance",
      seniority: "Staff",
      requiredKeywords: "Go, PostgreSQL",
      preferredKeywords: "Kafka",
      generatedResume: "Tailored resume for the financial systems role",
      generatedCoverLetter:
        "Tailored cover letter for the financial systems role",
    });

    await clickTestId(client, sessionId, "link-library");
    await waitForTestId(client, sessionId, "button-new-profile");
    await clickTestId(client, sessionId, "library-tab-jobs");
    await clickTestId(
      client,
      sessionId,
      `button-use-job-${savedJobs.firstJobId}`,
    );
    assert.equal(
      (await waitForWorkspaceDraft(client, sessionId, {
        resumeText: "Alex Candidate\nFrontend Engineer\nTypeScript and React",
        jobDescriptionText:
          "Senior frontend engineer for a reliable web platform",
      })).jdId,
      savedJobs.firstJobId,
    );
    await clickTestId(client, sessionId, "link-back-workspace");
    await waitForTestId(client, sessionId, "textarea-resume");
    await assertWorkspaceJob({
      jobDescription: "Senior frontend engineer for a reliable web platform",
      industry: "Climate Tech",
      seniority: "Lead",
      requiredKeywords: "TypeScript, React, Kubernetes",
      preferredKeywords: "GraphQL, AWS",
      generatedResume: "Tailored resume for the frontend platform role",
      generatedCoverLetter:
        "Tailored cover letter for the frontend platform role",
    });

    await reloadPage(client, sessionId);
    await assertWorkspaceJob({
      jobDescription: "Senior frontend engineer for a reliable web platform",
      industry: "Climate Tech",
      seniority: "Lead",
      requiredKeywords: "TypeScript, React, Kubernetes",
      preferredKeywords: "GraphQL, AWS",
      generatedResume: "Tailored resume for the frontend platform role",
      generatedCoverLetter:
        "Tailored cover letter for the frontend platform role",
    });

    await clickTestId(client, sessionId, "link-library");
    await waitForTestId(client, sessionId, "button-new-profile");
    await clickTestId(client, sessionId, "library-tab-jobs");
    await clickTestId(
      client,
      sessionId,
      `button-use-job-${savedJobs.secondJobId}`,
    );
    await waitForWorkspaceDraft(client, sessionId, {
      resumeText: "Alex Candidate\nFrontend Engineer\nTypeScript and React",
      jobDescriptionText: "Staff financial systems architect for a global bank",
    });
    await clickTestId(client, sessionId, "link-back-workspace");
    await waitForTestId(client, sessionId, "textarea-resume");
    await assertWorkspaceJob({
      jobDescription: "Staff financial systems architect for a global bank",
      industry: "Finance",
      seniority: "Staff",
      requiredKeywords: "Go, PostgreSQL",
      preferredKeywords: "Kafka",
      generatedResume: "Tailored resume for the financial systems role",
      generatedCoverLetter:
        "Tailored cover letter for the financial systems role",
    });
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("recovers saved-job selection after a storage failure without losing selection", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "saved-job-recovery-browser-"),
  );
  let browser;
  let client;
  let sessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId } = await launchBrowser(
      appUrl,
      browserProfile,
      storageRetryControllerDocumentScript,
    ));

    await waitForTestId(client, sessionId, "textarea-resume");
    await clickTestId(client, sessionId, "link-library");
    await waitForTestId(client, sessionId, "button-new-profile");
    const sourceRecords = await seedSourceRecords(client, sessionId);
    const savedJobs = await seedJobSwitchScenario(
      client,
      sessionId,
      sourceRecords.profileId,
    );
    await waitForWorkspaceDraft(client, sessionId, {
      resumeText: "Alex Candidate\nFrontend Engineer\nTypeScript and React",
      jobDescriptionText: "",
    });

    await clickTestId(client, sessionId, "library-tab-jobs");
    await waitForTestId(
      client,
      sessionId,
      `button-use-job-${savedJobs.firstJobId}`,
    );

    // Keep the write pending long enough to prove that the selected job stays
    // visible and the user cannot navigate away from an in-progress save.
    await setStorageRetryMode(client, sessionId, "delay");
    await clickTestId(
      client,
      sessionId,
      `button-use-job-${savedJobs.firstJobId}`,
    );
    await waitForTestIdText(
      client,
      sessionId,
      `job-selection-status-${savedJobs.firstJobId}`,
      "Saving",
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="button-use-job-${savedJobs.firstJobId}"]')?.disabled`,
      ),
      true,
      "the selected job action should stay disabled while its draft write is pending",
    );

    await clickTestId(client, sessionId, "link-back-workspace");
    assert.equal(
      await evaluate(client, sessionId, "window.location.pathname"),
      "/library",
      "navigation should remain blocked while the selection write is pending",
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="link-back-workspace"]')?.getAttribute("aria-disabled")`,
      ),
      "true",
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="job-selection-status-${savedJobs.firstJobId}"]')?.textContent`,
      ),
      "Saving this selection…",
      "the selected job should remain visible while navigation is blocked",
    );

    await releaseStorageRetry(client, sessionId);
    await waitForTestIdText(
      client,
      sessionId,
      `job-selection-status-${savedJobs.firstJobId}`,
      "Ready to use in the workspace.",
    );

    // The draft write can commit even when the follow-up library refresh
    // cannot read browser storage. The committed selection must stay ready
    // and the workspace handoff must remain available without another write.
    await setStorageRetryMode(client, sessionId, "fail-library-refresh");
    await clickTestId(
      client,
      sessionId,
      `button-use-job-${savedJobs.firstJobId}`,
    );
    await waitForTestIdText(
      client,
      sessionId,
      "library-error",
      "Browser storage is full.",
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="job-selection-status-${savedJobs.firstJobId}"]')?.textContent`,
      ),
      "Ready to use in the workspace.",
      "a failed post-selection library refresh must not downgrade the committed selection",
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="button-retry-job-${savedJobs.firstJobId}"]')`,
      ),
      null,
      "a committed selection must not offer a write retry after a refresh-only failure",
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="link-back-workspace"]')?.getAttribute("aria-disabled")`,
      ),
      "false",
      "the workspace handoff must remain available after a refresh-only failure",
    );
    await setStorageRetryMode(client, sessionId, "success");
    const committedSelection = await waitForWorkspaceDraft(client, sessionId, {
      resumeText: "Alex Candidate\nFrontend Engineer\nTypeScript and React",
      jobDescriptionText:
        "Senior frontend engineer for a reliable web platform",
    });
    const draftWritesAfterSelection = await evaluate(
      client,
      sessionId,
      "window.__storageRetryTest.draftWriteCount",
    );
    await clickTestId(client, sessionId, "link-back-workspace");
    await waitForTestId(client, sessionId, "textarea-resume");
    await waitForTextareas(client, sessionId, {
      resume: "Alex Candidate\nFrontend Engineer\nTypeScript and React",
      jobDescription:
        "Senior frontend engineer for a reliable web platform",
    });
    assert.equal(
      (
        await waitForWorkspaceDraft(client, sessionId, {
          resumeText: "Alex Candidate\nFrontend Engineer\nTypeScript and React",
          jobDescriptionText:
            "Senior frontend engineer for a reliable web platform",
        })
      ).jdId,
      committedSelection.jdId,
      "storage recovery must reuse the committed selection instead of requiring another write",
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        "window.__storageRetryTest.draftWriteCount",
      ),
      draftWritesAfterSelection,
      "storage recovery must not rewrite an already committed selection",
    );

    await clickTestId(client, sessionId, "link-library");
    await waitForTestId(client, sessionId, "button-new-profile");
    await clickTestId(client, sessionId, "library-tab-jobs");

    // A later write failure must keep the same selection and expose an
    // actionable retry instead of clearing the saved-job state.
    await setStorageRetryMode(client, sessionId, "fail");
    await clickTestId(
      client,
      sessionId,
      `button-use-job-${savedJobs.firstJobId}`,
    );
    await waitForTestIdText(
      client,
      sessionId,
      `job-selection-status-${savedJobs.firstJobId}`,
      "Browser storage is full.",
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="button-retry-job-${savedJobs.firstJobId}"]')?.textContent`,
      ),
      "Retry selection",
      "a failed selection should offer an actionable retry",
    );
    assert.match(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="button-use-job-${savedJobs.firstJobId}"]')?.textContent`,
      ),
      /Use/,
      "the selected job should remain available after the failed write",
    );

    // A transaction can also abort after IndexedDB has opened and the draft
    // put has been issued. The selection must remain available for the same
    // retry path as a failure before the transaction starts.
    await setStorageRetryMode(client, sessionId, "abort");
    await clickTestId(
      client,
      sessionId,
      `button-use-job-${savedJobs.firstJobId}`,
    );
    await waitForTestIdText(
      client,
      sessionId,
      `job-selection-status-${savedJobs.firstJobId}`,
      "Browser storage could not be updated.",
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `window.__storageRetryTest.abortTriggered`,
      ),
      true,
      "the browser fixture should abort the active-draft transaction after the put is issued",
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `window.__storageRetryTest.openedWriteTransactions > 0`,
      ),
      true,
      "the aborted write should open a real IndexedDB transaction first",
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="button-retry-job-${savedJobs.firstJobId}"]')?.textContent`,
      ),
      "Retry selection",
      "an aborted selection should offer an actionable retry",
    );
    assert.match(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="button-use-job-${savedJobs.firstJobId}"]')?.textContent`,
      ),
      /Use/,
      "the selected job should remain available after the aborted write",
    );

    await setStorageRetryMode(client, sessionId, "success");
    await clickTestId(
      client,
      sessionId,
      `button-retry-job-${savedJobs.firstJobId}`,
    );
    await waitForTestIdText(
      client,
      sessionId,
      `job-selection-status-${savedJobs.firstJobId}`,
      "Ready to use in the workspace.",
    );
    assert.equal(
      (
        await waitForWorkspaceDraft(client, sessionId, {
          resumeText: "Alex Candidate\nFrontend Engineer\nTypeScript and React",
          jobDescriptionText:
            "Senior frontend engineer for a reliable web platform",
        })
      ).jdId,
      savedJobs.firstJobId,
      "retry should restore the matching saved job in the active draft",
    );

    await clickTestId(client, sessionId, "link-back-workspace");
    await waitForTestId(client, sessionId, "textarea-resume");
    await waitForTextareas(client, sessionId, {
      resume: "Alex Candidate\nFrontend Engineer\nTypeScript and React",
      jobDescription:
        "Senior frontend engineer for a reliable web platform",
    });
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="input-jd-industry"]')?.value`,
      ),
      "Technology",
      "the workspace should restore the selected job after retry",
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("runs provider flows through the local fixture route without credentials", async () => {
  const apiPort = await getFreePort();
  const appPort = await getFreePort();
  const apiProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/api-server", "run", "dev"],
    {
      env: {
        ...process.env,
        PORT: String(apiPort),
        NODE_ENV: "development",
        DRAFTLINE_PROVIDER_FIXTURE: "1",
        DRAFTLINE_PROVIDER_FIXTURE_MARKDOWN: "1",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        API_SERVER_PORT: String(apiPort),
        NODE_ENV: "development",
        VITE_DRAFTLINE_PROVIDER_FIXTURE: "1",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "provider-fixture-browser-"),
  );
  let browser;
  let client;
  let sessionId;

  try {
    await waitForHttp(`http://127.0.0.1:${apiPort}/api/healthz`);
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId } = await launchBrowser(
      appUrl,
      browserProfile,
    ));
    await waitForTestId(client, sessionId, "provider-fixture-panel");

    const sourceRecords = await seedSourceRecords(client, sessionId);
    await reloadPage(client, sessionId);
    await waitForTestId(client, sessionId, "select-active-profile");
    await waitForTestId(client, sessionId, "provider-fixture-panel");
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="checkbox-provider-fixture"]')?.checked`,
      ),
      false,
    );

    await clickTestId(client, sessionId, "checkbox-provider-fixture");
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="checkbox-provider-fixture"]')?.checked`,
      ),
      true,
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="select-provider-fixture-mode"]')?.value`,
      ),
      "success",
    );

    const fixtureRequests = await captureProviderFixtureRequests(
      client,
      sessionId,
    );
    const jobDescription = `Senior frontend engineer building reliable TypeScript and React products. ${PRIVATE_BROWSER_INPUT}`;
    await setTextarea(
      client,
      sessionId,
      "textarea-job-description",
      jobDescription,
    );
    await clickTestId(client, sessionId, "button-parse-job-description");
    await waitForTestId(client, sessionId, "parsed-job-description");
    await waitForTestIdText(
      client,
      sessionId,
      "job-description-feedback",
      "parsed and saved",
    );

    await setTextarea(
      client,
      sessionId,
      "textarea-resume",
      `Alex Candidate\nFrontend Engineer\n${PRIVATE_BROWSER_INPUT}`,
    );
    await setSelectValue(client, sessionId, "select-active-profile", "");
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="select-active-profile"]')?.value`,
      ),
      "",
      "generation should allow an explicitly unassigned Persona",
    );
    const sourceTextareas = await readTextareas(client, sessionId);
    const fixtureFailureModes = [
      {
        mode: "retryable-error",
        message: "The provider request failed.",
      },
      {
        mode: "configuration-error",
        message: "Provider configuration is invalid.",
      },
      {
        mode: "refused",
        message: "The provider refused the request.",
      },
      {
        mode: "timeout",
        message: "The provider request timed out.",
      },
      {
        mode: "rate-limited",
        message: "The provider is rate limited.",
      },
      {
        mode: "malformed-response",
        message: "The provider returned an invalid response.",
      },
    ];
    const assertSafeFixtureFailure = async ({
      feedbackTestId,
      actionTestId,
      expectedMessage,
      expectedAction,
    }) => {
      await waitForTestIdText(
        client,
        sessionId,
        feedbackTestId,
        expectedMessage,
      );
      const state = await evaluate(
        client,
        sessionId,
        `(() => {
          const feedback = document.querySelector(
            '[data-testid="${feedbackTestId}"]',
          );
          const action = document.querySelector(
            '[data-testid="${actionTestId}"]',
          );
          return {
            feedback: feedback?.textContent ?? "",
            actionText: action?.textContent ?? "",
            actionDisabled:
              action instanceof HTMLButtonElement ? action.disabled : null,
            actionBusy: action?.getAttribute("aria-busy"),
            feedbackMarkup: feedback?.outerHTML ?? "",
          };
        })()`,
      );
      assert.equal(state.feedback.trim(), expectedMessage);
      assert.match(state.actionText, new RegExp(expectedAction));
      assert.equal(state.actionDisabled, false);
      assert.notEqual(state.actionBusy, "true");
      assert.doesNotMatch(
        `${state.feedback}\n${state.feedbackMarkup}`,
        new RegExp(
          [
            "test-provider-key",
            "raw-upstream-provider-payload",
            "apiKey",
            "credential",
            INVALID_PROVIDER_RESPONSE_DETAIL,
            PRIVATE_BROWSER_INPUT,
          ].join("|"),
          "i",
        ),
      );
    };

    await installMalformedProviderFixtureResponse(client, sessionId);
    await setSelectValue(
      client,
      sessionId,
      "select-provider-fixture-mode",
      "success",
    );
    await setMalformedProviderFixtureOperation(client, sessionId, "parse-jd");
    await clickTestId(client, sessionId, "button-parse-job-description");
    await assertSafeFixtureFailure({
      feedbackTestId: "job-description-feedback",
      actionTestId: "button-parse-job-description",
      expectedMessage: "The provider returned an invalid response.",
      expectedAction: "Parse again",
    });
    await setMalformedProviderFixtureOperation(client, sessionId, null);
    await clickTestId(client, sessionId, "button-parse-job-description");
    await waitForTestId(client, sessionId, "parsed-job-description");
    await waitForTestIdText(
      client,
      sessionId,
      "job-description-feedback",
      "parsed and saved",
    );
    for (const { mode, message } of fixtureFailureModes) {
      await setSelectValue(
        client,
        sessionId,
        "select-provider-fixture-mode",
        mode,
      );
      await clickTestId(client, sessionId, "button-parse-job-description");
      await assertSafeFixtureFailure({
        feedbackTestId: "job-description-feedback",
        actionTestId: "button-parse-job-description",
        expectedMessage: message,
        expectedAction: "Parse again",
      });
      assert.deepEqual(
        await readTextareas(client, sessionId),
        sourceTextareas,
        `parse ${mode} should keep the source inputs available`,
      );
    }

    for (const type of ["resume", "coverLetter"]) {
      await setSelectValue(
        client,
        sessionId,
        "select-provider-fixture-mode",
        "success",
      );
      await setMalformedProviderFixtureOperation(
        client,
        sessionId,
        "generate",
      );
      await clickTestId(client, sessionId, `button-generate-${type}`);
      await assertSafeFixtureFailure({
        feedbackTestId: `generation-feedback-${type}`,
        actionTestId: `button-generate-${type}`,
        expectedMessage: "The provider returned an invalid response.",
        expectedAction: "Retry",
      });
      await setMalformedProviderFixtureOperation(client, sessionId, null);

      for (const { mode, message } of fixtureFailureModes) {
        await setSelectValue(
          client,
          sessionId,
          "select-provider-fixture-mode",
          mode,
        );
        await clickTestId(client, sessionId, `button-generate-${type}`);
        await assertSafeFixtureFailure({
          feedbackTestId: `generation-feedback-${type}`,
          actionTestId: `button-generate-${type}`,
          expectedMessage: message,
          expectedAction: "Retry",
        });
        assert.deepEqual(
          await readTextareas(client, sessionId),
          sourceTextareas,
          `${type} ${mode} should keep the source inputs available`,
        );
      }

      await setSelectValue(
        client,
        sessionId,
        "select-provider-fixture-mode",
        "success",
      );
      await clickTestId(client, sessionId, `button-generate-${type}`);
      await waitForTestId(client, sessionId, `textarea-generated-${type}`);
      assert.equal(
        await readGeneratedValue(client, sessionId, type),
        type === "resume"
          ? "Fixture tailored resume for Alex Candidate"
          : "Fixture cover letter for Alex Candidate",
      );
      await waitForTestIdText(
        client,
        sessionId,
        `generation-feedback-${type}`,
        "saved in this browser",
      );
      const savedGeneration = await evaluate(
        client,
        sessionId,
        `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) =>
          (await createLocalStore().listGenerations()).find(
            ({ type: generationType }) => generationType === ${JSON.stringify(type)},
          )
        )`,
      );
      assert.match(
        savedGeneration?.content ?? "",
        /draftline-rich-document:v1/,
        `${type} Markdown generation should be persisted as a rich document`,
      );
      await clickTestId(client, sessionId, `button-open-editor-${type}`);
      await waitForTestId(client, sessionId, `rich-editor-${type}`);
      const generatedEditorHtml = await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="rich-editor-${type}"] .ProseMirror')?.innerHTML`,
      );
      assert.match(generatedEditorHtml, /<strong>Fixture (?:tailored resume|cover letter) for Alex Candidate<\/strong>/);
      assert.doesNotMatch(generatedEditorHtml, /\*\*/);
      assert.match(
        await evaluate(
          client,
          sessionId,
          `document.querySelector('[data-testid="rich-editor-last-saved-${type}"]')?.textContent`,
        ),
        /^Last saved \d{1,2}:\d{2}/,
        `${type} generation should show the successful generation time`,
      );
      await clickTestId(client, sessionId, `button-close-rich-editor-${type}`);
      await waitForMissingTestId(client, sessionId, `rich-editor-${type}`);
      const generateRequest = fixtureRequests
        .map((request) => {
          try {
            return JSON.parse(request.postData ?? "");
          } catch {
            return undefined;
          }
        })
        .find(
          (request) =>
            request?.type === type && request?.fixtureMode === "success",
        );
      assert.equal(
        generateRequest?.profile,
        null,
        `${type} generation should send an explicit empty Persona context`,
      );

      await setSelectValue(
        client,
        sessionId,
        "select-provider-fixture-mode",
        "success",
      );
      await setMalformedProviderFixtureOperation(
        client,
        sessionId,
        "ats-check",
      );
      await clickTestId(client, sessionId, `button-analyze-ats-${type}`);
      await assertSafeFixtureFailure({
        feedbackTestId: `ats-feedback-${type}`,
        actionTestId: `button-analyze-ats-${type}`,
        expectedMessage: "The provider returned an invalid response.",
        expectedAction: "Retry ATS analysis",
      });
      await setMalformedProviderFixtureOperation(client, sessionId, null);

      for (const { mode, message } of fixtureFailureModes) {
        await setSelectValue(
          client,
          sessionId,
          "select-provider-fixture-mode",
          mode,
        );
        await clickTestId(client, sessionId, `button-analyze-ats-${type}`);
        await assertSafeFixtureFailure({
          feedbackTestId: `ats-feedback-${type}`,
          actionTestId: `button-analyze-ats-${type}`,
          expectedMessage: message,
          expectedAction: "Retry ATS analysis",
        });
        assert.equal(
          await readGeneratedValue(client, sessionId, type),
          type === "resume"
            ? "Fixture tailored resume for Alex Candidate"
            : "Fixture cover letter for Alex Candidate",
          `${type} ${mode} should keep the generated draft available`,
        );
        assert.equal(
          await evaluate(
            client,
            sessionId,
            `!document.querySelector('[data-testid="ats-panel-${type}"] [data-testid="ats-report"]')`,
          ),
          true,
          `${type} ${mode} should not create an ATS report`,
        );
      }

      await setSelectValue(
        client,
        sessionId,
        "select-provider-fixture-mode",
        "success",
      );
      await clickTestId(client, sessionId, `button-analyze-ats-${type}`);
      await waitForTestId(client, sessionId, "ats-report");
      await waitForTestIdText(
        client,
        sessionId,
        `ats-feedback-${type}`,
        "analysis saved",
      );
      assert.equal(
        await evaluate(
          client,
          sessionId,
          `[...document.querySelectorAll('[data-testid="ats-panel-${type}"] [role="progressbar"]')][0]?.getAttribute("aria-valuenow")`,
        ),
        "87",
      );
    }

    await setSelectValue(
      client,
      sessionId,
      "select-provider-fixture-mode",
      "slow",
    );
    await clickTestId(client, sessionId, "button-parse-job-description");
    await waitForTestIdText(
      client,
      sessionId,
      "button-parse-job-description",
      "Parsing…",
    );
    await clickTestId(client, sessionId, "button-cancel-job-description");
    await waitForTestIdText(
      client,
      sessionId,
      "job-description-feedback",
      "Parsing canceled.",
    );

    const laterJobDescription =
      "Staff platform engineer improving resilient TypeScript services.";
    await setSelectValue(
      client,
      sessionId,
      "select-provider-fixture-mode",
      "success",
    );
    await setTextarea(
      client,
      sessionId,
      "textarea-job-description",
      laterJobDescription,
    );
    await clickTestId(client, sessionId, "button-parse-job-description");
    await waitForTestId(client, sessionId, "parsed-job-description");
    await waitForTestIdText(
      client,
      sessionId,
      "job-description-feedback",
      "parsed and saved",
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="input-jd-industry"]')?.value`,
      ),
      "Technology",
      "the later successful parse should remain visible",
    );

    // Let the canceled slow fixture response reach the server before checking
    // that it cannot replace either the later parse or its saved job text.
    await new Promise((resolve) => setTimeout(resolve, 10_500));
    assert.deepEqual(await readTextareas(client, sessionId), {
      resume: `Alex Candidate\nFrontend Engineer\n${PRIVATE_BROWSER_INPUT}`,
      jobDescription: laterJobDescription,
    });
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="job-description-feedback"]')?.textContent`,
      ),
      "Job description parsed and saved in this browser.",
    );
    const savedJobsAfterParseRace = await evaluate(
      client,
      sessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) =>
        createLocalStore().listJobDescriptions()
      )`,
    );
    assert.equal(savedJobsAfterParseRace.length, 1);
    assert.equal(savedJobsAfterParseRace[0].jdText, laterJobDescription);
    assert.equal(
      savedJobsAfterParseRace[0].parsedResult.industry,
      "Technology",
    );
    const beforeReloadSnapshot = await evaluate(
      client,
      sessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) => {
        const store = createLocalStore();
        return {
          snapshot: await store.getWorkspaceSnapshot(),
          generations: await store.listGenerations(),
        };
      })`,
    );
    assert.equal(
      beforeReloadSnapshot.snapshot.draft?.profileId,
      undefined,
      "the Persona-free draft must remain unassigned before reload",
    );
    assert.equal(
      beforeReloadSnapshot.generations.filter(
        (generation) => generation.profileId === undefined,
      ).length,
      2,
      "both Persona-free generated results must be persisted before reload",
    );

    // Generated cover letters and their ATS reports must survive a real page
    // reload, proving the fixture response was persisted through the normal
    // local-storage path rather than only rendered in transient React state.
    await reloadPage(client, sessionId, {
      resumeText: `Alex Candidate\nFrontend Engineer\n${PRIVATE_BROWSER_INPUT}`,
      jobDescriptionText: laterJobDescription,
    });
    await waitForTestId(client, sessionId, "textarea-generated-resume");
    await waitForTestId(client, sessionId, "textarea-generated-coverLetter");
    assert.equal(
      await readGeneratedValue(client, sessionId, "resume"),
      "Fixture tailored resume for Alex Candidate",
      "the Persona-free generated resume must survive a mounted workspace reload",
    );
    assert.equal(
      await readGeneratedValue(client, sessionId, "coverLetter"),
      "Fixture cover letter for Alex Candidate",
      "the Persona-free cover letter must survive a mounted workspace reload",
    );
    const restoredPersonaFreeWorkspace = await evaluate(
      client,
      sessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) => {
        const store = createLocalStore();
        const snapshot = await store.getWorkspaceSnapshot();
        const generations = snapshot.draft?.jdId
          ? await store.listGenerations({ jdId: snapshot.draft.jdId })
          : [];
        return {
          draftJobId: snapshot.draft?.jdId,
          draftProfileId: snapshot.draft?.profileId ?? null,
          generations: generations.map((generation) => ({
            type: generation.type,
            content: generation.content,
            profileId: generation.profileId ?? null,
          })).sort((left, right) => left.type.localeCompare(right.type)),
        };
      })`,
    );
    assert.equal(
      restoredPersonaFreeWorkspace.draftJobId,
      beforeReloadSnapshot.snapshot.draft?.jdId,
      "the reloaded workspace must stay associated with the saved job",
    );
    assert.equal(
      restoredPersonaFreeWorkspace.draftProfileId,
      null,
      "the reloaded workspace must remain Persona-free",
    );
    assert.deepEqual(
      restoredPersonaFreeWorkspace.generations,
      [
        {
          type: "coverLetter",
          content: [
            "<!-- draftline-rich-document:v1 -->",
            "<!-- draftline-rich-document:provenance=authored -->",
            "<p><strong>Fixture cover letter for Alex Candidate</strong></p>",
          ].join("\n"),
          profileId: null,
        },
        {
          type: "resume",
          content: [
            "<!-- draftline-rich-document:v1 -->",
            "<!-- draftline-rich-document:provenance=authored -->",
            "<p><strong>Fixture tailored resume for Alex Candidate</strong></p>",
          ].join("\n"),
          profileId: null,
        },
      ].sort((left, right) => left.type.localeCompare(right.type)),
      "the reloaded workspace must find both Persona-free results by job without inventing Persona links",
    );
    await waitForTestIdText(
      client,
      sessionId,
      "ats-panel-coverLetter",
      "Saved locally",
    );

    const requests = fixtureRequests.map((request) => {
      assert.equal(request.method, "POST");
      assert.ok(
        request.postData,
        "fixture requests should include a JSON body",
      );
      const body = JSON.parse(request.postData);
      assert.equal(body.apiKey, undefined);
      assert.equal(body.provider, undefined);
      assert.doesNotMatch(
        request.postData,
        /test-provider-key|raw-upstream-provider-payload/,
      );
      return {
        operation: request.url.split("/api/provider-fixture/")[1],
        body,
      };
    });
    const observedOperations = [
      ...new Set(requests.map((request) => request.operation)),
    ].sort();
    assert.deepEqual(
      observedOperations,
      [...PROVIDER_FIXTURE_OPERATIONS].sort(),
      "local browser fixture flow must exercise exactly every server-registered operation",
    );
    for (const operation of PROVIDER_FIXTURE_OPERATIONS) {
      assert.ok(
        requests.some(
          (request) =>
            request.operation === operation &&
            request.body.fixtureMode === "success",
        ),
        `local browser fixture flow must assert a successful ${operation} operation`,
      );
    }
    assert.ok(
      requests.some(
        (request) =>
          request.operation === "parse-jd" &&
          request.body.fixtureMode === "success",
      ),
      "the successful parse should use the fixture route",
    );
    assert.ok(
      requests.some(
        (request) =>
          request.operation === "generate" &&
          request.body.type === "resume" &&
          request.body.fixtureMode === "success",
      ),
      "generation should use the credential-free fixture route",
    );
    assert.ok(
      requests.some(
        (request) =>
          request.operation === "generate" &&
          request.body.type === "coverLetter" &&
          request.body.fixtureMode === "success" &&
          request.body.apiKey === undefined &&
          request.body.provider === undefined,
      ),
      "cover-letter generation should use the credential-free fixture route",
    );
    assert.ok(
      requests.some(
        (request) =>
          request.operation === "ats-check" &&
          request.body.fixtureMode === "success",
      ),
      "ATS analysis should use the fixture route",
    );
    assert.ok(
      requests.some(
        (request) =>
          request.operation === "ats-check" &&
          request.body.generatedContent ===
            "Fixture cover letter for Alex Candidate" &&
          request.body.fixtureMode === "success",
      ),
      "cover-letter ATS analysis should use the fixture route",
    );
    for (const fixtureMode of [
      "retryable-error",
      "configuration-error",
      "refused",
      "malformed-response",
    ]) {
      for (const operation of PROVIDER_FIXTURE_OPERATIONS) {
        assert.ok(
          requests.some(
            (request) =>
              request.operation === operation &&
              request.body.fixtureMode === fixtureMode,
          ),
          `${fixtureMode} should come from the ${operation} fixture route`,
        );
      }
    }
    assert.ok(
      requests.some(
        (request) =>
          request.operation === "parse-jd" &&
          request.body.fixtureMode === "slow",
      ),
      "cancellation should start the slow fixture request",
    );

    // Generation writes its IndexedDB record before the browser metadata
    // timestamp. A failed metadata write must remain actionable without
    // displaying the previous generation's saved time.
    await waitForTestId(client, sessionId, "provider-fixture-panel");
    if (
      !(await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="checkbox-provider-fixture"]')?.checked`,
      ))
    ) {
      await clickTestId(client, sessionId, "checkbox-provider-fixture");
    }
    await setSelectValue(
      client,
      sessionId,
      "select-provider-fixture-mode",
      "success",
    );
    await evaluate(client, sessionId, storageRetryControllerDocumentScript);
    const recoveryJobDescription =
      "Senior platform engineer for metadata recovery verification";
    await setTextarea(
      client,
      sessionId,
      "textarea-job-description",
      recoveryJobDescription,
    );
    await clickTestId(client, sessionId, "button-parse-job-description");
    await waitForTestId(client, sessionId, "parsed-job-description");
    await waitForTestId(client, sessionId, "button-generate-resume");
    const generationBeforeMetadataRecovery = await evaluate(
      client,
      sessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) =>
        (await createLocalStore().listGenerations()).find(({ type }) => type === "resume")?.id
      )`,
    );
    await setStorageRetryMode(
      client,
      sessionId,
      "fail-generation-metadata",
    );
    await clickTestId(client, sessionId, "button-generate-resume");
    await waitForTestIdText(
      client,
      sessionId,
      "generation-feedback-resume",
      "could not be saved in this browser",
    );
    await waitForTestId(client, sessionId, "storage-recovery-alert");
    const generationAfterMetadataFailure = await evaluate(
      client,
      sessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) =>
        (await createLocalStore().listGenerations()).find(
          ({ type, id }) => type === "resume" && id !== ${JSON.stringify(generationBeforeMetadataRecovery)},
        )
      )`,
    );
    assert.ok(
      generationAfterMetadataFailure?.id,
      "the generation record should remain available for retry",
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="rich-editor-last-saved-resume"]')`,
      ),
      null,
      "an unconfirmed generation must not present a stale saved time",
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `JSON.parse(localStorage.getItem("draftline-rich-draft-last-saved") || "{}")[${JSON.stringify(generationAfterMetadataFailure.id)}] ?? null`,
      ),
      null,
      "the failed generation must not retain a saved timestamp",
    );

    await setStorageRetryMode(client, sessionId, "success");
    await clickTestId(client, sessionId, "button-retry-draft-save");
    await waitForTestIdText(
      client,
      sessionId,
      "generation-feedback-resume",
      "saved in this browser",
    );
    await waitForMissingTestId(client, sessionId, "storage-recovery-alert");
    const generationAfterMetadataRecovery = await evaluate(
      client,
      sessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) =>
        (await createLocalStore().listGenerations()).find(({ type }) => type === "resume")?.id
      )`,
    );
    assert.notEqual(
      generationAfterMetadataRecovery,
      generationBeforeMetadataRecovery,
      "retrying generation metadata should keep the already-written record",
    );
    await clickTestId(client, sessionId, "button-open-editor-resume");
    await waitForTestId(client, sessionId, "rich-editor-resume");
    assert.match(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="rich-editor-last-saved-resume"]')?.textContent`,
      ),
      /^Last saved \d{1,2}:\d{2}/,
      "a successful generation retry should restore the current saved time",
    );
    await clickTestId(client, sessionId, "button-close-rich-editor-resume");
    await waitForMissingTestId(client, sessionId, "rich-editor-resume");
    await reloadPage(client, sessionId, {
      resumeText: `Alex Candidate\nFrontend Engineer\n${PRIVATE_BROWSER_INPUT}`,
      jobDescriptionText: recoveryJobDescription,
    });
    await waitForGeneratedValue(
      client,
      sessionId,
      "resume",
      "Fixture tailored resume for Alex Candidate",
    );
    await clickTestId(client, sessionId, "button-open-editor-resume");
    await waitForTestId(client, sessionId, "rich-editor-resume");
    assert.match(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="rich-editor-last-saved-resume"]')?.textContent`,
      ),
      /^Last saved \d{1,2}:\d{2}/,
      "the recovered generation time should survive a full reload",
    );
    await clickTestId(client, sessionId, "button-close-rich-editor-resume");
    await waitForMissingTestId(client, sessionId, "rich-editor-resume");

    const pageMarkup = await readPageMarkup(client, sessionId);
    assert.doesNotMatch(
      pageMarkup,
      /test-provider-key|raw-upstream-provider-payload/,
    );
    assert.equal(
      pageMarkup.includes(sourceRecords.profileId),
      true,
      "the real fixture flow should use the seeded local profile",
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await stopProcess(apiProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("keeps existing generated drafts when the provider returns an unclosed fence", async () => {
  const apiPort = await getFreePort();
  const appPort = await getFreePort();
  const apiProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/api-server", "run", "dev"],
    {
      env: {
        ...process.env,
        PORT: String(apiPort),
        NODE_ENV: "development",
        DRAFTLINE_PROVIDER_FIXTURE: "1",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        API_SERVER_PORT: String(apiPort),
        NODE_ENV: "development",
        VITE_DRAFTLINE_PROVIDER_FIXTURE: "1",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "malformed-generation-draft-browser-"),
  );
  let browser;
  let client;
  let sessionId;

  try {
    await waitForHttp(`http://127.0.0.1:${apiPort}/api/healthz`);
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId } = await launchBrowser(
      appUrl,
      browserProfile,
    ));

    const sourceRecords = await seedMalformedGenerationWorkspace(
      client,
      sessionId,
    );
    await reloadPage(client, sessionId, {
      resumeText: "Alex Candidate\nFrontend Engineer\nTypeScript and React",
      jobDescriptionText: "Senior frontend engineer for a reliable web platform",
    });
    await waitForTestId(client, sessionId, "provider-fixture-panel");
    await waitForTestId(client, sessionId, "textarea-generated-resume");
    await waitForTestId(client, sessionId, "textarea-generated-coverLetter");
    await waitForTestId(client, sessionId, "ats-panel-resume");
    await waitForTestId(client, sessionId, "ats-panel-coverLetter");
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelectorAll('[data-testid="ats-report"]').length`,
      ),
      2,
      "the saved resume and cover letter should each restore their ATS report",
    );
    await clickTestId(client, sessionId, "checkbox-provider-fixture");
    await installMalformedProviderFixtureResponse(client, sessionId);
    await setMalformedProviderFixtureOperation(client, sessionId, "generate");

    const initialGenerationOrder = await evaluate(
      client,
      sessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) =>
        (await createLocalStore().listGenerations()).map(({ id }) => id)
      )`,
    );

    const existingDrafts = {
      resume: "Existing saved resume draft",
      coverLetter: "Existing saved cover-letter draft",
    };
    for (const type of ["resume", "coverLetter"]) {
      await setMalformedProviderFixtureOperation(client, sessionId, "generate");
      await clickTestId(client, sessionId, `button-reset-generated-${type}`);
      await waitForTestId(client, sessionId, `button-generate-${type}`);
      await clickTestId(client, sessionId, `button-generate-${type}`);
      await waitForTestIdText(
        client,
        sessionId,
        `generation-feedback-${type}`,
        "The provider returned an invalid response.",
      );
      const state = await evaluate(
        client,
        sessionId,
        `(() => {
          const feedback = document.querySelector(
            '[data-testid="generation-feedback-${type}"]',
          );
          return {
            feedback: feedback?.textContent ?? "",
            generated: document.querySelector(
              '[data-testid="textarea-generated-${type}"]',
            )?.value ?? null,
            feedbackMarkup: feedback?.outerHTML ?? "",
          };
        })()`,
      );
      assert.equal(
        state.feedback,
        "The provider returned an invalid response.",
        `${type} should show safe malformed-response feedback`,
      );
      assert.equal(
        state.generated,
        null,
        `${type} should not render malformed provider text as a draft`,
      );
      assert.doesNotMatch(
        state.feedbackMarkup,
        /private-invalid-provider-fixture-response|```json/,
        `${type} feedback must not expose malformed provider text`,
      );
      assert.deepEqual(
        await evaluate(
          client,
          sessionId,
          `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) =>
            (await createLocalStore().listGenerations())
              .filter(({ type }) => type === ${JSON.stringify(type)})
              .map(({ id, content, atsReport }) => ({
                id,
                content,
                atsReport: atsReport ?? null,
              }))
          )`,
        ),
        [
          {
            id: sourceRecords.generationIds[type],
            content: existingDrafts[type],
            atsReport:
              type === "resume"
                ? {
                    matchScore: 61,
                    missingCritical: ["Existing resume critical"],
                    missingPreferred: ["Existing resume preferred"],
                    inferredIndustryGaps: ["Existing resume industry"],
                  }
                : {
                    matchScore: 83,
                    missingCritical: ["Existing cover-letter critical"],
                    missingPreferred: ["Existing cover-letter preferred"],
                    inferredIndustryGaps: ["Existing cover-letter industry"],
                  },
          },
        ],
        `${type} content and ATS report must remain unchanged after the malformed response`,
      );

      await setMalformedProviderFixtureOperation(client, sessionId, null);
      await clickTestId(client, sessionId, `button-generate-${type}`);
      await waitForGeneratedValue(
        client,
        sessionId,
        type,
        type === "resume"
          ? "Fixture tailored resume for Alex Candidate"
          : "Fixture cover letter for Alex Candidate",
      );
      await waitForTestIdText(
        client,
        sessionId,
        `generation-feedback-${type}`,
        "saved in this browser",
      );
    }

    await reloadPage(client, sessionId, {
      resumeText: "Alex Candidate\nFrontend Engineer\nTypeScript and React",
      jobDescriptionText: "Senior frontend engineer for a reliable web platform",
    });
    await waitForTestId(client, sessionId, "textarea-generated-resume");
    await waitForTestId(client, sessionId, "textarea-generated-coverLetter");
    assert.equal(
      await readGeneratedValue(client, sessionId, "resume"),
      "Fixture tailored resume for Alex Candidate",
      "the successful resume retry must replace the saved draft",
    );
    assert.equal(
      await readGeneratedValue(client, sessionId, "coverLetter"),
      "Fixture cover letter for Alex Candidate",
      "the successful cover-letter retry must replace the saved draft",
    );
    await waitForMissingTestId(client, sessionId, "ats-report");

    const generations = await evaluate(
      client,
      sessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) =>
        (await createLocalStore().listGenerations())
          .map(({ id, profileId, jdId, type, content, atsReport }) => ({
            id,
            profileId,
            jdId,
            type,
            content,
            atsReport: atsReport ?? null,
          }))
          .sort((left, right) => left.type.localeCompare(right.type))
      )`,
    );
    assert.deepEqual(
      generations,
      [
        {
          id: sourceRecords.generationIds.coverLetter,
          profileId: sourceRecords.profileId,
          jdId: sourceRecords.jobId,
          type: "coverLetter",
          content: "Fixture cover letter for Alex Candidate",
          atsReport: null,
        },
        {
          id: sourceRecords.generationIds.resume,
          profileId: sourceRecords.profileId,
          jdId: sourceRecords.jobId,
          type: "resume",
          content: "Fixture tailored resume for Alex Candidate",
          atsReport: null,
        },
      ],
      "a successful retry must replace each saved draft exactly once without preserving stale ATS reports, malformed text, or duplicate records",
    );
    assert.equal(
      generations.filter(({ type }) => type === "resume").length,
      1,
      "the successful resume retry must not create a duplicate saved record",
    );
    assert.equal(
      generations.filter(({ type }) => type === "coverLetter").length,
      1,
      "the successful cover-letter retry must not create a duplicate saved record",
    );
    assert.doesNotMatch(
      JSON.stringify(generations),
      /private-invalid-provider-fixture-response|```json/,
      "malformed provider text must never be persisted",
    );

    const readLibraryGenerations = () =>
      evaluate(
        client,
        sessionId,
        `Array.from(
          document.querySelectorAll('[data-testid^="button-use-generation-"]'),
        ).map((button) => ({
          id: button.getAttribute("data-testid")?.replace(
            "button-use-generation-",
            "",
          ),
          content: button.closest("article")?.textContent ?? "",
        }))`,
      );

    await clickTestId(client, sessionId, "link-library");
    await waitForTestId(client, sessionId, "library-tab-generations");
    await clickTestId(client, sessionId, "library-tab-generations");
    await waitForTestId(
      client,
      sessionId,
      `button-use-generation-${sourceRecords.generationIds.resume}`,
    );
    const libraryAfterRetry = await readLibraryGenerations();
    assert.deepEqual(
      libraryAfterRetry.map(({ id }) => id),
      initialGenerationOrder,
      "the saved library must preserve generation ordering after in-place retry replacement",
    );
    assert.deepEqual(
      libraryAfterRetry.map(({ id, content }) => ({
        id,
        hasCurrentContent:
          id === sourceRecords.generationIds.resume
            ? content.includes("Fixture tailored resume for Alex Candidate")
            : content.includes("Fixture cover letter for Alex Candidate"),
      })),
      libraryAfterRetry.map(({ id }) => ({
        id,
        hasCurrentContent: true,
      })),
      "the saved library must show the replacement content for each original record",
    );

    await clickTestId(client, sessionId, "link-back-workspace");
    await waitForTestId(client, sessionId, "select-active-profile");
    await clickTestId(client, sessionId, "link-library");
    await waitForTestId(client, sessionId, "library-tab-generations");
    await clickTestId(client, sessionId, "library-tab-generations");
    await waitForTestId(
      client,
      sessionId,
      `button-use-generation-${sourceRecords.generationIds.coverLetter}`,
    );
    assert.deepEqual(
      await readLibraryGenerations(),
      libraryAfterRetry,
      "switching away from the saved library and returning must not resurrect stale content or add history",
    );

    await reloadBrowserPage(client, sessionId);
    await waitForTestId(client, sessionId, "library-tab-generations");
    await waitForTestId(
      client,
      sessionId,
      `button-use-generation-${sourceRecords.generationIds.resume}`,
    );
    assert.deepEqual(
      await readLibraryGenerations(),
      libraryAfterRetry,
      "reloading the saved library must preserve replacement identity, content, and ordering",
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await stopProcess(apiProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("keeps unsafe real generation provider messages out of browser feedback", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "unsafe-generation-feedback-browser-"),
  );
  let browser;
  let client;
  let sessionId;

  try {
    await waitForHttp(`http://127.0.0.1:${appPort}/`);
    ({ browser, client, sessionId } = await launchBrowser(
      `http://127.0.0.1:${appPort}/`,
      browserProfile,
    ));
    await seedSourceRecords(client, sessionId);
    await reloadPage(client, sessionId);
    await waitForTestId(client, sessionId, "select-active-profile");
    await installProviderMock(client, sessionId);

    await clickTestId(client, sessionId, "link-settings");
    await waitForTestId(client, sessionId, "input-api-key");
    await setControlValue(client, sessionId, "input-api-key", TEST_API_KEY);
    await clickTestId(client, sessionId, "button-save-settings");
    await waitForPageText(client, sessionId, "Provider settings saved");
    await clickTestId(client, sessionId, "link-back-workspace");
    await waitForTestId(client, sessionId, "button-parse-job-description");

    const privateJobDescription = `Senior platform engineer ${PRIVATE_BROWSER_INPUT}`;
    const privateResume = `Alex Candidate\nFrontend Engineer\n${PRIVATE_BROWSER_INPUT}`;
    await setTextarea(
      client,
      sessionId,
      "textarea-job-description",
      privateJobDescription,
    );
    await setTextarea(client, sessionId, "textarea-resume", privateResume);
    await clickTestId(client, sessionId, "button-parse-job-description");
    await waitForTestId(client, sessionId, "parsed-job-description");

    for (const [mode, expectedMessage] of [
      [
        "failure",
        "This draft could not be generated. Your source inputs are still here to retry.",
      ],
      ["ambiguous", "The provider returned an invalid response."],
    ]) {
      await setProviderMockModes(client, sessionId, {
        generateMode: mode,
      });
      for (const type of ["resume", "coverLetter"]) {
        await clickTestId(client, sessionId, `button-generate-${type}`);
        await waitForTestIdText(
          client,
          sessionId,
          `generation-feedback-${type}`,
          expectedMessage,
        );
        const state = await evaluate(
          client,
          sessionId,
          `(() => {
            const feedback = document.querySelector(
              '[data-testid="generation-feedback-${type}"]',
            );
            const action = document.querySelector(
              '[data-testid="button-generate-${type}"]',
            );
            return {
              feedback: feedback?.textContent ?? "",
              feedbackMarkup: feedback?.outerHTML ?? "",
              actionText: action?.textContent ?? "",
              actionDisabled:
                action instanceof HTMLButtonElement ? action.disabled : null,
              resumeText: document.querySelector(
                '[data-testid="textarea-resume"]',
              )?.value ?? "",
              jobDescriptionText: document.querySelector(
                '[data-testid="textarea-job-description"]',
              )?.value ?? "",
            };
          })()`,
        );
        assert.equal(state.feedback, expectedMessage);
        assert.match(state.actionText, new RegExp(`Retry ${type === "resume" ? "resume" : "cover letter"}`));
        assert.equal(state.actionDisabled, false);
        assert.equal(state.resumeText, privateResume);
        assert.equal(state.jobDescriptionText, privateJobDescription);
        assert.doesNotMatch(
          `${state.feedback}\n${state.feedbackMarkup}`,
          new RegExp(
            [
              "Mock generation provider unavailable",
              "private ambiguous provider payload",
              "private ambiguous provider prompt",
              "private ambiguous provider credential",
              "private ambiguous resume source",
              RAW_UPSTREAM_PAYLOAD,
              PRIVATE_BROWSER_INPUT,
              TEST_API_KEY,
              "credential",
              "prompt",
            ].join("|"),
            "i",
          ),
          `${type} generation feedback must not expose provider details or credentials`,
        );
      }
    }

    await setProviderMockModes(client, sessionId, {
      generateMode: "success",
    });
    for (const type of ["resume", "coverLetter"]) {
      await clickTestId(client, sessionId, `button-generate-${type}`);
      await waitForTestId(client, sessionId, `textarea-generated-${type}`);
      await waitForTestIdText(
        client,
        sessionId,
        `generation-feedback-${type}`,
        "saved in this browser",
      );
    }
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("supports Persona-free results from the saved library", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "persona-free-library-browser-"),
  );
  let browser;
  let client;
  let sessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId } = await launchBrowser(
      appUrl,
      browserProfile,
    ));

    // Seed while the workspace is not mounted. This keeps its autosave from
    // replacing the intentionally unassigned fixture records.
    await waitForTestId(client, sessionId, "textarea-resume");
    await clickTestId(client, sessionId, "link-library");
    await waitForTestId(client, sessionId, "button-new-profile");
    const records = await seedPersonaFreeGenerationLibrary(client, sessionId);
    await clickTestId(client, sessionId, "link-library");
    await clickTestId(client, sessionId, "library-tab-generations");
    await waitForTestId(
      client,
      sessionId,
      `button-use-generation-${records.resumeGenerationId}`,
    );
    await waitForTestId(
      client,
      sessionId,
      `button-use-generation-${records.coverLetterGenerationId}`,
    );

    const generationPanelText = await evaluate(
      client,
      sessionId,
      `document.querySelector('[data-testid="library-tab-generations"]')
        ?.closest("main")?.textContent ?? ""`,
    );
    assert.match(
      generationPanelText,
      /Tailored resume · No Persona/,
      "the saved resume must be clearly labeled as Persona-free",
    );
    assert.match(
      generationPanelText,
      /Cover letter · No Persona/,
      "the saved cover letter must be clearly labeled as Persona-free",
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) =>
          (await createLocalStore().listProfiles()).length
        )`,
      ),
      0,
      "using Persona-free results must not create a Persona",
    );

    await installDownloadMock(client, sessionId);
    const resultTypes = [
      {
        id: records.resumeGenerationId,
        type: "resume",
        initial: "Persona-free tailored resume",
        edited: "Edited Persona-free resume",
      },
      {
        id: records.coverLetterGenerationId,
        type: "coverLetter",
        initial: "Persona-free cover letter",
        edited: "Edited Persona-free cover letter",
      },
    ];
    const exportFormats = ["markdown", "pdf", "docx"];
    const expectedExportNames = {
      resume: {
        markdown: "tailored-resume.md",
        pdf: "tailored-resume.pdf",
        docx: "tailored-resume.docx",
      },
      coverLetter: {
        markdown: "cover-letter.md",
        pdf: "cover-letter.pdf",
        docx: "cover-letter.docx",
      },
    };
    const assertPersonaFreeExport = async (result, format) => {
      await clearDownloadedFiles(client, sessionId);
      await clickTestId(
        client,
        sessionId,
        `button-export-${result.type}-${format}`,
      );
      await waitForTestIdText(
        client,
        sessionId,
        `export-feedback-${result.type}`,
        `${format.toUpperCase()} downloaded`,
      );
      const files = await readDownloadedFiles(client, sessionId);
      assert.equal(files.length, 1);
      const downloaded = files[0];
      const body = Buffer.from(downloaded.bytes).toString("utf8");
      assert.equal(
        downloaded.filename,
        expectedExportNames[result.type][format],
      );
      assert.match(
        body,
        new RegExp(result.edited),
        `${result.type} ${format} export should contain the edited Persona-free result`,
      );
      if (format === "markdown") {
        assert.equal(downloaded.mimeType, "text/markdown;charset=utf-8");
        assert.equal(body.endsWith("\n"), true);
      } else if (format === "pdf") {
        assert.equal(downloaded.mimeType, "application/pdf");
        assert.equal(body.startsWith("%PDF-1.4"), true);
        assert.match(body, /\/Type \/Catalog/);
        assert.match(body, /%%EOF/);
      } else {
        assert.equal(
          downloaded.mimeType,
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        );
        assert.equal(downloaded.bytes[0], 0x50);
        assert.equal(downloaded.bytes[1], 0x4b);
        assert.match(body, /word\/document\.xml/);
      }
    };

    for (const result of resultTypes) {
      await clickTestId(
        client,
        sessionId,
        `button-use-generation-${result.id}`,
      );
      await waitForTestIdText(
        client,
        sessionId,
        "generation-selection-status",
        "restored in the workspace",
      );
      await clickTestId(client, sessionId, "link-back-workspace");
      await waitForTestId(
        client,
        sessionId,
        `textarea-generated-${result.type}`,
      );
      assert.equal(
        await readGeneratedValue(client, sessionId, result.type),
        result.initial,
        `${result.type} should be usable from the Persona-free library`,
      );

      await setControlValue(
        client,
        sessionId,
        `textarea-generated-${result.type}`,
        result.edited,
      );
      await clickTestId(
        client,
        sessionId,
        `button-save-generated-${result.type}`,
      );
      await waitForTestIdText(
        client,
        sessionId,
        `generation-feedback-${result.type}`,
        "edits were saved",
      );

      const editedRecord = await evaluate(
        client,
        sessionId,
        `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) =>
          (await createLocalStore().listGenerations()).find(
            ({ id }) => id === ${JSON.stringify(result.id)}
          )
        )`,
      );
      assert.equal(editedRecord?.content, result.edited);
      assert.equal(
        editedRecord?.profileId,
        undefined,
        `${result.type} edits must remain Persona-free`,
      );

      // The save-picker path is the primary browser download path. Check
      // every format so edits made to a Persona-free result are not lost when
      // the file representation changes.
      await setDownloadMockTransport(client, sessionId, "picker");
      for (const format of exportFormats) {
        await assertPersonaFreeExport(result, format);
      }

      // Chromium's fallback path uses an anchor and object URL when the save
      // picker is unavailable. Repeat the PDF and DOCX checks there as well.
      await setDownloadMockTransport(client, sessionId, "fallback");
      for (const format of exportFormats) {
        await assertPersonaFreeExport(result, format);
      }

      // A failed fallback download must not discard the edited draft. Retry
      // every document format after the forced failure and verify the retry
      // still uses the saved edit and preserves each generated file type.
      for (const format of ["markdown", "pdf", "docx"]) {
        await clearDownloadedFiles(client, sessionId);
        await setDownloadMockMode(client, sessionId, "failure");
        await clickTestId(
          client,
          sessionId,
          `button-export-${result.type}-${format}`,
        );
        await waitForTestIdText(
          client,
          sessionId,
          `export-feedback-${result.type}`,
          `The ${format.toUpperCase()} export failed. Your draft remains unchanged; try again.`,
        );
        const failedExportState = await evaluate(
          client,
          sessionId,
          `(() => {
            const feedback = document.querySelector(
              '[data-testid="export-feedback-${result.type}"]',
            );
            const editor = document.querySelector(
              '[data-testid="textarea-generated-${result.type}"]',
            );
            const button = document.querySelector(
              '[data-testid="button-export-${result.type}-${format}"]',
            );
            return {
              feedback: feedback?.textContent ?? "",
              feedbackMarkup: feedback?.outerHTML ?? "",
              editedContent: editor?.value ?? "",
              buttonDisabled:
                button instanceof HTMLButtonElement ? button.disabled : null,
            };
          })()`,
        );
        assert.equal(
          failedExportState.feedback,
          `The ${format.toUpperCase()} export failed. Your draft remains unchanged; try again.`,
        );
        assert.equal(failedExportState.editedContent, result.edited);
        assert.equal(failedExportState.buttonDisabled, false);
        assert.doesNotMatch(
          `${failedExportState.feedback}\n${failedExportState.feedbackMarkup}`,
          new RegExp(
            [
              PRIVATE_FALLBACK_DOWNLOAD_ERROR,
              "provider",
              "credential",
              "document",
            ].join("|"),
            "i",
          ),
          `${result.type} ${format} fallback failure must expose only safe retry feedback`,
        );

        await setDownloadMockMode(client, sessionId, "success");
        await assertPersonaFreeExport(result, format);
      }

      await clickTestId(client, sessionId, "link-library");
      await clickTestId(client, sessionId, "library-tab-generations");
      await waitForTestId(
        client,
        sessionId,
        `button-delete-generation-${result.id}`,
      );
    }

    // Delete and undo each result independently. The saved edit must be the
    // same record that comes back from undo, not a newly generated duplicate.
    for (const result of resultTypes) {
      await clickTestId(
        client,
        sessionId,
        `button-delete-generation-${result.id}`,
      );
      await waitForTestIdText(
        client,
        sessionId,
        "library-dialog",
        "This removes only this generated result",
      );
      await clickTestId(client, sessionId, "button-confirm-delete");
      await waitForMissingTestId(client, sessionId, "library-dialog");
      await waitForMissingTestId(
        client,
        sessionId,
        `button-delete-generation-${result.id}`,
      );
      await waitForTestId(client, sessionId, "button-undo-generation-delete");
      await clickTestId(client, sessionId, "button-undo-generation-delete");
      await waitForTestId(
        client,
        sessionId,
        `button-delete-generation-${result.id}`,
      );
      await waitForMissingTestId(client, sessionId, "button-undo-generation-delete");
    }

    const restoredRecords = await evaluate(
      client,
      sessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) =>
        (await createLocalStore().listGenerations())
          .filter(({ id }) => [
            ${JSON.stringify(records.resumeGenerationId)},
            ${JSON.stringify(records.coverLetterGenerationId)}
          ].includes(id))
          .map(({ id, profileId, content }) => ({ id, profileId, content }))
          .sort((left, right) => left.id.localeCompare(right.id))
      )`,
    );
    assert.deepEqual(
      restoredRecords,
      resultTypes
        .map((result) => ({
          id: result.id,
          content: result.edited,
        }))
        .sort((left, right) => left.id.localeCompare(right.id)),
      "undo must restore each edited Persona-free result without a Persona",
    );
    assert.equal(
      restoredRecords.some((record) => "profileId" in record),
      false,
      "undo must not assign a Persona to either restored result",
    );

    await reloadBrowserPage(client, sessionId);
    await waitForSelectedLibraryTab(client, sessionId, "generations");
    for (const result of resultTypes) {
      await waitForTestId(
        client,
        sessionId,
        `button-use-generation-${result.id}`,
      );
    }
    const refreshedLibraryText = await evaluate(
      client,
      sessionId,
      `document.querySelector('[data-testid="library-tab-generations"]')
        ?.closest("main")?.textContent ?? ""`,
    );
    assert.match(refreshedLibraryText, /Tailored resume · No Persona/);
    assert.match(refreshedLibraryText, /Cover letter · No Persona/);
    const refreshedRecords = await evaluate(
      client,
      sessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) =>
        (await createLocalStore().listGenerations())
          .filter(({ id }) => [
            ${JSON.stringify(records.resumeGenerationId)},
            ${JSON.stringify(records.coverLetterGenerationId)}
          ].includes(id))
          .map(({ id, content }) => ({ id, content }))
          .sort((left, right) => left.id.localeCompare(right.id))
      )`,
    );
    assert.deepEqual(
      refreshedRecords,
      resultTypes
        .map((result) => ({ id: result.id, content: result.edited }))
        .sort((left, right) => left.id.localeCompare(right.id)),
      "refresh must preserve each edited Persona-free result",
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) =>
          (await createLocalStore().listProfiles()).length
        )`,
      ),
      0,
      "refresh must not create a Persona for restored results",
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("keeps mounted provider failures private through the browser proxy", async () => {
  for (const [runIndex, basePath] of SUPPORTED_BASE_PATHS.entries()) {
    const normalizedBasePath = basePath.endsWith("/")
      ? basePath
      : `${basePath}/`;
    const apiPort = await getFreePort();
    const appPort = await getFreePort();
    const apiProcess = spawn(
      "pnpm",
      ["--filter", "@workspace/api-server", "run", "dev"],
      {
        env: {
          ...process.env,
          PORT: String(apiPort),
          NODE_ENV: "development",
          DRAFTLINE_PROVIDER_FIXTURE: "1",
        },
        detached: true,
        stdio: "ignore",
      },
    );
    const appProcess = spawn(
      "pnpm",
      ["--filter", "@workspace/resume-tailoring", "run", "dev"],
      {
        env: {
          ...process.env,
          BASE_PATH: basePath,
          PORT: String(appPort),
          API_SERVER_PORT: String(apiPort),
          NODE_ENV: "development",
          VITE_DRAFTLINE_PROVIDER_FIXTURE: "1",
        },
        detached: true,
        stdio: "ignore",
      },
    );
    const browserProfile = await mkdtemp(
      join(tmpdir(), `mounted-provider-failure-browser-${runIndex}-`),
    );
    let browser;
    let client;
    let sessionId;

    try {
      await waitForHttp(`http://127.0.0.1:${apiPort}/api/healthz`);
      const appUrl = `http://127.0.0.1:${appPort}${normalizedBasePath}`;
      const settingsUrl = `${appUrl}settings`;
      await waitForHttp(appUrl);
      ({ browser, client, sessionId } = await launchBrowser(
        settingsUrl,
        browserProfile,
      ));
      await waitForTestIdText(
        client,
        sessionId,
        "status-backend",
        "Backend Ready",
      );
      await waitForPageText(
        client,
        sessionId,
        "Keep your connections in your hands.",
      );
      assert.equal(
        await evaluate(client, sessionId, "window.location.pathname"),
        `${normalizedBasePath}settings`,
        `BASE_PATH "${basePath}" must serve the mounted settings route`,
      );

      await seedSourceRecords(client, sessionId, normalizedBasePath);
      await reloadBrowserPage(client, sessionId);
      await waitForTestIdText(
        client,
        sessionId,
        "status-backend",
        "Backend Ready",
      );
      await waitForPageText(
        client,
        sessionId,
        "Keep your connections in your hands.",
      );
      assert.equal(
        await evaluate(client, sessionId, "window.location.pathname"),
        `${normalizedBasePath}settings`,
        `BASE_PATH "${basePath}" must preserve the seeded mounted settings route`,
      );

      await reloadBrowserPage(client, sessionId);
      await waitForTestIdText(
        client,
        sessionId,
        "status-backend",
        "Backend Ready",
      );
      await waitForPageText(
        client,
        sessionId,
        "Keep your connections in your hands.",
      );
      assert.equal(
        await evaluate(client, sessionId, "window.location.pathname"),
        `${normalizedBasePath}settings`,
        `BASE_PATH "${basePath}" must preserve a mounted settings deep link after refresh`,
      );

      await clickTestId(client, sessionId, "link-back-workspace");
      await waitForTestId(client, sessionId, "provider-fixture-panel");
      await waitForTestId(client, sessionId, "textarea-job-description");
      assert.equal(
        await evaluate(client, sessionId, "window.location.pathname"),
        normalizedBasePath,
        `BASE_PATH "${basePath}" must return to the mounted workspace`,
      );

      await clickTestId(client, sessionId, "checkbox-provider-fixture");
      const fixtureRequests = await captureProviderFixtureRequests(
        client,
        sessionId,
      );
      const privateJobDescription = `Senior platform engineer ${PRIVATE_UNICODE_JOB_DESCRIPTION}`;
      const privateResume = `Alex Candidate\nFrontend Engineer\n${PRIVATE_UNICODE_RESUME}`;
      const privateGeneratedContent = `Tailored resume ${PRIVATE_UNICODE_GENERATED_CONTENT}`;
      const mountedFailureModes = [
        {
          mode: "malformed-response",
          message: "The provider returned an invalid response.",
          privateMarkers: [INVALID_PROVIDER_RESPONSE_DETAIL],
        },
        {
          mode: "timeout",
          message: "The provider request timed out.",
          privateMarkers: ["request_timeout"],
        },
        {
          mode: "rate-limited",
          message: "The provider is rate limited.",
          privateMarkers: ["rate_limit_exceeded"],
        },
      ];
      const assertSafeMountedFailure = async (failure, context) => {
        await setSelectValue(
          client,
          sessionId,
          "select-provider-fixture-mode",
          failure.mode,
        );
        await setTextarea(
          client,
          sessionId,
          "textarea-job-description",
          privateJobDescription,
        );
        await clickTestId(client, sessionId, "button-parse-job-description");
        await waitForTestIdText(
          client,
          sessionId,
          "job-description-feedback",
          failure.message,
        );

        const state = await evaluate(
          client,
          sessionId,
          `(() => {
            const feedback = document.querySelector(
              '[data-testid="job-description-feedback"]',
            );
            return {
              feedback: feedback?.textContent ?? "",
              feedbackMarkup: feedback?.outerHTML ?? "",
              sourceText: document.querySelector(
                '[data-testid="textarea-job-description"]',
              )?.value ?? "",
              pathname: window.location.pathname,
            };
          })()`,
        );
        assert.equal(
          state.feedback,
          failure.message,
          `${basePath} ${context}: the fixed safe provider message must be rendered`,
        );
        assert.equal(state.sourceText, privateJobDescription);
        assert.equal(
          state.pathname,
          normalizedBasePath,
          `${basePath} ${context}: the browser must remain on the mounted workspace`,
        );
        assert.doesNotMatch(
          `${state.feedback}\n${state.feedbackMarkup}`,
          new RegExp(
            [
              ...failure.privateMarkers,
              ...PRIVATE_UNICODE_MARKERS,
              PRIVATE_BROWSER_INPUT,
              RAW_UPSTREAM_PAYLOAD,
              TEST_API_KEY,
              "credential",
              "prompt",
            ].join("|"),
            "i",
          ),
          `${basePath} ${context}: provider payload details and submitted text must stay out of feedback`,
        );
      };

      await setSelectValue(
        client,
        sessionId,
        "select-provider-fixture-mode",
        "success",
      );
      await setTextarea(
        client,
        sessionId,
        "textarea-job-description",
        privateJobDescription,
      );
      await setTextarea(client, sessionId, "textarea-resume", privateResume);
      await clickTestId(client, sessionId, "button-parse-job-description");
      await waitForTestId(client, sessionId, "parsed-job-description");
      await waitForTestIdText(
        client,
        sessionId,
        "job-description-feedback",
        "parsed and saved",
      );

      for (const failure of mountedFailureModes) {
        await assertSafeMountedFailure(
          failure,
          `${failure.mode} initial mounted request`,
        );

        await clickTestId(client, sessionId, "link-settings");
        await waitForPageText(
          client,
          sessionId,
          "Keep your connections in your hands.",
        );
        await clickTestId(client, sessionId, "link-back-workspace");
        await waitForTestId(client, sessionId, "provider-fixture-panel");
        await assertSafeMountedFailure(
          failure,
          `${failure.mode} after mounted SPA navigation`,
        );

        await reloadBrowserPage(client, sessionId);
        await waitForTestId(client, sessionId, "textarea-job-description");
        await waitForTestId(client, sessionId, "provider-fixture-panel");
        await clickTestId(client, sessionId, "checkbox-provider-fixture");
        await assertSafeMountedFailure(
          failure,
          `${failure.mode} after mounted refresh`,
        );
      }

      await waitForTestId(client, sessionId, "parsed-job-description");
      await waitForTestId(client, sessionId, "button-generate-resume");
      await setSelectValue(
        client,
        sessionId,
        "select-provider-fixture-mode",
        "success",
      );
      await setTextarea(client, sessionId, "textarea-resume", privateResume);
      await clickTestId(client, sessionId, "button-generate-resume");
      await waitForTestId(client, sessionId, "textarea-generated-resume");
      await setControlValue(
        client,
        sessionId,
        "textarea-generated-resume",
        privateGeneratedContent,
      );
      await clickTestId(client, sessionId, "button-save-generated-resume");
      await waitForTestIdText(
        client,
        sessionId,
        "generation-feedback-resume",
        "edits were saved",
      );

      for (const failure of mountedFailureModes) {
        await setSelectValue(
          client,
          sessionId,
          "select-provider-fixture-mode",
          failure.mode,
        );
        await clickTestId(client, sessionId, "button-generate-coverLetter");
        await waitForTestIdText(
          client,
          sessionId,
          "generation-feedback-coverLetter",
          failure.message,
        );
        const generationState = await evaluate(
          client,
          sessionId,
          `(() => {
            const feedback = document.querySelector(
              '[data-testid="generation-feedback-coverLetter"]',
            );
            const action = document.querySelector(
              '[data-testid="button-generate-coverLetter"]',
            );
            return {
              feedback: feedback?.textContent ?? "",
              feedbackMarkup: feedback?.outerHTML ?? "",
              actionText: action?.textContent ?? "",
              actionDisabled:
                action instanceof HTMLButtonElement ? action.disabled : null,
              resumeText: document.querySelector(
                '[data-testid="textarea-resume"]',
              )?.value ?? "",
              jobDescriptionText: document.querySelector(
                '[data-testid="textarea-job-description"]',
              )?.value ?? "",
              generatedContent: document.querySelector(
                '[data-testid="textarea-generated-coverLetter"]',
              )?.value ?? "",
            };
          })()`,
        );
        assert.equal(
          generationState.feedback,
          failure.message,
          `${basePath} ${failure.mode}: generation must use the fixed safe provider message`,
        );
        assert.match(generationState.actionText, /Retry cover letter/);
        assert.equal(generationState.actionDisabled, false);
        assert.equal(generationState.resumeText, privateResume);
        assert.equal(generationState.jobDescriptionText, privateJobDescription);
        assert.equal(generationState.generatedContent, "");
        assert.doesNotMatch(
          `${generationState.feedback}\n${generationState.feedbackMarkup}`,
          new RegExp(
            [
              ...failure.privateMarkers,
              INVALID_PROVIDER_RESPONSE_DETAIL,
              ...PRIVATE_UNICODE_MARKERS,
              PRIVATE_BROWSER_INPUT,
              PRIVATE_GENERATED_CONTENT,
              RAW_UPSTREAM_PAYLOAD,
              TEST_API_KEY,
              "credential",
              "prompt",
            ].join("|"),
            "i",
          ),
          `${basePath} ${failure.mode}: generation provider details and submitted text must stay out of feedback`,
        );
      }

      await setControlValue(
        client,
        sessionId,
        "textarea-generated-resume",
        privateGeneratedContent,
      );
      await clickTestId(client, sessionId, "button-save-generated-resume");
      await waitForTestIdText(
        client,
        sessionId,
        "generation-feedback-resume",
        "edits were saved",
      );

      for (const failure of mountedFailureModes) {
        await setSelectValue(
          client,
          sessionId,
          "select-provider-fixture-mode",
          failure.mode,
        );
        await clickTestId(client, sessionId, "button-analyze-ats-resume");
        await waitForTestIdText(
          client,
          sessionId,
          "ats-feedback-resume",
          failure.message,
        );
        const atsState = await evaluate(
          client,
          sessionId,
          `(() => {
            const feedback = document.querySelector(
              '[data-testid="ats-feedback-resume"]',
            );
            const action = document.querySelector(
              '[data-testid="button-analyze-ats-resume"]',
            );
            return {
              feedback: feedback?.textContent ?? "",
              feedbackMarkup: feedback?.outerHTML ?? "",
              actionText: action?.textContent ?? "",
              actionDisabled:
                action instanceof HTMLButtonElement ? action.disabled : null,
              resumeText: document.querySelector(
                '[data-testid="textarea-resume"]',
              )?.value ?? "",
              jobDescriptionText: document.querySelector(
                '[data-testid="textarea-job-description"]',
              )?.value ?? "",
              generatedContent: document.querySelector(
                '[data-testid="textarea-generated-resume"]',
              )?.value ?? "",
              hasReport: Boolean(
                document.querySelector(
                  '[data-testid="ats-panel-resume"] [data-testid="ats-report"]',
                ),
              ),
            };
          })()`,
        );
        assert.equal(
          atsState.feedback,
          failure.message,
          `${basePath} ${failure.mode}: ATS must use the fixed safe provider message`,
        );
        assert.match(atsState.actionText, /Retry ATS analysis|Recheck ATS fit/);
        assert.equal(atsState.actionDisabled, false);
        assert.equal(atsState.resumeText, privateResume);
        assert.equal(atsState.jobDescriptionText, privateJobDescription);
        assert.equal(atsState.generatedContent, privateGeneratedContent);
        assert.equal(
          atsState.hasReport,
          false,
          `${basePath} ${failure.mode}: failed ATS analysis must not replace the saved draft with a report`,
        );
        assert.doesNotMatch(
          `${atsState.feedback}\n${atsState.feedbackMarkup}`,
          new RegExp(
            [
              ...failure.privateMarkers,
              INVALID_PROVIDER_RESPONSE_DETAIL,
              ...PRIVATE_UNICODE_MARKERS,
              PRIVATE_BROWSER_INPUT,
              PRIVATE_GENERATED_CONTENT,
              RAW_UPSTREAM_PAYLOAD,
              TEST_API_KEY,
              "credential",
              "prompt",
            ].join("|"),
            "i",
          ),
          `${basePath} ${failure.mode}: ATS provider details and submitted text must stay out of feedback`,
        );
      }

      const requests = fixtureRequests.map(({ method, url, postData }) => ({
        method,
        url,
        body: postData ? JSON.parse(postData) : undefined,
      }));
      assert.ok(
        requests.length >= mountedFailureModes.length * 3,
        `${basePath} mounted failures must reach the provider fixture through the proxy`,
      );
      const mountedOperationRequests = requests.filter(({ body }) =>
        mountedFailureModes.some(({ mode }) => body?.fixtureMode === mode),
      );
      assert.ok(
        mountedOperationRequests.every(({ method, url }) => {
          const requestUrl = new URL(url);
          return (
            method === "POST" &&
            requestUrl.port === String(appPort) &&
            requestUrl.pathname.startsWith("/api/provider-fixture/")
          );
        }),
        `${basePath} mounted browser requests must use the app proxy rather than the API server directly`,
      );
      assert.ok(
        mountedOperationRequests
          .filter(({ url }) => url.endsWith("/api/provider-fixture/parse-jd"))
          .every(({ body }) => body.jdText === privateJobDescription),
        `${basePath} parse requests must preserve the submitted private job description upstream`,
      );
      assert.ok(
        mountedOperationRequests
          .filter(({ url }) => url.endsWith("/api/provider-fixture/generate"))
          .every(({ body }) => body.resumeText === privateResume),
        `${basePath} generation requests must preserve the submitted private resume upstream`,
      );
      assert.ok(
        mountedOperationRequests
          .filter(({ url }) => url.endsWith("/api/provider-fixture/ats-check"))
          .every(({ body }) => body.generatedContent === privateGeneratedContent),
        `${basePath} ATS requests must preserve the submitted private generated draft upstream`,
      );
      for (const { mode } of mountedFailureModes) {
        for (const operation of ["parse-jd", "generate", "ats-check"]) {
          assert.ok(
            mountedOperationRequests.some(
              ({ url, body }) =>
                url.endsWith(`/api/provider-fixture/${operation}`) &&
                body?.fixtureMode === mode,
            ),
            `${basePath} must exercise ${mode} through the ${operation} proxy route`,
          );
        }
      }
    } finally {
      await client?.close();
      await stopProcess(browser);
      await stopProcess(appProcess);
      await stopProcess(apiProcess);
      await rm(browserProfile, {
        recursive: true,
        force: true,
        maxRetries: 10,
        retryDelay: 100,
      });
    }
  }
});

test(
  "preserves mounted drafts when generation and ATS requests are canceled",
  async () => {
    for (const [runIndex, basePath] of SUPPORTED_BASE_PATHS.entries()) {
      const normalizedBasePath = basePath.endsWith("/")
        ? basePath
        : `${basePath}/`;
      const apiPort = await getFreePort();
      const appPort = await getFreePort();
      const apiProcess = spawn(
        "pnpm",
        ["--filter", "@workspace/api-server", "run", "dev"],
        {
          env: {
            ...process.env,
            PORT: String(apiPort),
            NODE_ENV: "development",
            DRAFTLINE_PROVIDER_FIXTURE: "1",
          },
          detached: true,
          stdio: "ignore",
        },
      );
      const appProcess = spawn(
        "pnpm",
        ["--filter", "@workspace/resume-tailoring", "run", "dev"],
        {
          env: {
            ...process.env,
            BASE_PATH: basePath,
            PORT: String(appPort),
            API_SERVER_PORT: String(apiPort),
            NODE_ENV: "development",
            VITE_DRAFTLINE_PROVIDER_FIXTURE: "1",
          },
          detached: true,
          stdio: "ignore",
        },
      );
      const browserProfile = await mkdtemp(
        join(tmpdir(), `mounted-provider-cancel-browser-${runIndex}-`),
      );
      let browser;
      let client;
      let sessionId;

      try {
        await waitForHttp(`http://127.0.0.1:${apiPort}/api/healthz`);
        const appUrl = `http://127.0.0.1:${appPort}${normalizedBasePath}`;
        await waitForHttp(appUrl);
        ({ browser, client, sessionId } = await launchBrowser(
          appUrl,
          browserProfile,
        ));
        await seedSourceRecords(client, sessionId, normalizedBasePath);
        await reloadBrowserPage(client, sessionId);
        await waitForTestId(client, sessionId, "provider-fixture-panel");
        await clickTestId(client, sessionId, "checkbox-provider-fixture");

        const fixtureRequests = await captureProviderFixtureRequests(
          client,
          sessionId,
        );
        const privateJobDescription = `Senior platform engineer ${PRIVATE_BROWSER_INPUT}`;
        const privateResume = `Alex Candidate\nFrontend Engineer\n${PRIVATE_BROWSER_INPUT}`;
        await setTextarea(
          client,
          sessionId,
          "textarea-job-description",
          privateJobDescription,
        );
        await setTextarea(client, sessionId, "textarea-resume", privateResume);
        await setSelectValue(
          client,
          sessionId,
          "select-provider-fixture-mode",
          "success",
        );
        await clickTestId(client, sessionId, "button-parse-job-description");
        await waitForTestId(client, sessionId, "parsed-job-description");

        await setSelectValue(
          client,
          sessionId,
          "select-provider-fixture-mode",
          "slow",
        );
        await clickTestId(client, sessionId, "button-generate-resume");
        await waitForTestIdText(
          client,
          sessionId,
          "button-generate-resume",
          "Generating…",
        );
        await clickTestId(client, sessionId, "button-cancel-generation-resume");
        await waitForTestIdText(
          client,
          sessionId,
          "generation-feedback-resume",
          "Generation canceled. Your source inputs are still here to retry.",
        );
        assert.deepEqual(await readTextareas(client, sessionId), {
          resume: privateResume,
          jobDescription: privateJobDescription,
        });
        await waitForMissingTestId(
          client,
          sessionId,
          "textarea-generated-resume",
        );

        // A retry must win over the canceled request even after the delayed
        // provider response eventually reaches the mounted proxy.
        await setSelectValue(
          client,
          sessionId,
          "select-provider-fixture-mode",
          "success",
        );
        await clickTestId(client, sessionId, "button-generate-resume");
        await waitForTestId(client, sessionId, "textarea-generated-resume");
        assert.equal(
          await readGeneratedValue(client, sessionId, "resume"),
          "Fixture tailored resume for Alex Candidate",
        );

        await setSelectValue(
          client,
          sessionId,
          "select-provider-fixture-mode",
          "slow",
        );
        await clickTestId(client, sessionId, "button-analyze-ats-resume");
        await waitForTestIdText(
          client,
          sessionId,
          "button-analyze-ats-resume",
          "Analyzing…",
        );
        await clickTestId(client, sessionId, "button-cancel-ats-resume");
        await waitForTestIdText(
          client,
          sessionId,
          "ats-feedback-resume",
          "ATS analysis canceled. Your draft is still here to retry.",
        );
        assert.equal(
          await readGeneratedValue(client, sessionId, "resume"),
          "Fixture tailored resume for Alex Candidate",
        );
        assert.equal(
          await evaluate(
            client,
            sessionId,
            `!document.querySelector('[data-testid="ats-panel-resume"] [data-testid="ats-report"]')`,
          ),
          true,
        );

        // Retry ATS before the canceled response arrives. The late response
        // must not replace either the saved draft or the retry feedback.
        await setSelectValue(
          client,
          sessionId,
          "select-provider-fixture-mode",
          "success",
        );
        await clickTestId(client, sessionId, "button-analyze-ats-resume");
        await waitForTestId(client, sessionId, "ats-report");
        await waitForTestIdText(
          client,
          sessionId,
          "ats-feedback-resume",
          "analysis saved",
        );
        assert.equal(
          await evaluate(
            client,
            sessionId,
            `[...document.querySelectorAll('[data-testid="ats-panel-resume"] [role="progressbar"]')][0]?.getAttribute("aria-valuenow")`,
          ),
          "87",
        );

        // Both canceled fixture requests use the same delayed response. Wait
        // for it to be released so this verifies the mounted stale-result
        // guards rather than only the immediate post-cancel state.
        await new Promise((resolve) => setTimeout(resolve, 10_500));
        assert.equal(
          await readGeneratedValue(client, sessionId, "resume"),
          "Fixture tailored resume for Alex Candidate",
        );
        assert.equal(
          await evaluate(
            client,
            sessionId,
            `document.querySelector('[data-testid="ats-feedback-resume"]')?.textContent`,
          ),
          "ATS analysis saved with this draft in your browser.",
        );
        assert.equal(
          await evaluate(
            client,
            sessionId,
            `[...document.querySelectorAll('[data-testid="ats-panel-resume"] [role="progressbar"]')][0]?.getAttribute("aria-valuenow")`,
          ),
          "87",
        );

        const canceledRequests = fixtureRequests
          .filter(({ postData }) => {
            const body = postData ? JSON.parse(postData) : undefined;
            return body?.fixtureMode === "slow";
          })
          .map(({ method, url, postData }) => ({
            method,
            url,
            body: postData ? JSON.parse(postData) : undefined,
          }));
        assert.deepEqual(
          canceledRequests.map(({ url }) => new URL(url).pathname).sort(),
          ["/api/provider-fixture/ats-check", "/api/provider-fixture/generate"],
        );
        assert.ok(
          canceledRequests.every(
            ({ method, url }) =>
              method === "POST" &&
              new URL(url).port === String(appPort) &&
              new URL(url).pathname.startsWith("/api/provider-fixture/"),
          ),
          `${basePath} canceled provider requests must use the mounted app proxy`,
        );
        assert.equal(
          canceledRequests.find(({ url }) =>
            url.endsWith("/api/provider-fixture/generate"),
          )?.body.resumeText,
          privateResume,
        );
        assert.equal(
          canceledRequests.find(({ url }) =>
            url.endsWith("/api/provider-fixture/ats-check"),
          )?.body.generatedContent,
          "Fixture tailored resume for Alex Candidate",
        );
      } finally {
        await client?.close();
        await stopProcess(browser);
        await stopProcess(appProcess);
        await stopProcess(apiProcess);
        await rm(browserProfile, {
          recursive: true,
          force: true,
          maxRetries: 10,
          retryDelay: 100,
        });
      }
    }
  },
);

test("keeps real provider failures private in browser feedback", async () => {
  const apiPort = await getFreePort();
  const appPort = await getFreePort();
  const upstreamRequests = [];
  let upstreamFailureMode = "upstream-error";
  const upstreamServer = createHttpServer((request, response) => {
    const chunks = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => {
      const body = Buffer.concat(chunks).toString("utf8");
      const provider =
        body.match(/"model":"fixture-([^"]+)"/)?.[1] ??
        request.url?.match(/\/models\/fixture-([^:/?]+)/)?.[1];
      upstreamRequests.push({
        mode: upstreamFailureMode,
        provider,
        authorization: request.headers.authorization,
        apiKey: request.headers["x-api-key"],
        url: request.url ?? "",
        body,
      });
      const sendFailure = () => {
        response.statusCode =
          upstreamFailureMode === "upstream-error"
            ? 502
            : upstreamFailureMode === "rate-limited"
              ? 429
              : 504;
        response.setHeader("content-type", "application/json");
        response.end(
          JSON.stringify({
            error: {
              message: `provider detail ${RAW_UPSTREAM_PAYLOAD} apiKey=${TEST_API_KEY} ${PRIVATE_BROWSER_INPUT}`,
              code:
                upstreamFailureMode === "rate-limited"
                  ? "rate_limit_exceeded"
                  : "request_timeout",
              credential: TEST_API_KEY,
              prompt: PRIVATE_BROWSER_INPUT,
            },
          }),
        );
      };

      if (upstreamFailureMode === "upstream-error") {
        sendFailure();
        return;
      }
      if (upstreamFailureMode === "timeout") {
        setTimeout(sendFailure, 1_000);
        return;
      }
      sendFailure();
    });
  });
  await new Promise((resolve, reject) => {
    upstreamServer.once("error", reject);
    upstreamServer.listen(0, "127.0.0.1", resolve);
  });
  const upstreamAddress = upstreamServer.address();
  assert.ok(
    upstreamAddress && typeof upstreamAddress !== "string",
    "the provider failure server should expose a TCP port",
  );

  const apiProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/api-server", "run", "dev"],
    {
      env: {
        ...process.env,
        PORT: String(apiPort),
        NODE_ENV: "test",
        OPENAI_TIMEOUT_MS: "500",
        OPENAI_MAX_RETRIES: "0",
        ANTHROPIC_TIMEOUT_MS: "500",
        ANTHROPIC_MAX_RETRIES: "0",
        GEMINI_TIMEOUT_MS: "500",
        GEMINI_MAX_RETRIES: "0",
        MISTRAL_TIMEOUT_MS: "500",
        MISTRAL_MAX_RETRIES: "0",
        OPENCODE_TIMEOUT_MS: "500",
        OPENCODE_MAX_RETRIES: "0",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        API_SERVER_PORT: String(apiPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "real-provider-failure-browser-"),
  );
  let browser;
  let client;
  let sessionId;

  try {
    await waitForHttp(`http://127.0.0.1:${apiPort}/api/healthz`);
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId } = await launchBrowser(
      appUrl,
      browserProfile,
    ));

    await seedSourceRecords(client, sessionId);
    await reloadPage(client, sessionId);
    await waitForTestId(client, sessionId, "select-active-profile");

    await clickTestId(client, sessionId, "link-settings");
    const privateJobDescription = `Senior platform engineer ${PRIVATE_BROWSER_INPUT}`;
    const providers = REAL_PROVIDER_ADAPTERS;
    const failureModes = [
      {
        mode: "upstream-error",
        message: "The provider request failed.",
      },
      {
        mode: "rate-limited",
        message: "The provider is rate limited.",
      },
      {
        mode: "timeout",
        message: "The provider request timed out.",
      },
    ];
    for (const provider of providers) {
      await waitForTestId(client, sessionId, "input-api-key");
      await setSelectValue(client, sessionId, "select-provider", provider);
      await setControlValue(client, sessionId, "input-api-key", TEST_API_KEY);
      await setControlValue(
        client,
        sessionId,
        "input-model",
        `fixture-${provider}`,
      );
      await setControlValue(
        client,
        sessionId,
        "input-base-url",
        `http://127.0.0.1:${upstreamAddress.port}/v1`,
      );
      await clickTestId(client, sessionId, "button-save-settings");
      await waitForPageText(client, sessionId, "Provider settings saved");
      await clickTestId(client, sessionId, "link-back-workspace");
      await waitForTestId(client, sessionId, "button-parse-job-description");
      await setTextarea(
        client,
        sessionId,
        "textarea-job-description",
        privateJobDescription,
      );

      for (const { mode, message } of failureModes) {
        upstreamFailureMode = mode;
        await clickTestId(client, sessionId, "button-parse-job-description");
        await waitForTestIdText(
          client,
          sessionId,
          "job-description-feedback",
          message,
        );

        const feedbackState = await evaluate(
          client,
          sessionId,
          `(() => {
            const feedback = document.querySelector(
              '[data-testid="job-description-feedback"]',
            );
            return {
              text: feedback?.textContent ?? "",
              markup: feedback?.outerHTML ?? "",
              sourceText: document.querySelector(
                '[data-testid="textarea-job-description"]',
              )?.value ?? "",
            };
          })()`,
        );
        assert.equal(
          feedbackState.text,
          message,
          `${provider} ${mode} feedback must use the documented safe provider message`,
        );
        assert.equal(feedbackState.sourceText, privateJobDescription);
        assert.doesNotMatch(
          `${feedbackState.text}\n${feedbackState.markup}`,
          new RegExp(
            [
              RAW_UPSTREAM_PAYLOAD,
              TEST_API_KEY,
              PRIVATE_BROWSER_INPUT,
              "credential",
              "prompt",
            ].join("|"),
            "i",
          ),
          `${provider} ${mode} provider details must stay out of operation feedback text and markup`,
        );
      }

      await clickTestId(client, sessionId, "link-settings");
    }

    assert.ok(
      upstreamRequests.length > 0,
      "the browser should reach the real product route and local provider server",
    );
    for (const provider of providers) {
      for (const { mode } of failureModes) {
        assert.ok(
          upstreamRequests.some(
            ({ mode: requestMode, provider: requestProvider, authorization, apiKey, url, body }) =>
              requestMode === mode &&
              requestProvider === provider &&
              (provider === "anthropic"
                ? apiKey === TEST_API_KEY
                : provider === "gemini"
                  ? url.includes(`key=${TEST_API_KEY}`)
                  : authorization === `Bearer ${TEST_API_KEY}`) &&
              body.includes(PRIVATE_BROWSER_INPUT),
          ),
          `${provider} ${mode} local provider request should receive the real request before its failure is sanitized`,
        );
      }
    }
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await stopProcess(apiProcess);
    await new Promise((resolve) => upstreamServer.close(resolve));
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

async function runRealProviderGenerationAndAtsScenario(
  basePath = "/",
  provider = "openai",
) {
  const normalizedBasePath = basePath.endsWith("/")
    ? basePath
    : `${basePath}/`;
  const initialJobDescription = RICH_JOB_DESCRIPTION_TEXT;
  const updatedJobDescription = `Staff platform engineer ${PRIVATE_UPDATED_JOB_DESCRIPTION}`;
  const apiPort = await getFreePort();
  const appPort = await getFreePort();
  const upstreamRequests = [];
  let upstreamMode = "failure";
  const upstreamServer = createHttpServer((request, response) => {
    const chunks = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => {
      const body = Buffer.concat(chunks).toString("utf8");
      let parsedBody;
      try {
        parsedBody = JSON.parse(body);
      } catch {
        parsedBody = undefined;
      }
      const requestProvider =
        parsedBody?.model?.startsWith("fixture-")
          ? parsedBody.model.slice("fixture-".length)
          : request.url?.match(/\/models\/fixture-([^:/?]+)/)?.[1];
      const prompt = [
        parsedBody?.system,
        ...(Array.isArray(parsedBody?.messages)
          ? parsedBody.messages.map((message) => message?.content)
          : []),
        ...(Array.isArray(parsedBody?.contents)
          ? parsedBody.contents.flatMap((content) =>
              Array.isArray(content?.parts)
                ? content.parts.map((part) => part?.text)
                : [],
            )
          : []),
      ]
        .filter((value) => typeof value === "string")
        .join("\n");
      const operation = prompt.includes("job description parser")
        ? "parse-jd"
        : prompt.includes("ATS analysis")
          ? "ats-check"
          : prompt.includes("tailored content generator")
            ? "generate"
            : "unknown";
      upstreamRequests.push({
        operation,
        provider: requestProvider,
        authorization: request.headers.authorization,
        apiKey: request.headers["x-api-key"],
        url: request.url ?? "",
        body,
      });
      if (upstreamMode === "success") {
        const content =
          operation === "parse-jd"
            ? JSON.stringify(
                prompt.includes(updatedJobDescription)
                  ? {
                      requiredKeywords: ["Go", "PostgreSQL"],
                      preferredKeywords: ["Kafka"],
                      industry: "Finance",
                      seniorityLevel: "Staff",
                    }
                  : {
                      requiredKeywords: ["TypeScript", "React", "Kubernetes"],
                      preferredKeywords: ["GraphQL"],
                      industry: "Technology",
                      seniorityLevel: "Senior",
                    },
              )
            : operation === "generate"
              ? [
                  "```markdown",
                  prompt.includes("cover letter")
                    ? "Recovered cover letter after provider outage"
                    : `Tailored resume ${PRIVATE_GENERATED_CONTENT}`,
                  "```",
                ].join("\n")
            : JSON.stringify({
                matchScore: 92,
                missingCritical: [],
                missingPreferred: [],
                inferredIndustryGaps: [],
              });
        response.statusCode = 200;
        response.setHeader("content-type", "application/json");
        response.end(
          JSON.stringify(
            requestProvider === "anthropic"
              ? {
                  content: [{ type: "text", text: content }],
                  stop_reason: "end_turn",
                }
              : requestProvider === "gemini"
                ? {
                    candidates: [
                      {
                        content: { parts: [{ text: content }] },
                        finishReason: "STOP",
                      },
                    ],
                  }
                : {
                    choices: [{ message: { role: "assistant", content } }],
                  },
          ),
        );
        return;
      }
      response.statusCode = 502;
      response.setHeader("content-type", "application/json");
      response.end(
        JSON.stringify({
          error: {
            message: `provider detail ${RAW_UPSTREAM_PAYLOAD} apiKey=${TEST_API_KEY} ${PRIVATE_BROWSER_INPUT} ${PRIVATE_GENERATED_CONTENT}`,
            code: "upstream_failure",
            credential: TEST_API_KEY,
            prompt: PRIVATE_BROWSER_INPUT,
            generatedContent: PRIVATE_GENERATED_CONTENT,
          },
        }),
      );
    });
  });
  await new Promise((resolve, reject) => {
    upstreamServer.once("error", reject);
    upstreamServer.listen(0, "127.0.0.1", resolve);
  });
  const upstreamAddress = upstreamServer.address();
  assert.ok(
    upstreamAddress && typeof upstreamAddress !== "string",
    "the provider failure server should expose a TCP port",
  );

  const apiProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/api-server", "run", "dev"],
    {
      env: {
        ...process.env,
        PORT: String(apiPort),
        NODE_ENV: "test",
        OPENAI_TIMEOUT_MS: "500",
        OPENAI_MAX_RETRIES: "0",
        ANTHROPIC_TIMEOUT_MS: "500",
        ANTHROPIC_MAX_RETRIES: "0",
        GEMINI_TIMEOUT_MS: "500",
        GEMINI_MAX_RETRIES: "0",
        MISTRAL_TIMEOUT_MS: "500",
        MISTRAL_MAX_RETRIES: "0",
        OPENCODE_TIMEOUT_MS: "500",
        OPENCODE_MAX_RETRIES: "0",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: basePath,
        PORT: String(appPort),
        API_SERVER_PORT: String(apiPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(
      tmpdir(),
      `real-generation-ats-failure-browser-${normalizedBasePath
        .replaceAll("/", "-")
        .replace(/^-|-$/g, "") || "root"}-`,
    ),
  );
  let browser;
  let client;
  let sessionId;

  try {
    await waitForHttp(`http://127.0.0.1:${apiPort}/api/healthz`);
    const appUrl = `http://127.0.0.1:${appPort}${normalizedBasePath}`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId } = await launchBrowser(
      appUrl,
      browserProfile,
    ));

    await waitForMissingTestId(client, sessionId, "workspace-restoring");
    await waitForWorkspaceDraft(
      client,
      sessionId,
      {
        resumeText: "",
        jobDescriptionText: "",
      },
      5_000,
      normalizedBasePath,
    );
    await seedRichSourceRecords(client, sessionId, normalizedBasePath);
    await reloadPage(client, sessionId);
    await waitForTextareas(client, sessionId, {
      resume: RICH_RESUME_TEXT,
      jobDescription: initialJobDescription,
    });
    await waitForTestId(client, sessionId, "textarea-resume");
    await waitForTestId(client, sessionId, "textarea-job-description");
    await waitForTestId(client, sessionId, "textarea-generated-resume");
    await waitForTestId(client, sessionId, "button-generate-coverLetter");
    const productRequests = await captureProductRequests(client, sessionId);
    const indexedDbModulePath = JSON.stringify(
      `${normalizedBasePath}src/lib/indexed-db.ts`,
    );

    await clickTestId(client, sessionId, "link-settings");
    await waitForTestId(client, sessionId, "input-api-key");
    await setSelectValue(client, sessionId, "select-provider", provider);
    await setControlValue(client, sessionId, "input-api-key", TEST_API_KEY);
    await setControlValue(
      client,
      sessionId,
      "input-model",
      `fixture-${provider}`,
    );
    await setControlValue(
      client,
      sessionId,
      "input-base-url",
      `http://127.0.0.1:${upstreamAddress.port}/v1`,
    );
    await clickTestId(client, sessionId, "button-save-settings");
    await waitForPageText(client, sessionId, "Provider settings saved");
    await clickTestId(client, sessionId, "link-back-workspace");
    await waitForTextareas(client, sessionId, {
      resume: RICH_RESUME_TEXT,
      jobDescription: initialJobDescription,
    });
    await waitForTestId(client, sessionId, "button-generate-coverLetter");
    await waitForEnabledTestId(
      client,
      sessionId,
      "button-generate-coverLetter",
    );

    upstreamMode = "success";
    await clickTestId(client, sessionId, "button-parse-job-description");
    await waitForTestId(
      client,
      sessionId,
      "job-description-feedback",
      15_000,
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="job-description-feedback"]')?.textContent ?? ""`,
      ),
      "Job description parsed and saved in this browser.",
      `${provider} rich job-description parsing should save the normalized result`,
    );
    const parseFeedbackState = await evaluate(
      client,
      sessionId,
      `(() => {
        const feedback = document.querySelector(
          '[data-testid="job-description-feedback"]',
        );
        return {
          text: feedback?.textContent ?? "",
          markup: feedback?.outerHTML ?? "",
          sourceText: document.querySelector(
            '[data-testid="textarea-job-description"]',
          )?.value ?? "",
          industry: document.querySelector(
            '[data-testid="input-jd-industry"]',
          )?.value ?? "",
          seniorityLevel: document.querySelector(
            '[data-testid="input-jd-seniority"]',
          )?.value ?? "",
        };
      })()`,
    );
    assert.equal(
      parseFeedbackState.text,
      "Job description parsed and saved in this browser.",
      `${provider} parse feedback must use the provider-agnostic saved message`,
    );
    assert.equal(
      parseFeedbackState.sourceText,
      initialJobDescription,
    );
    assert.equal(parseFeedbackState.industry, "Technology");
    assert.equal(parseFeedbackState.seniorityLevel, "Senior");
    assert.doesNotMatch(
      `${parseFeedbackState.text}\n${parseFeedbackState.markup}`,
      new RegExp(
        [
          RAW_UPSTREAM_PAYLOAD,
          TEST_API_KEY,
          PRIVATE_BROWSER_INPUT,
          "credential",
          "prompt",
        ].join("|"),
        "i",
      ),
      `${provider} parse feedback must stay free of provider details and submitted text`,
    );
    assert.deepEqual(
      await evaluate(
        client,
        sessionId,
        `import(${indexedDbModulePath}).then(async ({ createLocalStore }) =>
          (await createLocalStore().listJobDescriptions()).find(
            (job) => job.jdText === ${JSON.stringify(initialJobDescription)},
          )?.parsedResult
        )`,
      ),
      {
        requiredKeywords: ["TypeScript", "React", "Kubernetes"],
        preferredKeywords: ["GraphQL"],
        industry: "Technology",
        seniorityLevel: "Senior",
      },
      `${provider} parse results must be saved without provider-specific fields`,
    );

    await setTextarea(
      client,
      sessionId,
      "textarea-job-description",
      updatedJobDescription,
    );
    await clickTestId(client, sessionId, "button-parse-job-description");
    await waitForTestIdText(
      client,
      sessionId,
      "job-description-feedback",
      "parsed and saved",
      15_000,
    );
    const updatedParseState = await evaluate(
      client,
      sessionId,
      `(() => ({
        sourceText: document.querySelector(
          '[data-testid="textarea-job-description"]',
        )?.value ?? "",
        requiredKeywords: document.querySelector(
          '[data-testid="textarea-jd-required-keywords"]',
        )?.value ?? "",
        preferredKeywords: document.querySelector(
          '[data-testid="textarea-jd-preferred-keywords"]',
        )?.value ?? "",
        industry: document.querySelector(
          '[data-testid="input-jd-industry"]',
        )?.value ?? "",
        seniorityLevel: document.querySelector(
          '[data-testid="input-jd-seniority"]',
        )?.value ?? "",
      }))()`,
    );
    assert.deepEqual(updatedParseState, {
      sourceText: updatedJobDescription,
      requiredKeywords: "Go, PostgreSQL",
      preferredKeywords: "Kafka",
      industry: "Finance",
      seniorityLevel: "Staff",
    });
    const updatedSavedJob = await evaluate(
      client,
      sessionId,
      `import(${indexedDbModulePath}).then(async ({ createLocalStore }) =>
        (await createLocalStore().listJobDescriptions()).find(
          (job) => job.jdText === ${JSON.stringify(updatedJobDescription)},
        )
      )`,
    );
    assert.deepEqual(
      updatedSavedJob?.parsedResult,
      {
        requiredKeywords: ["Go", "PostgreSQL"],
        preferredKeywords: ["Kafka"],
        industry: "Finance",
        seniorityLevel: "Staff",
      },
      `${provider} reparsing must replace the existing saved normalized fields`,
    );
    assert.equal(
      updatedSavedJob?.jdText,
      updatedJobDescription,
      `${provider} reparsing must pair the new normalized fields with the edited text`,
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `import(${indexedDbModulePath}).then(async ({ createLocalStore }) =>
          (await createLocalStore().listJobDescriptions()).some(
            (job) => job.jdText === ${JSON.stringify(initialJobDescription)},
          )
        )`,
      ),
      false,
      `${provider} reparsing must not leave the old saved job description behind`,
    );
    upstreamMode = "failure";
    await clickTestId(client, sessionId, "button-generate-coverLetter");
    await waitForTestIdText(
      client,
      sessionId,
      "generation-feedback-coverLetter",
      "The provider request failed.",
      15_000,
    );

    const generationFeedbackState = await evaluate(
      client,
      sessionId,
      `(() => {
        const feedback = document.querySelector(
          '[data-testid="generation-feedback-coverLetter"]',
        );
        const action = document.querySelector(
          '[data-testid="button-generate-coverLetter"]',
        );
        return {
          text: feedback?.textContent ?? "",
          markup: feedback?.outerHTML ?? "",
          actionText: action?.textContent ?? "",
          actionDisabled:
            action instanceof HTMLButtonElement ? action.disabled : null,
          resumeText: document.querySelector(
            '[data-testid="textarea-resume"]',
          )?.value ?? "",
          jobDescriptionText: document.querySelector(
            '[data-testid="textarea-job-description"]',
          )?.value ?? "",
        };
      })()`,
    );
    assert.equal(
      generationFeedbackState.text,
      "The provider request failed.",
      "generation feedback must use the documented safe provider message",
    );
    assert.match(generationFeedbackState.actionText, /Retry/);
    assert.equal(generationFeedbackState.actionDisabled, false);
    assert.equal(
      generationFeedbackState.resumeText,
      RICH_RESUME_TEXT,
    );
    assert.equal(
      generationFeedbackState.jobDescriptionText,
      updatedJobDescription,
    );
    assert.doesNotMatch(
      `${generationFeedbackState.text}\n${generationFeedbackState.markup}`,
      new RegExp(
        [
          RAW_UPSTREAM_PAYLOAD,
          TEST_API_KEY,
          PRIVATE_BROWSER_INPUT,
          PRIVATE_GENERATED_CONTENT,
          "credential",
          "prompt",
        ].join("|"),
        "i",
      ),
      "generation provider details and submitted text must stay out of feedback",
    );

    upstreamMode = "success";
    await clickTestId(client, sessionId, "button-generate-coverLetter");
    await waitForTestId(client, sessionId, "textarea-generated-coverLetter");
    await waitForTestIdText(
      client,
      sessionId,
      "generation-feedback-coverLetter",
      "saved in this browser",
      15_000,
    );
    const generationSuccessFeedbackMarkup = await evaluate(
      client,
      sessionId,
      `document.querySelector('[data-testid="generation-feedback-coverLetter"]')?.outerHTML ?? ""`,
    );
    assert.doesNotMatch(
      generationSuccessFeedbackMarkup,
      new RegExp(
        [
          RAW_UPSTREAM_PAYLOAD,
          TEST_API_KEY,
          PRIVATE_BROWSER_INPUT,
          PRIVATE_GENERATED_CONTENT,
          "credential",
          "prompt",
        ].join("|"),
        "i",
      ),
      "successful generation feedback must stay free of provider details and submitted text",
    );
    assert.equal(
      await readGeneratedValue(client, sessionId, "coverLetter"),
      "Recovered cover letter after provider outage",
      "a successful retry should replace the failed generation with the saved result",
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `import(${indexedDbModulePath}).then(async ({ createLocalStore }) =>
          (await createLocalStore().listGenerations()).find(
            (generation) => generation.type === "coverLetter",
          )?.content
        )`,
      ),
      "Recovered cover letter after provider outage",
      "the successful generation retry should persist the recovered result",
    );

    upstreamMode = "success";
    await clickTestId(client, sessionId, "button-generate-resume");
    await waitForTestId(client, sessionId, "textarea-generated-resume");
    await waitForTestIdText(
      client,
      sessionId,
      "generation-feedback-resume",
      "saved in this browser",
      15_000,
    );

    upstreamMode = "failure";
    await clickTestId(client, sessionId, "button-analyze-ats-resume");
    await waitForTestIdText(
      client,
      sessionId,
      "ats-feedback-resume",
      "The provider request failed.",
      15_000,
    );

    const atsFeedbackState = await evaluate(
      client,
      sessionId,
      `(() => {
        const feedback = document.querySelector(
          '[data-testid="ats-feedback-resume"]',
        );
        const action = document.querySelector(
          '[data-testid="button-analyze-ats-resume"]',
        );
        return {
          text: feedback?.textContent ?? "",
          markup: feedback?.outerHTML ?? "",
          actionText: action?.textContent ?? "",
          actionDisabled:
            action instanceof HTMLButtonElement ? action.disabled : null,
          generatedContent: document.querySelector(
            '[data-testid="textarea-generated-resume"]',
          )?.value ?? "",
          resumeText: document.querySelector(
            '[data-testid="textarea-resume"]',
          )?.value ?? "",
          jobDescriptionText: document.querySelector(
            '[data-testid="textarea-job-description"]',
          )?.value ?? "",
        };
      })()`,
    );
    assert.equal(
      atsFeedbackState.text,
      "The provider request failed.",
      "ATS feedback must use the documented safe provider message",
    );
    assert.match(atsFeedbackState.actionText, /Retry ATS analysis/);
    assert.equal(atsFeedbackState.actionDisabled, false);
    assert.equal(
      atsFeedbackState.generatedContent,
      `Tailored resume ${PRIVATE_GENERATED_CONTENT}`,
    );
    assert.equal(
      atsFeedbackState.resumeText,
      RICH_RESUME_TEXT,
    );
    assert.equal(
      atsFeedbackState.jobDescriptionText,
      updatedJobDescription,
    );
    assert.doesNotMatch(
      `${atsFeedbackState.text}\n${atsFeedbackState.markup}`,
      new RegExp(
        [
          RAW_UPSTREAM_PAYLOAD,
          TEST_API_KEY,
          PRIVATE_BROWSER_INPUT,
          PRIVATE_GENERATED_CONTENT,
          "credential",
          "prompt",
        ].join("|"),
        "i",
      ),
      "ATS provider details and submitted text must stay out of feedback",
    );

    upstreamMode = "success";
    await clickTestId(client, sessionId, "button-analyze-ats-resume");
    await waitForTestId(client, sessionId, "ats-report");
    await waitForTestIdText(
      client,
      sessionId,
      "ats-feedback-resume",
      "analysis saved",
      15_000,
    );
    const atsSuccessFeedbackMarkup = await evaluate(
      client,
      sessionId,
      `document.querySelector('[data-testid="ats-feedback-resume"]')?.outerHTML ?? ""`,
    );
    assert.doesNotMatch(
      atsSuccessFeedbackMarkup,
      new RegExp(
        [
          RAW_UPSTREAM_PAYLOAD,
          TEST_API_KEY,
          PRIVATE_BROWSER_INPUT,
          PRIVATE_GENERATED_CONTENT,
          "credential",
          "prompt",
        ].join("|"),
        "i",
      ),
      "successful ATS feedback must stay free of provider details and submitted text",
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="ats-panel-resume"] [role="progressbar"]')?.getAttribute("aria-valuenow")`,
      ),
      "92",
      "a successful ATS retry should replace the failed analysis with the saved report",
    );
    assert.deepEqual(
      await evaluate(
        client,
        sessionId,
        `import(${indexedDbModulePath}).then(async ({ createLocalStore }) =>
          (await createLocalStore().listGenerations()).find(
            (generation) => generation.type === "resume",
          )?.atsReport
        )`,
      ),
      {
        matchScore: 92,
        missingCritical: [],
        missingPreferred: [],
        inferredIndustryGaps: [],
      },
      "the successful ATS retry should persist the recovered report",
    );
    await reloadPage(client, sessionId, {
      resumeText: RICH_RESUME_TEXT,
      jobDescriptionText: updatedJobDescription,
    });
    await waitForTestId(client, sessionId, "parsed-job-description");
    assert.deepEqual(
      await evaluate(
        client,
        sessionId,
        `(() => ({
          sourceText: document.querySelector(
            '[data-testid="textarea-job-description"]',
          )?.value ?? "",
          requiredKeywords: document.querySelector(
            '[data-testid="textarea-jd-required-keywords"]',
          )?.value ?? "",
          preferredKeywords: document.querySelector(
            '[data-testid="textarea-jd-preferred-keywords"]',
          )?.value ?? "",
          industry: document.querySelector(
            '[data-testid="input-jd-industry"]',
          )?.value ?? "",
          seniorityLevel: document.querySelector(
            '[data-testid="input-jd-seniority"]',
          )?.value ?? "",
        }))()`,
      ),
      updatedParseState,
      `${provider} reparsed fields must survive a browser reload`,
    );

    const providerRequests = upstreamRequests.filter(
      ({ provider: requestProvider }) => requestProvider === provider,
    );
    assert.deepEqual(
      new Set(providerRequests.map(({ operation }) => operation)),
      new Set(["parse-jd", "generate", "ats-check"]),
      `${provider} must receive every real product provider operation`,
    );
    assert.ok(
      providerRequests.every(
        ({ authorization, apiKey, url }) =>
          provider === "anthropic"
            ? apiKey === TEST_API_KEY
            : provider === "gemini"
              ? url.includes(`key=${TEST_API_KEY}`)
              : authorization === `Bearer ${TEST_API_KEY}`,
      ),
      `${provider} must receive the configured credential only upstream`,
    );
    assert.ok(
      providerRequests.some(
        ({ operation, body }) =>
          operation === "parse-jd" &&
          RICH_JOB_DESCRIPTION_VISIBLE_FRAGMENTS.every((fragment) =>
            providerBodyContainsText(body, fragment),
          ),
      ),
      `${provider} parsing must include normalized rich job-description text upstream`,
    );
    assert.ok(
      providerRequests.some(
        ({ operation, body }) =>
          operation === "parse-jd" && body.includes(updatedJobDescription),
      ),
      `${provider} reparsing must send the edited job description upstream`,
    );
    assert.ok(
      providerRequests.some(
        ({ operation, body }) =>
          operation === "generate" &&
          RICH_RESUME_VISIBLE_FRAGMENTS.every((fragment) =>
            providerBodyContainsText(body, fragment),
          ),
      ),
      `${provider} generation must include normalized rich resume text upstream`,
    );
    const richSourceRequests = providerRequests.filter(
      ({ operation }) => operation === "parse-jd" || operation === "generate",
    );
    assert.ok(
      richSourceRequests.length > 0 &&
        richSourceRequests.every(({ body }) =>
          RICH_MARKUP_OR_UNSAFE_MARKERS.every(
            (marker) => !body.includes(marker),
          ),
        ),
      `${provider} source payloads must not include rich HTML or unsafe markup`,
    );
    assert.ok(
      providerRequests.some(
        ({ operation, body }) =>
          operation === "ats-check" &&
          body.includes(PRIVATE_GENERATED_CONTENT),
      ),
      `${provider} ATS must include the submitted generated draft upstream`,
    );
    assert.ok(
      productRequests.length >= 5,
      `${basePath} should send parsing plus failed and retried generation and ATS requests through the app proxy`,
    );
    assert.ok(
      productRequests.every(({ method, url }) => {
        const requestUrl = new URL(url);
        return (
          method === "POST" &&
          requestUrl.port === String(appPort) &&
          ["/api/parse-jd", "/api/generate", "/api/ats-check"].includes(
            requestUrl.pathname,
          )
        );
      }),
      `${basePath} browser requests must use the mounted app proxy rather than the API server directly`,
    );
    assert.ok(
      productRequests.some(({ url }) => url.endsWith("/api/parse-jd")),
      `${basePath} browser must reach the real parse route through the app proxy`,
    );
    assert.ok(
      productRequests.some(({ url }) => url.endsWith("/api/generate")),
      `${basePath} browser must reach the real generation route through the app proxy`,
    );
    assert.ok(
      productRequests.some(({ url }) => url.endsWith("/api/ats-check")),
      `${basePath} browser must reach the real ATS route through the app proxy`,
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await stopProcess(apiProcess);
    await new Promise((resolve) => upstreamServer.close(resolve));
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
}

test("keeps generation retries actionable when the app proxy drops the route", async () => {
  const appPort = await getFreePort();
  const proxyPort = await getFreePort();
  let proxyMode = "offline";
  const proxyServer = createHttpServer((request, response) => {
    if (request.url === "/api/generate" && request.method === "POST") {
      if (proxyMode === "offline") {
        request.socket.destroy();
        return;
      }
      let body = "";
      request.setEncoding("utf8");
      request.on("data", (chunk) => {
        body += chunk;
      });
      request.on("end", () => {
        const parsed = JSON.parse(body);
        response.statusCode = 200;
        response.setHeader("content-type", "application/json");
        response.end(
          JSON.stringify({
            type: parsed.type,
            content:
              parsed.type === "resume"
                ? "Recovered resume after app proxy recovery"
                : "Recovered cover letter after app proxy recovery",
          }),
        );
      });
      return;
    }

    response.statusCode = 200;
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ status: "ok" }));
  });
  await new Promise((resolve, reject) => {
    proxyServer.once("error", reject);
    proxyServer.listen(proxyPort, "127.0.0.1", resolve);
  });

  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        API_SERVER_PORT: String(proxyPort),
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "generation-proxy-recovery-browser-"),
  );
  let browser;
  let client;
  let sessionId;
  const privateResume = `Alex Candidate\nFrontend Engineer\n${PRIVATE_BROWSER_INPUT}`;
  const privateJobDescription = `Senior platform engineer ${PRIVATE_BROWSER_INPUT}`;
  const privateMarkers = new RegExp(
    [
      RAW_UPSTREAM_PAYLOAD,
      TEST_API_KEY,
      PRIVATE_BROWSER_INPUT,
      "credential",
      "prompt",
    ].join("|"),
    "i",
  );

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId } = await launchBrowser(
      appUrl,
      browserProfile,
    ));
    const sourceRecords = await seedSourceRecords(client, sessionId);
    await evaluate(
      client,
      sessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) => {
        const store = createLocalStore();
        const job = await store.createJobDescription({
          jdText: ${JSON.stringify(privateJobDescription)},
          parsedResult: {
            requiredKeywords: ["TypeScript", "React"],
            preferredKeywords: ["GraphQL"],
            industry: "Technology",
            seniorityLevel: "Senior",
          },
        });
        await store.saveWorkspaceDraft({
          profileId: ${JSON.stringify(sourceRecords.profileId)},
          resumeId: ${JSON.stringify(sourceRecords.resumeId)},
          jdId: job.id,
          resumeText: ${JSON.stringify(privateResume)},
          jobDescriptionText: ${JSON.stringify(privateJobDescription)},
        });
        return job.id;
      })`,
    );
    await reloadPage(client, sessionId);
    await waitForTestId(client, sessionId, "select-active-profile");
    await evaluate(
      client,
      sessionId,
      `import("/src/lib/provider-settings.ts").then(({ providerSettingsStore }) => {
        providerSettingsStore.save({
          provider: "openai",
          apiKey: ${JSON.stringify(TEST_API_KEY)},
        });
        return true;
      })`,
    );
    await waitForMissingTestId(client, sessionId, "provider-setup-notice");
    await waitForEnabledTestId(
      client,
      sessionId,
      "button-generate-resume",
    );
    await waitForEnabledTestId(
      client,
      sessionId,
      "button-generate-coverLetter",
    );

    for (const type of ["resume", "coverLetter"]) {
      await clickTestId(client, sessionId, `button-generate-${type}`);
      await waitForTestIdText(
        client,
        sessionId,
        `generation-feedback-${type}`,
        "source inputs are still here to retry",
      );
      const failedState = await evaluate(
        client,
        sessionId,
        `(() => {
          const feedback = document.querySelector(
            '[data-testid="generation-feedback-${type}"]',
          );
          const action = document.querySelector(
            '[data-testid="button-generate-${type}"]',
          );
          return {
            text: feedback?.textContent ?? "",
            markup: feedback?.outerHTML ?? "",
            actionText: action?.textContent ?? "",
            actionDisabled:
              action instanceof HTMLButtonElement ? action.disabled : null,
            resumeText:
              document.querySelector('[data-testid="textarea-resume"]')?.value ??
              "",
            jobDescriptionText:
              document.querySelector(
                '[data-testid="textarea-job-description"]',
              )?.value ?? "",
          };
        })()`,
      );
      assert.match(failedState.actionText, /Retry/);
      assert.equal(failedState.actionDisabled, false);
      assert.equal(failedState.resumeText, privateResume);
      assert.equal(failedState.jobDescriptionText, privateJobDescription);
      assert.doesNotMatch(
        `${failedState.text}\n${failedState.markup}`,
        privateMarkers,
        `${type} proxy failure feedback must not expose submitted text or credentials`,
      );
    }

    proxyMode = "success";
    for (const type of ["resume", "coverLetter"]) {
      await clickTestId(client, sessionId, `button-generate-${type}`);
      await waitForTestId(client, sessionId, `textarea-generated-${type}`);
      await waitForTestIdText(
        client,
        sessionId,
        `generation-feedback-${type}`,
        "saved in this browser",
      );
      assert.equal(
        await readGeneratedValue(client, sessionId, type),
        type === "resume"
          ? "Recovered resume after app proxy recovery"
          : "Recovered cover letter after app proxy recovery",
      );
    }

    const savedGenerations = await evaluate(
      client,
      sessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) =>
        (await createLocalStore().listGenerations()).map(({ type, content }) => ({
          type,
          content,
        }))
      )`,
    );
    assert.deepEqual(
      savedGenerations
        .filter(({ type }) => type === "resume" || type === "coverLetter")
        .sort((left, right) => left.type.localeCompare(right.type)),
      [
        {
          type: "coverLetter",
          content: "Recovered cover letter after app proxy recovery",
        },
        {
          type: "resume",
          content: "Recovered resume after app proxy recovery",
        },
      ],
      "both recovered drafts should be saved without a page reload",
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await new Promise((resolve) => proxyServer.close(resolve));
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("keeps real generation and ATS provider retries safe in browser feedback", async () => {
  await runRealProviderGenerationAndAtsScenario("/");
});

test(
  "keeps real generation and ATS privacy safe through every mounted app proxy",
  async () => {
    for (const basePath of SUPPORTED_BASE_PATHS) {
      for (const provider of REAL_PROVIDER_ADAPTERS) {
        await runRealProviderGenerationAndAtsScenario(basePath, provider);
      }
    }
  },
);

test("ignores a delayed real-provider parse after cancellation and retry", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "real-provider-parse-cancel-browser-"),
  );
  let browser;
  let client;
  let sessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId } = await launchBrowser(
      appUrl,
      browserProfile,
    ));
    await seedSourceRecords(client, sessionId);
    await reloadPage(client, sessionId);
    await waitForTestId(client, sessionId, "select-active-profile");
    await installProviderMock(client, sessionId);

    await clickTestId(client, sessionId, "link-settings");
    await waitForTestId(client, sessionId, "input-api-key");
    await setControlValue(client, sessionId, "input-api-key", TEST_API_KEY);
    await clickTestId(client, sessionId, "button-save-settings");
    await waitForPageText(client, sessionId, "Provider settings saved");
    await clickTestId(client, sessionId, "link-back-workspace");
    await waitForTestId(client, sessionId, "button-parse-job-description");

    await setProviderMockModes(client, sessionId, { parseMode: "loading" });
    await setTextarea(
      client,
      sessionId,
      "textarea-job-description",
      "Slow provider role with stale parsing feedback.",
    );
    await clickTestId(client, sessionId, "button-parse-job-description");
    await waitForTestIdText(
      client,
      sessionId,
      "button-parse-job-description",
      "Parsing…",
    );
    await clickTestId(client, sessionId, "button-cancel-job-description");
    await waitForTestIdText(
      client,
      sessionId,
      "job-description-feedback",
      "Parsing canceled.",
    );
    assert.deepEqual(await readProviderMockState(client, sessionId), {
      parseAborted: 1,
      hasDelayedParse: true,
    });

    const laterJobDescription =
      "Later provider role with authoritative TypeScript and React feedback.";
    await setProviderMockModes(client, sessionId, { parseMode: "success" });
    await setTextarea(
      client,
      sessionId,
      "textarea-job-description",
      laterJobDescription,
    );
    await clickTestId(client, sessionId, "button-parse-job-description");
    await waitForTestId(client, sessionId, "parsed-job-description");
    await waitForTestIdText(
      client,
      sessionId,
      "job-description-feedback",
      "parsed and saved",
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="input-jd-industry"]')?.value`,
      ),
      "Technology",
    );

    // Release the canceled response even though its fetch was aborted. The
    // attempt guard must keep this stale provider result from committing.
    await releaseDelayedParse(client, sessionId);
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.deepEqual(await readTextareas(client, sessionId), {
      resume: "Alex Candidate\nFrontend Engineer\nTypeScript and React",
      jobDescription: laterJobDescription,
    });
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="job-description-feedback"]')?.textContent`,
      ),
      "Job description parsed and saved in this browser.",
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="input-jd-industry"]')?.value`,
      ),
      "Technology",
    );
    const persisted = await evaluate(
      client,
      sessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) => {
        const store = createLocalStore();
        return {
          jobs: await store.listJobDescriptions(),
          draft: await store.getWorkspaceDraft(),
        };
      })`,
    );
    assert.equal(persisted.jobs.length, 1);
    assert.equal(persisted.jobs[0].jdText, laterJobDescription);
    assert.equal(persisted.jobs[0].parsedResult.industry, "Technology");
    assert.equal(persisted.draft.jobDescriptionText, laterJobDescription);
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

describe("production guard stages", () => {
test(
  "checks the verified production host through a direct settings deep link",
  {
    skip: VERIFIED_PRODUCTION_URL
      ? false
      : "Set VERIFIED_PRODUCTION_URL for the release smoke check.",
  },
  async () => {
    const settingsUrl = getVerifiedProductionSettingsUrl();
    assert.ok(settingsUrl);

    await withProductionGuardResources(
      async ({ createBrowserProfile, registerBrowser }) => {
        const browserProfile = await createBrowserProfile(
          "live-deep-link-browser",
        );
        let browserSession;
        try {
          browserSession = await launchBrowser(
            settingsUrl.href,
            browserProfile,
          );
          registerBrowser(browserSession);

          // The first navigation is direct to /settings; this second
          // navigation deliberately bypasses browser and HTTP caches.
          await reloadBrowserPage(
            browserSession.client,
            browserSession.sessionId,
          );

          await waitForTestId(
            browserSession.client,
            browserSession.sessionId,
            "input-api-key",
          );
          await waitForTestIdText(
            browserSession.client,
            browserSession.sessionId,
            "status-backend",
            "Backend Ready",
          );

          const routeState = await evaluate(
            browserSession.client,
            browserSession.sessionId,
            `(() => {
              const navigation = performance.getEntriesByType("navigation")[0];
              return {
                pathname: window.location.pathname,
                settingsVisible: Boolean(
                  document.querySelector('[data-testid="input-api-key"]'),
                ),
                navigationStatus: navigation?.responseStatus ?? 200,
              };
            })()`,
          );
          if (routeState.pathname !== "/settings") {
            throw new Error("direct navigation did not remain on /settings");
          }
          if (routeState.navigationStatus !== 200) {
            throw new Error(
              `GET /settings returned HTTP ${routeState.navigationStatus}`,
            );
          }
          if (!routeState.settingsVisible) {
            throw new Error("the Settings app shell was not rendered");
          }

          const health = await evaluate(
            browserSession.client,
            browserSession.sessionId,
            `fetch("/api/healthz", { cache: "no-store" }).then(async (response) => ({
              status: response.status,
              body: await response.json().catch(() => null),
            }))`,
          );
          if (health.status !== 200) {
            throw new Error(`GET /api/healthz returned HTTP ${health.status}`);
          }
          if (health.body?.status !== "ok") {
            throw new Error(
              "GET /api/healthz returned an unexpected response",
            );
          }
        } catch (error) {
          throw new Error(
            `[live deep-link check] /settings failed: ${getSafeLiveDeepLinkFailure(error)}`,
          );
        }
      },
    );
  },
);

test(
  "published saved resume and cover-letter smoke",
  {
    skip:
      !PUBLISHED_SMOKE_READY
        ? "published smoke configuration is not present"
        : false,
  },
  async () => {
    const publishedUrl = getVerifiedPublishedSmokeUrl();
    const browserProfile = await mkdtemp(
      join(tmpdir(), "published-saved-results-smoke-"),
    );
    let browser;
    let client;
    let sessionId;
    const consoleMessages = [];

    try {
      await waitForHttp(publishedUrl);
      ({ browser, client, sessionId } = await launchBrowser(
        publishedUrl.toString(),
        browserProfile,
      ));
      client.listeners.set(
        "Runtime.consoleAPICalled",
        new Set([
          (message) => {
            if (message.sessionId !== sessionId) return;
            consoleMessages.push(
              (message.params.args ?? [])
                .map(
                  (argument) =>
                    argument.value ?? argument.description ?? "",
                )
                .join(" "),
            );
          },
        ]),
      );
      const credentialResponses = await captureProviderCredentialResponses(
        client,
        sessionId,
      );

      await waitForTestId(client, sessionId, "link-settings");
      await clickTestId(client, sessionId, "link-settings");
      await waitForTestId(client, sessionId, "input-api-key-v2");
      await setSelectValue(
        client,
        sessionId,
        "select-provider-v2",
        PUBLISHED_SMOKE_PROVIDER,
      );
      await setControlValue(
        client,
        sessionId,
        "input-api-key-v2",
        PUBLISHED_SMOKE_API_KEY,
      );
      await setControlValue(
        client,
        sessionId,
        "input-model-v2",
        PUBLISHED_SMOKE_MODEL,
      );
      await setControlValue(
        client,
        sessionId,
        "input-base-url-v2",
        PUBLISHED_SMOKE_PROVIDER_BASE_URL,
      );
      await clickTestId(client, sessionId, "button-save-settings");
      await waitForPageText(
        client,
        sessionId,
        "Provider settings saved and encrypted",
      );
      await setControlValue(
        client,
        sessionId,
        "input-provider-profile-name",
        "Published provider smoke updated",
      );
      await clickTestId(client, sessionId, "button-save-settings");
      await waitForPageText(
        client,
        sessionId,
        "Provider settings updated and encrypted",
      );
      await clickTestId(client, sessionId, "link-back-workspace");
      await waitForTestId(client, sessionId, "button-parse-job-description");

      const resumeText =
        "Alex Candidate\nFrontend Engineer\nTypeScript, React, and reliable web products";
      const jobDescription =
        "Senior frontend engineer building reliable TypeScript and React products.";
      await setTextarea(client, sessionId, "textarea-resume", resumeText);
      await clickTestId(client, sessionId, "button-save-resume");
      await waitForTestIdText(
        client,
        sessionId,
        "resume-feedback",
        "Resume saved locally",
      );
      await setTextarea(
        client,
        sessionId,
        "textarea-job-description",
        jobDescription,
      );
      await clickTestId(client, sessionId, "button-parse-job-description");
      await waitForTestId(client, sessionId, "parsed-job-description");
      await waitForTestIdText(
        client,
        sessionId,
        "job-description-feedback",
        "parsed and saved",
      );

      const generatedBeforeReload = {};
      for (const type of ["resume", "coverLetter"]) {
        await clickTestId(client, sessionId, `button-generate-${type}`);
        await waitForTestId(client, sessionId, `textarea-generated-${type}`);
        await waitForTestIdText(
          client,
          sessionId,
          `generation-feedback-${type}`,
          "saved in this browser",
        );
        generatedBeforeReload[type] = await readGeneratedValue(
          client,
          sessionId,
          type,
        );
        assert.equal(
          typeof generatedBeforeReload[type],
          "string",
          `${type} should produce a saved draft`,
        );
        assert.ok(
          generatedBeforeReload[type].trim(),
          `${type} should not be empty`,
        );
      }

      await reloadBrowserPage(client, sessionId);
      await waitForTextareas(client, sessionId, {
        resume: resumeText,
        jobDescription,
      });
      for (const type of ["resume", "coverLetter"]) {
        try {
          await waitForGeneratedValue(
            client,
            sessionId,
            type,
            generatedBeforeReload[type],
          );
        } catch {
          throw new Error(
            `[published smoke] saved ${type} was not visible after a full reload.`,
          );
        }
      }
      await clickTestId(client, sessionId, "link-settings");
      await waitForTestId(client, sessionId, "button-new-provider-profile");
      await clickTestId(client, sessionId, "button-new-provider-profile");
      await waitForTestId(client, sessionId, "input-api-key-v2");
      await setSelectValue(
        client,
        sessionId,
        "select-provider-v2",
        PUBLISHED_SMOKE_PROVIDER,
      );
      await setControlValue(
        client,
        sessionId,
        "input-api-key-v2",
        PUBLISHED_SMOKE_API_KEY,
      );
      await setControlValue(
        client,
        sessionId,
        "input-model-v2",
        PUBLISHED_SMOKE_MODEL,
      );
      await setControlValue(
        client,
        sessionId,
        "input-base-url-v2",
        PUBLISHED_SMOKE_MALFORMED_PROVIDER_BASE_URL,
      );
      await clickTestId(client, sessionId, "button-save-settings");
      await waitForPageText(
        client,
        sessionId,
        "Provider settings saved and encrypted",
      );
      await clickTestId(client, sessionId, "link-back-workspace");
      await waitForTestId(client, sessionId, "button-reset-generated-resume");
      await clickTestId(client, sessionId, "button-reset-generated-resume");
      await waitForTestId(client, sessionId, "button-generate-resume");
      await clickTestId(client, sessionId, "button-generate-resume");
      await waitForTestIdText(
        client,
        sessionId,
        "generation-feedback-resume",
        "The provider returned an invalid response.",
      );
      await waitForTestIdText(
        client,
        sessionId,
        "button-generate-resume",
        "Retry resume",
      );

      const malformedFeedback = await evaluate(
        client,
        sessionId,
        `(() => {
          const feedback = document.querySelector(
            '[data-testid="generation-feedback-resume"]',
          );
          const retry = document.querySelector(
            '[data-testid="button-generate-resume"]',
          );
          return {
            feedback: feedback?.textContent ?? "",
            markup: feedback?.outerHTML ?? "",
            retryText: retry?.textContent ?? "",
            retryDisabled: retry instanceof HTMLButtonElement
              ? retry.disabled
              : null,
          };
        })()`,
      );
      assert.equal(
        malformedFeedback.feedback,
        "The provider returned an invalid response.",
      );
      assert.equal(malformedFeedback.retryDisabled, false);
      assert.equal(
        [
          malformedFeedback.feedback,
          malformedFeedback.markup,
        ].some((value) =>
          [PUBLISHED_SMOKE_API_KEY].some((privateValue) =>
            value.includes(privateValue),
          ),
        ),
        false,
        "credentials must stay out of feedback",
      );
      const pageMarkup = await readPageMarkup(client, sessionId);
      assert.equal(
        [PUBLISHED_SMOKE_API_KEY].some((privateValue) =>
          pageMarkup.includes(privateValue),
        ),
        false,
        "credentials must stay out of the page",
      );
      assert.equal(
        consoleMessages.some(
          (message) =>
            message.includes(PUBLISHED_SMOKE_API_KEY),
        ),
        false,
        "credentials must stay out of browser diagnostics",
      );
      await assertPublishedProviderCredentialResponsesAreSafe(
        credentialResponses,
        [PUBLISHED_SMOKE_API_KEY],
      );
      const browserStorage = await evaluate(
        client,
        sessionId,
        `[
          ...Array.from({ length: localStorage.length }, (_, index) =>
            localStorage.getItem(localStorage.key(index)) ?? ""
          ),
          ...Array.from({ length: sessionStorage.length }, (_, index) =>
            sessionStorage.getItem(sessionStorage.key(index)) ?? ""
          ),
        ].join("\\n")`,
      );
      assert.equal(
        browserStorage.includes(PUBLISHED_SMOKE_API_KEY),
        false,
        "revealed provider credentials must not be persisted in browser storage",
      );
    } finally {
      await client?.close();
      await stopProcess(browser);
      await rm(browserProfile, {
        recursive: true,
        force: true,
        maxRetries: 10,
        retryDelay: 100,
      });
    }
  },
);

test("keeps provider fixture routes unavailable in a production API", async () => {
  const apiPort = await getFreePort();
  const environment = {
    ...process.env,
    PORT: String(apiPort),
    NODE_ENV: "production",
    DRAFTLINE_PROVIDER_FIXTURE: "1",
  };
  await runProductionGuardStep("API build", () =>
    runCommand("pnpm", ["--filter", "@workspace/api-server", "run", "build"], {
      env: environment,
    }, "API build"),
  );

  await withProductionGuardResources(async ({ startProcess }) => {
    const apiProcess = startProcess(
      "pnpm",
      ["--filter", "@workspace/api-server", "run", "start"],
      {
        env: environment,
        detached: true,
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    const getApiDiagnostics = captureProductionOutput(apiProcess, "API server");
    const apiUrl = `http://127.0.0.1:${apiPort}`;
    await runProductionGuardStep(
      "API server",
      () => waitForHttp(`${apiUrl}/api/healthz`),
      getApiDiagnostics,
    );
    const parsedJD = {
      requiredKeywords: ["TypeScript", "React"],
      preferredKeywords: ["GraphQL"],
      industry: "Technology",
      seniorityLevel: "Senior",
    };
    const profile = {
      id: "production-fixture-profile",
      name: "Production Fixture Candidate",
      skills: ["TypeScript"],
      workHistory: [],
      achievements: [],
      education: [],
      createdAt: "2026-09-05T12:00:00.000Z",
      updatedAt: "2026-09-05T12:00:00.000Z",
    };
    const fixtureRequests = [
      {
        operation: "parse-jd",
        body: {
          jdText:
            "This parse fixture route must stay unavailable in production.",
          fixtureMode: "success",
        },
      },
      {
        operation: "generate",
        body: {
          type: "resume",
          profile,
          resumeText: "Production fixture resume source.",
          parsedJD,
          fixtureMode: "success",
        },
      },
      {
        operation: "ats-check",
        body: {
          generatedContent: "Production fixture generated content.",
          parsedJD,
          fixtureMode: "success",
        },
      },
    ];
    assert.deepEqual(
      fixtureRequests.map(({ operation }) => operation).sort(),
      [...PROVIDER_FIXTURE_OPERATIONS].sort(),
      "production fixture guard must explicitly check every fixture operation",
    );

    for (const { operation, body } of fixtureRequests) {
      const response = await runProductionGuardStep("API fixture check", () =>
        fetch(`${apiUrl}/api/provider-fixture/${operation}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
      );
      await runProductionGuardStep("API fixture check", async () => {
        assert.equal(
          response.status,
          404,
          `production fixture route ${operation} should be unavailable`,
        );
        assert.doesNotMatch(
          await response.text(),
          /Fixture tailored resume|Fixture cover letter|Kubernetes|GraphQL|Alex Candidate/,
          `production fixture route ${operation} must not expose fixture payloads`,
        );
      });
    }
  });
});

test("reports safe diagnostics when a production API port is already occupied", async () => {
  const apiPort = await getFreePort();
  const providerConfigurationValues = [
    "startup-openai-provider-credential",
    "startup-anthropic-provider-credential",
    "startup-gemini-provider-credential",
    "startup-mistral-provider-credential",
  ];
  const environment = {
    ...process.env,
    PORT: String(apiPort),
    NODE_ENV: "production",
    OPENAI_API_KEY: providerConfigurationValues[0],
    ANTHROPIC_API_KEY: providerConfigurationValues[1],
    GEMINI_API_KEY: providerConfigurationValues[2],
    MISTRAL_API_KEY: providerConfigurationValues[3],
  };

  await runProductionGuardStep("API build", () =>
    runCommand("pnpm", ["--filter", "@workspace/api-server", "run", "build"], {
      env: environment,
    }, "API build"),
  );

  const occupiedServer = createServer();
  await new Promise((resolve, reject) => {
    occupiedServer.once("error", reject);
    occupiedServer.listen(apiPort, resolve);
  });

  try {
    await withProductionGuardResources(async ({ startProcess }) => {
      const apiProcess = startProcess(
        "pnpm",
        ["--filter", "@workspace/api-server", "run", "start"],
        {
          env: environment,
          detached: true,
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
      const output = [];
      apiProcess.stdout.on("data", (chunk) => output.push(chunk.toString()));
      apiProcess.stderr.on("data", (chunk) => output.push(chunk.toString()));

      await waitForProcessExit(apiProcess);

      const serializedOutput = output.join("");
      assert.equal(
        apiProcess.exitCode,
        1,
        `the colliding API process should exit with code 1:\n${serializedOutput}`,
      );
      const jsonLines = serializedOutput
        .trim()
        .split(/\r?\n/)
        .filter((line) => line.trim().startsWith("{"));
      assert.equal(
        jsonLines.length,
        1,
        `the colliding API should emit one production JSON entry:\n${serializedOutput}`,
      );

      const entry = JSON.parse(jsonLines[0]);
      assert.equal(entry.msg, "Error listening on port");
      assert.equal(entry.port, apiPort);
      assert.deepEqual(entry.err, { type: "request_error" });
      assert.doesNotMatch(serializedOutput, /EADDRINUSE|address already in use/);
      for (const providerConfigurationValue of providerConfigurationValues) {
        assert.doesNotMatch(serializedOutput, new RegExp(providerConfigurationValue));
      }
    });
  } finally {
    await new Promise((resolve, reject) => {
      occupiedServer.close((error) => (error ? reject(error) : resolve()));
    });
  }
});

test("does not render the provider fixture panel in a production frontend", async () => {
  const appPort = await getFreePort();
  const environment = {
    ...process.env,
    BASE_PATH: "/",
    PORT: String(appPort),
    NODE_ENV: "production",
    VITE_DRAFTLINE_PROVIDER_FIXTURE: "1",
  };
  await runProductionGuardStep("frontend build", () =>
    runCommand(
      "pnpm",
      ["--filter", "@workspace/resume-tailoring", "run", "build"],
      { env: environment },
      "frontend build",
    ),
  );

  await withProductionGuardResources(
    async ({ startProcess, createBrowserProfile, registerBrowser }) => {
      const appProcess = startProcess(
        "pnpm",
        ["--filter", "@workspace/resume-tailoring", "run", "serve"],
        {
          env: environment,
          detached: true,
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
      const getFrontendDiagnostics = captureProductionOutput(
        appProcess,
        "frontend server",
      );
      const browserProfile = await createBrowserProfile(
        "production-fixture-browser",
      );
      const appUrl = `http://127.0.0.1:${appPort}/`;
      await runProductionGuardStep(
        "frontend server",
        () => waitForHttp(appUrl),
        getFrontendDiagnostics,
      );
      await runProductionGuardStep(
        "browser check",
        async () => {
          const browserSession = await launchBrowser(appUrl, browserProfile);
          registerBrowser(browserSession);
          await waitForTestId(
            browserSession.client,
            browserSession.sessionId,
            "textarea-resume",
          );
          assert.equal(
            await evaluate(
              browserSession.client,
              browserSession.sessionId,
              `!document.querySelector('[data-testid="provider-fixture-panel"]')`,
            ),
            true,
          );
          assert.equal(
            await evaluate(
              browserSession.client,
              browserSession.sessionId,
              `document.body.textContent.includes("Local provider fixture")`,
            ),
            false,
          );
        },
        getFrontendDiagnostics,
      );
    },
  );
});

test("connects a production frontend to the production API through its proxy", async () => {
  const apiPort = await getFreePort();
  const appPort = await getFreePort();
  const apiEnvironment = {
    ...process.env,
    PORT: String(apiPort),
    NODE_ENV: "production",
    DRAFTLINE_PROVIDER_FIXTURE: "1",
  };
  const appEnvironment = {
    ...process.env,
    BASE_PATH: "/",
    PORT: String(appPort),
    API_SERVER_PORT: String(apiPort),
    NODE_ENV: "production",
    VITE_DRAFTLINE_PROVIDER_FIXTURE: "1",
  };
  await runProductionGuardStep("API build", () =>
    runCommand("pnpm", ["--filter", "@workspace/api-server", "run", "build"], {
      env: apiEnvironment,
    }, "API build"),
  );
  await runProductionGuardStep("frontend build", () =>
    runCommand(
      "pnpm",
      ["--filter", "@workspace/resume-tailoring", "run", "build"],
      { env: appEnvironment },
      "frontend build",
    ),
  );

  await withProductionGuardResources(
    async ({ startProcess, createBrowserProfile, registerBrowser }) => {
      const apiProcess = startProcess(
        "pnpm",
        ["--filter", "@workspace/api-server", "run", "start"],
        {
          env: apiEnvironment,
          detached: true,
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
      const getApiDiagnostics = captureProductionOutput(
        apiProcess,
        "API server",
      );
      const appProcess = startProcess(
        "pnpm",
        ["--filter", "@workspace/resume-tailoring", "run", "serve"],
        {
          env: appEnvironment,
          detached: true,
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
      const getFrontendDiagnostics = captureProductionOutput(
        appProcess,
        "frontend server",
      );
      const browserProfile = await createBrowserProfile(
        "production-proxy-browser",
      );

      const apiUrl = `http://127.0.0.1:${apiPort}`;
      const appUrl = `http://127.0.0.1:${appPort}/`;
      await runProductionGuardStep(
        "API server",
        () => waitForHttp(`${apiUrl}/api/healthz`),
        getApiDiagnostics,
      );
      await runProductionGuardStep(
        "frontend server",
        () => waitForHttp(appUrl),
        getFrontendDiagnostics,
      );
      await runProductionGuardStep("browser check", async () => {
        const browserSession = await launchBrowser(appUrl, browserProfile);
        registerBrowser(browserSession);
        await waitForTestIdText(
          browserSession.client,
          browserSession.sessionId,
          "status-backend",
          "Backend Ready",
        );

        const proxiedResponses = await evaluate(
          browserSession.client,
          browserSession.sessionId,
          `Promise.all([
          fetch("/api/healthz").then(async (response) => ({
            status: response.status,
            body: await response.json(),
          })),
          fetch("/api/provider-fixture/parse-jd", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              jdText: "This fixture route must stay unavailable in production.",
              fixtureMode: "success",
            }),
          }).then(async (response) => ({
            status: response.status,
            body: await response.text(),
          })),
        ])`,
        );
        assert.deepEqual(proxiedResponses[0], {
          status: 200,
          body: { status: "ok" },
        });
        assert.equal(proxiedResponses[1].status, 404);
        assert.doesNotMatch(
          proxiedResponses[1].body,
          /Fixture tailored resume/,
        );
      });
    },
  );
});

test("keeps mounted routes and every production asset working after a refresh", async () => {
  for (const [runIndex, basePath] of SUPPORTED_BASE_PATHS.entries()) {
    const apiPort = await getFreePort();
    const appPort = await getFreePort();
    const normalizedBasePath = basePath.endsWith("/")
      ? basePath
      : `${basePath}/`;
    const buildOutputDir = await mkdtemp(
      join(tmpdir(), `mounted-production-build-${runIndex}-`),
    );
    const apiEnvironment = {
      ...process.env,
      PORT: String(apiPort),
      NODE_ENV: "production",
    };
    const appEnvironment = {
      ...process.env,
      BASE_PATH: basePath,
      BUILD_OUTPUT_DIR: buildOutputDir,
      PORT: String(appPort),
      API_SERVER_PORT: String(apiPort),
      NODE_ENV: "production",
    };

    try {
      await runCommand(
        "pnpm",
        ["--filter", "@workspace/api-server", "run", "build"],
        { env: apiEnvironment },
        `API build for BASE_PATH "${basePath}"`,
      );
      await runCommand(
        "pnpm",
        ["--filter", "@workspace/resume-tailoring", "run", "build"],
        { env: appEnvironment },
        `frontend build for BASE_PATH "${basePath}"`,
      );

      await withProductionGuardResources(
    async ({ startProcess, createBrowserProfile, registerBrowser }) => {
      const apiProcess = startProcess(
        "pnpm",
        ["--filter", "@workspace/api-server", "run", "start"],
        {
          env: apiEnvironment,
          detached: true,
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
      const getApiDiagnostics = captureProductionOutput(
        apiProcess,
        "API server",
      );
      const appProcess = startProcess(
        "pnpm",
        ["--filter", "@workspace/resume-tailoring", "run", "serve"],
        {
          env: appEnvironment,
          detached: true,
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
      const getFrontendDiagnostics = captureProductionOutput(
        appProcess,
        "frontend server",
      );
      const browserProfile = await createBrowserProfile(
        "mounted-production-proxy-browser",
      );

      const apiUrl = `http://127.0.0.1:${apiPort}`;
      const appUrl = `http://127.0.0.1:${appPort}${normalizedBasePath}`;
      const nestedAppUrl = `${appUrl}settings`;
      await runProductionGuardStep(
        "API server",
        () => waitForHttp(`${apiUrl}/api/healthz`),
        getApiDiagnostics,
      );
      await runProductionGuardStep(
        "frontend server",
        () => waitForHttp(appUrl),
        getFrontendDiagnostics,
      );
      await assertMountedProductionAssets(appUrl, basePath);
      const browserCheck = async () => {
        // Open the supported route directly so this covers the server fallback
        // as well as client-side routing below a non-root Vite base.
        const browserSession = await launchBrowser(
          nestedAppUrl,
          browserProfile,
        );
        registerBrowser(browserSession);
        await waitForTestIdText(
          browserSession.client,
          browserSession.sessionId,
          "status-backend",
          "Backend Ready",
        );
        await waitForPageText(
          browserSession.client,
          browserSession.sessionId,
          "Keep the connection in your hands.",
        );

        const mountedRoute = await evaluate(
          browserSession.client,
          browserSession.sessionId,
          `(async () => ({
            pathname: window.location.pathname,
            settingsVisible: document.body.textContent.includes(
              "Keep the connection in your hands.",
            ),
            backendReadyVisible: (() => {
              const element = document.querySelector(
                '[data-testid="status-backend"]',
              );
              return Boolean(element && element.getClientRects().length > 0);
            })(),
            health: await fetch("/api/healthz").then(async (response) => ({
              status: response.status,
              body: await response.json(),
            })),
          }))()`,
        );
        assert.deepEqual(mountedRoute, {
          pathname: `${normalizedBasePath}settings`,
          settingsVisible: true,
          backendReadyVisible: true,
          health: {
            status: 200,
            body: { status: "ok" },
          },
        });

        const loaded = waitForEvent(
          browserSession.client,
          "Page.loadEventFired",
          browserSession.sessionId,
        );
        await browserSession.client.send(
          "Page.reload",
          { ignoreCache: true },
          browserSession.sessionId,
        );
        await loaded;
        await waitForTestIdText(
          browserSession.client,
          browserSession.sessionId,
          "status-backend",
          "Backend Ready",
        );
        await waitForPageText(
          browserSession.client,
          browserSession.sessionId,
          "Keep the connection in your hands.",
        );

        const refreshedRoute = await evaluate(
          browserSession.client,
          browserSession.sessionId,
          `(() => ({
            pathname: window.location.pathname,
            settingsVisible: document.body.textContent.includes(
              "Keep the connection in your hands.",
            ),
            backendReadyVisible: (() => {
              const element = document.querySelector(
                '[data-testid="status-backend"]',
              );
              return Boolean(
                element &&
                  element.textContent.includes("Backend Ready") &&
                  element.getClientRects().length > 0,
              );
            })(),
          }))()`,
        );
        assert.deepEqual(refreshedRoute, {
          pathname: `${normalizedBasePath}settings`,
          settingsVisible: true,
          backendReadyVisible: true,
        });

        await clickTestId(
          browserSession.client,
          browserSession.sessionId,
          "link-back-workspace",
        );
        await waitForTestIdText(
          browserSession.client,
          browserSession.sessionId,
          "status-backend",
          "Backend Ready",
        );
        await waitForPageText(
          browserSession.client,
          browserSession.sessionId,
          "A quiet place to bring your experience and a role into focus.",
        );
        const linkedWorkspace = await evaluate(
          browserSession.client,
          browserSession.sessionId,
          `(() => ({
            pathname: window.location.pathname,
            workspaceVisible: document.body.textContent.includes(
              "A quiet place to bring your experience and a role into focus.",
            ),
            backendReadyVisible: (() => {
              const element = document.querySelector(
                '[data-testid="status-backend"]',
              );
              return Boolean(
                element &&
                  element.textContent.includes("Backend Ready") &&
                  element.getClientRects().length > 0,
              );
            })(),
          }))()`,
        );
        assert.deepEqual(linkedWorkspace, {
          pathname: normalizedBasePath,
          workspaceVisible: true,
          backendReadyVisible: true,
        });

        await clickTestId(
          browserSession.client,
          browserSession.sessionId,
          "link-library",
        );
        await waitForTestIdText(
          browserSession.client,
          browserSession.sessionId,
          "status-backend",
          "Backend Ready",
        );
        await waitForPageText(
          browserSession.client,
          browserSession.sessionId,
          "Keep the useful parts close.",
        );
        const linkedLibrary = await evaluate(
          browserSession.client,
          browserSession.sessionId,
          `(() => ({
            pathname: window.location.pathname,
            libraryVisible: document.body.textContent.includes(
              "Keep the useful parts close.",
            ),
            backendReadyVisible: (() => {
              const element = document.querySelector(
                '[data-testid="status-backend"]',
              );
              return Boolean(
                element &&
                  element.textContent.includes("Backend Ready") &&
                  element.getClientRects().length > 0,
              );
            })(),
          }))()`,
        );
        assert.deepEqual(linkedLibrary, {
          pathname: `${normalizedBasePath}library`,
          libraryVisible: true,
          backendReadyVisible: true,
        });
        await new Promise((resolve) => setTimeout(resolve, 100));
        await navigateBrowserHistory(
          browserSession.client,
          browserSession.sessionId,
          "back",
        );
        await reloadBrowserPage(
          browserSession.client,
          browserSession.sessionId,
        );
        await waitForTestIdText(
          browserSession.client,
          browserSession.sessionId,
          "status-backend",
          "Backend Ready",
        );
        await waitForPageText(
          browserSession.client,
          browserSession.sessionId,
          "A quiet place to bring your experience and a role into focus.",
        );
        const historyBackWorkspaceFromLibrary = await evaluate(
          browserSession.client,
          browserSession.sessionId,
          `(() => ({
            pathname: window.location.pathname,
            workspaceVisible: document.body.textContent.includes(
              "A quiet place to bring your experience and a role into focus.",
            ),
            backendReadyVisible: (() => {
              const element = document.querySelector(
                '[data-testid="status-backend"]',
              );
              return Boolean(
                element &&
                  element.textContent.includes("Backend Ready") &&
                  element.getClientRects().length > 0,
              );
            })(),
          }))()`,
        );
        assert.deepEqual(historyBackWorkspaceFromLibrary, {
          pathname: normalizedBasePath,
          workspaceVisible: true,
          backendReadyVisible: true,
        });

        await navigateBrowserHistory(
          browserSession.client,
          browserSession.sessionId,
          "forward",
        );
        await reloadBrowserPage(
          browserSession.client,
          browserSession.sessionId,
        );
        await waitForTestIdText(
          browserSession.client,
          browserSession.sessionId,
          "status-backend",
          "Backend Ready",
        );
        await waitForPageText(
          browserSession.client,
          browserSession.sessionId,
          "Keep the useful parts close.",
        );
        const historyForwardLibrary = await evaluate(
          browserSession.client,
          browserSession.sessionId,
          `(() => ({
            pathname: window.location.pathname,
            libraryVisible: document.body.textContent.includes(
              "Keep the useful parts close.",
            ),
            backendReadyVisible: (() => {
              const element = document.querySelector(
                '[data-testid="status-backend"]',
              );
              return Boolean(
                element &&
                  element.textContent.includes("Backend Ready") &&
                  element.getClientRects().length > 0,
              );
            })(),
          }))()`,
        );
        assert.deepEqual(historyForwardLibrary, {
          pathname: `${normalizedBasePath}library`,
          libraryVisible: true,
          backendReadyVisible: true,
        });

        await clickTestId(
          browserSession.client,
          browserSession.sessionId,
          "link-back-workspace",
        );
        await waitForTestIdText(
          browserSession.client,
          browserSession.sessionId,
          "status-backend",
          "Backend Ready",
        );
        await waitForPageText(
          browserSession.client,
          browserSession.sessionId,
          "A quiet place to bring your experience and a role into focus.",
        );

        await clickTestId(
          browserSession.client,
          browserSession.sessionId,
          "link-settings",
        );
        await waitForTestIdText(
          browserSession.client,
          browserSession.sessionId,
          "status-backend",
          "Backend Ready",
        );
        await waitForPageText(
          browserSession.client,
          browserSession.sessionId,
          "Keep the connection in your hands.",
        );
        const linkedSettings = await evaluate(
          browserSession.client,
          browserSession.sessionId,
          `(() => ({
            pathname: window.location.pathname,
            settingsVisible: document.body.textContent.includes(
              "Keep the connection in your hands.",
            ),
            backendReadyVisible: (() => {
              const element = document.querySelector(
                '[data-testid="status-backend"]',
              );
              return Boolean(
                element &&
                  element.textContent.includes("Backend Ready") &&
                  element.getClientRects().length > 0,
              );
            })(),
          }))()`,
        );
        assert.deepEqual(linkedSettings, {
          pathname: `${normalizedBasePath}settings`,
          settingsVisible: true,
          backendReadyVisible: true,
        });

        await navigateBrowserHistory(
          browserSession.client,
          browserSession.sessionId,
          "back",
        );
        await waitForTestIdText(
          browserSession.client,
          browserSession.sessionId,
          "status-backend",
          "Backend Ready",
        );
        await waitForPageText(
          browserSession.client,
          browserSession.sessionId,
          "A quiet place to bring your experience and a role into focus.",
        );
        const historyBackWorkspace = await evaluate(
          browserSession.client,
          browserSession.sessionId,
          `(() => ({
            pathname: window.location.pathname,
            workspaceVisible: document.body.textContent.includes(
              "A quiet place to bring your experience and a role into focus.",
            ),
            backendReadyVisible: (() => {
              const element = document.querySelector(
                '[data-testid="status-backend"]',
              );
              return Boolean(
                element &&
                  element.textContent.includes("Backend Ready") &&
                  element.getClientRects().length > 0,
              );
            })(),
          }))()`,
        );
        assert.deepEqual(historyBackWorkspace, {
          pathname: normalizedBasePath,
          workspaceVisible: true,
          backendReadyVisible: true,
        });

        await navigateBrowserHistory(
          browserSession.client,
          browserSession.sessionId,
          "forward",
        );
        await waitForTestIdText(
          browserSession.client,
          browserSession.sessionId,
          "status-backend",
          "Backend Ready",
        );
        await waitForPageText(
          browserSession.client,
          browserSession.sessionId,
          "Keep the connection in your hands.",
        );
        const historyForwardSettings = await evaluate(
          browserSession.client,
          browserSession.sessionId,
          `(() => ({
            pathname: window.location.pathname,
            settingsVisible: document.body.textContent.includes(
              "Keep the connection in your hands.",
            ),
            backendReadyVisible: (() => {
              const element = document.querySelector(
                '[data-testid="status-backend"]',
              );
              return Boolean(
                element &&
                  element.textContent.includes("Backend Ready") &&
                  element.getClientRects().length > 0,
              );
            })(),
          }))()`,
        );
        assert.deepEqual(historyForwardSettings, {
          pathname: `${normalizedBasePath}settings`,
          settingsVisible: true,
          backendReadyVisible: true,
        });
      };
      browserCheck.failureContext = `BASE_PATH "${basePath}" | page URL "${nestedAppUrl}"`;
      await runProductionGuardStep("browser check", browserCheck);
      },
    );
    } finally {
      await rm(buildOutputDir, {
        recursive: true,
        force: true,
        maxRetries: 10,
        retryDelay: 100,
      });
    }
  }
});
});

test("closes provider-gated actions after reset and reload", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "provider-reset-browser-"),
  );
  let browser;
  let client;
  let sessionId;
  const consoleMessages = [];

  const readProviderGateState = () =>
    evaluate(
      client,
      sessionId,
      `(() => {
        const text = (testId) =>
          document.querySelector('[data-testid="' + testId + '"]')?.textContent
            ?.replace(/\\s+/g, " ")
            .trim() ?? null;
        const disabled = (testId) =>
          document.querySelector('[data-testid="' + testId + '"]')?.disabled ?? null;
        return {
          setupNotice: text("provider-setup-notice"),
          parseDisabled: disabled("button-parse-job-description"),
          generateResumeDisabled: disabled("button-generate-resume"),
          generateCoverLetterDisabled: disabled("button-generate-coverLetter"),
          atsResumeDisabled: disabled("button-analyze-ats-resume"),
          atsCoverLetterDisabled: disabled("button-analyze-ats-coverLetter"),
          resumeSaveDisabled: disabled("button-save-resume"),
        };
      })()`,
    );

  const assertProviderSetupGate = async ({
    atsResumeDisabled = null,
    atsCoverLetterDisabled = null,
    generateResumeDisabled = true,
    generateCoverLetterDisabled = true,
  } = {}) => {
    assert.deepEqual(await readProviderGateState(), {
      setupNotice:
        "Provider setup is required before parsing a role, generating drafts, or checking ATS fit.Open Settings",
      parseDisabled: true,
      generateResumeDisabled,
      generateCoverLetterDisabled,
      atsResumeDisabled,
      atsCoverLetterDisabled,
      resumeSaveDisabled: false,
    });
  };

  try {
    await waitForHttp(`http://127.0.0.1:${appPort}/`);
    ({ browser, client, sessionId } = await launchBrowser(
      `http://127.0.0.1:${appPort}/`,
      browserProfile,
    ));
    client.listeners.set(
      "Runtime.consoleAPICalled",
      new Set([
        (message) => {
          if (message.sessionId !== sessionId) return;
          consoleMessages.push(
            (message.params.args ?? [])
              .map((argument) => argument.value ?? argument.description ?? "")
              .join(" "),
          );
        },
      ]),
    );

    await seedSourceRecords(client, sessionId);
    await reloadPage(client, sessionId);
    await waitForTestId(client, sessionId, "select-active-profile");
    await installProviderMock(client, sessionId);
    await waitForTestId(client, sessionId, "provider-setup-notice");

    const privateResume = `Alex Candidate\nFrontend Engineer\n${PRIVATE_BROWSER_INPUT}`;
    const privateJobDescription = `Senior platform engineer ${PRIVATE_BROWSER_INPUT}`;
    await setTextarea(client, sessionId, "textarea-resume", privateResume);
    await clickTestId(client, sessionId, "button-save-resume");
    await waitForTestIdText(
      client,
      sessionId,
      "resume-feedback",
      "Resume saved locally",
    );
    await assertProviderSetupGate();

    // Saving settings removes the setup gate in the current tab and enables
    // all provider-backed actions without putting the key in browser storage.
    await clickTestId(client, sessionId, "link-settings");
    await waitForTestId(client, sessionId, "input-api-key");
    await setControlValue(client, sessionId, "input-api-key", TEST_API_KEY);
    await clickTestId(client, sessionId, "button-save-settings");
    await waitForPageText(client, sessionId, "Provider settings saved");
    await clickTestId(client, sessionId, "link-back-workspace");
    await waitForTestId(client, sessionId, "button-parse-job-description");
    await setTextarea(
      client,
      sessionId,
      "textarea-job-description",
      privateJobDescription,
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="provider-setup-notice"]') === null`,
      ),
      true,
    );
    assert.deepEqual(await readProviderGateState(), {
      setupNotice: null,
      parseDisabled: false,
      generateResumeDisabled: true,
      generateCoverLetterDisabled: true,
      atsResumeDisabled: null,
      atsCoverLetterDisabled: null,
      resumeSaveDisabled: false,
    });

    await clickTestId(client, sessionId, "button-parse-job-description");
    await waitForTestId(client, sessionId, "parsed-job-description");
    await waitForTestIdText(
      client,
      sessionId,
      "job-description-feedback",
      "parsed and saved",
    );
    await clickTestId(client, sessionId, "button-generate-resume");
    await waitForTestId(client, sessionId, "textarea-generated-resume");
    await waitForTestIdText(
      client,
      sessionId,
      "generation-feedback-resume",
      "saved in this browser",
    );
    await clickTestId(client, sessionId, "button-analyze-ats-resume");
    await waitForTestIdText(
      client,
      sessionId,
      "ats-feedback-resume",
      "saved with this draft",
    );
    const libraryRecordIdsBeforeReset = await evaluate(
      client,
      sessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) => {
        const store = createLocalStore();
        const [profiles, resumes, jobs, generations] = await Promise.all([
          store.listProfiles(),
          store.listResumes(),
          store.listJobDescriptions(),
          store.listGenerations(),
        ]);
        return {
          profiles: profiles.map(({ id }) => id).sort(),
          resumes: resumes.map(({ id }) => id).sort(),
          jobs: jobs.map(({ id }) => id).sort(),
          generations: generations.map(({ id, type, atsReport }) => ({
            id,
            type,
            atsReport: atsReport
              ? {
                  matchScore: atsReport.matchScore,
                  missingCriticalCount: atsReport.missingCritical.length,
                  missingPreferredCount: atsReport.missingPreferred.length,
                  inferredIndustryGapsCount:
                    atsReport.inferredIndustryGaps.length,
                }
              : null,
          })).sort((left, right) => left.id.localeCompare(right.id)),
        };
      })`,
    );
    assert.ok(libraryRecordIdsBeforeReset.profiles.length > 0);
    assert.ok(libraryRecordIdsBeforeReset.resumes.length > 0);
    assert.ok(libraryRecordIdsBeforeReset.jobs.length > 0);
    assert.ok(libraryRecordIdsBeforeReset.generations.length > 0);
    assert.deepEqual(
      libraryRecordIdsBeforeReset.generations.map(({ type, atsReport }) => ({
        type,
        atsReport,
      })),
      [
        {
          type: "resume",
          atsReport: {
            matchScore: 87,
            missingCriticalCount: 1,
            missingPreferredCount: 1,
            inferredIndustryGapsCount: 1,
          },
        },
      ],
      "the generated result must save its ATS report before provider reset",
    );

    // A reset can also happen while this workspace is still mounted (for
    // example, from another settings surface). Provider-operation feedback
    // must disappear immediately, while the locally saved draft remains.
    await evaluate(
      client,
      sessionId,
      `import("/src/lib/provider-settings.ts").then(({ providerSettingsStore }) => providerSettingsStore.reset())`,
    );
    await waitForTestId(client, sessionId, "provider-setup-notice");
    for (const testId of [
      "job-description-feedback",
      "generation-feedback-resume",
      "ats-feedback-resume",
    ]) {
      await waitForMissingTestId(client, sessionId, testId);
    }
    await waitForTestId(client, sessionId, "textarea-generated-resume");
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="button-analyze-ats-resume"]')?.disabled`,
      ),
      true,
    );
    await clickTestId(client, sessionId, "link-settings");
    await waitForTestId(client, sessionId, "input-api-key");
    await setControlValue(client, sessionId, "input-api-key", TEST_API_KEY);
    await clickTestId(client, sessionId, "button-save-settings");
    await waitForPageText(client, sessionId, "Provider settings saved");
    await clickTestId(client, sessionId, "link-back-workspace");
    await waitForTestId(client, sessionId, "button-parse-job-description");

    // Reset from Settings, return to the same workspace, and verify that
    // parse, the still-available cover-letter generation action, and ATS all
    // close immediately while local resume storage remains usable.
    await clickTestId(client, sessionId, "link-settings");
    await waitForTestId(client, sessionId, "button-reset-settings");
    await clickTestId(client, sessionId, "button-reset-settings");
    await waitForPageText(client, sessionId, "Provider settings reset");
    await clickTestId(client, sessionId, "link-back-workspace");
    await waitForTestId(client, sessionId, "provider-setup-notice");
    await waitForTestId(client, sessionId, "button-analyze-ats-resume");
    await assertProviderSetupGate({
      generateResumeDisabled: null,
      atsResumeDisabled: true,
    });

    await setTextarea(
      client,
      sessionId,
      "textarea-resume",
      `${privateResume}\nUpdated after provider reset`,
    );
    await clickTestId(client, sessionId, "button-save-resume");
    await waitForTestIdText(
      client,
      sessionId,
      "resume-feedback",
      "Resume saved locally",
    );

    // A real reload must not resurrect the transient key. The locally saved
    // generated result and ATS control restore from IndexedDB, but remain
    // disabled because provider credentials are tab-memory only.
    await reloadPage(client, sessionId, {
      resumeText: `${privateResume}\nUpdated after provider reset`,
      jobDescriptionText: privateJobDescription,
    });
    await waitForTestId(client, sessionId, "provider-setup-notice");
    await waitForTestId(client, sessionId, "textarea-generated-resume");
    await waitForTestId(client, sessionId, "button-analyze-ats-resume");
    await assertProviderSetupGate({
      generateResumeDisabled: null,
      atsResumeDisabled: true,
    });
    await clickTestId(client, sessionId, "button-save-resume");
    await waitForTestIdText(
      client,
      sessionId,
      "resume-feedback",
      "Resume saved locally",
    );
    const libraryRecordIdsAfterReload = await evaluate(
      client,
      sessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) => {
        const store = createLocalStore();
        const [profiles, resumes, jobs, generations] = await Promise.all([
          store.listProfiles(),
          store.listResumes(),
          store.listJobDescriptions(),
          store.listGenerations(),
        ]);
        return {
          profiles: profiles.map(({ id }) => id).sort(),
          resumes: resumes.map(({ id }) => id).sort(),
          jobs: jobs.map(({ id }) => id).sort(),
          generations: generations.map(({ id, type, atsReport }) => ({
            id,
            type,
            atsReport: atsReport
              ? {
                  matchScore: atsReport.matchScore,
                  missingCriticalCount: atsReport.missingCritical.length,
                  missingPreferredCount: atsReport.missingPreferred.length,
                  inferredIndustryGapsCount:
                    atsReport.inferredIndustryGaps.length,
                }
              : null,
          })).sort((left, right) => left.id.localeCompare(right.id)),
        };
      })`,
    );
    assert.deepEqual(
      libraryRecordIdsAfterReload,
      libraryRecordIdsBeforeReset,
      "provider reset and reload must preserve every saved library record",
    );
    assert.deepEqual(
      libraryRecordIdsAfterReload.generations,
      libraryRecordIdsBeforeReset.generations,
      "provider reset and reload must preserve each saved ATS report",
    );

    // Provider credentials are transient, but the saved library is local
    // history. Visit every tab after the reload so the browser coverage checks
    // the user-visible restoration path as well as the IndexedDB records.
    await clickTestId(client, sessionId, "link-library");
    await waitForTestId(client, sessionId, "button-new-profile");
    await waitForTestId(
      client,
      sessionId,
      `button-edit-profile-${libraryRecordIdsAfterReload.profiles[0]}`,
    );
    await clickTestId(client, sessionId, "library-tab-resumes");
    await waitForTestId(
      client,
      sessionId,
      `button-edit-resume-${libraryRecordIdsAfterReload.resumes[0]}`,
    );
    await clickTestId(client, sessionId, "library-tab-jobs");
    await waitForTestId(
      client,
      sessionId,
      `button-use-job-${libraryRecordIdsAfterReload.jobs[0]}`,
    );
    await clickTestId(client, sessionId, "library-tab-generations");
    await waitForTestId(
      client,
      sessionId,
      `button-use-generation-${libraryRecordIdsAfterReload.generations[0].id}`,
    );
    await clickTestId(
      client,
      sessionId,
      `button-use-generation-${libraryRecordIdsAfterReload.generations[0].id}`,
    );
    await clickTestId(client, sessionId, "link-back-workspace");
    await waitForTestId(client, sessionId, "textarea-generated-resume");
    await waitForTestId(client, sessionId, "ats-report");
    assert.deepEqual(
      await evaluate(
        client,
        sessionId,
        `(() => ({
          score: document.querySelector(
            '[data-testid="ats-report"] [role="progressbar"]',
          )?.getAttribute("aria-valuenow") ?? null,
          savedLocally: Array.from(
            document.querySelectorAll('[data-testid="ats-panel-resume"] span'),
          ).some((element) => element.textContent?.trim() === "Saved locally"),
        }))()`,
      ),
      { score: "87", savedLocally: true },
      "the restored generated result must show its saved ATS report",
    );

    const pageMarkup = await readPageMarkup(client, sessionId);
    assert.equal(pageMarkup.includes(TEST_API_KEY), false);
    assert.equal(
      consoleMessages.some(
        (message) =>
          message.includes(TEST_API_KEY) ||
          message.includes(PRIVATE_BROWSER_INPUT),
      ),
      false,
      "browser diagnostics must not expose provider keys or source text",
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("keeps provider settings isolated between open tabs while sharing drafts", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "provider-tab-isolation-browser-"),
  );
  let browser;
  let client;
  let firstSessionId;
  let secondSessionId;
  const consoleMessages = [];
  const privateResume = `Alex Candidate\nFrontend Engineer\n${PRIVATE_BROWSER_INPUT}`;

  const readProviderGateState = (sessionId) =>
    evaluate(
      client,
      sessionId,
      `(() => {
        const setupNotice = document.querySelector(
          '[data-testid="provider-setup-notice"]',
        );
        return {
          setupNotice: setupNotice?.textContent?.replace(/\\s+/g, " ").trim() ?? null,
        };
      })()`,
    );

  const assertProviderGate = async (sessionId, ready) => {
    const state = await readProviderGateState(sessionId);
    if (ready) {
      assert.equal(state.setupNotice, null);
    } else {
      assert.equal(
        state.setupNotice,
        "Provider setup is required before parsing a role, generating drafts, or checking ATS fit.Open Settings",
      );
    }
  };

  const readVisibleFeedback = (sessionId) =>
    evaluate(
      client,
      sessionId,
      `Array.from(document.querySelectorAll('[role="alert"], [role="status"]'))
        .map((element) => element.textContent ?? "")
        .join("\\n")`,
    );

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({
      browser,
      client,
      sessionId: firstSessionId,
    } = await launchBrowser(appUrl, browserProfile));
    client.listeners.set(
      "Runtime.consoleAPICalled",
      new Set([
        (message) => {
          if (
            message.sessionId !== firstSessionId &&
            message.sessionId !== secondSessionId
          ) {
            return;
          }
          consoleMessages.push(
            (message.params.args ?? [])
              .map((argument) => argument.value ?? argument.description ?? "")
              .join(" "),
          );
        },
      ]),
    );

    await seedSourceRecords(client, firstSessionId);
    await reloadPage(client, firstSessionId);
    await waitForTestId(client, firstSessionId, "select-active-profile");
    await setTextarea(client, firstSessionId, "textarea-resume", privateResume);
    await clickTestId(client, firstSessionId, "button-save-resume");
    await waitForTestIdText(
      client,
      firstSessionId,
      "resume-feedback",
      "Resume saved locally",
    );

    ({ sessionId: secondSessionId } = await openBrowserTab(client, appUrl));
    await waitForTestId(client, secondSessionId, "select-active-profile");
    await waitForTextareas(client, secondSessionId, {
      resume: privateResume,
      jobDescription: "",
    });
    await assertProviderGate(firstSessionId, false);
    await assertProviderGate(secondSessionId, false);

    // A save in the first tab opens only its provider gate. The second tab
    // still sees the shared draft, but must not inherit the transient key.
    await clickTestId(client, firstSessionId, "link-settings");
    await waitForTestId(client, firstSessionId, "input-api-key");
    await setControlValue(
      client,
      firstSessionId,
      "input-api-key",
      TEST_API_KEY,
    );
    await clickTestId(client, firstSessionId, "button-save-settings");
    await waitForPageText(client, firstSessionId, "Provider settings saved");
    await clickTestId(client, firstSessionId, "link-back-workspace");
    await waitForTestId(client, firstSessionId, "button-parse-job-description");
    await assertProviderGate(firstSessionId, true);
    await assertProviderGate(secondSessionId, false);

    // The second tab can establish different transient access without
    // changing the first tab's active provider gate.
    await clickTestId(client, secondSessionId, "link-settings");
    await waitForTestId(client, secondSessionId, "input-api-key");
    await setSelectValue(
      client,
      secondSessionId,
      "select-provider",
      "anthropic",
    );
    await setControlValue(
      client,
      secondSessionId,
      "input-api-key",
      SECOND_TEST_API_KEY,
    );
    await clickTestId(client, secondSessionId, "button-save-settings");
    await waitForPageText(client, secondSessionId, "Provider settings saved");
    await clickTestId(client, secondSessionId, "link-back-workspace");
    await waitForTestId(
      client,
      secondSessionId,
      "button-parse-job-description",
    );
    await assertProviderGate(firstSessionId, true);
    await assertProviderGate(secondSessionId, true);

    // Resetting the first tab removes the shared profiles, so the second tab
    // must not keep silently usable provider access.
    await clickTestId(client, firstSessionId, "link-settings");
    await waitForTestId(client, firstSessionId, "button-reset-settings");
    await clickTestId(client, firstSessionId, "button-reset-settings");
    await waitForPageText(client, firstSessionId, "Provider settings reset");
    await clickTestId(client, firstSessionId, "link-back-workspace");
    await waitForTestId(client, firstSessionId, "provider-setup-notice");
    await assertProviderGate(firstSessionId, false);
    await waitForTestId(client, secondSessionId, "provider-setup-notice");
    await assertProviderGate(secondSessionId, false);

    // Reconnect the first tab, then reset the second one to cover both
    // directions while confirming the other tab is also revoked.
    await clickTestId(client, firstSessionId, "link-settings");
    await waitForTestId(client, firstSessionId, "input-api-key");
    await setControlValue(
      client,
      firstSessionId,
      "input-api-key",
      TEST_API_KEY,
    );
    await clickTestId(client, firstSessionId, "button-save-settings");
    await waitForPageText(client, firstSessionId, "Provider settings saved");
    await clickTestId(client, firstSessionId, "link-back-workspace");
    await waitForTestId(client, firstSessionId, "button-parse-job-description");
    await assertProviderGate(firstSessionId, true);

    await clickTestId(client, secondSessionId, "link-settings");
    await waitForTestId(client, secondSessionId, "button-reset-settings");
    await clickTestId(client, secondSessionId, "button-reset-settings");
    await waitForPageText(client, secondSessionId, "Provider settings reset");
    await clickTestId(client, secondSessionId, "link-back-workspace");
    await waitForTestId(client, secondSessionId, "provider-setup-notice");
    await waitForTestId(client, firstSessionId, "provider-setup-notice");
    await assertProviderGate(firstSessionId, false);
    await assertProviderGate(secondSessionId, false);

    // Provider changes must not clear or expose the shared local resume draft.
    assert.deepEqual(await readTextareas(client, firstSessionId), {
      resume: privateResume,
      jobDescription: "",
    });
    assert.deepEqual(await readTextareas(client, secondSessionId), {
      resume: privateResume,
      jobDescription: "",
    });

    for (const sessionId of [firstSessionId, secondSessionId]) {
      const feedback = await readVisibleFeedback(sessionId);
      assert.doesNotMatch(
        feedback,
        new RegExp(
          `${TEST_API_KEY}|${SECOND_TEST_API_KEY}|${PRIVATE_BROWSER_INPUT}`,
        ),
        "visible feedback must not expose provider keys or private source text",
      );
      const pageMarkup = await readPageMarkup(client, sessionId);
      assert.doesNotMatch(
        pageMarkup,
        new RegExp(`${TEST_API_KEY}|${SECOND_TEST_API_KEY}`),
        "rendered markup must not expose provider keys",
      );
    }
    assert.equal(
      consoleMessages.some((message) =>
        new RegExp(
          `${TEST_API_KEY}|${SECOND_TEST_API_KEY}|${PRIVATE_BROWSER_INPUT}`,
        ).test(message),
      ),
      false,
      "browser diagnostics must not expose provider keys or private source text",
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("revokes provider access in every open tab when browser data is cleared", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "provider-browser-clear-browser-"),
  );
  let browser;
  let client;
  let firstSessionId;
  let secondSessionId;
  const consoleMessages = [];
  const firstProfileName = "Browser-clear primary";
  const secondProfileName = "Browser-clear secondary";

  const readProviderStorage = (sessionId) =>
    evaluate(
      client,
      sessionId,
      `(() => {
        const metadata = localStorage.getItem("draftline-provider-settings");
        const parsedMetadata = metadata ? JSON.parse(metadata) : null;
        return {
          metadata,
          profileIds:
            parsedMetadata?.profiles?.map((profile) => profile.id) ?? [],
          profileNames:
            parsedMetadata?.profiles?.map((profile) => profile.name) ?? [],
          persistentKeys: localStorage.getItem("draftline-provider-settings:keys"),
        };
      })()`,
    );

  const readBrowserExposure = (sessionId) =>
    evaluate(
      client,
      sessionId,
      `(() => ({
        url: location.href,
        referrer: document.referrer,
        historyState: JSON.stringify(history.state),
        visibleText: document.body.textContent ?? "",
        markup: document.documentElement.outerHTML,
        localStorage: Object.values(localStorage).join("\\n"),
        sessionStorage: Object.values(sessionStorage).join("\\n"),
      }))()`,
    );

  const readProviderControls = (sessionId) =>
    evaluate(
      client,
      sessionId,
      `(() => {
        const disabled = (testId) =>
          document.querySelector('[data-testid="' + testId + '"]')?.disabled ?? null;
        return {
          setupNotice: document.querySelector('[data-testid="provider-setup-notice"]') !== null,
          parseDisabled: disabled("button-parse-job-description"),
          generateResumeDisabled: disabled("button-generate-resume"),
          generateCoverLetterDisabled: disabled("button-generate-coverLetter"),
          atsResumeDisabled: disabled("button-analyze-ats-resume"),
          atsCoverLetterDisabled: disabled("button-analyze-ats-coverLetter"),
        };
      })()`,
    );

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({
      browser,
      client,
      sessionId: firstSessionId,
    } = await launchBrowser(appUrl, browserProfile));
    client.listeners.set(
      "Runtime.consoleAPICalled",
      new Set([
        (message) => {
          if (
            message.sessionId !== firstSessionId &&
            message.sessionId !== secondSessionId
          ) {
            return;
          }
          consoleMessages.push(
            (message.params.args ?? [])
              .map((argument) => argument.value ?? argument.description ?? "")
              .join(" "),
          );
        },
      ]),
    );

    await waitForTestId(client, firstSessionId, "link-settings");
    await clickTestId(client, firstSessionId, "link-settings");
    await waitForTestId(client, firstSessionId, "input-provider-profile-name");
    await setControlValue(
      client,
      firstSessionId,
      "input-provider-profile-name",
      firstProfileName,
    );
    await setControlValue(
      client,
      firstSessionId,
      "input-api-key-v2",
      TEST_API_KEY,
    );
    await clickTestId(client, firstSessionId, "button-save-settings");
    await waitForPageText(client, firstSessionId, "AI profile saved");

    ({ sessionId: secondSessionId } = await openBrowserTab(client, appUrl));
    await waitForTestId(client, secondSessionId, "link-settings");
    await clickTestId(client, secondSessionId, "link-settings");
    await waitForPageText(client, secondSessionId, firstProfileName);
    await waitForPageText(client, secondSessionId, "openai · ••••••••");
    await setControlValue(
      client,
      secondSessionId,
      "input-api-key-v2",
      SECOND_TEST_API_KEY,
    );
    await clickTestId(client, secondSessionId, "button-save-settings");
    await waitForPageText(client, secondSessionId, "AI profile updated");

    // Add a second saved profile while both settings tabs are open. Each tab
    // must retain its own keys for both profiles before the browser-wide clear.
    await clickTestId(client, firstSessionId, "button-new-provider-profile");
    await setControlValue(
      client,
      firstSessionId,
      "input-provider-profile-name",
      secondProfileName,
    );
    await setControlValue(
      client,
      firstSessionId,
      "input-api-key-v2",
      SECOND_TEST_API_KEY,
    );
    await clickTestId(client, firstSessionId, "button-save-settings");
    await waitForPageText(client, firstSessionId, "AI profile saved");
    await waitForPageText(client, secondSessionId, secondProfileName);
    await waitForPageText(client, secondSessionId, "openai · ••••••••");

    const firstStorageBeforeClear = await readProviderStorage(firstSessionId);
    const secondStorageBeforeClear = await readProviderStorage(secondSessionId);
    assert.equal(
      firstStorageBeforeClear.profileIds.length,
      2,
      "the first tab must have two saved provider profiles before the clear",
    );
    assert.deepEqual(
      [...firstStorageBeforeClear.profileNames].sort(),
      [firstProfileName, secondProfileName].sort(),
      "the first tab must retain both saved provider profile names before the clear",
    );
    assert.equal(
      secondStorageBeforeClear.profileIds.length,
      2,
      "the second tab must have two saved provider profiles before the clear",
    );
    assert.deepEqual(
      secondStorageBeforeClear.profileIds,
      firstStorageBeforeClear.profileIds,
      "both tabs must have the same shared provider profiles before the clear",
    );
    for (const [tabName, storage] of [
      ["first", firstStorageBeforeClear],
      ["second", secondStorageBeforeClear],
    ]) {
      assert.match(
        storage.metadata ?? "",
        new RegExp(`${firstProfileName}|${secondProfileName}`),
        `${tabName} tab must have provider metadata before the clear`,
      );
      assert.match(
        storage.persistentKeys ?? "",
        new RegExp(TEST_API_KEY),
        `${tabName} tab must have its first persistent provider key before the clear`,
      );
      assert.match(
        storage.persistentKeys ?? "",
        new RegExp(SECOND_TEST_API_KEY),
        `${tabName} tab must have its second persistent provider key before the clear`,
      );
    }

    await clickTestId(client, firstSessionId, "link-back-workspace");
    await clickTestId(client, secondSessionId, "link-back-workspace");
    await waitForTestId(client, firstSessionId, "button-parse-job-description");
    await waitForTestId(
      client,
      secondSessionId,
      "button-parse-job-description",
    );
    await setControlValue(
      client,
      firstSessionId,
      "textarea-job-description",
      "Senior platform engineer",
    );
    await setControlValue(
      client,
      secondSessionId,
      "textarea-job-description",
      "Senior platform engineer",
    );
    await waitForMissingTestId(client, firstSessionId, "provider-setup-notice");
    await waitForMissingTestId(
      client,
      secondSessionId,
      "provider-setup-notice",
    );
    assert.equal(
      (await readProviderControls(firstSessionId)).parseDisabled,
      false,
      "the first tab must have provider-backed parsing enabled before the clear",
    );
    assert.equal(
      (await readProviderControls(secondSessionId)).parseDisabled,
      false,
      "the second tab must have provider-backed parsing enabled before the clear",
    );

    // Hold a provider response in the first workspace tab. Clearing browser
    // data from another open tab must revoke the request before its response
    // is released, rather than merely disabling the visible controls.
    await installProviderMock(client, firstSessionId);
    await setProviderMockModes(client, firstSessionId, {
      parseMode: "loading",
    });
    await clickTestId(client, firstSessionId, "button-parse-job-description");
    await waitForTestIdText(
      client,
      firstSessionId,
      "button-parse-job-description",
      "Parsing…",
    );

    const {
      sessionId: clearingSessionId,
      targetId: clearingTargetId,
    } = await openBrowserTab(client, appUrl);
    await waitForTestId(client, clearingSessionId, "textarea-resume");
    await evaluate(client, clearingSessionId, `localStorage.clear(); true`);
    await client.send("Target.closeTarget", { targetId: clearingTargetId });
    await waitForTestId(client, firstSessionId, "provider-setup-notice");
    await waitForTestId(client, secondSessionId, "provider-setup-notice");

    await releaseDelayedParse(client, firstSessionId);
    const lateParseState = await evaluate(
      client,
      firstSessionId,
      `new Promise((resolve) => setTimeout(async () => {
        const { listJobDescriptions } = await import("/src/lib/indexed-db.ts");
        resolve({
          parsedVisible:
            document.querySelector('[data-testid="parsed-job-description"]') !== null,
          feedback: document.querySelector('[data-testid="job-description-feedback"]')?.textContent ?? null,
          bodyText: document.body.textContent ?? "",
          jobDescriptionCount: (await listJobDescriptions()).length,
        });
      }, 100))`,
    );
    assert.equal(
      lateParseState.parsedVisible,
      false,
      "a late provider parse must not render stale parsed job details",
    );
    assert.equal(
      lateParseState.feedback,
      null,
      "a late provider parse must not restore success or failure feedback",
    );
    assert.doesNotMatch(
      lateParseState.bodyText,
      /StaleKeyword|StalePreference|Stale Industry/,
      "stale provider parse content must stay out of the workspace",
    );
    assert.equal(
      lateParseState.jobDescriptionCount,
      0,
      "a late provider parse must not create a saved job description",
    );

    await clickTestId(client, firstSessionId, "link-settings");
    await clickTestId(client, secondSessionId, "link-settings");
    await waitForTestId(client, firstSessionId, "button-new-provider-profile");
    await waitForTestId(client, secondSessionId, "button-new-provider-profile");

    for (const sessionId of [firstSessionId, secondSessionId]) {
      for (const profileId of firstStorageBeforeClear.profileIds) {
        await waitForMissingTestId(
          client,
          sessionId,
          `button-select-provider-profile-${profileId}`,
        );
      }
      await waitForTestId(client, sessionId, "button-new-provider-profile");
      const storageAfterClear = await readProviderStorage(sessionId);
      assert.equal(storageAfterClear.metadata, null);
      assert.deepEqual(storageAfterClear.profileIds, []);
      assert.deepEqual(storageAfterClear.profileNames, []);
      assert.equal(storageAfterClear.persistentKeys, null);
    }

    await clickTestId(client, firstSessionId, "link-back-workspace");
    await clickTestId(client, secondSessionId, "link-back-workspace");
    await waitForTestId(client, firstSessionId, "provider-setup-notice");
    await waitForTestId(client, secondSessionId, "provider-setup-notice");
    for (const sessionId of [firstSessionId, secondSessionId]) {
      const controls = await readProviderControls(sessionId);
      assert.equal(controls.setupNotice, true);
      assert.equal(
        controls.parseDisabled,
        true,
        "clearing browser data must disable provider-backed parsing",
      );
      for (const [control, disabled] of [
        ["generate resume", controls.generateResumeDisabled],
        ["generate cover letter", controls.generateCoverLetterDisabled],
        ["resume ATS", controls.atsResumeDisabled],
        ["cover-letter ATS", controls.atsCoverLetterDisabled],
      ]) {
        if (disabled !== null) {
          assert.equal(
            disabled,
            true,
            `clearing browser data must disable the ${control} control`,
          );
        }
      }

      const exposure = await readBrowserExposure(sessionId);
      const deletedMetadata = new RegExp(
        [
          firstProfileName,
          secondProfileName,
          ...firstStorageBeforeClear.profileIds,
          TEST_API_KEY,
          SECOND_TEST_API_KEY,
        ].join("|"),
      );
      assert.doesNotMatch(
        `${exposure.url}\n${exposure.referrer}\n${exposure.historyState}`,
        deletedMetadata,
        "URLs and browser history must not retain provider keys or deleted metadata",
      );
      assert.doesNotMatch(
        `${exposure.visibleText}\n${exposure.markup}`,
        deletedMetadata,
        "visible text and rendered markup must not retain provider keys or deleted metadata",
      );
      assert.doesNotMatch(
        `${exposure.localStorage}\n${exposure.sessionStorage}`,
        deletedMetadata,
        "browser storage must not retain provider keys or deleted metadata",
      );
    }
    assert.equal(
      consoleMessages.some((message) =>
        new RegExp(
          [
            firstProfileName,
            secondProfileName,
            ...firstStorageBeforeClear.profileIds,
            TEST_API_KEY,
            SECOND_TEST_API_KEY,
          ].join("|"),
        ).test(message),
      ),
      false,
      "browser diagnostics must not retain provider keys or deleted metadata",
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("keeps remote provider credentials out of browser surfaces across refresh, rotation, and deletion", async () => {
  const apiPort = await getFreePort();
  const appPort = await getFreePort();
  const upstreamRequests = [];
  const upstreamServer = createHttpServer((request, response) => {
    const chunks = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => {
      upstreamRequests.push({
        authorization: request.headers.authorization,
        body: Buffer.concat(chunks).toString("utf8"),
        url: request.url,
      });
      response.statusCode = 200;
      response.setHeader("content-type", "application/json");
      response.end(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  requiredKeywords: ["TypeScript"],
                  preferredKeywords: ["React"],
                  industry: "Technology",
                  seniorityLevel: "Senior",
                }),
              },
            },
          ],
        }),
      );
    });
  });
  await new Promise((resolve, reject) => {
    upstreamServer.once("error", reject);
    upstreamServer.listen(0, "127.0.0.1", resolve);
  });
  const upstreamPort = upstreamServer.address().port;
  const apiProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/api-server", "run", "dev"],
    {
      env: {
        ...process.env,
        PORT: String(apiPort),
        NODE_ENV: "development",
        SESSION_SECRET:
          process.env.SESSION_SECRET ??
          "task-562-browser-test-session-secret-that-is-long-enough",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        API_SERVER_PORT: String(apiPort),
        NODE_ENV: "development",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "remote-provider-credential-browser-"),
  );
  const secondBrowserProfile = await mkdtemp(
    join(tmpdir(), "remote-provider-credential-second-browser-"),
  );
  let browser;
  let secondBrowser;
  let client;
  let secondClient;
  let sessionId;
  let secondSessionId;
  const firstApiKey = "browser-credential-primary-562";
  const rotatedApiKey = "browser-credential-rotated-562";
  const secondApiKey = "browser-credential-secondary-562";
  const secondRotatedApiKey = "browser-credential-secondary-rotated-562";
  const profileName = "Mounted credential smoke profile";
  const secondProfileName = "Mounted secondary credential smoke profile";
  const revealFailureFlag = "draftline-test-fail-next-provider-reveal";
  const consoleMessages = [];
  let firstCredentialResponses;
  let secondCredentialResponses;

  const readCredentialExposure = (browserClient = client, browserSessionId = sessionId) =>
    evaluate(
      browserClient,
      browserSessionId,
      `(() => ({
        url: location.href,
        referrer: document.referrer,
        historyState: JSON.stringify(history.state),
        localStorage: Array.from({ length: localStorage.length }, (_, index) =>
          localStorage.getItem(localStorage.key(index)) ?? ""
        ).join("\\n"),
        sessionStorage: Array.from({ length: sessionStorage.length }, (_, index) =>
          sessionStorage.getItem(sessionStorage.key(index)) ?? ""
        ).join("\\n"),
        visibleText: document.body.textContent ?? "",
        markup: document.documentElement.outerHTML,
      }))()`,
    );

  const assertCredentialIsPrivate = async (
    label,
    browserClient = client,
    browserSessionId = sessionId,
  ) => {
    const exposure = await readCredentialExposure(browserClient, browserSessionId);
    const navigation = [
      exposure.url,
      exposure.referrer,
      exposure.historyState,
    ].join("\n");
    const browserContent = [
      exposure.localStorage,
      exposure.sessionStorage,
      exposure.visibleText,
      exposure.markup,
    ].join("\n");
    assert.doesNotMatch(
      navigation,
      new RegExp(
        `${firstApiKey}|${rotatedApiKey}|${secondApiKey}|${secondRotatedApiKey}`,
      ),
      `${label}: provider keys must stay out of navigation state`,
    );
    assert.doesNotMatch(
      browserContent,
      new RegExp(
        `${firstApiKey}|${rotatedApiKey}|${secondApiKey}|${secondRotatedApiKey}`,
      ),
      `${label}: provider keys must stay out of browser storage and rendered content`,
    );
  };

  const credentialStorageFields = [
    "apiKey",
    "ciphertext",
    "iv",
    "tag",
    "ownerId",
    "encryptionVersion",
    "encryptionStatus",
  ];
  const hasObjectKey = (value, field) => {
    if (Array.isArray(value)) {
      return value.some((item) => hasObjectKey(item, field));
    }
    if (typeof value !== "object" || value === null) return false;
    return Object.entries(value).some(
      ([key, child]) => key === field || hasObjectKey(child, field),
    );
  };
  const assertCredentialResponsesAreSafe = async (
    label,
    capture,
    requiredOperations = ["list", "create", "update"],
  ) => {
    await capture.flush();
    const relevantResponses = capture.responses.filter(({ operation }) =>
      ["list", "create", "update", "reveal"].includes(operation),
    );
    for (const operation of requiredOperations) {
      assert.equal(
        relevantResponses.some((response) => response.operation === operation),
        true,
        `${label}: a ${operation} response must be captured`,
      );
    }

    let plaintextBoundaryObserved = false;
    for (const response of relevantResponses) {
      assert.equal(
        typeof response.body,
        "string",
        `${label}: ${response.operation} response body must be readable for inspection`,
      );
      const body = response.body ?? "";
      const hasKnownPlaintext = [
        firstApiKey,
        rotatedApiKey,
        secondApiKey,
        secondRotatedApiKey,
      ].some((key) => body.includes(key));
      if (hasKnownPlaintext) {
        plaintextBoundaryObserved = true;
        assert.equal(
          response.operation,
          "reveal",
          `${label}: plaintext provider keys may only cross the reveal boundary`,
        );
      }
      if (response.operation === "reveal") continue;

      let parsed;
      try {
        parsed = JSON.parse(body);
      } catch {
        parsed = undefined;
      }
      assert.equal(
        parsed !== undefined,
        true,
        `${label}: ${response.operation} response must be valid JSON metadata`,
      );
      for (const field of credentialStorageFields) {
        assert.equal(
          hasObjectKey(parsed, field),
          false,
          `${label}: ${response.operation} response must not include ${field}`,
        );
      }
      for (const key of [
        firstApiKey,
        rotatedApiKey,
        secondApiKey,
        secondRotatedApiKey,
      ]) {
        assert.equal(
          body.includes(key),
          false,
          `${label}: ${response.operation} response must not include a provider key`,
        );
      }
    }
    assert.equal(
      plaintextBoundaryObserved,
      true,
      `${label}: a successful reveal must be the only observed plaintext boundary`,
    );
  };

  const readClientIdentity = (browserClient, browserSessionId) =>
    evaluate(
      browserClient,
      browserSessionId,
      `localStorage.getItem("draftline-provider-client-id")`,
    );

  const profileIdFromSettings = (browserClient, browserSessionId) =>
    evaluate(
      browserClient,
      browserSessionId,
      `document
        .querySelector('[data-testid^="button-select-provider-profile-"]')
        ?.getAttribute("data-testid")
        ?.replace("button-select-provider-profile-", "") ?? null`,
    );

  const assertCrossOwnerAttemptsAreDenied = async (
    browserClient,
    browserSessionId,
    credentialId,
    expectedOwnCredentialId,
  ) => {
    const responses = await evaluate(
      browserClient,
      browserSessionId,
      `Promise.all([
        fetch("/api/provider-credentials", {
          headers: {
            "X-Draftline-Client-Id":
              localStorage.getItem("draftline-provider-client-id") ?? "",
          },
        }).then(async (response) => ({
          operation: "list",
          status: response.status,
          body: await response.text(),
        })),
        fetch("/api/provider-credentials/${encodeURIComponent(credentialId)}/reveal", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Draftline-Client-Id":
              localStorage.getItem("draftline-provider-client-id") ?? "",
          },
          body: "{}",
        }).then(async (response) => ({
          operation: "reveal",
          status: response.status,
          body: await response.text(),
        })),
        fetch("/api/provider-credentials/${encodeURIComponent(credentialId)}", {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            "X-Draftline-Client-Id":
              localStorage.getItem("draftline-provider-client-id") ?? "",
          },
          body: JSON.stringify({
            apiKey: ${JSON.stringify(secondRotatedApiKey)},
          }),
        }).then(async (response) => ({
          operation: "rotate",
          status: response.status,
          body: await response.text(),
        })),
        fetch("/api/provider-credentials/${encodeURIComponent(credentialId)}", {
          method: "DELETE",
          headers: {
            "X-Draftline-Client-Id":
              localStorage.getItem("draftline-provider-client-id") ?? "",
          },
        }).then(async (response) => ({
          operation: "delete",
          status: response.status,
          body: await response.text(),
        })),
      ])`,
    );
    assert.deepEqual(
      responses.map(({ operation, status }) => [operation, status]),
      [
        ["list", 200],
        ["reveal", 404],
        ["rotate", 404],
        ["delete", 404],
      ],
      "a browser owner must not access another browser owner's provider credential",
    );
    const listedCredentials = JSON.parse(responses[0].body);
    assert.equal(
      listedCredentials.some(({ id }) => id === credentialId),
      false,
      "the second browser must not list the first browser's provider credential",
    );
    if (expectedOwnCredentialId) {
      assert.deepEqual(
        listedCredentials.map(({ id }) => id),
        [expectedOwnCredentialId],
        "the second browser list must contain only its own provider credential",
      );
    } else {
      assert.deepEqual(
        listedCredentials,
        [],
        "the second browser must start with no provider credentials",
      );
    }
    assert.doesNotMatch(
      responses.map(({ body }) => body).join("\n"),
      new RegExp(
        `${firstApiKey}|${rotatedApiKey}|${secondApiKey}|${secondRotatedApiKey}`,
      ),
      "cross-owner credential responses must not expose provider keys",
    );
  };

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(`http://127.0.0.1:${apiPort}/api/healthz`);
    await waitForHttp(appUrl);
    ({ browser, client, sessionId } = await launchBrowser(
      appUrl,
      browserProfile,
      `(() => {
        const realFetch = window.fetch.bind(window);
        window.fetch = (...args) => {
          const input = args[0];
          const url = typeof input === "string" ? input : input?.url ?? "";
          if (
            localStorage.getItem(${JSON.stringify(revealFailureFlag)}) === "1" &&
            url.includes("/provider-credentials/") &&
            url.endsWith("/reveal")
          ) {
            localStorage.removeItem(${JSON.stringify(revealFailureFlag)});
            return Promise.reject(new Error("simulated reveal failure"));
          }
          return realFetch(...args);
        };
      })()`,
    ));
    const captureConsoleMessages = (browserClient, browserSessionId) => {
      browserClient.listeners.set(
        "Runtime.consoleAPICalled",
        new Set([
          (message) => {
            if (message.sessionId !== browserSessionId) return;
            consoleMessages.push(
              (message.params.args ?? [])
                .map((argument) => argument.value ?? argument.description ?? "")
                .join(" "),
            );
          },
        ]),
      );
    };
    captureConsoleMessages(client, sessionId);
    firstCredentialResponses = await captureProviderCredentialResponses(
      client,
      sessionId,
    );

    await seedSourceRecords(client, sessionId);
    await reloadPage(client, sessionId);
    await waitForTestId(client, sessionId, "select-active-profile");
    await clickTestId(client, sessionId, "link-settings");
    await waitForTestId(client, sessionId, "input-provider-profile-name");
    await setControlValue(
      client,
      sessionId,
      "input-provider-profile-name",
      profileName,
    );
    await setControlValue(client, sessionId, "input-api-key-v2", firstApiKey);
    await setControlValue(
      client,
      sessionId,
      "input-base-url",
      `http://127.0.0.1:${upstreamPort}`,
    );
    await setControlValue(client, sessionId, "input-model", "fixture-model");
    await clickTestId(client, sessionId, "button-save-settings");
    await waitForPageText(
      client,
      sessionId,
      "Provider settings saved and encrypted in the database.",
    );
    await assertCredentialIsPrivate("after create");
    const firstCredentialId = await profileIdFromSettings(client, sessionId);
    assert.match(
      firstCredentialId ?? "",
      /^[a-f0-9]{32}$/,
      "the first browser must receive a saved provider credential id",
    );

    ({
      browser: secondBrowser,
      client: secondClient,
      sessionId: secondSessionId,
    } = await launchBrowser(appUrl, secondBrowserProfile));
    captureConsoleMessages(secondClient, secondSessionId);
    secondCredentialResponses = await captureProviderCredentialResponses(
      secondClient,
      secondSessionId,
    );
    const firstClientId = await readClientIdentity(client, sessionId);
    const secondClientId = await readClientIdentity(secondClient, secondSessionId);
    assert.match(
      firstClientId ?? "",
      /^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$/,
      "the first mounted browser must have a valid provider client identity",
    );
    assert.match(
      secondClientId ?? "",
      /^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$/,
      "the second mounted browser must have a valid provider client identity",
    );
    assert.notEqual(
      firstClientId,
      secondClientId,
      "separate browser profiles must use different provider client identities",
    );

    await waitForTestId(secondClient, secondSessionId, "link-settings");
    await clickTestId(secondClient, secondSessionId, "link-settings");
    await waitForTestId(
      secondClient,
      secondSessionId,
      "input-provider-profile-name",
    );
    await assertCrossOwnerAttemptsAreDenied(
      secondClient,
      secondSessionId,
      firstCredentialId,
    );
    await assertCredentialIsPrivate(
      "second browser before creating its own profile",
      secondClient,
      secondSessionId,
    );

    await evaluate(
      client,
      sessionId,
      `localStorage.setItem(${JSON.stringify(revealFailureFlag)}, "1"); true`,
    );
    await reloadBrowserPage(client, sessionId);
    await waitForPageText(client, sessionId, profileName);
    await waitForPageText(client, sessionId, "simulated reveal failure");
    await assertCredentialIsPrivate("after failed reveal");

    await clickTestId(client, sessionId, "button-refresh-provider-profiles");
    await waitForPageText(
      client,
      sessionId,
      "Saved AI profiles restored securely.",
    );
    await waitForPageText(client, sessionId, "openai · ••••••••");
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="input-api-key-v2"]')?.value`,
      ),
      "",
      "revealing a saved credential must not repopulate the password input",
    );
    await assertCredentialIsPrivate("after reveal recovery");

    await clickTestId(client, sessionId, "link-back-workspace");
    await waitForTestId(client, sessionId, "button-parse-job-description");
    await setTextarea(
      client,
      sessionId,
      "textarea-job-description",
      "Senior frontend engineer building reliable TypeScript and React products.",
    );
    await clickTestId(client, sessionId, "button-parse-job-description");
    await waitForTestId(client, sessionId, "parsed-job-description");
    await waitForTestIdText(
      client,
      sessionId,
      "job-description-feedback",
      "parsed and saved",
    );
    assert.equal(
      upstreamRequests.at(-1)?.authorization,
      `Bearer ${firstApiKey}`,
      "the request after refresh must use the revealed in-memory credential",
    );
    assert.doesNotMatch(
      upstreamRequests.at(-1)?.body ?? "",
      new RegExp(`${firstApiKey}|${rotatedApiKey}`),
      "provider keys must not be copied into the upstream request body",
    );
    await assertCredentialIsPrivate("after request");

    await clickTestId(client, sessionId, "link-settings");
    await waitForTestId(client, sessionId, "input-api-key-v2");
    await setControlValue(client, sessionId, "input-api-key-v2", rotatedApiKey);
    await clickTestId(client, sessionId, "button-save-settings");
    await waitForPageText(
      client,
      sessionId,
      "Provider settings updated and encrypted in the database.",
    );
    await assertCredentialIsPrivate("after rotation");

    await setControlValue(
      secondClient,
      secondSessionId,
      "input-provider-profile-name",
      secondProfileName,
    );
    await setControlValue(
      secondClient,
      secondSessionId,
      "input-api-key-v2",
      secondApiKey,
    );
    await setControlValue(
      secondClient,
      secondSessionId,
      "input-base-url",
      `http://127.0.0.1:${upstreamPort}`,
    );
    await setControlValue(
      secondClient,
      secondSessionId,
      "input-model",
      "fixture-model",
    );
    await clickTestId(secondClient, secondSessionId, "button-save-settings");
    await waitForPageText(
      secondClient,
      secondSessionId,
      "Provider settings saved and encrypted in the database.",
    );
    const secondCredentialId = await profileIdFromSettings(
      secondClient,
      secondSessionId,
    );
    assert.match(
      secondCredentialId ?? "",
      /^[a-f0-9]{32}$/,
      "the second browser must receive its own saved provider credential id",
    );
    assert.notEqual(
      firstCredentialId,
      secondCredentialId,
      "separate browser owners must receive separate provider credential ids",
    );
    await assertCrossOwnerAttemptsAreDenied(
      secondClient,
      secondSessionId,
      firstCredentialId,
      secondCredentialId,
    );
    await assertCredentialIsPrivate(
      "second browser after creating its own profile",
      secondClient,
      secondSessionId,
    );

    await clickTestId(secondClient, secondSessionId, "link-back-workspace");
    await waitForTestId(
      secondClient,
      secondSessionId,
      "button-parse-job-description",
    );
    await setTextarea(
      secondClient,
      secondSessionId,
      "textarea-job-description",
      "Senior data platform engineer building reliable TypeScript and React products.",
    );
    await clickTestId(
      secondClient,
      secondSessionId,
      "button-parse-job-description",
    );
    await waitForTestId(
      secondClient,
      secondSessionId,
      "parsed-job-description",
    );
    await waitForTestIdText(
      secondClient,
      secondSessionId,
      "job-description-feedback",
      "parsed and saved",
    );
    assert.equal(
      upstreamRequests.at(-1)?.authorization,
      `Bearer ${secondApiKey}`,
      "the second browser request must use only its own revealed in-memory credential",
    );
    assert.doesNotMatch(
      upstreamRequests.at(-1)?.body ?? "",
      new RegExp(
        `${firstApiKey}|${rotatedApiKey}|${secondApiKey}|${secondRotatedApiKey}`,
      ),
      "provider keys must not be copied into the second browser's upstream request body",
    );
    await assertCredentialIsPrivate(
      "second browser after provider request",
      secondClient,
      secondSessionId,
    );

    await clickTestId(client, sessionId, "link-back-workspace");
    await waitForTestId(client, sessionId, "button-parse-job-description");
    await setTextarea(
      client,
      sessionId,
      "textarea-job-description",
      "Senior platform engineer building reliable TypeScript and React products.",
    );
    await clickTestId(client, sessionId, "button-parse-job-description");
    await waitForTestIdText(
      client,
      sessionId,
      "job-description-feedback",
      "parsed and saved",
    );
    assert.equal(
      upstreamRequests.at(-1)?.authorization,
      `Bearer ${rotatedApiKey}`,
      "the next request must use the rotated in-memory credential",
    );
    await assertCredentialIsPrivate("first browser after rotation request");
    await assertCredentialIsPrivate(
      "second browser after first browser rotation request",
      secondClient,
      secondSessionId,
    );

    await clickTestId(client, sessionId, "link-settings");
    await waitForTestId(client, sessionId, "input-provider-profile-name");
    const deleteButton = await evaluate(
      client,
      sessionId,
      `document.querySelector('[data-testid^="button-delete-provider-profile-"]')?.getAttribute("data-testid")`,
    );
    assert.match(deleteButton ?? "", /^button-delete-provider-profile-/);
    await clickTestId(client, sessionId, deleteButton);
    await evaluate(
      client,
      sessionId,
      `new Promise((resolve, reject) => {
        const deadline = Date.now() + 20000;
        const check = () => {
          const text = document.body.textContent ?? "";
          if (text.includes("Provider credential deleted.")) {
            resolve(true);
            return;
          }
          if (Date.now() >= deadline) {
            reject(new Error("Timed out waiting for provider deletion feedback."));
            return;
          }
          setTimeout(check, 100);
        };
        check();
      })`,
    );
    await waitForMissingTestId(
      client,
      sessionId,
      deleteButton.replace("button-delete-provider-profile-", "button-select-provider-profile-"),
    );
    await assertCredentialIsPrivate("after deletion");
    await assertCredentialIsPrivate(
      "second browser after first browser deletion",
      secondClient,
      secondSessionId,
    );
    await assertCredentialResponsesAreSafe(
      "first browser credential responses",
      firstCredentialResponses,
    );
    await assertCredentialResponsesAreSafe(
      "second browser credential responses",
      secondCredentialResponses,
      ["list", "create"],
    );
    assert.equal(
      consoleMessages.some((message) =>
        new RegExp(
          `${firstApiKey}|${rotatedApiKey}|${secondApiKey}|${secondRotatedApiKey}`,
        ).test(message),
      ),
      false,
      "browser diagnostics must not expose provider keys",
    );
  } finally {
    await client?.close();
    await secondClient?.close();
    await stopProcess(browser);
    await stopProcess(secondBrowser);
    await stopProcess(appProcess);
    await stopProcess(apiProcess);
    await new Promise((resolve) => upstreamServer.close(resolve));
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
    await rm(secondBrowserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("restores saved provider profiles after reload and in a new tab", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "provider-profile-refresh-browser-"),
  );
  let browser;
  let client;
  let firstSessionId;
  let secondSessionId;
  const consoleMessages = [];
  const profileName = "Refresh-safe OpenAI";

  const readProviderProfileStorage = (sessionId) =>
    evaluate(
      client,
      sessionId,
      `(() => ({
        url: location.href,
        referrer: document.referrer,
        historyState: JSON.stringify(history.state),
        metadata: localStorage.getItem("draftline-provider-settings") ?? "",
        persistentKeyVault:
          localStorage.getItem("draftline-provider-settings:keys") ?? "",
        localStorage: Array.from({ length: localStorage.length }, (_, index) =>
          localStorage.getItem(localStorage.key(index)) ?? ""
        ).join("\\n"),
        visibleText: document.body.textContent ?? "",
        markup: document.documentElement.outerHTML,
      }))()`,
    );

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({
      browser,
      client,
      sessionId: firstSessionId,
    } = await launchBrowser(appUrl, browserProfile));
    client.listeners.set(
      "Runtime.consoleAPICalled",
      new Set([
        (message) => {
          if (
            message.sessionId !== firstSessionId &&
            message.sessionId !== secondSessionId
          ) {
            return;
          }
          consoleMessages.push(
            (message.params.args ?? [])
              .map((argument) => argument.value ?? argument.description ?? "")
              .join(" "),
          );
        },
      ]),
    );

    await waitForTestId(client, firstSessionId, "link-settings");
    await clickTestId(client, firstSessionId, "link-settings");
    await waitForTestId(client, firstSessionId, "input-provider-profile-name");
    await setControlValue(
      client,
      firstSessionId,
      "input-provider-profile-name",
      profileName,
    );
    await setControlValue(
      client,
      firstSessionId,
      "input-api-key",
      TEST_API_KEY,
    );
    await clickTestId(client, firstSessionId, "button-save-settings");
    await waitForPageText(
      client,
      firstSessionId,
      "AI profile saved",
    );

    const storedBeforeReload = await readProviderProfileStorage(
      firstSessionId,
    );
    assert.doesNotMatch(
      storedBeforeReload.metadata,
      new RegExp(TEST_API_KEY),
      "the provider key must stay out of the visible provider metadata record",
    );
    assert.match(
      storedBeforeReload.persistentKeyVault,
      new RegExp(TEST_API_KEY),
      "the provider key must persist in the browser key vault",
    );
    assert.equal(
      storedBeforeReload.url.includes(TEST_API_KEY),
      false,
      "the provider key must not enter the current URL",
    );
    assert.equal(
      storedBeforeReload.referrer.includes(TEST_API_KEY),
      false,
      "the provider key must not enter the document referrer",
    );
    assert.doesNotMatch(
      storedBeforeReload.historyState,
      new RegExp(TEST_API_KEY),
      "the provider key must not enter browser history state",
    );
    assert.doesNotMatch(
      storedBeforeReload.visibleText,
      new RegExp(TEST_API_KEY),
      "the provider key must not appear in visible page text",
    );
    assert.doesNotMatch(
      storedBeforeReload.markup,
      new RegExp(TEST_API_KEY),
      "the provider key must not appear in rendered markup",
    );

    // Return to the workspace before reloading so the helper can wait for the
    // restored workspace, then revisit settings to inspect the saved profile.
    await clickTestId(client, firstSessionId, "link-back-workspace");
    await waitForTestId(client, firstSessionId, "textarea-resume");
    await reloadPage(client, firstSessionId);
    await clickTestId(client, firstSessionId, "link-settings");
    await waitForPageText(client, firstSessionId, profileName);
    await waitForPageText(client, firstSessionId, "openai · ••••••••");
    assert.equal(
      await evaluate(
        client,
        firstSessionId,
        `document.querySelector('[data-testid="input-api-key"]')?.value`,
      ),
      "",
      "the restored settings form must not place the key in the input",
    );

    await clickTestId(client, firstSessionId, "link-back-workspace");
    await waitForTestId(client, firstSessionId, "textarea-job-description");
    await setTextarea(
      client,
      firstSessionId,
      "textarea-job-description",
      "Senior platform engineer",
    );
    await waitForEnabledTestId(
      client,
      firstSessionId,
      "button-parse-job-description",
    );
    await waitForMissingTestId(
      client,
      firstSessionId,
      "provider-setup-notice",
    );

    ({ sessionId: secondSessionId } = await openBrowserTab(client, appUrl));
    await waitForTestId(client, secondSessionId, "link-settings");
    await clickTestId(client, secondSessionId, "link-settings");
    await waitForPageText(client, secondSessionId, profileName);
    await waitForPageText(client, secondSessionId, "openai · ••••••••");
    assert.equal(
      await evaluate(
        client,
        secondSessionId,
        `document.querySelector('[data-testid="input-api-key"]')?.value`,
      ),
      "",
      "a new tab must restore the saved browser key without placing it in the form",
    );

    await clickTestId(client, secondSessionId, "link-back-workspace");
    await waitForTestId(client, secondSessionId, "button-parse-job-description");
    await waitForMissingTestId(client, secondSessionId, "provider-setup-notice");

    // Replacing a saved key remains a deliberate profile edit and updates the
    // persistent browser key vault for future tabs and refreshes.
    await clickTestId(client, secondSessionId, "link-settings");
    await waitForTestId(client, secondSessionId, "input-api-key");
    await setControlValue(
      client,
      secondSessionId,
      "input-api-key",
      SECOND_TEST_API_KEY,
    );
    await clickTestId(client, secondSessionId, "button-save-settings");
    await waitForPageText(
      client,
      secondSessionId,
      "AI profile updated",
    );
    await clickTestId(client, secondSessionId, "link-back-workspace");
    await waitForTestId(
      client,
      secondSessionId,
      "button-parse-job-description",
    );
    await waitForMissingTestId(
      client,
      secondSessionId,
      "provider-setup-notice",
    );

    for (const sessionId of [firstSessionId, secondSessionId]) {
      const pageState = await readProviderProfileStorage(sessionId);
      assert.doesNotMatch(
        pageState.metadata,
        new RegExp(`${TEST_API_KEY}|${SECOND_TEST_API_KEY}`),
        "provider keys must stay out of the visible provider metadata record",
      );
      assert.doesNotMatch(
        `${pageState.url}\n${pageState.referrer}\n${pageState.historyState}`,
        new RegExp(`${TEST_API_KEY}|${SECOND_TEST_API_KEY}`),
        "provider keys must not appear in browser-visible navigation state",
      );
      assert.doesNotMatch(
        `${pageState.visibleText}\n${pageState.markup}`,
        new RegExp(`${TEST_API_KEY}|${SECOND_TEST_API_KEY}`),
        "provider keys must not appear in visible page content",
      );
    }
    assert.equal(
      consoleMessages.some((message) =>
        new RegExp(`${TEST_API_KEY}|${SECOND_TEST_API_KEY}`).test(message),
      ),
      false,
      "browser diagnostics must not expose provider keys",
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("rehydrates saved provider profiles when an open tab returns to focus", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "provider-profile-cross-tab-browser-"),
  );
  let browser;
  let client;
  let firstSessionId;
  let secondSessionId;

  const focusTab = async (sessionId) => {
    await evaluate(
      client,
      sessionId,
      `(() => {
        window.__providerFocusEvents = 0;
        window.addEventListener(
          "focus",
          () => {
            window.__providerFocusEvents += 1;
          },
          { once: false },
        );
        return true;
      })()`,
    );
    await client.send("Page.bringToFront", {}, sessionId);
    await evaluate(
      client,
      sessionId,
      `new Promise((resolve, reject) => {
        const deadline = Date.now() + 5_000;
        const check = () => {
          if (window.__providerFocusEvents > 0) {
            resolve(true);
            return;
          }
          if (Date.now() >= deadline) {
            reject(new Error("Timed out waiting for the settings tab to regain focus."));
            return;
          }
          setTimeout(check, 20);
        };
        check();
      })`,
    );
  };

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId: firstSessionId } = await launchBrowser(
      appUrl,
      browserProfile,
    ));

    await waitForTestId(client, firstSessionId, "link-settings");
    await clickTestId(client, firstSessionId, "link-settings");
    await waitForTestId(client, firstSessionId, "input-provider-profile-name");
    await setControlValue(
      client,
      firstSessionId,
      "input-provider-profile-name",
      "Primary profile",
    );
    await setControlValue(
      client,
      firstSessionId,
      "input-api-key-v2",
      TEST_API_KEY,
    );
    await clickTestId(client, firstSessionId, "button-save-settings");
    await waitForPageText(client, firstSessionId, "AI profile saved");

    ({ sessionId: secondSessionId } = await openBrowserTab(client, appUrl));
    await waitForTestId(client, secondSessionId, "link-settings");
    await clickTestId(client, secondSessionId, "link-settings");
    await waitForPageText(client, secondSessionId, "Primary profile");
    await waitForPageText(client, secondSessionId, "openai · ••••••••");
    assert.equal(
      await evaluate(
        client,
        secondSessionId,
        `document.querySelector('[data-testid="input-api-key-v2"]')?.value`,
      ),
      "",
      "an existing tab must restore the shared browser provider key",
    );
    await evaluate(
      client,
      secondSessionId,
      `(() => {
        const storage = window.localStorage;
        const prototype = Object.getPrototypeOf(storage);
        const originalGetItem = prototype.getItem;
        const state = { blocked: true };
        prototype.getItem = function (key) {
          if (state.blocked && this === storage) {
            throw new DOMException("Temporary provider metadata failure", "SecurityError");
          }
          return originalGetItem.call(this, key);
        };
        window.__providerStorageRecovery = state;
        return true;
      })()`,
    );

    const localSelectionDraft = "Local draft survives remote selection";
    await setControlValue(
      client,
      secondSessionId,
      "input-provider-profile-name",
      localSelectionDraft,
    );

    // Add a profile in the first tab. The second tab stays on the settings
    // route and must receive the metadata change through the storage event.
    await focusTab(firstSessionId);
    await clickTestId(client, firstSessionId, "button-new-provider-profile");
    await setControlValue(
      client,
      firstSessionId,
      "input-provider-profile-name",
      "Secondary profile",
    );
    await setSelectValue(
      client,
      firstSessionId,
      "select-provider-v2",
      "anthropic",
    );
    await setControlValue(
      client,
      firstSessionId,
      "input-api-key-v2",
      SECOND_TEST_API_KEY,
    );
    await clickTestId(client, firstSessionId, "button-save-settings");
    await waitForPageText(client, firstSessionId, "AI profile saved");
    assert.equal(
      await evaluate(
        client,
        secondSessionId,
        `document.body.textContent.includes("Secondary profile")`,
      ),
      false,
      "a failed metadata read must not replace the open tab with an empty profile list",
    );
    await evaluate(
      client,
      secondSessionId,
      `window.__providerStorageRecovery.blocked = false; true`,
    );
    await focusTab(secondSessionId);
    await waitForPageText(client, secondSessionId, "Secondary profile");
    await waitForPageText(client, secondSessionId, "anthropic · ••••••••");
    assert.equal(
      await evaluate(
        client,
        secondSessionId,
        `document.querySelector('[data-testid="input-provider-profile-name"]')?.value`,
      ),
      localSelectionDraft,
      "remote profile selection must not replace unsaved local profile edits",
    );
    await waitForTestId(client, secondSessionId, "provider-profile-conflict");
    await clickTestId(
      client,
      secondSessionId,
      "button-review-remote-provider-profile",
    );
    await waitForMissingTestId(
      client,
      secondSessionId,
      "provider-profile-conflict",
    );
    assert.equal(
      await evaluate(
        client,
        secondSessionId,
        `document.querySelector('[data-testid="input-api-key-v2"]')?.value`,
      ),
      "",
      "metadata refreshes must keep the restored provider key out of the form",
    );

    // Rename the selected profile in the first tab. The open second tab must
    // replace the old label without a route navigation or reload.
    const localRenameDraft = "Local draft survives remote rename";
    await setControlValue(
      client,
      secondSessionId,
      "input-provider-profile-name",
      localRenameDraft,
    );
    await setControlValue(
      client,
      secondSessionId,
      "input-model",
      "local-model",
    );
    await setControlValue(
      client,
      secondSessionId,
      "input-organization",
      "local-organization",
    );
    await setControlValue(
      client,
      secondSessionId,
      "input-base-url",
      "https://local.example.test/v1",
    );
    await setControlValue(
      client,
      firstSessionId,
      "input-provider-profile-name",
      "Renamed profile",
    );
    await evaluate(
      client,
      secondSessionId,
      `window.__providerStorageRecovery.blocked = true; true`,
    );
    await focusTab(firstSessionId);
    await clickTestId(client, firstSessionId, "button-save-settings");
    await waitForPageText(client, firstSessionId, "AI profile updated");
    assert.equal(
      await evaluate(
        client,
        secondSessionId,
        `document.body.textContent.includes("Secondary profile")`,
      ),
      true,
      "a failed metadata read must leave the previous profile name visible",
    );
    await evaluate(
      client,
      secondSessionId,
      `window.__providerStorageRecovery.blocked = false; true`,
    );
    await focusTab(secondSessionId);
    await waitForPageText(client, secondSessionId, "Renamed profile");
    assert.equal(
      await evaluate(
        client,
        secondSessionId,
        `document.querySelector('[data-testid="input-provider-profile-name"]')?.value`,
      ),
      localRenameDraft,
      "remote profile renames must not replace unsaved local profile edits",
    );
    await waitForTestIdText(
      client,
      secondSessionId,
      "provider-profile-conflict",
      "saving will replace the newer saved version",
    );
    assert.equal(
      await evaluate(
        client,
        secondSessionId,
        `document.body.textContent.includes("Secondary profile")`,
      ),
      false,
      "the renamed profile's old metadata must disappear from the open tab",
    );

    const renamedProfileButton = await evaluate(
      client,
      secondSessionId,
      `Array.from(document.querySelectorAll('[data-testid^="button-select-provider-profile-"]'))
        .find((button) => button.textContent.includes("Renamed profile"))
        ?.getAttribute("data-testid")`,
    );
    assert.ok(renamedProfileButton);

    // The conflict tab must not need to type its provider key to exercise the
    // overwrite decision. The persistent browser key is already available.
    await evaluate(
      client,
      secondSessionId,
      `import("/src/lib/provider-settings.ts").then(({ PROVIDER_SETTINGS_STORAGE_KEY }) => {
        const profileId = ${JSON.stringify(renamedProfileButton.replace("button-select-provider-profile-", ""))};
        localStorage.setItem(
          \`\${PROVIDER_SETTINGS_STORAGE_KEY}:keys\`,
          JSON.stringify({ [profileId]: ${JSON.stringify(TEST_API_KEY)} }),
        );
        return import("/src/lib/provider-settings.ts").then(({ providerSettingsStore }) => {
          providerSettingsStore.rehydrate();
          return true;
        });
      })`,
    );
    await evaluate(
      client,
      secondSessionId,
      `window.confirm = () => false; true`,
    );
    const latestProfileId = renamedProfileButton.replace(
      "button-select-provider-profile-",
      "",
    );
    const persistentKeysBeforeDiscard = await evaluate(
      client,
      secondSessionId,
      `Object.values(localStorage).join("\\n")`,
    );
    assert.match(
      persistentKeysBeforeDiscard,
      new RegExp(TEST_API_KEY),
      "the conflict tab should have the persistent provider key before discarding",
    );
    assert.equal(
      latestProfileId.length > 0,
      true,
      "the saved replacement profile must have an identifier",
    );
    await clickTestId(
      client,
      secondSessionId,
      "button-discard-provider-profile-draft",
    );
    await waitForMissingTestId(
      client,
      secondSessionId,
      "provider-profile-conflict",
    );
    assert.equal(
      await evaluate(
        client,
        secondSessionId,
        `document.querySelector('[data-testid="input-provider-profile-name"]')?.value`,
      ),
      "Renamed profile",
      "discarding a stale edit must load the latest saved profile",
    );
    assert.equal(
      await evaluate(
        client,
        secondSessionId,
        `Object.values(localStorage).join("\\n")`,
      ),
      persistentKeysBeforeDiscard,
      "discarding a stale edit must not change or transfer provider keys",
    );
    assert.equal(
      await evaluate(
        client,
        secondSessionId,
        `document.querySelector('[data-testid="input-api-key-v2"]')?.value`,
      ),
      "",
      "discarding a stale edit must never expose the provider key in the form",
    );

    const renamedProfileDeleteButton = await evaluate(
      client,
      firstSessionId,
      `Array.from(document.querySelectorAll('[data-testid^="button-delete-provider-profile-"]'))
        .find((button) => button.parentElement?.textContent.includes("Renamed profile"))
        ?.getAttribute("data-testid")`,
    );
    assert.ok(renamedProfileDeleteButton);

    const localDeletionDraft = "Local draft survives remote deletion";
    await setControlValue(
      client,
      secondSessionId,
      "input-provider-profile-name",
      localDeletionDraft,
    );
    await evaluate(
      client,
      secondSessionId,
      `window.__providerStorageRecovery.blocked = true; true`,
    );
    await focusTab(firstSessionId);
    await clickTestId(client, firstSessionId, renamedProfileDeleteButton);
    await waitForMissingTestId(client, firstSessionId, renamedProfileDeleteButton);
    assert.equal(
      await evaluate(
        client,
        secondSessionId,
        `document.body.textContent.includes("Renamed profile")`,
      ),
      true,
      "a failed metadata read must leave a deleted profile visible until recovery",
    );
    await evaluate(
      client,
      secondSessionId,
      `window.__providerStorageRecovery.blocked = false; true`,
    );
    await focusTab(secondSessionId);
    await waitForMissingTestId(
      client,
      secondSessionId,
      renamedProfileDeleteButton,
    );
    await waitForPageText(client, secondSessionId, "Primary profile");
    await waitForTestIdText(
      client,
      secondSessionId,
      "provider-profile-conflict",
      "Your unsaved edits are still here",
    );
    assert.equal(
      await evaluate(
        client,
        secondSessionId,
        `document.querySelector('[data-testid="input-provider-profile-name"]')?.value`,
      ),
      localDeletionDraft,
      "remote profile deletion must preserve the local form draft",
    );
    assert.equal(
      await evaluate(
        client,
        secondSessionId,
        `document.querySelector('[data-testid="button-save-settings"]')?.textContent`,
      ),
      "Save AI profile",
      "a deleted profile draft must be saved as a new profile instead of resurrecting its ID",
    );
    assert.equal(
      await evaluate(
        client,
        secondSessionId,
        `document.body.textContent.includes("Renamed profile")`,
      ),
      false,
      "the deleted profile must disappear from the already-open tab",
    );
    await clickTestId(
      client,
      secondSessionId,
      "button-discard-provider-profile-draft",
    );
    await waitForMissingTestId(
      client,
      secondSessionId,
      "provider-profile-conflict",
    );
    assert.equal(
      await evaluate(
        client,
        secondSessionId,
        `document.querySelector('[data-testid="input-provider-profile-name"]')?.value`,
      ),
      "",
      "discarding a deleted profile draft must clear the local form",
    );
    assert.equal(
      await evaluate(
        client,
        secondSessionId,
        `document.querySelector('[data-testid="button-save-settings"]')?.textContent`,
      ),
      "Save AI profile",
      "discarding a deleted profile draft must start a new profile",
    );
    assert.equal(
      await evaluate(
        client,
        secondSessionId,
        `document.body.textContent.includes("Renamed profile")`,
      ),
      false,
      "discarding a deleted profile draft must not resurrect its metadata",
    );
    await clickTestId(client, secondSessionId, "link-back-workspace");
    await waitForTestId(client, secondSessionId, "provider-setup-notice");
    assert.equal(
      await evaluate(
        client,
        secondSessionId,
        `Object.values(sessionStorage).join("\\n").includes(${JSON.stringify(
          TEST_API_KEY,
        )}) || Object.values(sessionStorage).join("\\n").includes(${JSON.stringify(
          SECOND_TEST_API_KEY,
        )})`,
      ),
      false,
      "cross-tab metadata updates must not transfer provider keys",
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("ignores a late generation response after another tab deletes its provider profile", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "deleted-provider-request-browser-"),
  );
  let browser;
  let client;
  let firstSessionId;
  let secondSessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId: firstSessionId } = await launchBrowser(
      appUrl,
      browserProfile,
    ));
    await waitForTestId(client, firstSessionId, "textarea-resume");
    await waitForMissingTestId(client, firstSessionId, "workspace-restoring");
    await seedSourceRecords(client, firstSessionId);
    await reloadPage(client, firstSessionId);
    await waitForTestId(client, firstSessionId, "select-active-profile");
    await installProviderMock(client, firstSessionId);

    await clickTestId(client, firstSessionId, "link-settings");
    await waitForTestId(client, firstSessionId, "input-api-key");
    await setControlValue(
      client,
      firstSessionId,
      "input-provider-profile-name",
      "Fallback while generating",
    );
    await setControlValue(
      client,
      firstSessionId,
      "input-api-key",
      TEST_API_KEY,
    );
    await clickTestId(client, firstSessionId, "button-save-settings");
    await waitForPageText(client, firstSessionId, "AI profile saved");
    await clickTestId(client, firstSessionId, "button-new-provider-profile");
    await waitForTestId(client, firstSessionId, "input-provider-profile-name");
    await setControlValue(
      client,
      firstSessionId,
      "input-provider-profile-name",
      "Deleted while generating",
    );
    await setControlValue(
      client,
      firstSessionId,
      "input-api-key",
      SECOND_TEST_API_KEY,
    );
    await clickTestId(client, firstSessionId, "button-save-settings");
    await waitForPageText(client, firstSessionId, "AI profile saved");
    await clickTestId(client, firstSessionId, "link-back-workspace");
    await waitForTestId(client, firstSessionId, "textarea-resume");

    await setTextarea(
      client,
      firstSessionId,
      "textarea-resume",
      "Alex Candidate\nFrontend Engineer\nTypeScript and React",
    );
    await setControlValue(
      client,
      firstSessionId,
      "textarea-job-description",
      "Senior frontend engineer building reliable products.",
    );
    await clickTestId(client, firstSessionId, "button-parse-job-description");
    await waitForTestId(client, firstSessionId, "parsed-job-description");
    await waitForTestIdText(
      client,
      firstSessionId,
      "job-description-feedback",
      "parsed and saved",
    );
    await waitForEnabledTestId(
      client,
      firstSessionId,
      "button-generate-resume",
    );
    await setProviderMockModes(client, firstSessionId, {
      generateMode: "loading",
    });
    await clickTestId(client, firstSessionId, "button-generate-resume");
    await waitForTestIdText(
      client,
      firstSessionId,
      "button-generate-resume",
      "Generating…",
    );

    ({ sessionId: secondSessionId } = await openBrowserTab(client, appUrl));
    await waitForTestId(client, secondSessionId, "link-settings");
    await clickTestId(client, secondSessionId, "link-settings");
    await waitForPageText(client, secondSessionId, "Deleted while generating");
    const deleteProfileTestId = await evaluate(
      client,
      secondSessionId,
      `Array.from(document.querySelectorAll('[data-testid^="button-delete-provider-profile-"]'))
        .find((button) => button.parentElement?.textContent.includes("Deleted while generating"))
        ?.getAttribute("data-testid")`,
    );
    assert.ok(deleteProfileTestId);
    const deletedProfileId = deleteProfileTestId.replace(
      "button-delete-provider-profile-",
      "",
    );

    await clickTestId(client, secondSessionId, deleteProfileTestId);
    await waitForPageText(
      client,
      secondSessionId,
      "AI profile removed from this browser",
    );
    await waitForTestIdText(
      client,
      firstSessionId,
      "button-generate-resume",
      "Generate resume",
    );

    // The mock deliberately does not reject on AbortSignal, so releasing it
    // proves the application also ignores a response that arrives too late.
    await releaseDelayedGeneration(client, firstSessionId);
    const lateState = await evaluate(
      client,
      firstSessionId,
      `new Promise((resolve) => setTimeout(async () => {
        const { listGenerations } = await import("/src/lib/indexed-db.ts");
        resolve({
          generatedText:
            document.querySelector('[data-testid="textarea-generated-resume"]')?.value ?? null,
          bodyText: document.body.textContent ?? "",
          markup: document.documentElement.innerHTML,
          sessionStorage: Object.values(sessionStorage).join("\\n"),
          generationCount: (await listGenerations()).length,
        });
      }, 100))`,
    );
    assert.equal(
      lateState.generatedText,
      null,
      "a response for a deleted provider profile must not render a generated draft",
    );
    assert.doesNotMatch(
      lateState.bodyText,
      /Tailored resume saved in this browser|Cover letter saved in this browser|Generated resume for Alex|Deleted while generating/,
      "late provider success and deleted profile state must stay out of the workspace",
    );
    assert.doesNotMatch(
      lateState.markup,
      new RegExp(deletedProfileId),
      "the deleted provider profile identifier must not return to the workspace",
    );
    assert.doesNotMatch(
      lateState.sessionStorage,
      new RegExp(`${SECOND_TEST_API_KEY}|${deletedProfileId}`),
      "the deleted provider key and profile identifier must not remain in tab storage",
    );
    assert.match(
      lateState.sessionStorage,
      new RegExp(TEST_API_KEY),
      "the fallback provider profile must remain available after the active profile is deleted",
    );
    assert.equal(
      lateState.generationCount,
      0,
      "a late provider response must not create a saved generated result",
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("restores the ATS report belonging to each saved generated draft", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "saved-ats-pairing-browser-"),
  );
  let browser;
  let client;
  let sessionId;

  try {
    await waitForHttp(`http://127.0.0.1:${appPort}/`);
    ({ browser, client, sessionId } = await launchBrowser(
      `http://127.0.0.1:${appPort}/`,
      browserProfile,
    ));
    const sourceRecords = await seedSourceRecords(client, sessionId);
    const generationRecords = await seedSavedAtsGenerationSwitchScenario(
      client,
      sessionId,
      sourceRecords,
    );
    await reloadPage(client, sessionId);
    await waitForTestId(client, sessionId, "textarea-generated-resume");
    await waitForTestIdText(client, sessionId, "ats-panel-resume", "Saved locally");
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="ats-report"] [role="progressbar"]')?.getAttribute("aria-valuenow")`,
      ),
      "94",
    );
    assert.match(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="ats-panel-resume"]')?.textContent`,
      ),
      /Safe critical B/,
    );

    await clickTestId(client, sessionId, "link-library");
    await clickTestId(client, sessionId, "library-tab-generations");
    await waitForTestId(
      client,
      sessionId,
      `button-use-generation-${generationRecords.firstGenerationId}`,
    );
    await clickTestId(
      client,
      sessionId,
      `button-use-generation-${generationRecords.firstGenerationId}`,
    );
    await waitForTestIdText(
      client,
      sessionId,
      "generation-selection-status",
      "restored in the workspace",
    );
    await clickTestId(client, sessionId, "link-back-workspace");
    await waitForTestId(client, sessionId, "textarea-generated-resume");
    await waitForTestIdText(client, sessionId, "ats-panel-resume", "Saved locally");
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="ats-report"] [role="progressbar"]')?.getAttribute("aria-valuenow")`,
      ),
      "61",
    );
    assert.match(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="ats-panel-resume"]')?.textContent`,
      ),
      /Safe critical A/,
    );

    await clickTestId(client, sessionId, "link-library");
    await clickTestId(client, sessionId, "library-tab-generations");
    await clickTestId(
      client,
      sessionId,
      `button-use-generation-${generationRecords.secondGenerationId}`,
    );
    await waitForTestIdText(
      client,
      sessionId,
      "generation-selection-status",
      "restored in the workspace",
    );
    await clickTestId(client, sessionId, "link-back-workspace");
    await waitForTestId(client, sessionId, "textarea-generated-resume");
    await waitForTestIdText(client, sessionId, "ats-panel-resume", "Saved locally");
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="ats-report"] [role="progressbar"]')?.getAttribute("aria-valuenow")`,
      ),
      "94",
    );
    assert.match(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="ats-panel-resume"]')?.textContent`,
      ),
      /Safe critical B/,
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("keeps an older restored draft paired while editing and rechecking ATS", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "saved-ats-edit-pairing-browser-"),
  );
  let browser;
  let client;
  let sessionId;

  try {
    await waitForHttp(`http://127.0.0.1:${appPort}/`);
    ({ browser, client, sessionId } = await launchBrowser(
      `http://127.0.0.1:${appPort}/`,
      browserProfile,
    ));
    const sourceRecords = await seedSourceRecords(client, sessionId);
    const generationRecords = await seedSavedAtsGenerationSwitchScenario(
      client,
      sessionId,
      sourceRecords,
    );
    await reloadPage(client, sessionId);
    await waitForTestId(client, sessionId, "textarea-generated-resume");

    await clickTestId(client, sessionId, "link-library");
    await clickTestId(client, sessionId, "library-tab-generations");
    await waitForTestId(
      client,
      sessionId,
      `button-use-generation-${generationRecords.firstGenerationId}`,
    );
    await clickTestId(
      client,
      sessionId,
      `button-use-generation-${generationRecords.firstGenerationId}`,
    );
    await waitForTestIdText(
      client,
      sessionId,
      "generation-selection-status",
      "restored in the workspace",
    );
    await clickTestId(client, sessionId, "link-back-workspace");
    await waitForTestId(client, sessionId, "textarea-generated-resume");
    assert.equal(
      await readGeneratedValue(client, sessionId, "resume"),
      "Saved tailored resume draft A",
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="ats-report"] [role="progressbar"]')?.getAttribute("aria-valuenow")`,
      ),
      "61",
    );

    const revisedContent =
      "Saved tailored resume draft A with focused platform experience";
    await setControlValue(
      client,
      sessionId,
      "textarea-generated-resume",
      revisedContent,
    );
    await waitForTestId(client, sessionId, "ats-unsaved-resume");
    await clickTestId(
      client,
      sessionId,
      "button-save-generated-resume",
    );
    await waitForTestIdText(
      client,
      sessionId,
      "generation-feedback-resume",
      "Your edits were saved locally.",
    );

    await installProviderMock(client, sessionId);
    await evaluate(
      client,
      sessionId,
      `import("/src/lib/provider-settings.ts").then(({ providerSettingsStore }) => {
        providerSettingsStore.save({
          provider: "openai",
          apiKey: ${JSON.stringify(TEST_API_KEY)},
        });
        return true;
      })`,
    );
    await waitForEnabledTestId(
      client,
      sessionId,
      "button-analyze-ats-resume",
    );
    await clickTestId(client, sessionId, "button-analyze-ats-resume");
    await waitForTestIdText(
      client,
      sessionId,
      "ats-feedback-resume",
      "analysis saved",
    );
    await waitForTestIdText(
      client,
      sessionId,
      "ats-panel-resume",
      "Saved locally",
    );

    const savedGenerations = await evaluate(
      client,
      sessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) => {
        const generations = await createLocalStore().listGenerations();
        return generations.map(({ id, content, atsReport }) => ({
          id,
          content,
          report: atsReport
            ? {
                matchScore: atsReport.matchScore,
                missingCriticalCount: atsReport.missingCritical.length,
                missingPreferredCount: atsReport.missingPreferred.length,
                inferredIndustryGapsCount: atsReport.inferredIndustryGaps.length,
              }
            : null,
        }));
      })`,
    );
    assert.deepEqual(
      savedGenerations.find(
        ({ id }) => id === generationRecords.firstGenerationId,
      ),
      {
        id: generationRecords.firstGenerationId,
        content: revisedContent,
        report: {
          matchScore: 87,
          missingCriticalCount: 1,
          missingPreferredCount: 1,
          inferredIndustryGapsCount: 1,
        },
      },
      "the restored draft must receive the edit and its new ATS report",
    );
    assert.deepEqual(
      savedGenerations.find(
        ({ id }) => id === generationRecords.secondGenerationId,
      ),
      {
        id: generationRecords.secondGenerationId,
        content: "Saved tailored resume draft B",
        report: {
          matchScore: 94,
          missingCriticalCount: 1,
          missingPreferredCount: 1,
          inferredIndustryGapsCount: 1,
        },
      },
      "the newer sibling and its ATS report must remain unchanged",
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("keeps revised resume ATS scores cleared after a full reload", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "revised-ats-reload-browser-"),
  );
  let browser;
  let client;
  let sessionId;

  try {
    await waitForHttp(`http://127.0.0.1:${appPort}/`);
    ({ browser, client, sessionId } = await launchBrowser(
      `http://127.0.0.1:${appPort}/`,
      browserProfile,
    ));
    const sourceRecords = await seedSourceRecords(client, sessionId);
    const generationRecord = await seedSavedAtsGenerationRevisionScenario(
      client,
      sessionId,
      sourceRecords,
    );
    await reloadPage(client, sessionId);
    await waitForTestId(client, sessionId, "textarea-generated-resume");
    assert.equal(
      await readGeneratedValue(client, sessionId, "resume"),
      "Saved tailored resume draft",
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="ats-report"] [role="progressbar"]')?.getAttribute("aria-valuenow")`,
      ),
      "61",
    );

    const revisedContent =
      "Saved tailored resume draft with focused platform experience";
    await setControlValue(
      client,
      sessionId,
      "textarea-generated-resume",
      revisedContent,
    );
    await waitForTestId(client, sessionId, "ats-unsaved-resume");
    await clickTestId(
      client,
      sessionId,
      "button-save-generated-resume",
    );
    await waitForTestIdText(
      client,
      sessionId,
      "generation-feedback-resume",
      "Your edits were saved locally.",
    );
    await waitForMissingTestId(client, sessionId, "ats-report");

    await reloadPage(client, sessionId);
    await waitForTestId(client, sessionId, "textarea-generated-resume");
    await waitForGeneratedValue(
      client,
      sessionId,
      "resume",
      revisedContent,
    );
    await waitForMissingTestId(client, sessionId, "ats-report");
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) =>
          (await createLocalStore().listGenerations()).find(
            ({ id }) => id === ${JSON.stringify(generationRecord.generationId)}
          )?.atsReport ?? null
        )`,
      ),
      null,
      "the revised generation must stay without an ATS report after reload",
    );
    assert.doesNotMatch(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="ats-panel-resume"]')?.textContent ?? ""`,
      ),
      /61|Safe critical A/,
      "the refreshed workspace must hide the old score and gaps",
    );

    await installProviderMock(client, sessionId);
    await evaluate(
      client,
      sessionId,
      `import("/src/lib/provider-settings.ts").then(({ providerSettingsStore }) => {
        providerSettingsStore.save({
          provider: "openai",
          apiKey: ${JSON.stringify(TEST_API_KEY)},
        });
        return true;
      })`,
    );
    await waitForEnabledTestId(
      client,
      sessionId,
      "button-analyze-ats-resume",
    );
    await clickTestId(client, sessionId, "button-analyze-ats-resume");
    await waitForTestIdText(
      client,
      sessionId,
      "ats-feedback-resume",
      "analysis saved",
    );
    await waitForTestIdText(
      client,
      sessionId,
      "ats-panel-resume",
      "Saved locally",
    );

    const atsRequests = await evaluate(
      client,
      sessionId,
      `window.__providerMock.requests.filter(({ operation }) => operation === "ats")`,
    );
    assert.equal(atsRequests.length, 1);
    assert.equal(
      atsRequests[0].body.generatedContent,
      revisedContent,
      "fresh ATS analysis after reload must use the revised resume",
    );
    const savedGeneration = await evaluate(
      client,
      sessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) =>
        (await createLocalStore().listGenerations()).find(
          ({ id }) => id === ${JSON.stringify(generationRecord.generationId)}
        )
      )`,
    );
    assert.equal(savedGeneration.content, revisedContent);
    assert.equal(savedGeneration.atsReport.matchScore, 87);
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("clears tailored ATS reports when the saved source resume changes", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "source-resume-ats-revision-browser-"),
  );
  let browser;
  let client;
  let sessionId;

  try {
    await waitForHttp(`http://127.0.0.1:${appPort}/`);
    ({ browser, client, sessionId } = await launchBrowser(
      `http://127.0.0.1:${appPort}/`,
      browserProfile,
    ));
    const sourceRecords = await seedSourceRecords(client, sessionId);
    const generationRecords = await evaluate(
      client,
      sessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) => {
        const store = createLocalStore();
        const targetJob = await store.createJobDescription({
          jdText: "Senior platform engineer for a reliable web product",
          parsedResult: {
            requiredKeywords: ["TypeScript", "React"],
            preferredKeywords: ["GraphQL"],
            industry: "Technology",
            seniorityLevel: "Senior",
          },
        });
        const unrelatedJob = await store.createJobDescription({
          jdText: "Product designer improving a collaborative workspace",
          parsedResult: {
            requiredKeywords: ["Figma"],
            preferredKeywords: ["Research"],
            industry: "Design",
            seniorityLevel: "Mid",
          },
        });
        const targetResume = await store.createGeneration({
          profileId: ${JSON.stringify(sourceRecords.profileId)},
          jdId: targetJob.id,
          type: "resume",
          content: "Tailored resume based on the original source",
          atsReport: {
            matchScore: 61,
            missingCritical: ["Safe critical source gap"],
            missingPreferred: ["Safe preferred source gap"],
            inferredIndustryGaps: ["Safe source industry gap"],
          },
        });
        const targetCoverLetter = await store.createGeneration({
          profileId: ${JSON.stringify(sourceRecords.profileId)},
          jdId: targetJob.id,
          type: "coverLetter",
          content: "Cover letter based on the original source",
          atsReport: {
            matchScore: 62,
            missingCritical: ["Safe cover source gap"],
            missingPreferred: ["Safe cover preferred gap"],
            inferredIndustryGaps: ["Safe cover industry gap"],
          },
        });
        const unrelatedGeneration = await store.createGeneration({
          profileId: ${JSON.stringify(sourceRecords.profileId)},
          jdId: unrelatedJob.id,
          type: "resume",
          content: "Unrelated job tailored resume",
          atsReport: {
            matchScore: 94,
            missingCritical: ["Safe unrelated critical gap"],
            missingPreferred: ["Safe unrelated preferred gap"],
            inferredIndustryGaps: ["Safe unrelated industry gap"],
          },
        });
        await store.saveWorkspaceDraft({
          profileId: ${JSON.stringify(sourceRecords.profileId)},
          resumeId: ${JSON.stringify(sourceRecords.resumeId)},
          jdId: targetJob.id,
          resumeText: "Alex Candidate\\nFrontend Engineer\\nTypeScript and React",
          jobDescriptionText: targetJob.jdText,
        });
        return {
          targetResumeId: targetResume.id,
          targetCoverLetterId: targetCoverLetter.id,
          unrelatedGenerationId: unrelatedGeneration.id,
          targetJobText: targetJob.jdText,
        };
      })`,
    );

    await reloadPage(client, sessionId);
    await waitForTestId(client, sessionId, "textarea-generated-resume");
    await waitForTestId(client, sessionId, "textarea-generated-coverLetter");
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="ats-report"] [role="progressbar"]')?.getAttribute("aria-valuenow")`,
      ),
      "61",
      "the tailored resume should initially restore its saved ATS score",
    );

    const revisedSourceResume =
      "Alex Candidate\nFrontend Engineer\nTypeScript, React, and platform reliability";
    await setTextarea(
      client,
      sessionId,
      "textarea-resume",
      revisedSourceResume,
    );
    await clickTestId(client, sessionId, "button-save-resume");
    await waitForTestIdText(
      client,
      sessionId,
      "resume-feedback",
      "Resume saved locally",
    );

    const afterSave = await evaluate(
      client,
      sessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) =>
        (await createLocalStore().listGenerations()).map(({ id, atsReport }) => ({
          id,
          report: atsReport?.matchScore ?? null,
        }))
      )`,
    );
    assert.equal(
      afterSave.find(({ id }) => id === generationRecords.targetResumeId)?.report,
      null,
      "the saved tailored resume report must be removed after a source edit",
    );
    assert.equal(
      afterSave.find(({ id }) => id === generationRecords.targetCoverLetterId)
        ?.report,
      null,
      "the tailored cover-letter report must also be refreshed for the new source",
    );
    assert.equal(
      afterSave.find(
        ({ id }) => id === generationRecords.unrelatedGenerationId,
      )?.report,
      94,
      "an unrelated job-description report must remain unchanged",
    );

    await reloadPage(client, sessionId, {
      resumeText: revisedSourceResume,
      jobDescriptionText: generationRecords.targetJobText,
    });
    await waitForTestId(client, sessionId, "textarea-generated-resume");
    await waitForMissingTestId(client, sessionId, "ats-report");
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) => {
          const generations = await createLocalStore().listGenerations();
          return generations.map(({ id, atsReport }) => ({
            id,
            report: atsReport?.matchScore ?? null,
          }));
        })`,
      ).then((records) =>
        records.find(({ id }) => id === generationRecords.unrelatedGenerationId)
          ?.report,
      ),
      94,
      "reload must preserve the unrelated job-description report",
    );

    await installProviderMock(client, sessionId);
    await evaluate(
      client,
      sessionId,
      `import("/src/lib/provider-settings.ts").then(({ providerSettingsStore }) => {
        providerSettingsStore.save({
          provider: "openai",
          apiKey: ${JSON.stringify(TEST_API_KEY)},
        });
        return true;
      })`,
    );
    await waitForEnabledTestId(
      client,
      sessionId,
      "button-analyze-ats-resume",
    );
    await clickTestId(client, sessionId, "button-analyze-ats-resume");
    await waitForTestIdText(
      client,
      sessionId,
      "ats-feedback-resume",
      "analysis saved",
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="ats-report"] [role="progressbar"]')?.getAttribute("aria-valuenow")`,
      ),
      "87",
      "fresh ATS analysis should produce a new report after the source edit",
    );
    const freshRequest = await evaluate(
      client,
      sessionId,
      `window.__providerMock.requests.filter(({ operation }) => operation === "ats").at(-1)`,
    );
    assert.equal(freshRequest.body.generatedContent, "Tailored resume based on the original source");
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("keeps ATS reports paired when two tabs switch saved generations", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "saved-ats-cross-tab-browser-"),
  );
  let browser;
  let client;
  let firstSessionId;
  let secondSessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId: firstSessionId } = await launchBrowser(
      appUrl,
      browserProfile,
    ));
    const sourceRecords = await seedSourceRecords(client, firstSessionId);
    const generationRecords = await seedSavedAtsGenerationSwitchScenario(
      client,
      firstSessionId,
      sourceRecords,
    );
    await reloadPage(client, firstSessionId);
    await waitForTestId(client, firstSessionId, "textarea-generated-resume");

    ({ sessionId: secondSessionId } = await openBrowserTab(client, appUrl));
    await waitForTestId(client, secondSessionId, "textarea-generated-resume");

    const switchGeneration = async (generationId, expectedDraft, expectedScore, expectedGap) => {
      await clickTestId(client, firstSessionId, "link-library");
      await clickTestId(client, firstSessionId, "library-tab-generations");
      await waitForTestId(
        client,
        firstSessionId,
        `button-use-generation-${generationId}`,
      );
      await clickTestId(
        client,
        firstSessionId,
        `button-use-generation-${generationId}`,
      );
      await waitForTestIdText(
        client,
        firstSessionId,
        "generation-selection-status",
        "restored in the workspace",
      );
      await clickTestId(client, firstSessionId, "link-back-workspace");
      await waitForTestId(client, firstSessionId, "textarea-generated-resume");
      await waitForGeneratedValue(
        client,
        secondSessionId,
        "resume",
        expectedDraft,
      );
      assert.equal(
        await evaluate(
          client,
          secondSessionId,
          `document.querySelector('[data-testid="ats-report"] [role="progressbar"]')?.getAttribute("aria-valuenow")`,
        ),
        String(expectedScore),
      );
      assert.match(
        await evaluate(
          client,
          secondSessionId,
          `document.querySelector('[data-testid="ats-panel-resume"]')?.textContent`,
        ),
        new RegExp(expectedGap),
      );
    };

    await switchGeneration(
      generationRecords.secondGenerationId,
      "Saved tailored resume draft B",
      94,
      "Safe critical B",
    );
    await switchGeneration(
      generationRecords.firstGenerationId,
      "Saved tailored resume draft A",
      61,
      "Safe critical A",
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("does not attach a late ATS report after its generated result is deleted", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "late-ats-delete-browser-"),
  );
  let browser;
  let client;
  let firstSessionId;
  let secondSessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId: firstSessionId } = await launchBrowser(
      appUrl,
      browserProfile,
    ));
    const sourceRecords = await seedSourceRecords(client, firstSessionId);
    const generationRecords = await seedAtsDeletionScenario(
      client,
      firstSessionId,
      sourceRecords,
    );
    await reloadPage(client, firstSessionId);
    await waitForTestId(client, firstSessionId, "select-active-profile");
    await installProviderMock(client, firstSessionId);

    await clickTestId(client, firstSessionId, "link-settings");
    await waitForTestId(client, firstSessionId, "input-api-key");
    await setControlValue(
      client,
      firstSessionId,
      "input-api-key",
      TEST_API_KEY,
    );
    await clickTestId(client, firstSessionId, "button-save-settings");
    await waitForPageText(client, firstSessionId, "Provider settings saved");
    await clickTestId(client, firstSessionId, "link-back-workspace");
    await waitForTestId(
      client,
      firstSessionId,
      "textarea-generated-resume",
    );
    await waitForTestId(
      client,
      firstSessionId,
      "textarea-generated-coverLetter",
    );

    await setProviderMockModes(client, firstSessionId, { atsMode: "loading" });
    await clickTestId(
      client,
      firstSessionId,
      "button-analyze-ats-resume",
    );
    await waitForTestIdText(
      client,
      firstSessionId,
      "button-analyze-ats-resume",
      "Analyzing…",
    );

    ({ sessionId: secondSessionId } = await openBrowserTab(client, appUrl));
    await waitForTestId(client, secondSessionId, "link-library");
    await clickTestId(client, secondSessionId, "link-library");
    await waitForTestId(client, secondSessionId, "button-new-profile");
    await clickTestId(client, secondSessionId, "library-tab-generations");
    const deleteTestId = `button-delete-generation-${generationRecords.resumeGenerationId}`;
    await waitForTestId(client, secondSessionId, deleteTestId);
    await clickTestId(client, secondSessionId, deleteTestId);
    await waitForTestIdText(
      client,
      secondSessionId,
      "library-dialog",
      "This removes only this generated result",
    );
    await clickTestId(client, secondSessionId, "button-confirm-delete");
    await waitForMissingTestId(client, secondSessionId, "library-dialog");
    await waitForMissingTestId(client, secondSessionId, deleteTestId);

    await releaseDelayedAts(client, firstSessionId);
    const safeFeedback =
      "This generated result was deleted before ATS analysis finished. Open another saved result or generate a new draft to retry.";
    await waitForTestIdText(
      client,
      firstSessionId,
      "ats-feedback-resume",
      safeFeedback,
    );
    assert.equal(
      await evaluate(
        client,
        firstSessionId,
        `document.querySelector('[data-testid="storage-recovery-alert"]')?.textContent ?? ""`,
      ),
      "",
      "a deleted result must not create a misleading storage recovery action",
    );
    assert.doesNotMatch(
      await evaluate(
        client,
        firstSessionId,
        `document.querySelector('[data-testid="ats-feedback-resume"]')?.textContent ?? ""`,
      ),
      /Saved tailored resume pending ATS deletion|Senior frontend engineer/,
      "deleted-result feedback must not expose submitted source text",
    );

    const remainingGenerations = await evaluate(
      client,
      firstSessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) =>
        (await createLocalStore().listGenerations()).map(({ id, type, atsReport }) => ({
          id,
          type,
          hasReport: Boolean(atsReport),
        }))
      )`,
    );
    assert.deepEqual(
      remainingGenerations,
      [
        {
          id: generationRecords.coverLetterGenerationId,
          type: "coverLetter",
          hasReport: false,
        },
      ],
      "the deleted result must stay deleted and the sibling result must keep its own metadata",
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("downloads generated Markdown styling through PDF and DOCX in the browser", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "generated-markdown-download-browser-"),
  );
  let browser;
  let client;
  let sessionId;

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId } = await launchBrowser(
      appUrl,
      browserProfile,
    ));

    const sourceRecords = await seedSourceRecords(client, sessionId);
    await reloadPage(client, sessionId);
    await waitForTestId(client, sessionId, "select-active-profile");
    await installProviderMock(client, sessionId);

    await evaluate(
      client,
      sessionId,
      `import("/src/lib/provider-settings.ts").then(({ providerSettingsStore }) => {
        providerSettingsStore.save({
          provider: "openai",
          apiKey: ${JSON.stringify(TEST_API_KEY)},
        });
        return true;
      })`,
    );
    await waitForMissingTestId(client, sessionId, "provider-setup-notice");
    await waitForTestId(client, sessionId, "button-parse-job-description");

    await setTextarea(
      client,
      sessionId,
      "textarea-job-description",
      "Senior frontend engineer building reliable TypeScript and React products.",
    );
    await clickTestId(client, sessionId, "button-parse-job-description");
    await waitForTestId(client, sessionId, "parsed-job-description");
    await waitForTestIdText(
      client,
      sessionId,
      "job-description-feedback",
      "parsed and saved",
    );

    const generatedContents = {
      resume: BROWSER_GENERATED_MARKDOWN.replace(
        "Selected impact",
        "Resume impact",
      ),
      coverLetter: BROWSER_GENERATED_MARKDOWN.replace(
        "Selected impact",
        "Cover letter impact",
      ),
    };
    await setProviderMockModes(client, sessionId, {
      generateContents: [
        generatedContents.resume,
        generatedContents.coverLetter,
      ],
    });

    for (const type of ["resume", "coverLetter"]) {
      await clickTestId(client, sessionId, `button-generate-${type}`);
      await waitForTestId(client, sessionId, `textarea-generated-${type}`);
      await waitForTestIdText(
        client,
        sessionId,
        `generation-feedback-${type}`,
        "saved in this browser",
      );
      const visibleGeneratedText = await readGeneratedValue(
        client,
        sessionId,
        type,
      );
      assert.match(
        visibleGeneratedText,
        new RegExp(`${type === "resume" ? "Resume" : "Cover letter"} impact`),
        `${type} should restore the generated Markdown content`,
      );
      assert.doesNotMatch(
        visibleGeneratedText,
        /\*\*|\*reliable\*|\[[^\]]+\]\([^)]*\)/,
        `${type} preview should expose rendered text rather than Markdown markers`,
      );
    }

    await installDownloadMock(client, sessionId);
    const expectedExportNames = {
      resume: "tailored-resume",
      coverLetter: "cover-letter",
    };

    function assertRichExport(file, type, format, transport, editMarker) {
      const body = Buffer.from(file.bytes).toString("utf8");
      const label = `${type} ${format} ${transport}`;
      assert.equal(
        file.filename,
        `${expectedExportNames[type]}.${format}`,
        `${label} should use the expected filename`,
      );

      if (format === "pdf") {
        assert.equal(file.mimeType, "application/pdf", `${label} MIME type`);
        assert.match(
          body,
          new RegExp(
            `F2 16 Tf [\\s\\S]*\\(${type === "resume" ? "Resume" : "Cover letter"} impact\\) Tj`,
          ),
          `${label} should contain the generated heading`,
        );
        assert.match(body, /F2 10 Tf [\s\S]*\(Built\) Tj/);
        assert.match(body, /F3 10 Tf [\s\S]*\(reliable\) Tj/);
        assert.match(body, /\/URI \(https:\/\/example\.com\/portfolio\)/);
        assert.match(body, /\(\\225 \) Tj[\s\S]*\(Reduced cycle time\)/);
        assert.deepEqual(
          [...body.matchAll(/\((\d+)\. \) Tj/g)].map((match) => Number(match[1])),
          [4, 5, 1, 2],
          `${label} should preserve custom ordered-list starts and increments`,
        );
        assert.match(body, /\(1\. \) Tj[\s\S]*\(Coordinated release\)/);
        assert.match(body, /\(2\. \) Tj[\s\S]*\(Documented handoff\)/);
        assert.match(body, /Automated/);
      } else {
        assert.equal(
          file.mimeType,
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          `${label} MIME type`,
        );
        assert.equal(file.bytes[0], 0x50);
        assert.equal(file.bytes[1], 0x4b);
        assert.match(
          body,
          new RegExp(
            `<w:pStyle w:val="Heading2"\\/>[\\s\\S]*?${type === "resume" ? "Resume" : "Cover letter"} impact`,
          ),
          `${label} should contain the generated heading`,
        );
        assert.match(body, /<w:b\/>[\s\S]*?Built/);
        assert.match(body, /<w:i\/>[\s\S]*?reliable/);
        assert.match(
          body,
          /<w:hyperlink r:id="rId2">[\s\S]*?portfolio[\s\S]*?<\/w:hyperlink>/,
        );
        assert.match(body, /<w:ilvl w:val="0"\/>[\s\S]*?Improved delivery/);
        assert.match(body, /<w:ilvl w:val="1"\/>[\s\S]*?Reduced cycle time/);
        const documentXmlStart = body.indexOf("<w:document ");
        const documentXmlEnd = body.indexOf("</w:document>", documentXmlStart);
        const documentXml = body.slice(documentXmlStart, documentXmlEnd);
        const numberingXmlStart = body.indexOf("<w:numbering ");
        const numberingXmlEnd = body.indexOf("</w:numbering>", numberingXmlStart);
        const numberingXml = body.slice(numberingXmlStart, numberingXmlEnd);
        const orderedNumIds = new Set(
          [...numberingXml.matchAll(
            /<w:num w:numId="(\d+)"><w:abstractNumId w:val="1"\/>/g,
          )].map((match) => match[1]),
        );
        assert.deepEqual(
          [
            ...documentXml.matchAll(
              /<w:numPr><w:ilvl w:val="(\d+)"\/><w:numId w:val="(\d+)"\/><\/w:numPr>/g,
            ),
          ].filter((match) => orderedNumIds.has(match[2]))
            .map((match) => Number(match[1])),
          [0, 0, 1, 1],
          `${label} should preserve ordered-list levels`,
        );
        assert.match(numberingXml, /<w:startOverride w:val="4"\/>/);
        assert.match(body, /<w:ilvl w:val="0"\/>[\s\S]*?Led launch/);
        assert.match(body, /<w:ilvl w:val="0"\/>[\s\S]*?Mentored team/);
        assert.match(body, /<w:ilvl w:val="1"\/>[\s\S]*?Coordinated release/);
        assert.match(body, /<w:ilvl w:val="1"\/>[\s\S]*?Documented handoff/);
      }

      assert.doesNotMatch(
        body,
        /\*\*Built\*\*|\*reliable\*|\[portfolio\]\(https:\/\/example\.com\/portfolio\)|^- Improved delivery$|4\. Led launch|5\. Mentored team|1\. Coordinated release|2\. Documented handoff/m,
        `${label} should not contain literal Markdown markers`,
      );
      if (editMarker) {
        assert.match(
          body,
          new RegExp(editMarker),
          `${label} should contain the saved rich edit`,
        );
      }
    }

    for (const type of ["resume", "coverLetter"]) {
      for (const format of ["pdf", "docx"]) {
        await clearDownloadedFiles(client, sessionId);
        await clickTestId(client, sessionId, `button-export-${type}-${format}`);
        await waitForTestIdText(
          client,
          sessionId,
          `export-feedback-${type}`,
          `${format.toUpperCase()} downloaded`,
        );

        const files = await readDownloadedFiles(client, sessionId);
        assert.equal(
          files.length,
          1,
          `${type} ${format} should download one file`,
        );
        assertRichExport(files[0], type, format, "save-picker");
      }
    }

    const editMarkers = {
      resume: "Edited resume follow-up",
      coverLetter: "Edited cover letter follow-up",
    };
    for (const type of ["resume", "coverLetter"]) {
      await clickTestId(client, sessionId, `button-open-editor-${type}`);
      await waitForTestId(client, sessionId, `rich-editor-${type}`);
      await evaluate(
        client,
        sessionId,
        `(() => {
          const editor = document.querySelector(
            '[data-testid="rich-editor-${type}"] .ProseMirror',
          );
          if (!(editor instanceof HTMLElement)) {
            throw new Error("Rich editor was not mounted");
          }
          editor.insertAdjacentHTML(
            "beforeend",
            ${JSON.stringify(
              `<p><strong>${editMarkers[type]}</strong> with <em>new emphasis</em>, <a href="https://example.com/edited-${type}">an edited link</a>, and an edited nested list.</p><ul><li>Edited parent<ul><li>Edited nested item</li></ul></li></ul>`,
            )},
          );
          editor.dispatchEvent(new InputEvent("input", {
            bubbles: true,
            inputType: "insertText",
            data: ${JSON.stringify(editMarkers[type])},
          }));
          return true;
        })()`,
      );
      await clickTestId(
        client,
        sessionId,
        `button-save-rich-editor-${type}`,
      );
      await waitForTestIdText(
        client,
        sessionId,
        `rich-editor-save-status-${type}`,
        "Saved",
      );
      await clickTestId(
        client,
        sessionId,
        `button-close-rich-editor-${type}`,
      );
      await waitForMissingTestId(client, sessionId, `rich-editor-${type}`);
      assert.match(
        await readGeneratedValue(client, sessionId, type),
        new RegExp(editMarkers[type]),
        `${type} preview should include the saved rich edit`,
      );
    }

    // Rehydrate each edited result independently before exercising the
    // fallback transport. This proves the persisted rich document, rather
    // than the editor's in-memory state, still contains the formatting.
    for (const type of ["resume", "coverLetter"]) {
      await reloadPage(client, sessionId);
      await waitForTestId(client, sessionId, `textarea-generated-${type}`);
      await clickTestId(client, sessionId, `button-open-editor-${type}`);
      await waitForTestId(client, sessionId, `rich-editor-${type}`);

      const reloadedRichState = await evaluate(
        client,
        sessionId,
        `(() => {
          const editor = document.querySelector(
            '[data-testid="rich-editor-${type}"] .ProseMirror',
          );
          if (!(editor instanceof HTMLElement)) {
            throw new Error("Rich editor was not mounted after reload");
          }
          return {
            text: editor.textContent ?? "",
            headings: [...editor.querySelectorAll("h2")].map(
              (element) => element.textContent?.trim() ?? "",
            ),
            strong: [...editor.querySelectorAll("strong")].map(
              (element) => element.textContent?.trim() ?? "",
            ),
            emphasis: [...editor.querySelectorAll("em")].map(
              (element) => element.textContent?.trim() ?? "",
            ),
            links: [...editor.querySelectorAll("a")].map((element) => ({
              text: element.textContent?.trim() ?? "",
              href: element.getAttribute("href"),
            })),
            orderedListStarts: [...editor.querySelectorAll("ol")].map(
              (element) => element.getAttribute("start") ?? "1",
            ),
            hasNestedUnorderedList: Boolean(
              editor.querySelector("ul > li > ul"),
            ),
            hasNestedOrderedList: Boolean(
              editor.querySelector("ul > li > ol"),
            ),
          };
        })()`,
      );
      const impactHeading =
        type === "resume" ? "Resume impact" : "Cover letter impact";
      const expectedEditMarker = editMarkers[type];
      assert.ok(
        reloadedRichState.headings.includes(impactHeading) &&
          reloadedRichState.headings.includes("Nested rollout"),
        `${type} reload should preserve generated headings`,
      );
      assert.ok(
        reloadedRichState.strong.includes("Built") &&
          reloadedRichState.strong.includes("quality") &&
          reloadedRichState.strong.includes(expectedEditMarker),
        `${type} reload should preserve bold text and the saved edit`,
      );
      assert.ok(
        reloadedRichState.emphasis.includes("reliable") &&
          reloadedRichState.emphasis.includes("new emphasis"),
        `${type} reload should preserve emphasized text`,
      );
      assert.ok(
        reloadedRichState.links.some(
          ({ text, href }) =>
            text === "portfolio" &&
            href === "https://example.com/portfolio",
        ) &&
          reloadedRichState.links.some(
            ({ text, href }) =>
              text === "an edited link" &&
              href === `https://example.com/edited-${type}`,
          ),
        `${type} reload should preserve generated and edited links`,
      );
      assert.deepEqual(
        reloadedRichState.orderedListStarts,
        ["4", "1"],
        `${type} reload should preserve ordered-list starts`,
      );
      assert.equal(
        reloadedRichState.hasNestedUnorderedList,
        true,
        `${type} reload should preserve the generated nested unordered list`,
      );
      assert.equal(
        reloadedRichState.hasNestedOrderedList,
        true,
        `${type} reload should preserve the generated nested ordered list`,
      );
      assert.doesNotMatch(
        reloadedRichState.text,
        /\*\*Built\*\*|\*reliable\*|\[portfolio\]\(https:\/\/example\.com\/portfolio\)|^- Improved delivery$|4\. Led launch|5\. Mentored team|1\. Coordinated release|2\. Documented handoff/m,
        `${type} reload should not expose raw Markdown markers`,
      );

      await clickTestId(client, sessionId, `button-close-rich-editor-${type}`);
      await waitForMissingTestId(client, sessionId, `rich-editor-${type}`);
    }

    // Chromium's fallback path uses an anchor and object URL when the save
    // picker is unavailable. Run the same rich-format checks for both
    // generated result types so the transports cannot diverge.
    await installDownloadMock(client, sessionId);
    await setDownloadMockTransport(client, sessionId, "fallback");
    for (const type of ["resume", "coverLetter"]) {
      for (const format of ["pdf", "docx"]) {
        await clearDownloadedFiles(client, sessionId);
        await clickTestId(client, sessionId, `button-export-${type}-${format}`);
        await waitForTestIdText(
          client,
          sessionId,
          `export-feedback-${type}`,
          `${format.toUpperCase()} downloaded`,
        );
        const files = await readDownloadedFiles(client, sessionId);
        assert.equal(
          files.length,
          1,
          `${type} ${format} should download one file`,
        );
        assertRichExport(files[0], type, format, "fallback", editMarkers[type]);
      }
    }

    // A failed fallback download must leave the persisted rich draft intact.
    // Retry both binary formats for both result types and verify that the
    // retry still contains the formatting and edited text.
    for (const type of ["resume", "coverLetter"]) {
      for (const format of ["pdf", "docx"]) {
        await clearDownloadedFiles(client, sessionId);
        await setDownloadMockMode(client, sessionId, "failure");
        await clickTestId(client, sessionId, `button-export-${type}-${format}`);
        await waitForTestIdText(
          client,
          sessionId,
          `export-feedback-${type}`,
          `The ${format.toUpperCase()} export failed. Your draft remains unchanged; try again.`,
        );

        const failedExportState = await evaluate(
          client,
          sessionId,
          `(() => {
            const feedback = document.querySelector(
              '[data-testid="export-feedback-${type}"]',
            );
            return {
              feedback: feedback?.textContent ?? "",
              feedbackMarkup: feedback?.outerHTML ?? "",
              generatedText:
                document.querySelector(
                  '[data-testid="textarea-generated-${type}"]',
                )?.value ?? "",
            };
          })()`,
        );
        assert.equal(
          failedExportState.feedback,
          `The ${format.toUpperCase()} export failed. Your draft remains unchanged; try again.`,
        );
        assert.match(
          failedExportState.generatedText,
          new RegExp(editMarkers[type]),
          `${type} ${format} failure must preserve the edited rich draft`,
        );
        assert.doesNotMatch(
          `${failedExportState.feedback}\n${failedExportState.feedbackMarkup}`,
          new RegExp(
            [
              PRIVATE_FALLBACK_DOWNLOAD_ERROR,
              "provider",
              "credential",
              "document",
            ].join("|"),
            "i",
          ),
          `${type} ${format} fallback failure must expose only safe retry feedback`,
        );
        assert.equal(
          (await readDownloadedFiles(client, sessionId)).length,
          0,
          `${type} ${format} failure must not record a partial download`,
        );

        await setDownloadMockMode(client, sessionId, "success");
        await clickTestId(client, sessionId, `button-export-${type}-${format}`);
        await waitForTestIdText(
          client,
          sessionId,
          `export-feedback-${type}`,
          `${format.toUpperCase()} downloaded`,
        );
        const retryFiles = await readDownloadedFiles(client, sessionId);
        assert.equal(
          retryFiles.length,
          1,
          `${type} ${format} retry should download one file`,
        );
        assertRichExport(
          retryFiles[0],
          type,
          format,
          "fallback retry",
          editMarkers[type],
        );
      }
    }
    await setDownloadMockMode(client, sessionId, "success");
    await setDownloadMockTransport(client, sessionId, "picker");

    assert.equal(
      await evaluate(
        client,
        sessionId,
        `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) =>
          (await createLocalStore().listGenerations())
            .filter(({ profileId, jdId }) =>
              profileId === ${JSON.stringify(sourceRecords.profileId)} &&
              jdId
            )
            .map(({ type, content }) => ({ type, content }))
            .sort((left, right) => left.type.localeCompare(right.type))
        )`,
      ).then((records) => records.length),
      2,
      "both generated result types should be saved before export",
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("keeps structured generated resumes through retry and reload", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "structured-generation-retry-browser-"),
  );
  let browser;
  let client;
  let sessionId;

  const initialStructuredResume = [
    "## Initial resume impact",
    "",
    "**Built** reliable systems.",
    "",
    "- Improved delivery",
    "  - Reduced cycle time",
    "- Automated quality checks",
  ].join("\n");
  const retryStructuredResume = [
    "## Retry resume impact",
    "",
    "**Replaced** the earlier draft.",
    "",
    "- Preserved heading structure",
    "  - Kept the nested bullet",
    "- Passed ATS checks",
  ].join("\n");
  const retryPlainText = [
    "Retry resume impact",
    "Replaced the earlier draft.",
    "- Preserved heading structure",
    "- Kept the nested bullet",
    "- Passed ATS checks",
  ].join("\n");
  const readRichEditorStructure = () =>
    evaluate(
      client,
      sessionId,
      `(() => {
        const editor = document.querySelector(
          '[data-testid="rich-editor-resume"] .ProseMirror',
        );
        if (!(editor instanceof HTMLElement)) {
          throw new Error("The generated resume rich editor was not mounted.");
        }
        return {
          headings: [...editor.querySelectorAll("h1, h2, h3")].map(
            (heading) => heading.textContent ?? "",
          ),
          bullets: [...editor.querySelectorAll("ul li")].map(
            (item) => item.textContent?.replace(/\\s+/g, " ").trim() ?? "",
          ),
        };
      })()`,
    );
  const closeRichEditor = async () => {
    await clickTestId(client, sessionId, "button-close-rich-editor-resume");
    if (
      await evaluate(
        client,
        sessionId,
        `Boolean(document.querySelector('[data-testid="rich-editor-close-dialog-resume"]'))`,
      )
    ) {
      await clickTestId(client, sessionId, "button-discard-rich-editor-resume");
    }
    await waitForMissingTestId(client, sessionId, "rich-editor-resume");
  };

  try {
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);
    ({ browser, client, sessionId } = await launchBrowser(
      appUrl,
      browserProfile,
    ));

    const sourceRecords = await seedSourceRecords(client, sessionId);
    await reloadPage(client, sessionId);
    await waitForTestId(client, sessionId, "select-active-profile");
    await installProviderMock(client, sessionId);

    await evaluate(
      client,
      sessionId,
      `import("/src/lib/provider-settings.ts").then(({ providerSettingsStore }) => {
        providerSettingsStore.save({
          provider: "openai",
          apiKey: ${JSON.stringify(TEST_API_KEY)},
        });
        return true;
      })`,
    );
    await waitForMissingTestId(client, sessionId, "provider-setup-notice");

    const jobDescription =
      "Senior frontend engineer building reliable TypeScript and React products.";
    await setTextarea(
      client,
      sessionId,
      "textarea-job-description",
      jobDescription,
    );
    await clickTestId(client, sessionId, "button-parse-job-description");
    await waitForTestId(client, sessionId, "parsed-job-description");
    await waitForTestIdText(
      client,
      sessionId,
      "job-description-feedback",
      "parsed and saved",
    );

    await setProviderMockModes(client, sessionId, {
      generateContents: [initialStructuredResume, retryStructuredResume],
    });
    await clickTestId(client, sessionId, "button-generate-resume");
    await waitForTestId(client, sessionId, "textarea-generated-resume");
    await waitForTestIdText(
      client,
      sessionId,
      "generation-feedback-resume",
      "saved in this browser",
    );

    assert.equal(
      await readGeneratedValue(client, sessionId, "resume"),
      [
        "Initial resume impact",
        "Built reliable systems.",
        "- Improved delivery",
        "- Reduced cycle time",
        "- Automated quality checks",
      ].join("\n"),
      "initial generated content should be exposed as ATS-safe text",
    );
    await clickTestId(client, sessionId, "button-open-editor-resume");
    await waitForTestId(client, sessionId, "rich-editor-resume");
    const initialEditorStructure = await readRichEditorStructure();
    assert.deepEqual(initialEditorStructure.headings, ["Initial resume impact"]);
    assert.ok(
      initialEditorStructure.bullets.some((item) =>
        item.includes("Improved delivery"),
      ),
      "initial rich editor should render the bullet list",
    );
    assert.ok(
      initialEditorStructure.bullets.some((item) =>
        item.includes("Reduced cycle time"),
      ),
      "initial rich editor should render the nested bullet",
    );
    await closeRichEditor();

    const initialGeneration = await evaluate(
      client,
      sessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) =>
        (await createLocalStore().listGenerations()).find(
          ({ type, profileId }) =>
            type === "resume" &&
            profileId === ${JSON.stringify(sourceRecords.profileId)}
        )
      )`,
    );
    assert.ok(initialGeneration?.id, "the first structured generation should save");

    await clickTestId(client, sessionId, "button-reset-generated-resume");
    await waitForMissingTestId(client, sessionId, "textarea-generated-resume");
    await waitForTestId(client, sessionId, "button-generate-resume");
    await setProviderMockModes(client, sessionId, { generateMode: "failure" });
    await clickTestId(client, sessionId, "button-generate-resume");
    await waitForTestIdText(
      client,
      sessionId,
      "generation-feedback-resume",
      "This draft could not be generated. Your source inputs are still here to retry.",
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `Boolean(document.querySelector('[data-testid="textarea-generated-resume"]'))`,
      ),
      false,
      "a failed replacement should leave the cleared result ready to retry",
    );

    await setProviderMockModes(client, sessionId, { generateMode: "success" });
    await waitForTestIdText(
      client,
      sessionId,
      "button-generate-resume",
      "Retry resume",
    );
    await clickTestId(client, sessionId, "button-generate-resume");
    await waitForTestIdText(
      client,
      sessionId,
      "generation-feedback-resume",
      "saved in this browser",
    );
    assert.equal(
      await readGeneratedValue(client, sessionId, "resume"),
      retryPlainText,
      "a successful retry should replace the draft with ATS-safe text",
    );

    const retriedGeneration = await evaluate(
      client,
      sessionId,
      `Promise.all([
        import("/src/lib/indexed-db.ts"),
        import("/src/lib/rich-document.ts"),
      ]).then(async ([{ createLocalStore }, { isRichDocument, richDocumentToPlainText }]) => {
        const records = (await createLocalStore().listGenerations()).filter(
          ({ type, profileId }) =>
            type === "resume" &&
            profileId === ${JSON.stringify(sourceRecords.profileId)}
        );
        const record = records[0];
        return {
          count: records.length,
          id: record?.id,
          content: record?.content,
          isRichDocument: record ? isRichDocument(record.content) : false,
          plainText: record ? richDocumentToPlainText(record.content) : "",
        };
      })`,
    );
    assert.equal(
      retriedGeneration.count,
      1,
      "retry replacement should keep one saved resume result",
    );
    assert.equal(
      retriedGeneration.id,
      initialGeneration.id,
      "retry should replace the existing saved result rather than create a duplicate",
    );
    assert.equal(retriedGeneration.isRichDocument, true);
    assert.equal(retriedGeneration.plainText, retryPlainText);
    assert.match(retriedGeneration.content, /<h2>Retry resume impact<\/h2>/);
    assert.match(retriedGeneration.content, /<ul>/);

    await clickTestId(client, sessionId, "button-open-editor-resume");
    await waitForTestId(client, sessionId, "rich-editor-resume");
    const retriedEditorStructure = await readRichEditorStructure();
    assert.deepEqual(retriedEditorStructure.headings, ["Retry resume impact"]);
    assert.ok(
      retriedEditorStructure.bullets.some((item) =>
        item.includes("Preserved heading structure"),
      ),
      "retry should keep the replacement heading's bullet list",
    );
    assert.ok(
      retriedEditorStructure.bullets.some((item) =>
        item.includes("Kept the nested bullet"),
      ),
      "retry should keep nested bullet structure",
    );
    await closeRichEditor();

    await reloadPage(client, sessionId, {
      resumeText: "Alex Candidate\nFrontend Engineer\nTypeScript and React",
      jobDescriptionText: jobDescription,
    });
    await waitForTestId(client, sessionId, "textarea-generated-resume");
    assert.equal(
      await readGeneratedValue(client, sessionId, "resume"),
      retryPlainText,
      "reload should preserve the same ATS-safe generated text",
    );
    const reloadedGeneration = await evaluate(
      client,
      sessionId,
      `Promise.all([
        import("/src/lib/indexed-db.ts"),
        import("/src/lib/rich-document.ts"),
      ]).then(async ([{ createLocalStore }, { richDocumentToPlainText }]) => {
        const record = (await createLocalStore().listGenerations()).find(
          ({ type, profileId }) =>
            type === "resume" &&
            profileId === ${JSON.stringify(sourceRecords.profileId)}
        );
        return {
          content: record?.content,
          plainText: record ? richDocumentToPlainText(record.content) : "",
        };
      })`,
    );
    assert.equal(
      reloadedGeneration.content,
      retriedGeneration.content,
      "reload should restore the same normalized rich document",
    );
    assert.equal(reloadedGeneration.plainText, retryPlainText);

    await clickTestId(client, sessionId, "button-open-editor-resume");
    await waitForTestId(client, sessionId, "rich-editor-resume");
    const reloadedEditorStructure = await readRichEditorStructure();
    assert.deepEqual(reloadedEditorStructure.headings, ["Retry resume impact"]);
    assert.ok(
      reloadedEditorStructure.bullets.some((item) =>
        item.includes("Preserved heading structure"),
      ),
      "reload should restore the replacement bullet list",
    );
    assert.ok(
      reloadedEditorStructure.bullets.some((item) =>
        item.includes("Kept the nested bullet"),
      ),
      "reload should restore the nested bullet structure",
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});

test("covers generation, ATS recovery, local association, and reload restoration", async () => {
  const appPort = await getFreePort();
  const appProcess = spawn(
    "pnpm",
    ["--filter", "@workspace/resume-tailoring", "run", "dev"],
    {
      env: {
        ...process.env,
        BASE_PATH: "/",
        PORT: String(appPort),
        NODE_ENV: "test",
      },
      detached: true,
      stdio: "ignore",
    },
  );
  const browserProfile = await mkdtemp(
    join(tmpdir(), "generation-ats-browser-"),
  );
  let browser;
  let client;
  let sessionId;
  const consoleMessages = [];

  try {
    await waitForHttp(`http://127.0.0.1:${appPort}/`);
    ({ browser, client, sessionId } = await launchBrowser(
      `http://127.0.0.1:${appPort}/`,
      browserProfile,
    ));
    client.listeners.set(
      "Runtime.consoleAPICalled",
      new Set([
        (message) => {
          if (message.sessionId !== sessionId) return;
          consoleMessages.push(
            (message.params.args ?? [])
              .map((argument) => argument.value ?? argument.description ?? "")
              .join(" "),
          );
        },
      ]),
    );

    const sourceRecords = await seedSourceRecords(client, sessionId);
    await reloadPage(client, sessionId);
    await waitForTestId(client, sessionId, "select-active-profile");
    await installProviderMock(client, sessionId);

    const initialAccessibility = await evaluate(
      client,
      sessionId,
      `({
        resumeLabel: document.querySelector('[data-testid="textarea-resume"]')?.getAttribute("aria-label"),
        jobLabel: document.querySelector('[data-testid="textarea-job-description"]')?.getAttribute("aria-label"),
        menuExpanded: document.querySelector('[data-testid="button-open-mobile-nav"]')?.getAttribute("aria-expanded"),
        menuControls: document.querySelector('[data-testid="button-open-mobile-nav"]')?.getAttribute("aria-controls"),
        backendRole: document.querySelector('[data-testid="status-backend"]')?.getAttribute("role"),
      })`,
    );
    assert.deepEqual(initialAccessibility, {
      resumeLabel: "Profile and resume input",
      jobLabel: "Job description input",
      menuExpanded: "false",
      menuControls: "mobile-navigation",
      backendRole: "status",
    });

    await clickTestId(client, sessionId, "button-open-mobile-nav");
    await waitForTestId(client, sessionId, "mobile-nav-dialog");
    assert.deepEqual(
      await evaluate(
        client,
        sessionId,
        `({
          role: document.querySelector('[data-testid="mobile-nav-dialog"]')?.getAttribute("role"),
          modal: document.querySelector('[data-testid="mobile-nav-dialog"]')?.getAttribute("aria-modal"),
          labelledBy: document.querySelector('[data-testid="mobile-nav-dialog"]')?.getAttribute("aria-labelledby"),
          closeLabel: document.querySelector('[data-testid="button-close-mobile-nav"]')?.getAttribute("aria-label"),
          focusedClose: document.activeElement?.getAttribute("data-testid"),
        })`,
      ),
      {
        role: "dialog",
        modal: "true",
        labelledBy: "mobile-navigation-title",
        closeLabel: "Close navigation menu",
        focusedClose: "button-close-mobile-nav",
      },
    );
    await evaluate(
      client,
      sessionId,
      `document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); true`,
    );
    await waitForMissingTestId(client, sessionId, "mobile-nav-dialog");

    // Configure the provider through the same transient settings path used by
    // the product. The key is intentionally never persisted or rendered.
    await clickTestId(client, sessionId, "link-settings");
    await waitForTestId(client, sessionId, "input-api-key");
    await setControlValue(client, sessionId, "input-api-key", TEST_API_KEY);
    await clickTestId(client, sessionId, "button-save-settings");
    await waitForPageText(client, sessionId, "Provider settings saved");
    await clickTestId(client, sessionId, "link-back-workspace");
    await waitForTestId(client, sessionId, "button-parse-job-description");
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="provider-setup-notice"]')`,
      ),
      null,
    );

    const activeProfile = await evaluate(
      client,
      sessionId,
      `document.querySelector('[data-testid="select-active-profile"]')?.value`,
    );
    assert.equal(activeProfile, sourceRecords.profileId);
    await waitForTextareas(client, sessionId, {
      resume: "Alex Candidate\nFrontend Engineer\nTypeScript and React",
      jobDescription: "",
    });

    const jobDescription =
      "Senior frontend engineer building reliable TypeScript and React products.";
    await setTextarea(
      client,
      sessionId,
      "textarea-job-description",
      jobDescription,
    );
    await clickTestId(client, sessionId, "button-parse-job-description");
    await waitForTestId(client, sessionId, "parsed-job-description");
    await waitForTestIdText(
      client,
      sessionId,
      "job-description-feedback",
      "parsed and saved",
    );

    // Resume generation has a visible loading state before its mocked provider
    // response is released.
    await setProviderMockModes(client, sessionId, { generateMode: "loading" });
    await clickTestId(client, sessionId, "button-generate-resume");
    await waitForTestIdText(
      client,
      sessionId,
      "button-generate-resume",
      "Generating…",
    );
    await releaseDelayedGeneration(client, sessionId);
    await waitForTestId(client, sessionId, "textarea-generated-resume");
    await waitForTestIdText(
      client,
      sessionId,
      "generation-feedback-resume",
      "saved in this browser",
    );

    // Generated content is editable and must be explicitly saved before ATS.
    await setControlValue(
      client,
      sessionId,
      "textarea-generated-resume",
      "Edited generated resume for Alex",
    );
    await clickTestId(client, sessionId, "button-save-generated-resume");
    await waitForTestIdText(
      client,
      sessionId,
      "generation-feedback-resume",
      "edits were saved",
    );

    // Cover-letter generation exercises the provider error and the retry label.
    await setProviderMockModes(client, sessionId, { generateMode: "failure" });
    await clickTestId(client, sessionId, "button-generate-coverLetter");
    await waitForTestIdText(
      client,
      sessionId,
      "generation-feedback-coverLetter",
      "Mock generation provider unavailable",
    );
    assert.equal(
      (
        await evaluate(client, sessionId, "document.body.textContent")
      )?.includes(RAW_UPSTREAM_PAYLOAD),
      false,
    );

    await setProviderMockModes(client, sessionId, { generateMode: "success" });
    await waitForTestIdText(
      client,
      sessionId,
      "button-generate-coverLetter",
      "Retry cover letter",
    );
    await clickTestId(client, sessionId, "button-generate-coverLetter");
    await waitForTestId(client, sessionId, "textarea-generated-coverLetter");
    await setControlValue(
      client,
      sessionId,
      "textarea-generated-coverLetter",
      "Edited generated cover letter for Alex",
    );
    await clickTestId(client, sessionId, "button-save-generated-coverLetter");
    await waitForTestIdText(
      client,
      sessionId,
      "generation-feedback-coverLetter",
      "edits were saved",
    );

    // ATS failure is recoverable; the success response renders bounded score
    // metadata and keeps each gap category distinct.
    await setProviderMockModes(client, sessionId, { atsMode: "failure" });
    await clickTestId(client, sessionId, "button-analyze-ats-resume");
    await waitForTestIdText(
      client,
      sessionId,
      "ats-feedback-resume",
      "Mock ATS provider unavailable",
    );
    await setProviderMockModes(client, sessionId, { atsMode: "success" });
    await waitForTestIdText(
      client,
      sessionId,
      "button-analyze-ats-resume",
      "Retry ATS analysis",
    );
    await clickTestId(client, sessionId, "button-analyze-ats-resume");
    await waitForTestId(client, sessionId, "ats-report");
    await waitForTestIdText(
      client,
      sessionId,
      "ats-feedback-resume",
      "analysis saved",
    );

    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="ats-report"] [role="progressbar"]')?.getAttribute("aria-valuenow")`,
      ),
      "87",
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="ats-report"] [role="progressbar"]')?.getAttribute("aria-valuemin")`,
      ),
      "0",
    );
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="ats-report"] [role="progressbar"]')?.getAttribute("aria-valuemax")`,
      ),
      "100",
    );
    const resumeAtsText = await evaluate(
      client,
      sessionId,
      `document.querySelector('[data-testid="ats-panel-resume"]')?.textContent`,
    );
    assert.match(resumeAtsText, /Kubernetes/);
    assert.match(resumeAtsText, /Required keyword/);
    assert.match(resumeAtsText, /GraphQL/);
    assert.match(resumeAtsText, /Preferred keyword/);
    assert.match(resumeAtsText, /Fintech/);
    assert.match(resumeAtsText, /Industry signal/);
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `document.querySelector('[data-testid="ats-gap-group-critical"]')?.className.includes("border-accent")`,
      ),
      true,
    );

    // A second report proves the ATS association is per generated type, not a
    // single report shared by both output cards.
    await clickTestId(client, sessionId, "button-analyze-ats-coverLetter");
    await waitForTestId(client, sessionId, "ats-report");
    await waitForTestIdText(
      client,
      sessionId,
      "ats-feedback-coverLetter",
      "analysis saved",
    );

    const requests = await readProviderRequests(client, sessionId);
    assert.ok(
      requests.some(
        (request) =>
          request.operation === "generate" &&
          request.body.type === "resume" &&
          request.body.apiKey === TEST_API_KEY,
      ),
    );
    assert.ok(
      requests.some(
        (request) =>
          request.operation === "generate" &&
          request.body.type === "coverLetter",
      ),
    );
    assert.ok(requests.some((request) => request.operation === "ats"));

    const markupBeforeReload = await readPageMarkup(client, sessionId);
    assert.equal(markupBeforeReload.includes(TEST_API_KEY), false);
    assert.equal(markupBeforeReload.includes(RAW_UPSTREAM_PAYLOAD), false);
    assert.equal(
      consoleMessages.some(
        (message) =>
          message.includes(TEST_API_KEY) ||
          message.includes(RAW_UPSTREAM_PAYLOAD),
      ),
      false,
      "credentials and raw upstream payloads must not reach browser logs",
    );

    // Both saved generation records and their associated ATS reports restore
    // from IndexedDB after a real page reload.
    await reloadPage(client, sessionId, {
      resumeText: "Alex Candidate\nFrontend Engineer\nTypeScript and React",
      jobDescriptionText: jobDescription,
    });
    await waitForTestId(client, sessionId, "textarea-generated-resume");
    await waitForTestId(client, sessionId, "textarea-generated-coverLetter");
    assert.equal(
      await readGeneratedValue(client, sessionId, "resume"),
      "Edited generated resume for Alex",
    );
    assert.equal(
      await readGeneratedValue(client, sessionId, "coverLetter"),
      "Edited generated cover letter for Alex",
    );
    await waitForTestIdText(
      client,
      sessionId,
      "ats-panel-resume",
      "Saved locally",
    );
    await waitForTestIdText(
      client,
      sessionId,
      "ats-panel-coverLetter",
      "Saved locally",
    );
    const editedCoverLetterAfterReload =
      "Final edited cover letter after reload";
    await setControlValue(
      client,
      sessionId,
      "textarea-generated-coverLetter",
      editedCoverLetterAfterReload,
    );
    await clickTestId(client, sessionId, "button-save-generated-coverLetter");
    await waitForTestIdText(
      client,
      sessionId,
      "generation-feedback-coverLetter",
      "edits were saved",
    );
    const persistedCoverLetterAfterEdit = await evaluate(
      client,
      sessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) =>
        (await createLocalStore().listGenerations()).find(
          ({ type }) => type === "coverLetter",
        )
      )`,
    );
    assert.equal(
      persistedCoverLetterAfterEdit?.content,
      editedCoverLetterAfterReload,
      "saving a restored cover letter must update its persisted generation record",
    );
    const restoredMarkup = await readPageMarkup(client, sessionId);
    assert.equal(restoredMarkup.includes(TEST_API_KEY), false);
    assert.equal(restoredMarkup.includes(RAW_UPSTREAM_PAYLOAD), false);

    await reloadPage(client, sessionId, {
      resumeText: "Alex Candidate\nFrontend Engineer\nTypeScript and React",
      jobDescriptionText: jobDescription,
    });
    await waitForTestId(client, sessionId, "textarea-generated-coverLetter");
    assert.equal(
      await readGeneratedValue(client, sessionId, "coverLetter"),
      editedCoverLetterAfterReload,
      "saved cover-letter edits must remain visible after a full-page reload",
    );

    // The provider key and page mock are intentionally tab-memory state, so a
    // real reload clears both. Restore them before exercising fresh ATS
    // reports below.
    await installProviderMock(client, sessionId);
    await clickTestId(client, sessionId, "link-settings");
    await waitForTestId(client, sessionId, "input-api-key");
    await setControlValue(client, sessionId, "input-api-key", TEST_API_KEY);
    await clickTestId(client, sessionId, "button-save-settings");
    await waitForPageText(client, sessionId, "Provider settings saved");
    await clickTestId(client, sessionId, "link-back-workspace");
    await waitForTestId(client, sessionId, "button-export-resume-markdown");
    await clickTestId(client, sessionId, "button-analyze-ats-coverLetter");
    await waitForTestId(client, sessionId, "ats-report");
    await waitForTestIdText(
      client,
      sessionId,
      "ats-feedback-coverLetter",
      "analysis saved",
    );

    // Intercept the browser save picker rather than the network. This keeps
    // export assertions deterministic and proves that all three formats are
    // produced locally.
    await installDownloadMock(client, sessionId);
    const exportFormats = ["markdown", "pdf", "docx"];
    const exportTypes = ["resume", "coverLetter"];
    const expectedExportNames = {
      resume: {
        markdown: "tailored-resume.md",
        pdf: "tailored-resume.pdf",
        docx: "tailored-resume.docx",
      },
      coverLetter: {
        markdown: "cover-letter.md",
        pdf: "cover-letter.pdf",
        docx: "cover-letter.docx",
      },
    };

    // A critical gap gates every format and every export action. Dismissing
    // the dialog does not write a file; acknowledging it does.
    for (const type of exportTypes) {
      for (const format of exportFormats) {
        await clearDownloadedFiles(client, sessionId);
        await clickTestId(client, sessionId, `button-export-${type}-${format}`);
        await waitForTestId(client, sessionId, `export-gate-${type}`);
        assert.equal(
          await evaluate(
            client,
            sessionId,
            `document.querySelector('[data-testid="button-confirm-export-override"]')?.disabled`,
          ),
          true,
        );
        assert.equal((await readDownloadedFiles(client, sessionId)).length, 0);

        await clickTestId(client, sessionId, "button-cancel-export");
        await waitForMissingTestId(client, sessionId, `export-gate-${type}`);

        await clickTestId(client, sessionId, `button-export-${type}-${format}`);
        await waitForTestId(client, sessionId, `export-gate-${type}`);
        await clickTestId(client, sessionId, "checkbox-export-override");
        assert.equal(
          await evaluate(
            client,
            sessionId,
            `document.querySelector('[data-testid="button-confirm-export-override"]')?.disabled`,
          ),
          false,
        );
        await clickTestId(client, sessionId, "button-confirm-export-override");
        await waitForTestIdText(
          client,
          sessionId,
          `export-feedback-${type}`,
          `${format.toUpperCase()} downloaded`,
        );

        const files = await readDownloadedFiles(client, sessionId);
        assert.equal(files.length, 1);
        const file = files[0];
        assert.equal(file.filename, expectedExportNames[type][format]);
        assert.match(file.filename, /^[a-z0-9-]+\.(markdown|md|pdf|docx)$/);
        const bytes = Buffer.from(file.bytes);
        const body = bytes.toString("utf8");
        const expectedExportContent =
          type === "resume"
            ? /Edited generated/
            : /Final edited cover letter after reload/;
        if (format === "markdown") {
          assert.equal(file.mimeType, "text/markdown;charset=utf-8");
          assert.match(body, /^# (Tailored Resume|Cover Letter)\n\n/);
          assert.match(body, expectedExportContent);
          assert.equal(body.endsWith("\n"), true);
        } else if (format === "pdf") {
          assert.equal(file.mimeType, "application/pdf");
          assert.equal(body.startsWith("%PDF-1.4"), true);
          assert.match(body, expectedExportContent);
          assert.match(body, /\/Type \/Catalog/);
          assert.match(body, /\/Type \/Pages/);
          assert.match(body, /xref/);
          assert.match(body, /trailer/);
          assert.match(body, /startxref/);
          assert.match(body, /%%EOF/);
        } else {
          assert.equal(
            file.mimeType,
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          );
          assert.equal(bytes[0], 0x50);
          assert.equal(bytes[1], 0x4b);
          assert.match(body, /PK\u0001\u0002/);
          assert.match(body, /PK\u0005\u0006/);
          assert.match(body, /word\/document\.xml/);
          assert.match(body, expectedExportContent);
        }
      }
    }

    // With no critical gaps, all formats bypass the gate for both output
    // cards. The provider mock still only handles parse/generate/ATS calls.
    await setProviderMockModes(client, sessionId, {
      atsMissingCritical: [],
    });
    for (const type of exportTypes) {
      await clickTestId(client, sessionId, `button-analyze-ats-${type}`);
      await waitForTestIdText(
        client,
        sessionId,
        `ats-feedback-${type}`,
        "analysis saved",
      );
      for (const format of exportFormats) {
        await clearDownloadedFiles(client, sessionId);
        await clickTestId(client, sessionId, `button-export-${type}-${format}`);
        await waitForTestIdText(
          client,
          sessionId,
          `export-feedback-${type}`,
          `${format.toUpperCase()} downloaded`,
        );
        assert.equal((await readDownloadedFiles(client, sessionId)).length, 1);
        assert.equal(
          (await readDownloadedFiles(client, sessionId))[0].filename,
          expectedExportNames[type][format],
        );
        assert.equal(
          await evaluate(
            client,
            sessionId,
            `document.querySelector('[data-testid="export-gate-${type}"]') === null`,
          ),
          true,
        );
      }
    }

    // A save-picker failure is surfaced without mutating the draft, while an
    // AbortError is intentionally treated as a user-canceled export.
    await clearDownloadedFiles(client, sessionId);
    await setDownloadMockMode(client, sessionId, "failure");
    await clickTestId(client, sessionId, "button-export-resume-markdown");
    await waitForTestIdText(
      client,
      sessionId,
      "export-feedback-resume",
      "MARKDOWN export failed",
    );
    assert.equal((await readDownloadedFiles(client, sessionId)).length, 0);

    await setDownloadMockMode(client, sessionId, "cancel");
    await clickTestId(client, sessionId, "button-export-resume-markdown");
    await waitForTestIdText(
      client,
      sessionId,
      "export-feedback-resume",
      "Export canceled",
    );
    assert.equal((await readDownloadedFiles(client, sessionId)).length, 0);
    await setDownloadMockMode(client, sessionId, "success");

    // A canceled or failed picker must not poison the next export when the
    // browser falls back to an anchor and object URL. Check both binary
    // formats for both generated result types and require exactly one file
    // with no object URLs left behind.
    await setDownloadMockTransport(client, sessionId, "fallback");
    for (const type of exportTypes) {
      for (const format of ["pdf", "docx"]) {
        await clearDownloadedFiles(client, sessionId);
        await clickTestId(client, sessionId, `button-export-${type}-${format}`);
        await waitForTestIdText(
          client,
          sessionId,
          `export-feedback-${type}`,
          `${format.toUpperCase()} downloaded`,
        );
        const files = await readDownloadedFiles(client, sessionId);
        assert.equal(
          files.length,
          1,
          `${type} ${format} should download exactly one file after picker recovery`,
        );
        const [file] = files;
        assert.equal(file.filename, expectedExportNames[type][format]);
        const bytes = Buffer.from(file.bytes);
        if (format === "pdf") {
          assert.equal(file.mimeType, "application/pdf");
          assert.equal(bytes.toString("utf8").startsWith("%PDF-1.4"), true);
        } else {
          assert.equal(
            file.mimeType,
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          );
          assert.equal(bytes[0], 0x50);
          assert.equal(bytes[1], 0x4b);
        }
        await evaluate(
          client,
          sessionId,
          "new Promise((resolve) => window.setTimeout(resolve, 0))",
        );
        assert.equal(
          await evaluate(
            client,
            sessionId,
            "window.__downloadMock?.blobs.size ?? 0",
          ),
          0,
          `${type} ${format} should revoke its fallback object URL`,
        );
      }
    }
    await setDownloadMockTransport(client, sessionId, "picker");

    // Whitespace-only generated content is rejected before a Blob is made.
    await setControlValue(
      client,
      sessionId,
      "textarea-generated-resume",
      "   \r\n\t ",
    );
    await clickTestId(client, sessionId, "button-export-resume-markdown");
    await waitForTestIdText(
      client,
      sessionId,
      "export-feedback-resume",
      "no generated content to export",
    );
    assert.equal((await readDownloadedFiles(client, sessionId)).length, 0);

    // Markup-like and control-character content remains exportable without
    // leaking unsafe XML/PDF syntax.
    const malformedContent = "A <strong>fit</strong> & a team\r\n\u0000";
    await setControlValue(
      client,
      sessionId,
      "textarea-generated-resume",
      malformedContent,
    );
    await clickTestId(client, sessionId, "button-save-generated-resume");
    await waitForTestIdText(
      client,
      sessionId,
      "generation-feedback-resume",
      "edits were saved",
    );
    await clearDownloadedFiles(client, sessionId);
    await clickTestId(client, sessionId, "button-export-resume-docx");
    await waitForTestIdText(
      client,
      sessionId,
      "export-feedback-resume",
      "DOCX downloaded",
    );
    const malformedDocx = (await readDownloadedFiles(client, sessionId))[0];
    assert.match(
      Buffer.from(malformedDocx.bytes).toString("utf8"),
      /A &lt;strong&gt;fit&lt;\/strong&gt; &amp; a team/,
    );

    // A long document is inspected in every format, including PDF pagination
    // and the final DOCX/Markdown content marker.
    const longContent = Array.from({ length: 180 }, (_, index) =>
      index === 0
        ? "Long experience entry 1: José García built durable systems for customers"
        : index === 179
          ? "Long experience entry 180: François led Zoë's international team"
          : `Long experience entry ${index + 1}: delivered durable systems for customers`,
    ).join("\n");
    await setControlValue(
      client,
      sessionId,
      "textarea-generated-resume",
      longContent,
    );
    await clickTestId(client, sessionId, "button-save-generated-resume");
    await waitForTestIdText(
      client,
      sessionId,
      "generation-feedback-resume",
      "edits were saved",
    );
    await clickTestId(client, sessionId, "button-analyze-ats-resume");
    await waitForTestIdText(
      client,
      sessionId,
      "ats-feedback-resume",
      "analysis saved",
    );

    for (const format of exportFormats) {
      await clearDownloadedFiles(client, sessionId);
      await clickTestId(client, sessionId, `button-export-resume-${format}`);
      await waitForTestIdText(
        client,
        sessionId,
        "export-feedback-resume",
        `${format.toUpperCase()} downloaded`,
      );
      const file = (await readDownloadedFiles(client, sessionId))[0];
      const body = Buffer.from(file.bytes).toString("utf8");
      assert.equal(file.filename, expectedExportNames.resume[format]);
      assert.match(body, /Long experience entry 180/);
      if (format === "pdf") {
        assert.ok((body.match(/\/Type \/Page\b/g) ?? []).length >= 4);
        assert.match(body, /Jos\\351 Garc\\355a/);
        assert.match(body, /Fran\\347ois led Zo\\353/);
        assert.match(body, /\/Type \/Catalog/);
        assert.match(body, /xref/);
        assert.match(body, /startxref/);
      }
      if (format === "docx") {
        assert.equal(file.bytes[0], 0x50);
        assert.equal(file.bytes[1], 0x4b);
        assert.match(body, /PK\u0001\u0002/);
        assert.match(body, /PK\u0005\u0006/);
        assert.match(body, /word\/document\.xml/);
      }
      if (format === "markdown") {
        assert.equal(body.endsWith("\n"), true);
      }
    }

    // Repeat the long-document checks for the cover letter so both generated
    // output types are covered at the browser save-picker boundary.
    await setControlValue(
      client,
      sessionId,
      "textarea-generated-coverLetter",
      longContent,
    );
    await clickTestId(client, sessionId, "button-save-generated-coverLetter");
    await waitForTestIdText(
      client,
      sessionId,
      "generation-feedback-coverLetter",
      "edits were saved",
    );
    await clickTestId(client, sessionId, "button-analyze-ats-coverLetter");
    await waitForTestIdText(
      client,
      sessionId,
      "ats-feedback-coverLetter",
      "analysis saved",
    );
    for (const format of exportFormats) {
      await clearDownloadedFiles(client, sessionId);
      await clickTestId(
        client,
        sessionId,
        `button-export-coverLetter-${format}`,
      );
      await waitForTestIdText(
        client,
        sessionId,
        "export-feedback-coverLetter",
        `${format.toUpperCase()} downloaded`,
      );
      const file = (await readDownloadedFiles(client, sessionId))[0];
      const body = Buffer.from(file.bytes).toString("utf8");
      assert.equal(file.filename, expectedExportNames.coverLetter[format]);
      assert.match(body, /Long experience entry 180/);
      if (format === "markdown") {
        assert.equal(body.endsWith("\n"), true);
      } else if (format === "pdf") {
        assert.equal(body.startsWith("%PDF-1.4"), true);
        assert.ok((body.match(/\/Type \/Page\b/g) ?? []).length >= 4);
        assert.match(body, /Jos\\351 Garc\\355a/);
        assert.match(body, /Fran\\347ois led Zo\\353/);
        assert.match(body, /\/Type \/Catalog/);
        assert.match(body, /xref/);
        assert.match(body, /startxref/);
        assert.match(body, /%%EOF/);
      } else {
        assert.equal(file.bytes[0], 0x50);
        assert.equal(file.bytes[1], 0x4b);
        assert.match(body, /PK\u0001\u0002/);
        assert.match(body, /PK\u0005\u0006/);
        assert.match(body, /word\/document\.xml/);
      }
    }

    // Chromium's fallback path uses an anchor and object URL when the
    // File System Access API is unavailable. Exercise that real DOM path for
    // both generated types and all formats, including the long drafts above.
    await setDownloadMockTransport(client, sessionId, "fallback");
    for (const type of exportTypes) {
      for (const format of exportFormats) {
        await clearDownloadedFiles(client, sessionId);
        await clickTestId(client, sessionId, `button-export-${type}-${format}`);
        await waitForTestIdText(
          client,
          sessionId,
          `export-feedback-${type}`,
          `${format.toUpperCase()} downloaded`,
        );
        const file = (await readDownloadedFiles(client, sessionId))[0];
        const bytes = Buffer.from(file.bytes);
        const body = bytes.toString("utf8");
        assert.equal(file.filename, expectedExportNames[type][format]);
        assert.match(body, /Long experience entry 180/);
        if (format === "markdown") {
          assert.equal(file.mimeType, "text/markdown;charset=utf-8");
          assert.equal(body.endsWith("\n"), true);
        } else if (format === "pdf") {
          assert.equal(file.mimeType, "application/pdf");
          assert.equal(body.startsWith("%PDF-1.4"), true);
          assert.ok((body.match(/\/Type \/Page\b/g) ?? []).length >= 4);
          assert.match(body, /Jos\\351 Garc\\355a/);
          assert.match(body, /Fran\\347ois led Zo\\353/);
          assert.match(body, /\/Type \/Catalog/);
          assert.match(body, /xref/);
          assert.match(body, /startxref/);
          assert.match(body, /%%EOF/);
        } else {
          assert.equal(
            file.mimeType,
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          );
          assert.equal(bytes[0], 0x50);
          assert.equal(bytes[1], 0x4b);
          assert.match(body, /PK\u0001\u0002/);
          assert.match(body, /PK\u0005\u0006/);
          assert.match(body, /word\/document\.xml/);
        }
      }
    }
    await setDownloadMockTransport(client, sessionId, "picker");

    const exportRequests = await readProviderRequests(client, sessionId);
    assert.equal(
      exportRequests.some((request) => request.operation === "export"),
      false,
      "exports must not call a server export endpoint",
    );

    // The saved library uses real tab relationships and a keyboard-dismissable
    // modal rather than relying on visual styling alone.
    await clickTestId(client, sessionId, "link-library");
    await waitForTestId(client, sessionId, "button-new-profile");
    assert.deepEqual(
      await evaluate(
        client,
        sessionId,
        `(() => {
          const tab = document.querySelector('[data-testid="button-new-profile"]')
            ?.closest("main")
            ?.querySelector('[role="tab"][aria-selected="true"]');
          const panel = document.querySelector('[role="tabpanel"]');
          return {
            tabId: tab?.id,
            controls: tab?.getAttribute("aria-controls"),
            panelId: panel?.id,
            labelledBy: panel?.getAttribute("aria-labelledby"),
          };
        })()`,
      ),
      {
        tabId: "library-tab-profiles",
        controls: "library-panel-profiles",
        panelId: "library-panel-profiles",
        labelledBy: "library-tab-profiles",
      },
    );
    await clickTestId(client, sessionId, "button-new-profile");
    await waitForTestId(client, sessionId, "library-dialog");
    assert.deepEqual(
      await evaluate(
        client,
        sessionId,
        `(() => {
          const dialog = document.querySelector('[data-testid="library-dialog"]');
          return {
            role: dialog?.getAttribute("role"),
            modal: dialog?.getAttribute("aria-modal"),
            labelledBy: dialog?.getAttribute("aria-labelledby"),
            titlePresent: Boolean(dialog?.querySelector("h2")),
          };
        })()`,
      ),
      {
        role: "dialog",
        modal: "true",
        labelledBy: await evaluate(
          client,
          sessionId,
          `document.querySelector('[data-testid="library-dialog"]')?.getAttribute("aria-labelledby")`,
        ),
        titlePresent: true,
      },
    );
    await evaluate(
      client,
      sessionId,
      `document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); true`,
    );
    await waitForMissingTestId(client, sessionId, "library-dialog");

    // Copy a saved generated result into the active workspace, then delete only
    // its library record. The draft must survive both the confirmation flow and
    // a subsequent page reload.
    await clickTestId(client, sessionId, "library-tab-generations");
    const generatedResumeId = await evaluate(
      client,
      sessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) =>
        (await createLocalStore().listGenerations()).find(({ type }) => type === "resume")?.id
      )`,
    );
    assert.ok(generatedResumeId);
    const generatedCoverLetter = await evaluate(
      client,
      sessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) =>
        (await createLocalStore().listGenerations()).find(({ type }) => type === "coverLetter")
      )`,
    );
    assert.ok(generatedCoverLetter?.id);
    const generatedRecordsBeforeDelete = await evaluate(
      client,
      sessionId,
      `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) =>
        (await createLocalStore().listGenerations()).filter(({ id }) =>
          [${JSON.stringify(generatedResumeId)}, ${JSON.stringify(generatedCoverLetter.id)}].includes(id)
        ).sort((left, right) => left.id.localeCompare(right.id))
      )`,
    );
    const generatedResumeUseTestId = `button-use-generation-${generatedResumeId}`;
    const generatedResumeDeleteTestId = `button-delete-generation-${generatedResumeId}`;
    const generatedCoverLetterDeleteTestId = `button-delete-generation-${generatedCoverLetter.id}`;
    await waitForTestId(client, sessionId, generatedResumeUseTestId);
    await clickTestId(client, sessionId, generatedResumeUseTestId);
    await waitForTestId(client, sessionId, "link-back-workspace");
    await clickTestId(client, sessionId, "link-back-workspace");
    await waitForTestId(client, sessionId, "textarea-resume");

    const workspaceBeforeGenerationDelete = await readTextareas(
      client,
      sessionId,
    );
    assert.equal(workspaceBeforeGenerationDelete.resume, longContent);
    assert.equal(
      workspaceBeforeGenerationDelete.jobDescription,
      jobDescription,
    );

    await clickTestId(client, sessionId, "link-library");
    await waitForTestId(client, sessionId, "button-new-profile");
    await clickTestId(client, sessionId, "library-tab-generations");
    await waitForTestId(client, sessionId, generatedResumeDeleteTestId);
    await clickTestId(client, sessionId, generatedResumeDeleteTestId);
    await waitForTestIdText(
      client,
      sessionId,
      "library-dialog",
      "This removes only this generated result",
    );
    await clickTestId(client, sessionId, "button-confirm-delete");
    await waitForMissingTestId(client, sessionId, "library-dialog");
    await waitForMissingTestId(client, sessionId, generatedResumeDeleteTestId);
    assert.equal(
      await evaluate(
        client,
        sessionId,
        `Boolean(document.querySelector('[aria-label="Delete cover letter for Alex Candidate"]'))`,
      ),
      true,
      "deleting one generated result must keep the other saved result",
    );

    await waitForTestId(client, sessionId, generatedCoverLetterDeleteTestId);
    await clickTestId(client, sessionId, generatedCoverLetterDeleteTestId);
    await waitForTestIdText(
      client,
      sessionId,
      "library-dialog",
      "This removes only this generated result",
    );
    await clickTestId(client, sessionId, "button-confirm-delete");
    await waitForMissingTestId(client, sessionId, "library-dialog");
    await waitForMissingTestId(
      client,
      sessionId,
      generatedCoverLetterDeleteTestId,
    );
    await waitForTestId(
      client,
      sessionId,
      `button-undo-generation-delete-${generatedResumeId}`,
    );
    await waitForTestId(
      client,
      sessionId,
      `button-undo-generation-delete-${generatedCoverLetter.id}`,
    );

    await clickTestId(
      client,
      sessionId,
      `button-undo-generation-delete-${generatedCoverLetter.id}`,
    );
    await waitForTestId(client, sessionId, generatedCoverLetterDeleteTestId);
    await waitForMissingTestId(
      client,
      sessionId,
      `button-undo-generation-delete-${generatedCoverLetter.id}`,
    );
    await waitForTestId(client, sessionId, "button-undo-generation-delete");
    await clickTestId(client, sessionId, "button-undo-generation-delete");
    await waitForTestId(client, sessionId, generatedResumeDeleteTestId);
    await waitForMissingTestId(
      client,
      sessionId,
      "button-undo-generation-delete",
    );
    assert.deepEqual(
      await evaluate(
        client,
        sessionId,
        `import("/src/lib/indexed-db.ts").then(async ({ createLocalStore }) =>
          (await createLocalStore().listGenerations()).filter(({ id }) =>
            [${JSON.stringify(generatedResumeId)}, ${JSON.stringify(generatedCoverLetter.id)}].includes(id)
          ).sort((left, right) => left.id.localeCompare(right.id))
        )`,
      ),
      generatedRecordsBeforeDelete,
      "undo must restore both generated records with their original metadata",
    );

    await clickTestId(client, sessionId, "link-back-workspace");
    await waitForTextareas(client, sessionId, workspaceBeforeGenerationDelete);
    await reloadPage(client, sessionId, {
      resumeText: workspaceBeforeGenerationDelete.resume,
      jobDescriptionText: workspaceBeforeGenerationDelete.jobDescription,
    });
    assert.deepEqual(
      await readTextareas(client, sessionId),
      workspaceBeforeGenerationDelete,
    );
  } finally {
    await client?.close();
    await stopProcess(browser);
    await stopProcess(appProcess);
    await rm(browserProfile, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});
