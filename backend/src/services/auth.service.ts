import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { User } from "../db/schema.ts";
import type { UserRepository } from "../repositories/user.repository.ts";
import { accountSuspended, unauthorized } from "../utils/errors.ts";
import type { GoogleOAuth } from "./google-oauth.service.ts";
import type { TokenService } from "./token.service.ts";

export type PublicUser = Pick<User, "id" | "name" | "email" | "role" | "createdAt">;

const toPublic = ({ id, name, email, role, createdAt }: User): PublicUser => ({ id, name, email, role, createdAt });
const randomToken = () => randomBytes(32).toString("base64url");
const DEFAULT_PAGE = "/dashboard";

export class AuthService {
  constructor(
    private readonly users: UserRepository,
    private readonly tokens: TokenService,
    private readonly google: GoogleOAuth,
  ) {}

  /** Returns where to send the browser, and a signed cookie value to check when it comes back. */
  startGoogleSignIn(next: unknown): { url: string; stateCookie: string } {
    const state = randomToken();
    const nonce = randomToken();
    const codeVerifier = randomToken();
    const codeChallenge = createHash("sha256").update(codeVerifier).digest("base64url");
    return {
      url: this.google.authorizationUrl({ state, nonce, codeChallenge }),
      stateCookie: this.tokens.signOAuthState({ state, nonce, codeVerifier, next: safeNextPath(next) }),
    };
  }

  async finishGoogleSignIn(input: { code: unknown; state: unknown; stateCookie: string | undefined }) {
    const saved = input.stateCookie ? this.tokens.verifyOAuthState(input.stateCookie) : null;
    if (!saved || typeof input.state !== "string" || !sameText(saved.state, input.state)) {
      throw unauthorized("This sign-in link has expired. Please try again.");
    }
    if (typeof input.code !== "string") throw unauthorized("Google sign-in was cancelled.");
    const profile = await this.google.exchangeCode({
      code: input.code,
      codeVerifier: saved.codeVerifier,
      nonce: saved.nonce,
    });
    const user = await this.users.upsertFromGoogle({
      googleId: profile.googleId,
      email: profile.email.toLowerCase(),
      name: profile.name.slice(0, 100),
    });
    if (user.status === "suspended") throw accountSuspended();
    return { token: this.tokens.signSession(user.id, user.tokenVersion), next: saved.next };
  }

  async authenticate(token: string): Promise<PublicUser> {
    const claims = this.tokens.verifySession(token);
    const user = claims && (await this.users.findById(claims.sub));
    if (!user || user.tokenVersion !== claims.ver) {
      throw unauthorized("Your session has expired. Please sign in again.");
    }
    if (user.status === "suspended") throw accountSuspended();
    return toPublic(user);
  }

  async updateName(userId: string, name: string): Promise<PublicUser> {
    const user = await this.users.updateName(userId, name);
    if (!user) throw unauthorized();
    return toPublic(user);
  }

  signOutEverywhere(userId: string): Promise<void> {
    return this.users.revokeSessions(userId);
  }
}

/** Only allows paths on our own site, so a crafted link cannot bounce people elsewhere after sign-in. */
export function safeNextPath(next: unknown): string {
  if (typeof next !== "string" || !next.startsWith("/")) return DEFAULT_PAGE;
  const base = "http://internal.invalid";
  if (!URL.canParse(next, base)) return DEFAULT_PAGE;
  const url = new URL(next, base);
  // "/.//evil.com" resolves to the path "//evil.com", which browsers read as another site.
  if (url.origin !== base || url.pathname.startsWith("//")) return DEFAULT_PAGE;
  return url.pathname + url.search;
}

function sameText(a: string, b: string) {
  const [x, y] = [Buffer.from(a), Buffer.from(b)];
  return x.length === y.length && timingSafeEqual(x, y);
}
