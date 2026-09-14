import { Router, type IRouter, type Request, type Response } from "express";
import { ProviderClientIdSchema, ProviderCredentialCreateSchema, ProviderCredentialUpdateSchema } from "@workspace/api-zod";
import { CredentialRecoveryError, ProviderCredentialService } from "../provider-credentials/service";
import { SAFE_MESSAGES, requestIdFor, sendSafeError } from "./errors";

function owner(request: Request) { const value = request.header("X-Draftline-Client-Id"); return ProviderClientIdSchema.safeParse(value).success ? value! : undefined; }
function fail(response: Response, request: Request, status = 400, code: "validation_error" | "configuration_error" | "internal_error" | "not_found" = "validation_error", message?: string) {
  sendSafeError(response, status, code, message ?? (code === "not_found" ? "Credential not found." : code === "internal_error" ? SAFE_MESSAGES.internal : code === "configuration_error" ? "This saved provider credential could not be restored. Enter the API key again." : SAFE_MESSAGES.invalidRequest), requestIdFor(request));
}
export function createProviderCredentialRouter(service: ProviderCredentialService): IRouter {
  const router = Router();
  router.get("/", async (req, res) => { const id = owner(req); if (!id) return fail(res, req); try { res.json(await service.list(id)); } catch { fail(res, req, 500, "internal_error"); } });
  router.post("/", async (req, res) => { const id = owner(req), body = ProviderCredentialCreateSchema.safeParse(req.body); if (!id || !body.success) return fail(res, req); try { res.status(201).json(await service.create(id, body.data)); } catch { fail(res, req, 500, "internal_error"); } });
  router.patch("/:id", async (req, res) => { const ownerId = owner(req), body = ProviderCredentialUpdateSchema.safeParse(req.body); if (!ownerId || !body.success) return fail(res, req); try { const value = await service.update(ownerId, req.params.id, body.data); if (!value) return fail(res, req, 404, "not_found"); res.json(value); } catch { fail(res, req, 500, "internal_error"); } });
  router.delete("/:id", async (req, res) => { const id = owner(req); if (!id) return fail(res, req); try { if (!await service.delete(id, req.params.id)) return fail(res, req, 404, "not_found"); res.status(204).end(); } catch { fail(res, req, 500, "internal_error"); } });
  router.post("/:id/reveal", async (req, res) => { const id = owner(req); if (!id) return fail(res, req); try { const apiKey = await service.revealWithRecovery(id, req.params.id); if (apiKey === undefined) return fail(res, req, 404, "not_found"); res.json({ apiKey }); } catch (error) { if (error instanceof CredentialRecoveryError) return fail(res, req, 409, "configuration_error", error.message); fail(res, req, 500, "internal_error"); } });
  return router;
}