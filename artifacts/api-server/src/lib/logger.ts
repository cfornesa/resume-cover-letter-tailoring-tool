import pino from "pino";
import type { IncomingMessage, ServerResponse } from "node:http";

const isProduction = process.env.NODE_ENV === "production";

export const logger = pino({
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
    // Request failures can include parser/provider details. Keep operational
    // logs useful without allowing an error object to become a data sink.
    err: () => ({ type: "request_error" }),
  },
  ...(isProduction
    ? {}
    : {
        transport: {
          target: "pino-pretty",
          options: { colorize: true },
        },
      }),
});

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
