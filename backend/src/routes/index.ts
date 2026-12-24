import { Router } from "express";
import type { AdminController } from "../controllers/admin.controller.ts";
import type { ApiKeyController } from "../controllers/api-key.controller.ts";
import type { AuthController } from "../controllers/auth.controller.ts";
import type { BillingController } from "../controllers/billing.controller.ts";
import type { ConversationController } from "../controllers/conversation.controller.ts";
import type { DocumentController } from "../controllers/document.controller.ts";
import type { InternalController } from "../controllers/internal.controller.ts";
import type { KnowledgeBaseController } from "../controllers/knowledge-base.controller.ts";
import type { UsageController } from "../controllers/usage.controller.ts";
import { authenticate, requireAdmin } from "../middleware/authenticate.ts";
import type { RateLimiters } from "../middleware/rate-limit.ts";
import type { AuthService } from "../services/auth.service.ts";
import type { Logger } from "../utils/logger.ts";
import type { GatewayDeps } from "./gateway.ts";

export interface ApiDeps extends GatewayDeps {
  logger: Logger;
  authService: AuthService;
  limits: RateLimiters;
  auth: AuthController;
  knowledgeBases: KnowledgeBaseController;
  documents: DocumentController;
  conversations: ConversationController;
  apiKeys: ApiKeyController;
  billing: BillingController;
  usage: UsageController;
  admin: AdminController;
  internal: InternalController;
}

export function createApiRouter(deps: ApiDeps): Router {
  const { auth, knowledgeBases, documents, conversations, apiKeys, billing, internal, limits } = deps;
  const router = Router();

  // Public
  router.get("/health", (_req, res) => void res.json({ status: "ok" }));
  router.get("/auth/google", limits.auth, auth.startGoogle);
  router.post("/auth/logout", auth.logout);
  router.get("/internal/process-documents", internal.processDocuments); // protected by CRON_SECRET
  router.get("/internal/maintenance", internal.runMaintenance); // the same
  router.get("/plans", billing.plans);

  // Everything below needs a signed-in user
  router.use(authenticate(deps.authService));

  router.get("/me", auth.me);
  router.patch("/me", auth.updateProfile);
  router.delete("/me", auth.deleteAccount);
  router.post("/auth/logout-everywhere", auth.logoutEverywhere);

  router.route("/knowledge-bases").get(knowledgeBases.list).post(knowledgeBases.create);
  router
    .route("/knowledge-bases/:id")
    .get(knowledgeBases.get)
    .patch(knowledgeBases.update)
    .delete(knowledgeBases.delete);
  router.post("/knowledge-bases/:id/uploads", documents.requestUpload);

  router.post("/uploads/complete", documents.completeUpload);
  router.get("/documents", documents.list);
  router.route("/documents/:id").get(documents.get).delete(documents.delete);
  router.post("/documents/:id/retry", documents.retry);

  router.route("/conversations").get(conversations.list).post(limits.ai, conversations.start);
  router
    .route("/conversations/:id")
    .get(conversations.get)
    .patch(conversations.rename)
    .delete(conversations.delete);
  router.post("/conversations/:id/messages", limits.ai, conversations.ask);

  // Managing keys needs a signed-in person. An API key cannot create or change keys.
  router.route("/api-keys").get(apiKeys.list).post(apiKeys.create);
  router.route("/api-keys/:id").patch(apiKeys.update).delete(apiKeys.delete);
  router.post("/api-keys/:id/regenerate", apiKeys.regenerate);
  // POST, although it changes nothing: then other websites cannot trigger it and nothing keeps a copy.
  router.post("/api-keys/:id/reveal", apiKeys.reveal);
  router.post("/api-keys/:id/revoke", apiKeys.revoke);

  router.get("/billing", billing.overview);
  router.post("/billing/checkout", limits.billing, billing.checkout);
  router.post("/billing/verify", limits.billing, billing.verify);
  router.post("/billing/refresh", limits.billing, billing.refresh);
  router.post("/billing/cancel", limits.billing, billing.cancel);

  router.get("/usage", deps.usage.overview);
  router.get("/usage/analytics", deps.usage.analytics);
  router.get("/request-logs", deps.usage.logs);

  router.use("/admin", requireAdmin, createAdminRouter(deps.admin));

  return router;
}

function createAdminRouter(admin: AdminController): Router {
  const router = Router();
  router.get("/overview", admin.overview);
  router.get("/users", admin.listUsers);
  router.route("/users/:id").get(admin.getUser).patch(admin.updateUser);
  router.post("/users/:id/api-keys/:keyId/revoke", admin.revokeApiKey);
  router.get("/subscriptions", admin.listSubscriptions);
  router.post("/subscriptions/:id/refresh", admin.refreshSubscription);
  router.post("/subscriptions/:id/cancel", admin.cancelSubscription);
  router.get("/payments", admin.listPayments);
  router.get("/webhook-events", admin.listWebhookEvents);
  router.get("/plans", admin.listPlans);
  router.patch("/plans/:id", admin.updatePlan);
  return router;
}
