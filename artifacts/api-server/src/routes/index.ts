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

export default router;
