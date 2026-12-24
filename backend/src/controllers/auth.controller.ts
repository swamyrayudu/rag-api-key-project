import type { CookieOptions, Request, Response } from "express";
import { AUTH_COOKIE, OAUTH_COOKIE } from "../config/constants.ts";
import { currentUser } from "../middleware/authenticate.ts";
import { parse } from "../middleware/validate.ts";
import { deleteAccountSchema, updateProfileSchema } from "../schemas/auth.schemas.ts";
import type { AccountService } from "../services/account.service.ts";
import type { AuthService } from "../services/auth.service.ts";
import { OAUTH_STATE_SECONDS } from "../services/token.service.ts";
import { AppError } from "../utils/errors.ts";
import type { Logger } from "../utils/logger.ts";

export class AuthController {
  private readonly cookie: CookieOptions;
  private readonly oauthCookie: CookieOptions;

  constructor(
    private readonly auth: AuthService,
    private readonly account: AccountService,
    private readonly logger: Logger,
    private readonly sessionSeconds: number,
    secure: boolean,
  ) {
    this.cookie = { httpOnly: true, secure, sameSite: "lax", path: "/" };
    this.oauthCookie = { ...this.cookie, path: "/api" };
  }

  startGoogle = (req: Request, res: Response) => {
    const { url, stateCookie } = this.auth.startGoogleSignIn(req.query.next);
    res.cookie(OAUTH_COOKIE, stateCookie, { ...this.oauthCookie, maxAge: OAUTH_STATE_SECONDS * 1000 });
    res.redirect(url);
  };

  /** The browser lands here from Google, so every outcome is a redirect to a page, not JSON. */
  googleCallback = async (req: Request, res: Response) => {
    res.clearCookie(OAUTH_COOKIE, this.oauthCookie);
    try {
      const { token, next } = await this.auth.finishGoogleSignIn({
        code: req.query.code,
        state: req.query.state,
        stateCookie: (req.cookies as Record<string, string | undefined>)[OAUTH_COOKIE],
      });
      this.setSession(res, token);
      res.redirect(next);
    } catch (err) {
      if (!(err instanceof AppError)) this.logger.error({ err }, "Google sign-in failed");
      const suspended = err instanceof AppError && err.code === "ACCOUNT_SUSPENDED";
      const reason = suspended ? "suspended" : req.query.error === "access_denied" ? "cancelled" : "failed";
      res.redirect(`/login?error=${reason}`);
    }
  };

  logout = (_req: Request, res: Response) => {
    res.clearCookie(AUTH_COOKIE, this.cookie).status(204).end();
  };

  logoutEverywhere = async (req: Request, res: Response) => {
    await this.auth.signOutEverywhere(currentUser(req).id);
    this.logout(req, res);
  };

  me = (req: Request, res: Response) => {
    res.json({ user: currentUser(req) });
  };

  updateProfile = async (req: Request, res: Response) => {
    const { name } = parse(updateProfileSchema, req.body);
    res.json({ user: await this.auth.updateName(currentUser(req).id, name) });
  };

  deleteAccount = async (req: Request, res: Response) => {
    const { confirmEmail } = parse(deleteAccountSchema, req.body);
    await this.account.deleteAccount(currentUser(req), confirmEmail);
    this.logout(req, res);
  };

  private setSession(res: Response, token: string) {
    res.cookie(AUTH_COOKIE, token, { ...this.cookie, maxAge: this.sessionSeconds * 1000 });
  }
}
