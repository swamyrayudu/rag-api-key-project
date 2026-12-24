import type { Request, RequestHandler } from "express";
import { AUTH_COOKIE } from "../config/constants.ts";
import type { AuthService, PublicUser } from "../services/auth.service.ts";
import { AppError, unauthorized } from "../utils/errors.ts";

declare module "express-serve-static-core" {
  interface Request {
    user?: PublicUser;
  }
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export function authenticate(auth: AuthService): RequestHandler {
  return async (req, _res, next) => {
    const bearer = req.get("authorization")?.match(/^Bearer (.+)$/i)?.[1];
    const token = bearer ?? (req.cookies as Record<string, string | undefined>)[AUTH_COOKIE];
    if (!token) throw unauthorized();
    if (!bearer) assertSameOrigin(req);
    req.user = await auth.authenticate(token);
    next();
  };
}

/** Goes after authenticate(). The role is read from the database on every request, never from the token. */
export const requireAdmin: RequestHandler = (req, _res, next) => {
  if (currentUser(req).role !== "admin") throw new AppError(403, "FORBIDDEN", "Only administrators can do this.");
  next();
};

/** Second layer against CSRF, on top of SameSite=Lax: cookies only count for our own pages. */
function assertSameOrigin(req: Request) {
  const origin = req.get("origin");
  if (SAFE_METHODS.has(req.method) || !origin) return;
  if (!URL.canParse(origin) || new URL(origin).host !== req.get("host")) {
    throw new AppError(403, "FORBIDDEN", "This request came from another site.");
  }
}

export function currentUser(req: Request): PublicUser {
  if (!req.user) throw unauthorized();
  return req.user;
}
