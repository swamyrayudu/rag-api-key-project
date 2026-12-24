import express from "express";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { authenticateApiKey, currentCaller } from "../../src/middleware/authenticate-api-key.ts";
import { errorHandler } from "../../src/middleware/error-handler.ts";
import { ApiKeyRepository } from "../../src/repositories/api-key.repository.ts";
import { ApiUsageRepository } from "../../src/repositories/api-usage.repository.ts";
import { PlanRepository } from "../../src/repositories/plan.repository.ts";
import { SubscriptionRepository } from "../../src/repositories/subscription.repository.ts";
import { ApiKeyService } from "../../src/services/api-key.service.ts";
import { EntitlementService } from "../../src/services/entitlement.service.ts";
import { hashApiKey } from "../../src/utils/api-key.ts";
import { KeyVault } from "../../src/utils/key-vault.ts";
import { createLogger } from "../../src/utils/logger.ts";
import { createTestApp, type TestApp } from "../helpers/test-app.ts";

type Agent = Awaited<ReturnType<TestApp["signIn"]>>;
const PATH = "/api/v1/api-keys";
const HOUR = 3_600_000;
/** What the Free plan includes. */
const MAX_KEYS = 3;
const logs: string[] = [];
let t: TestApp;
let alice: Agent;
let aliceId: string;
/** Stands in for the gateway: one route that only accepts API keys. */
let gateway: express.Express;

beforeAll(async () => {
  t = await createTestApp(createLogger("debug", { write: (line) => void logs.push(line) }));
  alice = await t.signIn("alice");
  aliceId = (await alice.get("/api/v1/me")).body.user.id;
  gateway = express();
  const entitlements = new EntitlementService(new PlanRepository(t.db), new SubscriptionRepository(t.db, "test"));
  const service = new ApiKeyService(new ApiKeyRepository(t.db), entitlements, new ApiUsageRepository(t.db), new KeyVault("x".repeat(32)), t.logger);
  gateway.get("/", authenticateApiKey(service), (req, res) => {
    res.json(currentCaller(req));
  });
  gateway.use(errorHandler(t.logger));
});
afterAll(() => t.close());
beforeEach(() => t.client.exec("delete from api_keys"));

async function create(body: object = { name: "Server" }, agent = alice) {
  const res = await agent.post(PATH).send(body).expect(201);
  return res.body as { key: string; apiKey: { id: string; keyPrefix: string; [field: string]: unknown } };
}
const callWith = (key: string) => request(gateway).get("/").set("Authorization", `Bearer ${key}`);
const expectRefused = async (key: string, status: number, code: string) => {
  const res = await callWith(key).expect(status);
  expect(res.body.error.code).toBe(code);
};
const row = async (id: string) =>
  (await t.client.query<Record<string, unknown>>("select * from api_keys where id = $1", [id])).rows[0]!;

describe("creating keys", () => {
  it("stores the hash, and never lists the full key", async () => {
    const { key, apiKey } = await create({ name: "  My server " });
    expect(key).toMatch(/^askdoc_live_[A-Za-z0-9_-]{43}$/);
    expect(apiKey).toMatchObject({ name: "My server", status: "active", expiresAt: null, lastUsedAt: null });
    expect(key.startsWith(apiKey.keyPrefix)).toBe(true);
    expect(apiKey.keyPrefix).toHaveLength("askdoc_live_".length + 4);

    const stored = await row(apiKey.id);
    expect(stored.key_hash).toBe(hashApiKey(key));
    expect(JSON.stringify(stored)).not.toContain(key);

    const list = await alice.get(PATH).expect(200);
    expect(list.body.apiKeys).toEqual([{ ...apiKey, requestsThisMonth: 0 }]);
    for (const secret of [key, hashApiKey(key), "keyHash", "userId"]) expect(list.text).not.toContain(secret);
  });

  it("never creates the same key twice", async () => {
    const keys = await Promise.all(Array.from({ length: MAX_KEYS }, () => create()));
    expect(new Set(keys.map((k) => k.key)).size).toBe(MAX_KEYS);
  });

  it("rejects invalid input", async () => {
    const past = new Date(Date.now() - HOUR).toISOString();
    for (const body of [{}, { name: " " }, { name: "x".repeat(81) }, { name: "a", expiresAt: past }, { name: "a", expiresAt: "soon" }]) {
      const res = await alice.post(PATH).send(body).expect(422);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    }
  });

  it("limits usable keys per user, and revoking one makes room", async () => {
    const results = await Promise.all(
      Array.from({ length: MAX_KEYS + 3 }, () => alice.post(PATH).send({ name: "Many" })),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(MAX_KEYS);
    expect(results.filter((r) => r.status === 409)).toHaveLength(3);
    const { id } = results.find((r) => r.status === 201)!.body.apiKey;
    await alice.post(`${PATH}/${id}/revoke`).expect(200);
    await create();
    await create({ name: "Bob's" }, await t.signIn("bob")); // the limit is per user
  });
});

describe("copying a key", () => {
  const reveal = (id: string, agent = alice) => agent.post(`${PATH}/${id}/reveal`);
  const sealed = async () =>
    (await t.client.query<{ api_key_id: string; sealed_key: string }>("select * from api_key_secrets")).rows;

  it("gives the owner the same key again, as often as they like", async () => {
    const { key, apiKey } = await create();
    for (let i = 0; i < 2; i++) {
      const res = await reveal(apiKey.id).expect(200);
      expect(res.body).toEqual({ key });
      expect(res.headers["cache-control"]).toBe("no-store");
    }
    await callWith(key).expect(200); // still the same working key
    const [stored] = await sealed();
    expect(stored!.sealed_key).not.toContain(key.slice(-20));
    expect(Buffer.from(stored!.sealed_key, "base64url").toString("latin1")).not.toContain(key.slice(-20));
    expect(logs.join("")).not.toContain(key);
  });

  it("gives it to nobody else", async () => {
    const { key, apiKey } = await create();
    await reveal(apiKey.id, await t.signIn("bob")).expect(404);
    await request(t.app).post(`${PATH}/${apiKey.id}/reveal`).expect(401);
    await request(t.app).post(`${PATH}/${apiKey.id}/reveal`).set("Authorization", `Bearer ${key}`).expect(401);
    await alice.get(`${PATH}/${apiKey.id}/reveal`).expect(404);
    await reveal(apiKey.id).set("Origin", "https://evil.example").expect(403);
  });

  it("copies the new key after regenerating, and none after revoking or deleting", async () => {
    const { apiKey } = await create();
    const { key } = (await alice.post(`${PATH}/${apiKey.id}/regenerate`).expect(200)).body;
    expect((await reveal(apiKey.id).expect(200)).body.key).toBe(key);
    await alice.post(`${PATH}/${apiKey.id}/revoke`).expect(200);
    expect((await reveal(apiKey.id).expect(409)).body.error.message).toContain("revoked");
    await alice.delete(`${PATH}/${apiKey.id}`).expect(204);
    expect(await sealed()).toEqual([]);
  });

  it("explains older keys, which work again after regenerating once", async () => {
    const { key, apiKey } = await create();
    await t.client.exec("delete from api_key_secrets");
    expect((await reveal(apiKey.id).expect(409)).body.error.message).toContain("Regenerate once");
    await callWith(key).expect(200);
    await alice.post(`${PATH}/${apiKey.id}/regenerate`).expect(200);
    await reveal(apiKey.id).expect(200);
  });

  it("cannot be read with another secret or from another row", async () => {
    const [one, two] = [await create(), await create()];
    await t.client.query(
      "update api_key_secrets set sealed_key = (select sealed_key from api_key_secrets where api_key_id = $1) where api_key_id = $2",
      [one.apiKey.id, two.apiKey.id],
    );
    await reveal(two.apiKey.id).expect(409);
    const vault = new KeyVault("a".repeat(32));
    const text = vault.seal("id", "secret");
    expect(vault.open("id", text)).toBe("secret");
    expect(vault.seal("id", "secret")).not.toBe(text);
    expect(vault.open("other", text)).toBeNull();
    expect(new KeyVault("b".repeat(32)).open("id", text)).toBeNull();
    expect(vault.open("id", "")).toBeNull();
  });
});

it("tells developers, but not visitors, that the database needs an update", async () => {
  await t.client.exec("alter table api_key_secrets rename to gone");
  const send = async () => (await alice.post(PATH).send({ name: "x" }).expect(500)).body.error;
  try {
    expect((await send()).code).toBe("INTERNAL_ERROR");
    vi.stubEnv("NODE_ENV", "development");
    expect((await send()).message).toContain("npm run setup");
  } finally {
    vi.unstubAllEnvs();
    await t.client.exec("alter table gone rename to api_key_secrets");
  }
  expect((await t.client.query("select 1 from api_keys")).rows).toEqual([]); // no half-made key
});

describe("using a key", () => {
  it("identifies the owner and the key", async () => {
    const { key, apiKey } = await create();
    expect((await callWith(key).expect(200)).body).toEqual({
      userId: aliceId,
      apiKeyId: apiKey.id,
      limits: { minute: 5, week: 50, month: 500 },
    });
  });

  it("refuses missing, malformed and unknown keys", async () => {
    const { key } = await create();
    await request(gateway).get("/").expect(401);
    await request(gateway).get("/").set("Authorization", key).expect(401); // without "Bearer"
    const unknown = `askdoc_live_${"A".repeat(43)}`;
    for (const bad of ["x", `${key}x`, key.slice(0, -1), key.toUpperCase(), key.replace("live", "test"), unknown, hashApiKey(key)]) {
      await expectRefused(bad, 401, "INVALID_API_KEY");
    }
  });

  it("keeps login tokens and API keys apart", async () => {
    const { key } = await create();
    for (const path of ["/me", "/api-keys", "/knowledge-bases"]) {
      await request(t.app).get(`/api/v1${path}`).set("Authorization", `Bearer ${key}`).expect(401);
    }
    await request(t.app).post(PATH).set("Authorization", `Bearer ${key}`).send({ name: "x" }).expect(401);
    const cookie = (await signInCookie("alice")).split("=")[1]!;
    await request(t.app).get("/api/v1/me").set("Authorization", `Bearer ${cookie}`).expect(200); // a real login token
    await expectRefused(cookie, 401, "INVALID_API_KEY");
  });

  it("records the last use, at most once a minute", async () => {
    const { key, apiKey } = await create();
    await callWith(key).expect(200);
    const first = (await row(apiKey.id)).last_used_at as Date;
    expect(Math.abs(Date.now() - first.getTime())).toBeLessThan(10_000);
    await callWith(key).expect(200);
    expect((await row(apiKey.id)).last_used_at).toEqual(first);
    await t.client.query("update api_keys set last_used_at = now() - interval '2 minutes'");
    await callWith(key).expect(200);
    expect(((await row(apiKey.id)).last_used_at as Date).getTime()).toBeGreaterThanOrEqual(first.getTime());
  });

  it("does not record refused requests as use", async () => {
    const { key, apiKey } = await create();
    await alice.patch(`${PATH}/${apiKey.id}`).send({ status: "disabled" }).expect(200);
    await callWith(key).expect(403);
    expect((await row(apiKey.id)).last_used_at).toBeNull();
  });
});

describe("expiry", () => {
  it("works until the date and stops after it", async () => {
    const expiresAt = new Date(Date.now() + HOUR).toISOString();
    const { key, apiKey } = await create({ name: "Short", expiresAt });
    expect(apiKey.expiresAt).toBe(expiresAt);
    await callWith(key).expect(200);
    await t.client.query("update api_keys set expires_at = now() - interval '1 second'");
    await expectRefused(key, 401, "API_KEY_EXPIRED");
  });

  it("can be extended or removed", async () => {
    const { key, apiKey } = await create();
    await t.client.query("update api_keys set expires_at = now() - interval '1 second'");
    await alice.patch(`${PATH}/${apiKey.id}`).send({ name: "Still expired" }).expect(200);
    await callWith(key).expect(401); // renaming does not extend it
    await alice.patch(`${PATH}/${apiKey.id}`).send({ expiresAt: null }).expect(200);
    await callWith(key).expect(200);
  });
});

describe("changing keys", () => {
  it("renames, switches off and on again", async () => {
    const { key, apiKey } = await create();
    const path = `${PATH}/${apiKey.id}`;
    expect((await alice.patch(path).send({ name: "New name" }).expect(200)).body.apiKey.name).toBe("New name");
    await alice.patch(path).send({ status: "disabled" }).expect(200);
    await expectRefused(key, 403, "API_KEY_DISABLED");
    await alice.patch(path).send({ status: "active" }).expect(200);
    await callWith(key).expect(200);
    await alice.patch(path).send({}).expect(422);
    await alice.patch(path).send({ status: "revoked" }).expect(422); // has its own route
  });

  it("revokes at once and for good", async () => {
    const { key, apiKey } = await create();
    const path = `${PATH}/${apiKey.id}`;
    await callWith(key).expect(200);
    expect((await alice.post(`${path}/revoke`).expect(200)).body.apiKey.status).toBe("revoked");
    await expectRefused(key, 401, "API_KEY_REVOKED");
    await alice.patch(path).send({ status: "active" }).expect(409);
    await alice.post(`${path}/regenerate`).expect(409);
    await alice.post(`${path}/revoke`).expect(409);
    await expectRefused(key, 401, "API_KEY_REVOKED");
  });

  it("regenerates: the new key works, the old one does not, the settings stay", async () => {
    const { key: oldKey, apiKey } = await create({ name: "Rotating" });
    const res = await alice.post(`${PATH}/${apiKey.id}/regenerate`).expect(200);
    expect(res.body.key).not.toBe(oldKey);
    expect(res.body.apiKey).toMatchObject({ id: apiKey.id, name: "Rotating", status: "active" });
    expect(res.body.key.startsWith(res.body.apiKey.keyPrefix)).toBe(true);
    await expectRefused(oldKey, 401, "INVALID_API_KEY");
    await callWith(res.body.key).expect(200);
  });

  it("does not switch a disabled key on by regenerating it", async () => {
    const { apiKey } = await create();
    await alice.patch(`${PATH}/${apiKey.id}`).send({ status: "disabled" }).expect(200);
    const { key } = (await alice.post(`${PATH}/${apiKey.id}/regenerate`).expect(200)).body;
    await expectRefused(key, 403, "API_KEY_DISABLED");
  });

  it("deletes a key, and an account with its keys", async () => {
    const { key, apiKey } = await create();
    await alice.delete(`${PATH}/${apiKey.id}`).expect(204);
    await expectRefused(key, 401, "INVALID_API_KEY");
    await alice.delete(`${PATH}/${apiKey.id}`).expect(404);

    const leaving = await t.signIn("leaving");
    const { key: orphan } = await create({ name: "x" }, leaving);
    await leaving.delete("/api/v1/me").send({ confirmEmail: "leaving@example.com" }).expect(204);
    await expectRefused(orphan, 401, "INVALID_API_KEY");
  });
});

describe("protection", () => {
  it("hides one user's keys from another", async () => {
    const { key, apiKey } = await create();
    const mallory = await t.signIn("mallory");
    const path = `${PATH}/${apiKey.id}`;
    const attempts = [
      mallory.patch(path).send({ name: "mine" }),
      mallory.post(`${path}/regenerate`),
      mallory.post(`${path}/revoke`),
      mallory.delete(path),
      mallory.delete(`${PATH}/not-an-id`),
    ];
    for (const attempt of attempts) expect((await attempt).status).toBe(404);
    expect((await mallory.get(PATH).expect(200)).body.apiKeys).toEqual([]);
    await callWith(key).expect(200);
  });

  it("needs a signed-in user", async () => {
    await request(t.app).get(PATH).expect(401);
    await request(t.app).post(PATH).send({ name: "x" }).expect(401);
  });

  it("never logs a key or its hash, even when the database fails", async () => {
    logs.length = 0;
    const { key, apiKey } = await create();
    const regenerated = (await alice.post(`${PATH}/${apiKey.id}/regenerate`).expect(200)).body.key as string;
    await callWith(regenerated).expect(200);
    await callWith(key).expect(401);
    await t.client.exec("alter table api_keys rename to api_keys_gone");
    try {
      await callWith(regenerated).expect(500);
      await alice.post(PATH).send({ name: "secret name" }).expect(500);
    } finally {
      await t.client.exec("alter table api_keys_gone rename to api_keys");
    }
    const text = logs.join("");
    expect(text).toContain("Failed query"); // the failure itself is logged, with its reason
    expect(text).toContain('relation \\"api_keys\\" does not exist');
    for (const secret of [key, regenerated, hashApiKey(key), hashApiKey(regenerated), "secret name"]) {
      expect(text).not.toContain(secret);
    }
    expect(text).not.toMatch(/askdoc_live_[A-Za-z0-9_-]{5}/);
  });
});

/** The value of the login cookie, as "name=value". */
async function signInCookie(name: string): Promise<string> {
  const agent = request.agent(t.app);
  t.google.profile = { googleId: `google-${name}`, email: `${name}@example.com`, name };
  const start = await agent.get("/api/v1/auth/google");
  const state = new URL(start.headers.location!).searchParams.get("state");
  const done = await agent.get("/api/auth/callback/google").query({ code: "code", state });
  const cookies = done.headers["set-cookie"] as unknown as string[];
  return cookies.find((c) => c.startsWith("ragflow_token="))!.split(";")[0]!;
}
