import { describe, expect, it, vi } from "vitest";
import { createGoogleAuth } from "../../src/google";

const config = {
  clientId: "client-1",
  clientSecret: "secret",
  redirectUri: "http://localhost:4000/api/auth/google/callback",
};
const claims = {
  iss: "https://accounts.google.com",
  aud: "client-1",
  exp: Date.now() / 1000 + 3600,
  nonce: "n1",
  sub: "123",
  email: "Asha@Example.com",
  email_verified: true,
  name: "Asha",
};
const params = { code: "c", codeVerifier: "v", nonce: "n1" };

function withClaims(overrides: Record<string, unknown> = {}, status = 200) {
  const payload = Buffer.from(JSON.stringify({ ...claims, ...overrides })).toString("base64url");
  const fetchFn = vi.fn<typeof fetch>(async () =>
    Response.json({ id_token: `header.${payload}.signature` }, { status }),
  );
  return { auth: createGoogleAuth(config, fetchFn), fetchFn };
}

describe("createGoogleAuth", () => {
  it("asks Google for an identity with PKCE", () => {
    const url = new URL(
      withClaims().auth.authorizeUrl({ state: "s", nonce: "n", codeChallenge: "cc" }),
    );
    expect(url.origin).toBe("https://accounts.google.com");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: "client-1",
      redirect_uri: config.redirectUri,
      scope: "openid email profile",
      state: "s",
      nonce: "n",
      code_challenge: "cc",
      code_challenge_method: "S256",
    });
  });

  it("trades the code for a profile", async () => {
    const { auth, fetchFn } = withClaims();
    expect(await auth.exchange(params)).toEqual({
      sub: "123",
      email: "asha@example.com",
      name: "Asha",
    });
    const body = new URLSearchParams(String(fetchFn.mock.calls[0]![1]!.body));
    expect(Object.fromEntries(body)).toMatchObject({ code: "c", code_verifier: "v" });
  });

  it.each([
    ["another app's token", { aud: "client-2" }],
    ["another sign-in's token", { nonce: "n2" }],
    ["an expired token", { exp: 1 }],
    ["another issuer", { iss: "https://evil.example" }],
    ["an unverified email", { email_verified: false }],
  ])("rejects %s", async (_name, overrides) => {
    await expect(withClaims(overrides).auth.exchange(params)).rejects.toThrow();
  });

  it("rejects a failed exchange", async () => {
    await expect(withClaims({}, 400).auth.exchange(params)).rejects.toThrow("400");
  });
});
