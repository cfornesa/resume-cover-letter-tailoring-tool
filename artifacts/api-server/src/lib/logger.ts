import pino, { type DestinationStream, type Logger } from "pino";
import type { IncomingMessage, ServerResponse } from "node:http";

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

export function createLogger(options: LoggerOptions = {}): Logger {
  const isProduction =
    options.production ?? process.env.NODE_ENV === "production";

  return pino(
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
        "err",
      ],
      serializers: {
        err: errorLogSerializer,
      },
      ...(isProduction
        ? {}
        : {
            transport: {
              target: "pino-pretty",
              options: { colorize: true },
            },
          }),
    },
    options.destination,
  );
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
