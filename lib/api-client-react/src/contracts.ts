/**
 * Browser-facing access to the canonical runtime contracts. This is a
 * separate entry point so generated OpenAPI barrels cannot shadow them.
 */
export * from "@workspace/api-zod";

import type {
  AtsCheckRequest,
  AtsReport,
  GenerateRequest,
  GeneratedContent,
  ParseJobDescriptionRequest,
  ParsedJobDescription,
  SafeErrorResponse,
} from "@workspace/api-zod";
import type {
  AtsCheckRequest as GeneratedAtsCheckRequest,
  AtsReport as GeneratedAtsReport,
  GenerateRequest as GeneratedGenerateRequest,
  GeneratedContent as GeneratedGeneratedContent,
  ParseJobDescriptionRequest as GeneratedParseJobDescriptionRequest,
  ParsedJobDescription as GeneratedParsedJobDescription,
  SafeErrorResponse as GeneratedSafeErrorResponse,
} from "./generated/api.schemas";

type Equal<Left, Right> =
  (<T>() => T extends Left ? 1 : 2) extends <T>() => T extends Right ? 1 : 2
    ? true
    : false;
type Assert<T extends true> = T;

/**
 * Keep the browser client's generated wire types aligned with the runtime
 * contracts. These checks run as part of the library typecheck.
 */
type GeneratedClientContractsMatchRuntime = [
  Assert<
    Equal<GeneratedParseJobDescriptionRequest, ParseJobDescriptionRequest>
  >,
  Assert<Equal<GeneratedGenerateRequest, GenerateRequest>>,
  Assert<Equal<GeneratedAtsCheckRequest, AtsCheckRequest>>,
  Assert<Equal<GeneratedParsedJobDescription, ParsedJobDescription>>,
  Assert<Equal<GeneratedGeneratedContent, GeneratedContent>>,
  Assert<Equal<GeneratedAtsReport, AtsReport>>,
  Assert<Equal<GeneratedSafeErrorResponse, SafeErrorResponse>>,
];
