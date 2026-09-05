import { Router, type IRouter } from "express";
import healthRouter from "./health";
import { createProductRouter } from "./product";
import { createOpenAIAdapter, ProviderAdapterRegistry } from "../adapters";

const router: IRouter = Router();

router.use(healthRouter);
router.use(
  createProductRouter(
    new ProviderAdapterRegistry([createOpenAIAdapter()]),
  ),
);

export default router;
