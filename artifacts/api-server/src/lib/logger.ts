import pino, {
  type Bindings,
  type DestinationStream,
  type LogFn,
  type Logger,
} from "pino";
import type { IncomingMessage, ServerResponse } from "node:http";

export type ProviderFailureOperation = "parse-jd" | "generate" | "ats-check";

export type ProviderFailureClassification =
  | "configuration_error"
  | "timeout"
  | "rate_limited"
  | "malformed_response"
  | "refused"
  | "upstream_error"
  | "unknown";

export type ProviderFailureDiagnostic = Readonly<{
  operation: ProviderFailureOperation;
  classification: ProviderFailureClassification;
  statusCode: number;
  requestId?: string;
}>;

export type ProviderFailureDiagnosticEvent = ProviderFailureDiagnostic & {
  event: "provider_failure";
};

type DiagnosticLogger = {
  warn(fields: ProviderFailureDiagnosticEvent, message: string): void;
};

/**
 * Build the only event shape allowed for provider-failure diagnostics.
 *
 * Do not spread the input here: callers may be holding a caught provider
 * value or a future object with request/upstream data attached to it.
 */
export function providerFailureDiagnostic(
  diagnostic: ProviderFailureDiagnostic,
): ProviderFailureDiagnosticEvent {
  return {
    event: "provider_failure",
    operation: diagnostic.operation,
    classification: diagnostic.classification,
    statusCode: diagnostic.statusCode,
    ...(diagnostic.requestId ? { requestId: diagnostic.requestId } : {}),
  };
}

export function logProviderFailure(
  target: DiagnosticLogger,
  diagnostic: ProviderFailureDiagnostic,
): void {
  target.warn(
    providerFailureDiagnostic(diagnostic),
    "Provider request failed",
  );
}

export function errorLogSerializer(_error: unknown) {
  // Provider and parser errors can contain prompts, generated content, or
  // credentials. Keep the error shape useful only as a failure marker; the
  // request serializer below retains the correlation fields needed to
  // diagnose the request.
  return { type: "request_error" as const };
}

type LoggerOptions = {
  production?: boolean;
  destination?: DestinationStream;
};

const SAFE_PRODUCTION_LOG_FIELDS = new Set([
  "req",
  "res",
  "err",
  "responseTime",
  "requestId",
  "event",
  "operation",
  "classification",
  "statusCode",
  "port",
]);

const SAFE_PRODUCTION_BINDING_FIELDS = new Set([
  "req",
  "res",
  "err",
  "reqId",
  "requestId",
  "event",
  "operation",
  "classification",
  "statusCode",
  "port",
]);

function sanitizeProductionBindings(bindings: Bindings): Bindings {
  const safeBindings: Bindings = {};
  for (const [key, value] of Object.entries(bindings)) {
    if (!SAFE_PRODUCTION_BINDING_FIELDS.has(key)) {
      continue;
    }

    safeBindings[key] =
      key === "req"
        ? requestLogSerializer(value as IncomingMessage)
        : key === "res"
          ? responseLogSerializer(value as ServerResponse)
          : key === "err"
            ? errorLogSerializer(value)
            : value;
  }
  return safeBindings;
}

function productionBindingsFormatter(
  bindings: Bindings,
): Bindings {
  return sanitizeProductionBindings(bindings);
}

function guardProductionBindings(target: Logger): Logger {
  const child = target.child;
  target.child = function guardedChild(
    this: Logger,
    bindings: Bindings,
    options?: Parameters<Logger["child"]>[1],
  ) {
    return child.call(this, sanitizeProductionBindings(bindings), options);
  } as Logger["child"];

  const setBindings = target.setBindings;
  target.setBindings = function guardedSetBindings(
    this: Logger,
    bindings: Bindings,
  ): void {
    setBindings.call(this, sanitizeProductionBindings(bindings));
  };

  return target;
}

function productionLogMethod(
  this: Logger,
  args: Parameters<LogFn>,
  method: LogFn,
): void {
  const [fields, ...rest] = args;
  if (
    fields === null ||
    typeof fields !== "object" ||
    Array.isArray(fields)
  ) {
    method.apply(this, args);
    return;
  }

  const safeFields = Object.fromEntries(
    Object.entries(fields).filter(([key]) =>
      SAFE_PRODUCTION_LOG_FIELDS.has(key),
    ),
  );
  if ("err" in safeFields) {
    safeFields.err = errorLogSerializer(safeFields.err);
  }
  method.apply(this, [safeFields, ...rest] as Parameters<LogFn>);
}

export function createLogger(options: LoggerOptions = {}): Logger {
  const isProduction =
    options.production ?? process.env.NODE_ENV === "production";

  const instance = pino(
    {
      level: process.env.LOG_LEVEL ?? "info",
      redact: [
        "req.body",
        "req.query",
        "req.params",
        "req.headers.authorization",
        "req.headers.cookie",
        "req.headers['x-api-key']",
        "req.headers['x-goog-api-key']",
        "res.headers['set-cookie']",
      ],
      serializers: {
        err: errorLogSerializer,
      },
      ...(isProduction
        ? {
            hooks: {
              logMethod: productionLogMethod,
            },
            formatters: {
              bindings: productionBindingsFormatter,
            },
          }
        : {
            transport: {
              target: "pino-pretty",
              options: { colorize: true },
            },
          }),
    },
    options.destination,
  );

  return isProduction ? guardProductionBindings(instance) : instance;
}

export const logger = createLogger();

export function requestLogSerializer(req: IncomingMessage) {
  const request = req as IncomingMessage & {
    id?: string;
    method?: string;
    url?: string;
  };

  return {
    id: request.id,
    method: request.method,
    url: request.url?.split("?")[0],
  };
}

export function responseLogSerializer(res: ServerResponse) {
  return { statusCode: res.statusCode };
}
