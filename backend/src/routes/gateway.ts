import express, { Router } from "express";
import type { GatewayController } from "../controllers/gateway.controller.ts";
import { authenticateApiKey } from "../middleware/authenticate-api-key.ts";
import { notFoundHandler } from "../middleware/error-handler.ts";
import { startGatewayRequest, type GatewayResponder } from "../middleware/gateway-request.ts";
import type { ApiKeyService } from "../services/api-key.service.ts";
import type { RateLimiters } from "../middleware/rate-limit.ts";

export interface GatewayDeps {
  apiKeyService: ApiKeyService;
  gatewayResponder: GatewayResponder;
  limits: RateLimiters;
  gateway: GatewayController;
}

/** The API for other programs. Complete in itself: own sign-in (API keys), body parser and error format. */
export function createGatewayRouter(deps: GatewayDeps): Router {
  const router = Router();
  router.use(startGatewayRequest);
  router.use(deps.limits.gateway); // stops floods of wrong keys before they reach the database
  router.use(authenticateApiKey(deps.apiKeyService)); // before the body is read
  router.use(express.json({ limit: "100kb" }));
  router.post("/query", deps.gateway.query);
  router.use(notFoundHandler);
  router.use(deps.gatewayResponder.handleError);
  return router;
}
