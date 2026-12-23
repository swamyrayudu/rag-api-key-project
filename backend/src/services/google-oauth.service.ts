import { CodeChallengeMethod, OAuth2Client } from "google-auth-library";

export interface GoogleProfile {
  googleId: string;
  email: string;
  name: string;
}

export interface GoogleOAuth {
  authorizationUrl(input: { state: string; nonce: string; codeChallenge: string }): string;
  /** Swaps the one-time code for a verified profile. Throws if anything does not check out. */
  exchangeCode(input: { code: string; codeVerifier: string; nonce: string }): Promise<GoogleProfile>;
}

export class GoogleOAuthService implements GoogleOAuth {
  private readonly client: OAuth2Client;

  constructor(
    private readonly clientId: string,
    clientSecret: string,
    redirectUri: string,
  ) {
    this.client = new OAuth2Client({ clientId, clientSecret, redirectUri });
  }

  authorizationUrl(input: { state: string; nonce: string; codeChallenge: string }) {
    return this.client.generateAuthUrl({
      scope: ["openid", "email", "profile"],
      state: input.state,
      nonce: input.nonce,
      code_challenge: input.codeChallenge,
      code_challenge_method: CodeChallengeMethod.S256,
      prompt: "select_account",
    });
  }

  async exchangeCode(input: { code: string; codeVerifier: string; nonce: string }): Promise<GoogleProfile> {
    const { tokens } = await this.client.getToken({ code: input.code, codeVerifier: input.codeVerifier });
    if (!tokens.id_token) throw new Error("Google did not return an ID token");
    // Checks the signature, issuer, expiry, and that the token was issued for our app.
    const ticket = await this.client.verifyIdToken({ idToken: tokens.id_token, audience: this.clientId });
    const claims = ticket.getPayload();
    if (!claims || claims.nonce !== input.nonce) throw new Error("The ID token is not for this sign-in attempt");
    if (!claims.email || !claims.email_verified) throw new Error("The Google account has no verified email");
    return { googleId: claims.sub, email: claims.email, name: claims.name?.trim() || claims.email };
  }
}
