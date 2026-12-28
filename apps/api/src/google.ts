import { z } from "zod";

export interface GoogleProfile {
  /** Google's stable account ID; the email can change. */
  sub: string;
  email: string;
  name: string | null;
}

/** Google sign-in: OpenID Connect authorization code flow with PKCE. */
export interface GoogleAuth {
  authorizeUrl(p: { state: string; nonce: string; codeChallenge: string }): string;
  /** Trades the callback's code for the signed-in user's verified profile. */
  exchange(p: { code: string; codeVerifier: string; nonce: string }): Promise<GoogleProfile>;
}

const tokenSchema = z.object({ id_token: z.string() });
const claimsSchema = z.object({
  iss: z.enum(["https://accounts.google.com", "accounts.google.com"]),
  aud: z.string(),
  exp: z.number(),
  nonce: z.string(),
  sub: z.string().min(1),
  email: z.string().email(),
  email_verified: z.literal(true),
  name: z.string().optional(),
});

export function createGoogleAuth(
  config: { clientId: string; clientSecret: string; redirectUri: string },
  fetchFn: typeof fetch = (...args) => fetch(...args),
): GoogleAuth {
  return {
    authorizeUrl({ state, nonce, codeChallenge }) {
      const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      url.search = new URLSearchParams({
        client_id: config.clientId,
        redirect_uri: config.redirectUri,
        response_type: "code",
        scope: "openid email profile",
        state,
        nonce,
        code_challenge: codeChallenge,
        code_challenge_method: "S256",
        prompt: "select_account",
      }).toString();
      return url.toString();
    },
    async exchange({ code, codeVerifier, nonce }) {
      const res = await fetchFn("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          code_verifier: codeVerifier,
          client_id: config.clientId,
          client_secret: config.clientSecret,
          redirect_uri: config.redirectUri,
        }).toString(),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`Google token exchange failed (${res.status})`);
      const { id_token } = tokenSchema.parse(await res.json());
      // The token came straight from Google over TLS, so OpenID Connect (3.1.3.7) lets the
      // claims be checked without also verifying the signature.
      const payload = Buffer.from(id_token.split(".")[1] ?? "", "base64url").toString("utf8");
      const claims = claimsSchema.parse(JSON.parse(payload));
      if (claims.aud !== config.clientId) throw new Error("Google token is for another app");
      if (claims.nonce !== nonce) throw new Error("Google token has the wrong nonce");
      if (claims.exp * 1000 <= Date.now()) throw new Error("Google token has expired");
      return {
        sub: claims.sub,
        email: claims.email.trim().toLowerCase(),
        name: claims.name?.trim().slice(0, 80) || null,
      };
    },
  };
}
