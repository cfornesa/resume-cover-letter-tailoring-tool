import express, { type Express, type IRouter } from "express";
import cors from "cors";
import pinoHttp from "pino-http";
import type { Logger } from "pino";
import { randomUUID } from "node:crypto";
import router from "./routes";
import {
  logger,
  requestLogSerializer,
  responseLogSerializer,
} from "./lib/logger";
import { requestIdFor, sendSafeError, SAFE_MESSAGES } from "./routes/errors";

export function createApp(
  apiRouter: IRouter = router,
  options: { logger?: Logger } = {},
): Express {
  const app: Express = express();

  app.use(
    pinoHttp({
      logger: options.logger ?? logger,
      genReqId(request) {
        const candidate = request.headers["x-request-id"];
        if (
          typeof candidate === "string" &&
          /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(candidate)
        ) {
          return candidate;
        }
        return randomUUID();
      },
      serializers: {
        req: requestLogSerializer,
        res: responseLogSerializer,
      },
    }),
  );
  app.use(cors());
  app.use((request, response, next) => {
    const requestId = requestIdFor(request);
    if (requestId) {
      response.setHeader("X-Request-Id", requestId);
    }
    next();
  });
  app.use(express.json({ limit: "256kb", strict: true }));
  app.use(express.urlencoded({ extended: false, limit: "32kb" }));

  app.use("/api", apiRouter);

  app.use(
    (
      error: unknown,
      request: express.Request,
      response: express.Response,
      _next: express.NextFunction,
    ) => {
      const parserError =
        typeof error === "object" && error !== null
          ? (error as { type?: unknown; status?: unknown })
          : undefined;
      const isJsonParseError =
        error instanceof SyntaxError &&
        typeof error === "object" &&
        error !== null &&
        "status" in error &&
        (error as { status?: unknown }).status === 400;

      if (isJsonParseError) {
        sendSafeError(
          response,
          400,
          "validation_error",
          SAFE_MESSAGES.invalidRequest,
          requestIdFor(request),
        );
        return;
      }

      if (
        parserError?.type === "entity.too.large" ||
        parserError?.status === 413
      ) {
        sendSafeError(
          response,
          413,
          "validation_error",
          SAFE_MESSAGES.requestTooLarge,
          requestIdFor(request),
        );
        return;
      }

      if (parserError?.type === "encoding.unsupported") {
        sendSafeError(
          response,
          415,
          "validation_error",
          SAFE_MESSAGES.unsupportedEncoding,
          requestIdFor(request),
        );
        return;
      }

      sendSafeError(
        response,
        500,
        "internal_error",
        SAFE_MESSAGES.internal,
        requestIdFor(request),
      );
    },
  );

  return app;
}

export default createApp();
