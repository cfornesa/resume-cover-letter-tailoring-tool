import {
  type AtsReport,
  type GeneratedContent,
  type ParsedJobDescription,
  type ProviderFixtureAtsCheckRequest,
  type ProviderFixtureGenerateRequest,
  type ProviderFixtureParseRequest,
} from "@workspace/api-zod";
import { providerError } from "./errors";

const FIXTURE_PROVIDER = "openai" as const;
const INVALID_RESPONSE_DETAIL = "private-invalid-provider-fixture-response";
const MARKDOWN_FIXTURE_ENABLED =
  process.env.DRAFTLINE_PROVIDER_FIXTURE_MARKDOWN === "1";

function fixtureFailure(
  mode: ProviderFixtureParseRequest["fixtureMode"],
): never {
  switch (mode) {
    case "retryable-error":
      throw providerError(FIXTURE_PROVIDER, "upstream_error", true);
    case "configuration-error":
      throw providerError(FIXTURE_PROVIDER, "configuration_error", false);
    case "refused":
      throw providerError(FIXTURE_PROVIDER, "refused", false);
    case "timeout":
      throw providerError(FIXTURE_PROVIDER, "timeout", true);
    case "rate-limited":
      throw providerError(FIXTURE_PROVIDER, "rate_limited", true);
    default:
      throw providerError(FIXTURE_PROVIDER, "malformed_response", false);
  }
}

function fixtureDelay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

const parsedJobDescription: ParsedJobDescription = {
  requiredKeywords: ["TypeScript", "React", "Kubernetes"],
  preferredKeywords: ["GraphQL"],
  industry: "Technology",
  seniorityLevel: "Senior",
};

const slowParsedJobDescription: ParsedJobDescription = {
  requiredKeywords: ["stale slow response"],
  preferredKeywords: ["should not win"],
  industry: "Stale fixture response",
  seniorityLevel: "Outdated",
};

const atsReport: AtsReport = {
  matchScore: 87,
  missingCritical: ["Kubernetes"],
  missingPreferred: ["GraphQL"],
  inferredIndustryGaps: ["Fintech"],
};

/**
 * This adapter is deliberately stateless and never reads credentials. The
 * request bodies contain only the operation inputs needed to exercise the
 * browser workflow.
 */
export function createProviderFixtureAdapter() {
  return {
    async parseJobDescription(
      request: ProviderFixtureParseRequest,
    ): Promise<unknown> {
      if (request.fixtureMode === "slow") {
        await fixtureDelay(10_000);
        return slowParsedJobDescription;
      }
      if (
        request.fixtureMode === "retryable-error" ||
        request.fixtureMode === "configuration-error" ||
        request.fixtureMode === "refused" ||
        request.fixtureMode === "timeout" ||
        request.fixtureMode === "rate-limited"
      ) {
        fixtureFailure(request.fixtureMode);
      }
      if (request.fixtureMode === "malformed-response") {
        return {
          invalidResponse: `${INVALID_RESPONSE_DETAIL}: ${request.jdText}`,
        };
      }
      return parsedJobDescription;
    },
    async generate(
      request: ProviderFixtureGenerateRequest,
    ): Promise<GeneratedContent | unknown> {
      if (request.fixtureMode === "slow") await fixtureDelay(10_000);
      if (
        request.fixtureMode === "retryable-error" ||
        request.fixtureMode === "configuration-error" ||
        request.fixtureMode === "refused" ||
        request.fixtureMode === "timeout" ||
        request.fixtureMode === "rate-limited"
      ) {
        fixtureFailure(request.fixtureMode);
      }
      if (request.fixtureMode === "malformed-response") {
        return {
          invalidResponse: `${INVALID_RESPONSE_DETAIL}: ${request.resumeText}`,
        };
      }
      return {
        type: request.type,
        content: MARKDOWN_FIXTURE_ENABLED
          ? request.type === "resume"
            ? "**Fixture tailored resume for Alex Candidate**"
            : "**Fixture cover letter for Alex Candidate**"
          : request.type === "resume"
            ? "Fixture tailored resume for Alex Candidate"
            : "Fixture cover letter for Alex Candidate",
      };
    },
    async checkAts(
      request: ProviderFixtureAtsCheckRequest,
    ): Promise<AtsReport | unknown> {
      if (request.fixtureMode === "slow") await fixtureDelay(10_000);
      if (
        request.fixtureMode === "retryable-error" ||
        request.fixtureMode === "configuration-error" ||
        request.fixtureMode === "refused" ||
        request.fixtureMode === "timeout" ||
        request.fixtureMode === "rate-limited"
      ) {
        fixtureFailure(request.fixtureMode);
      }
      if (request.fixtureMode === "malformed-response") {
        return {
          invalidResponse: `${INVALID_RESPONSE_DETAIL}: ${request.generatedContent}`,
        };
      }
      return atsReport;
    },
  };
}

export type ProviderFixtureAdapter = ReturnType<
  typeof createProviderFixtureAdapter
>;