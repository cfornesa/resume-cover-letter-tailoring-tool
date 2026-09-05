import pino from "pino";
import type { IncomingMessage, ServerResponse } from "node:http";

const isProduction = process.env.NODE_ENV === "production";

export const logger = pino({
  level: process.env.LOG_LEVEL ?? "info",
  redact: [
    "req.headers.authorization",
    "req.headers.cookie",
    "res.headers['set-cookie']",
  ],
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
