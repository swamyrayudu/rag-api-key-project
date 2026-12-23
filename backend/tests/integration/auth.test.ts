import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, type TestApp } from "../helpers/test-app.ts";

let t: TestApp;
beforeAll(async () => void (t = await createTestApp()));
afterAll(() => t.close());

describe("Google sign-in", () => {
  it("creates an account, sets a protected cookie and returns to the requested page", async () => {
    const agent = request.agent(t.app);
    t.google.profile = { googleId: "g-new", email: "New@Example.com", name: "New User" };
    const start = await agent.get("/api/v1/auth/google").query({ next: "/chat?kb=1" }).expect(302);
    const url = new URL(start.headers.location!);
    expect(url.origin).toBe("https://accounts.google.com");

    const done = await agent
      .get("/api/auth/callback/google")
      .query({ code: "abc", state: url.searchParams.get("state") })
      .expect(302);
    expect(done.headers.location).toBe("/chat?kb=1");
    const cookie = (done.headers["set-cookie"] as unknown as string[]).find((c) => c.startsWith("ragflow_token="));
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Lax/);

    const me = await agent.get("/api/v1/me").expect(200);
    expect(me.body.user).toMatchObject({ email: "new@example.com", name: "New User" });
    expect(me.body.user).not.toHaveProperty("googleId");
  });

  it("matches a returning person by Google id and keeps the name they chose", async () => {
    const first = await t.signIn("returning");
    const { id } = (await first.patch("/api/v1/me").send({ name: "My Name" }).expect(200)).body.user;
    const second = await t.signIn("returning");
    expect((await second.get("/api/v1/me")).body.user).toMatchObject({ id, name: "My Name" });
  });

  it("rejects a callback with a wrong state, or without the cookie from this browser", async () => {
    const agent = request.agent(t.app);
    const start = await agent.get("/api/v1/auth/google");
    const state = new URL(start.headers.location!).searchParams.get("state");
    const stranger = await request(t.app).get("/api/auth/callback/google").query({ code: "abc", state });
    expect(stranger.headers.location).toBe("/login?error=failed");
    const wrong = await agent.get("/api/auth/callback/google").query({ code: "abc", state: "other" });
    expect(wrong.headers.location).toBe("/login?error=failed");
    await agent.get("/api/v1/me").expect(401);
  });

  it("handles a cancelled sign-in", async () => {
    const res = await request(t.app).get("/api/auth/callback/google").query({ error: "access_denied" });
    expect(res.headers.location).toBe("/login?error=cancelled");
  });
});

describe("sessions", () => {
  it("requires a valid session on every data route", async () => {
    for (const path of ["/me", "/knowledge-bases", "/documents", "/conversations"]) {
      await request(t.app).get(`/api/v1${path}`).expect(401);
      await request(t.app).get(`/api/v1${path}`).set("Authorization", "Bearer nonsense").expect(401);
    }
  });

  it("signs out one browser, or all of them", async () => {
    const [a, b] = [await t.signIn("multi"), await t.signIn("multi")];
    await a.post("/api/v1/auth/logout").expect(204);
    await a.get("/api/v1/me").expect(401);
    await b.get("/api/v1/me").expect(200);

    const c = await t.signIn("multi");
    await c.post("/api/v1/auth/logout-everywhere").expect(204);
    await b.get("/api/v1/me").expect(401);
  });

  it("blocks changes sent from another website", async () => {
    const agent = await t.signIn("csrf");
    const send = (origin: string) => agent.patch("/api/v1/me").set("Host", "app.test").set("Origin", origin).send({ name: "X" });
    await send("https://evil.test").expect(403);
    await send("null").expect(403);
    await send("https://app.test").expect(200);
  });

  it("deletes the account only with the right confirmation", async () => {
    const agent = await t.signIn("leaver");
    await agent.delete("/api/v1/me").send({ confirmEmail: "wrong@example.com" }).expect(400);
    await agent.delete("/api/v1/me").send({ confirmEmail: "Leaver@example.com" }).expect(204);
    await agent.get("/api/v1/me").expect(401);
  });
});

it("protects the cron endpoint with its secret", async () => {
  const path = "/api/v1/internal/process-documents";
  await request(t.app).get(path).expect(401);
  await request(t.app).get(path).set("Authorization", "Bearer wrong").expect(401);
  await request(t.app).get(path).set("Authorization", "Bearer test-cron-secret-123").expect(202);
});
