import jwt from "jsonwebtoken";
import { z } from "zod";

const sessionSchema = z.object({ sub: z.uuid(), ver: z.number().int() });

const uploadTicketSchema = z.object({
  sub: z.uuid(),
  documentId: z.uuid(),
  knowledgeBaseId: z.uuid(),
  filename: z.string(),
  storagePath: z.string(),
});
export type UploadTicket = z.infer<typeof uploadTicketSchema>;

const oauthStateSchema = z.object({
  state: z.string(),
  nonce: z.string(),
  codeVerifier: z.string(),
  next: z.string(),
});
export type OAuthState = z.infer<typeof oauthStateSchema>;

export const OAUTH_STATE_SECONDS = 10 * 60;
const UPLOAD_TICKET_SECONDS = 2 * 60 * 60;

/** Signs and checks our JWTs. The audience keeps one kind of token from being used as the other. */
export class TokenService {
  constructor(
    private readonly secret: string,
    private readonly sessionSeconds: number,
  ) {}

  signSession(userId: string, tokenVersion: number) {
    return this.sign({ sub: userId, ver: tokenVersion }, "session", this.sessionSeconds);
  }

  verifySession(token: string) {
    return this.verify(token, "session", sessionSchema);
  }

  signUploadTicket(ticket: UploadTicket) {
    return this.sign(ticket, "upload", UPLOAD_TICKET_SECONDS);
  }

  verifyUploadTicket(token: string) {
    return this.verify(token, "upload", uploadTicketSchema);
  }

  signOAuthState(state: OAuthState) {
    return this.sign(state, "oauth", OAUTH_STATE_SECONDS);
  }

  verifyOAuthState(token: string) {
    return this.verify(token, "oauth", oauthStateSchema);
  }

  private sign(payload: object, audience: string, expiresIn: number) {
    return jwt.sign(payload, this.secret, { algorithm: "HS256", audience, expiresIn });
  }

  /** Returns null for anything invalid: expired, tampered with, or the wrong kind of token. */
  private verify<T>(token: string, audience: string, schema: z.ZodType<T>): T | null {
    try {
      return schema.parse(jwt.verify(token, this.secret, { algorithms: ["HS256"], audience }));
    } catch {
      return null;
    }
  }
}
