import assert from "node:assert/strict";
import { describe, it } from "node:test";

const BASE_ENV: NodeJS.ProcessEnv = {
  PORT: "5000",
  NODE_ENV: "test",
  DATABASE_URL: "postgresql://user:super-secret@localhost:5432/krikbuzz_test",
  JWT_SECRET: "a-valid-development-jwt-secret",
  JWT_EXPIRES_IN: "7d",
  FRONTEND_URL: "http://localhost:3000",
};

describe("Environment validation (parseEnv)", () => {
  it("parses valid configuration with defaults", async () => {
    process.env = { ...process.env, ...BASE_ENV };
    const { parseEnv } = await import("../src/config/env");

    const parsed = parseEnv(BASE_ENV);
    assert.equal(parsed.PORT, 5000);
    assert.equal(parsed.NODE_ENV, "test");
    assert.equal(parsed.JWT_EXPIRES_IN, "7d");
    assert.equal(parsed.DB_POOL_IDLE_TIMEOUT_MS, 30000);
    assert.equal(parsed.DB_POOL_CONNECTION_TIMEOUT_MS, 10000);
    assert.equal(parsed.DB_POOL_MAX, undefined);
  });

  it("rejects placeholder or non-PostgreSQL DATABASE_URL without leaking values", async () => {
    const { parseEnv } = await import("../src/config/env");

    assert.throws(
      () =>
        parseEnv({
          ...BASE_ENV,
          DATABASE_URL: "YOUR_NEON_DATABASE_URL",
        }),
      /DATABASE_URL/
    );

    let thrownMessage = "";
    try {
      parseEnv({
        ...BASE_ENV,
        DATABASE_URL: "mysql://user:do-not-leak@localhost:3306/db",
      });
    } catch (error) {
      thrownMessage = error instanceof Error ? error.message : String(error);
    }

    assert.match(thrownMessage, /DATABASE_URL/);
    assert.equal(thrownMessage.includes("do-not-leak"), false);
  });

  it("rejects weak JWT_SECRET and enforces >= 32 chars in production", async () => {
    const { parseEnv } = await import("../src/config/env");

    assert.throws(
      () =>
        parseEnv({
          ...BASE_ENV,
          JWT_SECRET: "too-short",
        }),
      /JWT_SECRET/
    );

    assert.throws(
      () =>
        parseEnv({
          ...BASE_ENV,
          JWT_SECRET: "YOUR_LONG_RANDOM_SECRET",
        }),
      /placeholder/
    );

    assert.throws(
      () =>
        parseEnv({
          ...BASE_ENV,
          NODE_ENV: "production",
          JWT_SECRET: "twenty-four-char-secret!",
        }),
      /32 characters/
    );
  });

  it("rejects invalid PORT, JWT_EXPIRES_IN, and FRONTEND_URL", async () => {
    const { parseEnv } = await import("../src/config/env");

    assert.throws(() => parseEnv({ ...BASE_ENV, PORT: "0" }), /PORT/);
    assert.throws(() => parseEnv({ ...BASE_ENV, PORT: "70000" }), /PORT/);
    assert.throws(
      () => parseEnv({ ...BASE_ENV, JWT_EXPIRES_IN: "invalid" }),
      /JWT_EXPIRES_IN/
    );
    assert.throws(
      () => parseEnv({ ...BASE_ENV, FRONTEND_URL: "ftp://localhost:3000" }),
      /FRONTEND_URL/
    );
  });

  it("accepts optional database pool tuning variables", async () => {
    const { parseEnv } = await import("../src/config/env");

    const parsed = parseEnv({
      ...BASE_ENV,
      DB_POOL_MAX: "12",
      DB_POOL_IDLE_TIMEOUT_MS: "15000",
      DB_POOL_CONNECTION_TIMEOUT_MS: "5000",
    });

    assert.equal(parsed.DB_POOL_MAX, 12);
    assert.equal(parsed.DB_POOL_IDLE_TIMEOUT_MS, 15000);
    assert.equal(parsed.DB_POOL_CONNECTION_TIMEOUT_MS, 5000);
  });

  it("validates REDIS_URL and rejects placeholders or non-redis schemes", async () => {
    const { parseEnv } = await import("../src/config/env");

    const ok = parseEnv({
      ...BASE_ENV,
      REDIS_URL: "rediss://default:secret@example.upstash.io:6379",
      SIMULATOR_LEASE_TTL_MS: "12000",
    });
    assert.equal(ok.SIMULATOR_LEASE_TTL_MS, 12000);
    assert.ok(ok.INSTANCE_ID && ok.INSTANCE_ID.length > 0);

    assert.throws(
      () => parseEnv({ ...BASE_ENV, REDIS_URL: "http://localhost:6379" }),
      /REDIS_URL/
    );
    assert.throws(
      () => parseEnv({ ...BASE_ENV, REDIS_URL: "redis://YOUR_HOST:6379" }),
      /REDIS_URL/
    );
  });
});
