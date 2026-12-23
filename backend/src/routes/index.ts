import { Router } from "express";
import type { AuthController } from "../controllers/auth.controller.ts";
import type { ConversationController } from "../controllers/conversation.controller.ts";
import type { DocumentController } from "../controllers/document.controller.ts";
import type { InternalController } from "../controllers/internal.controller.ts";
import type { KnowledgeBaseController } from "../controllers/knowledge-base.controller.ts";
import { authenticate } from "../middleware/authenticate.ts";
import type { RateLimiters } from "../middleware/rate-limit.ts";
import type { AuthService } from "../services/auth.service.ts";
import type { Logger } from "../utils/logger.ts";

export interface ApiDeps {
  logger: Logger;
  authService: AuthService;
  limits: RateLimiters;
  auth: AuthController;
  knowledgeBases: KnowledgeBaseController;
  documents: DocumentController;
  conversations: ConversationController;
  internal: InternalController;
}

export function createApiRouter(deps: ApiDeps): Router {
  const { auth, knowledgeBases, documents, conversations, internal, limits } = deps;
  const router = Router();

  // Public
  router.get("/health", (_req, res) => void res.json({ status: "ok" }));
  router.get("/auth/google", limits.auth, auth.startGoogle);
  router.post("/auth/logout", auth.logout);
  router.get("/internal/process-documents", internal.processDocuments); // protected by CRON_SECRET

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

  return router;
}
