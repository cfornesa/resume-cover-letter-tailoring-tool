import { Router, type IRouter } from "express";
import healthRouter from "./health";
import { createProductRouter } from "./product";
import {
  createAnthropicAdapter,
  createGeminiAdapter,
  createMistralAdapter,
  createOpenAIAdapter,
  createOpenCodeGoAdapter,
  ProviderAdapterRegistry,
} from "../adapters";
import { createProviderFixtureRouter } from "./provider-fixture";

export function createApiRouter(): IRouter {
  const router: IRouter = Router();

  router.use(healthRouter);
  router.use(
    createProductRouter(
      new ProviderAdapterRegistry([
        createOpenAIAdapter(),
        createAnthropicAdapter(),
        createGeminiAdapter(),
        createMistralAdapter(),
        createOpenCodeGoAdapter(),
      ]),
    ),
  );

  // The fixture is opt-in twice: it is only mounted in non-production local
  // workflows and still requires the explicit environment flag.
  if (
    (process.env.NODE_ENV === "development" || process.env.NODE_ENV === "test") &&
    process.env.DRAFTLINE_PROVIDER_FIXTURE === "1"
  ) {
    router.use(createProviderFixtureRouter());
  }

  return router;
}

const router = createApiRouter();

export default router;
