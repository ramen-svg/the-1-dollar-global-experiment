import test from "node:test";
import assert from "node:assert/strict";
import { onRequestGet as getConfig } from "../api/config.js";
import { onRequestGet as getStats } from "../api/stats.js";
import { onRequestPost as participate } from "../api/participate.js";

class FakeDB {
  constructor() {
    this.participants = [];
  }

  prepare(sql) {
    const database = this;
    let values = [];
    return {
      bind(...args) {
        values = args;
        return this;
      },
      async first() {
        if (sql.includes("COUNT(*) AS total") && sql.includes("SUM")) {
          return {
            total: database.participants.length,
            referred: database.participants.filter((item) => item.referred_by !== null).length,
          };
        }
        if (sql.includes("COUNT(*) AS total")) return { total: database.participants.length };
        if (sql.includes("WHERE browser_key_hash")) {
          const row = database.participants.find((item) => item.browser_key_hash === values[0]);
          return row ? { id: row.id, referral_code: row.referral_code } : null;
        }
        if (sql.includes("WHERE referral_code")) {
          const row = database.participants.find((item) => item.referral_code === values[0]);
          return row ? { referral_code: row.referral_code } : null;
        }
        throw new Error(`Unhandled SQL first: ${sql}`);
      },
      async run() {
        if (sql.includes("INSERT INTO participants")) {
          const [id, browser_key_hash, referral_code, referred_by, source, created_at] = values;
          if (database.participants.some((item) => item.browser_key_hash === browser_key_hash)) {
            throw new Error("UNIQUE constraint failed: participants.browser_key_hash");
          }
          database.participants.push({ id, browser_key_hash, referral_code, referred_by, source, created_at });
          return { success: true };
        }
        throw new Error(`Unhandled SQL run: ${sql}`);
      },
    };
  }
}

const envWith = (overrides = {}) => ({
  DB: new FakeDB(),
  TURNSTILE_SITE_KEY: "1x00000000000000000000AA",
  TURNSTILE_SECRET_KEY: "1x0000000000000000000000000000000AA",
  TURNSTILE_TEST_MODE: "true",
  PARTICIPANT_COOKIE_SECRET: "local-only-test-secret-long-enough-32-characters",
  ...overrides,
});

function request(url, { method = "GET", origin, body, cookie } = {}) {
  const headers = new Headers();
  if (origin) headers.set("Origin", origin);
  if (body !== undefined) headers.set("Content-Type", "application/json");
  if (cookie) headers.set("Cookie", cookie);
  return new Request(url, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

test("config stays closed until all production bindings and secrets exist", () => {
  const response = getConfig({ env: {} });
  return response.json().then((body) => {
    assert.equal(response.status, 200);
    assert.equal(body.registrationEnabled, false);
    assert.equal(body.turnstileSiteKey, null);
  });
});

test("stats reports browser registrations and clearly describes the counting method", async () => {
  const env = envWith();
  env.DB.participants.push({ referred_by: null }, { referred_by: "ABCD1234" });
  const response = await getStats({ env });
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.registeredBrowsers, 2);
  assert.equal(body.referredRegistrations, 1);
  assert.match(body.methodology, /not a verified count of unique people/i);
});

test("stats fails closed when D1 is not configured", async () => {
  const response = await getStats({ env: {} });
  assert.equal(response.status, 503);
});

test("participation rejects a cross-origin request", async () => {
  const response = await participate({
    request: request("https://project.example/api/participate", {
      method: "POST",
      origin: "https://attacker.example",
      body: { consent: true, turnstileToken: "test" },
    }),
    env: envWith(),
  });
  assert.equal(response.status, 403);
});

test("participation rejects missing Turnstile token", async () => {
  const env = envWith();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ success: false }), { status: 200 });
  try {
    const response = await participate({
      request: request("https://project.example/api/participate", {
        method: "POST",
        origin: "https://project.example",
        body: { consent: true, website: "" },
      }),
      env,
    });
    assert.equal(response.status, 403);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("successful participation creates one registration and a signed browser cookie", async () => {
  const env = envWith();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ success: true, hostname: "example.com" }), { status: 200 });
  try {
    const response = await participate({
      request: request("https://project.example/api/participate", {
        method: "POST",
        origin: "https://project.example",
        body: { consent: true, turnstileToken: "XXXX.DUMMY.TOKEN.XXXX", referralCode: "INVALID", source: "share", website: "" },
      }),
      env,
    });
    const body = await response.json();
    assert.equal(response.status, 201);
    assert.equal(body.ok, true);
    assert.equal(body.alreadyRegistered, false);
    assert.equal(body.registeredBrowsers, 1);
    assert.match(body.referralCode, /^[A-Z0-9]{10}$/);
    assert.match(body.shareUrl, /ref=/);
    assert.equal(env.DB.participants.length, 1);
    assert.equal(env.DB.participants[0].source, "share");
    assert.match(response.headers.get("Set-Cookie"), /HttpOnly/);
    assert.match(response.headers.get("Set-Cookie"), /Secure/);
    assert.match(response.headers.get("Set-Cookie"), /SameSite=Lax/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("the same signed browser cookie cannot create a second registration", async () => {
  const env = envWith();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ success: true, hostname: "example.com" }), { status: 200 });
  try {
    const first = await participate({
      request: request("https://project.example/api/participate", {
        method: "POST",
        origin: "https://project.example",
        body: { consent: true, turnstileToken: "XXXX.DUMMY.TOKEN.XXXX", website: "" },
      }),
      env,
    });
    const cookie = first.headers.get("Set-Cookie").split(";")[0];
    const second = await participate({
      request: request("https://project.example/api/participate", {
        method: "POST",
        origin: "https://project.example",
        cookie,
        body: { consent: true, turnstileToken: "XXXX.DUMMY.TOKEN.XXXX", website: "" },
      }),
      env,
    });
    const body = await second.json();
    assert.equal(second.status, 200);
    assert.equal(body.alreadyRegistered, true);
    assert.equal(body.registeredBrowsers, 1);
    assert.equal(env.DB.participants.length, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("participation fails closed if secrets are missing", async () => {
  const response = await participate({
    request: request("https://project.example/api/participate", {
      method: "POST",
      origin: "https://project.example",
      body: { consent: true, turnstileToken: "test" },
    }),
    env: { DB: new FakeDB() },
  });
  assert.equal(response.status, 503);
});

test("missing, false and non-boolean consent do not start verification, set cookies or write to D1", async t => {
  const env = envWith();
  const external = t.mock.method(globalThis, "fetch", () => { throw Error("unexpected"); });
  for (const consent of [undefined, false, 1, "true", null]) {
    const response = await participate({request:request("https://project.example/api/participate", {
      method:"POST", origin:"https://project.example", body:{consent, turnstileToken:"test"},
    }), env});
    assert.equal(response.status,400);
    assert.equal((await response.json()).code, "consent_required");
    assert.equal(response.headers.has("Set-Cookie"),false);
  }
  assert.equal(external.mock.callCount(),0);
  assert.equal(env.DB.participants.length,0);
});
