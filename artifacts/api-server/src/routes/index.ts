import { Router, type IRouter } from "express";
import healthRouter from "./health";
import { createProductRouter } from "./product";
import {
  createConfiguredProviderAdapters,
  ProviderAdapterRegistry,
} from "../adapters";
import { createProviderFixtureRouter } from "./provider-fixture";
import { createProviderCredentialRouter } from "./provider-credentials";
import { ProviderCredentialService, sessionCryptoVersioned } from "../provider-credentials/service";
import { databaseCredentialRepository } from "../provider-credentials/repository";

export function createApiRouter(): IRouter {
  const router: IRouter = Router();

  router.use(healthRouter);
  router.use(
    createProductRouter(
      new ProviderAdapterRegistry(createConfiguredProviderAdapters()),
    ),
  );
  try {
    const version = Number.parseInt(process.env.PROVIDER_CREDENTIAL_ENCRYPTION_VERSION ?? "1", 10);
    const previousVersion = Number.parseInt(process.env.PROVIDER_CREDENTIAL_PREVIOUS_VERSION ?? String(version - 1), 10);
    const previousSecret = process.env.SESSION_SECRET_PREVIOUS;
    router.use("/provider-credentials", createProviderCredentialRouter(
      new ProviderCredentialService(
        databaseCredentialRepository,
        sessionCryptoVersioned(undefined, version),
        previousSecret ? { previousCrypto: sessionCryptoVersioned(previousSecret, previousVersion) } : {},
      ),
    ));
  } catch {
    // Keep product-router imports usable in local tests without credentials.
  }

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
