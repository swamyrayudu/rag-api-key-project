import type { Request, RequestHandler } from "express";
import { invalidKey, type ApiCaller, type ApiKeyService } from "../services/api-key.service.ts";

declare module "express-serve-static-core" {
  interface Request {
    apiCaller?: ApiCaller;
  }
}

/**
 * For programs that call the API with a key. Separate from authenticate(), which is for signed-in people:
 * a login token is not accepted here, and an API key is not accepted there.
 */
export function authenticateApiKey(apiKeys: ApiKeyService): RequestHandler {
  return async (req, _res, next) => {
    const key = req.get("authorization")?.match(/^Bearer (.+)$/i)?.[1];
    if (!key) throw invalidKey();
    req.apiCaller = await apiKeys.authenticate(key);
    next();
  };
}

export function currentCaller(req: Request): ApiCaller {
  if (!req.apiCaller) throw invalidKey();
  return req.apiCaller;
}
