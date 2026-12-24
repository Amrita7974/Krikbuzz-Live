import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

const SCHEMA_PATH = path.resolve(__dirname, "../prisma/schema.prisma");

describe("Database pool configuration", () => {
  it("builds conservative defaults for development/test and production", async () => {
    process.env.NODE_ENV = "test";
    process.env.PORT = "5000";
    process.env.DATABASE_URL =
      "postgresql://postgres:postgres@localhost:5432/krikbuzz_test";
    process.env.JWT_SECRET = "test-secret-key-at-least-32-characters";
    process.env.FRONTEND_URL = "http://localhost:3000";

    const { buildPoolConfig } = await import("../src/config/database");
    const { parseEnv } = await import("../src/config/env");

    const devConfig = buildPoolConfig(
      parseEnv({
        PORT: "5000",
        NODE_ENV: "development",
        DATABASE_URL: "postgresql://postgres:postgres@localhost:5432/dev",
        JWT_SECRET: "dev-secret-key-at-least-32-characters!",
        JWT_EXPIRES_IN: "7d",
        FRONTEND_URL: "http://localhost:3000",
      })
    );
    assert.equal(devConfig.max, 5);
    assert.equal(devConfig.idleTimeoutMillis, 30000);
    assert.equal(devConfig.connectionTimeoutMillis, 10000);
    assert.equal(devConfig.allowExitOnIdle, true);

    const prodConfig = buildPoolConfig(
      parseEnv({
        PORT: "5000",
        NODE_ENV: "production",
        DATABASE_URL: "postgresql://postgres:postgres@localhost:5432/prod",
        JWT_SECRET: "prod-secret-key-at-least-32-characters!",
        JWT_EXPIRES_IN: "7d",
        FRONTEND_URL: "https://krikbuzz.example.com",
        DB_POOL_MAX: "15",
      })
    );
    assert.equal(prodConfig.max, 15);
    assert.equal(prodConfig.allowExitOnIdle, false);
  });
});

describe("Prisma schema integrity constraints", () => {
  const schema = fs.readFileSync(SCHEMA_PATH, "utf8");

  it("declares all required Phase 1 models and enums", () => {
    for (const modelName of [
      "model User",
      "model Match",
      "model Innings",
      "model Delivery",
      "model Prediction",
      "model ChatMessage",
      "model Commentary",
    ]) {
      assert.ok(schema.includes(modelName), `Missing ${modelName}`);
    }

    for (const enumName of [
      "enum UserRole",
      "enum MatchFormat",
      "enum MatchStatus",
      "enum InningsStatus",
      "enum DeliveryType",
      "enum PredictionBucket",
      "enum ChatModerationStatus",
    ]) {
      assert.ok(schema.includes(enumName), `Missing ${enumName}`);
    }
  });

  it("maps exact prediction buckets 0-5, 6-10, and 11+", () => {
    assert.match(schema, /ZERO_TO_FIVE\s+@map\("0-5"\)/);
    assert.match(schema, /SIX_TO_TEN\s+@map\("6-10"\)/);
    assert.match(schema, /ELEVEN_PLUS\s+@map\("11\+"\)/);
  });

  it("enforces required uniqueness constraints and indexes", () => {
    assert.match(schema, /email\s+String\s+@unique/);
    assert.match(schema, /@@unique\(\[matchId,\s*inningsNumber\]\)/);
    assert.match(schema, /@@unique\(\[matchId,\s*seq\]\)/);
    assert.match(
      schema,
      /@@unique\(\[matchId,\s*userId,\s*inningsNumber,\s*overNumber\]\)/
    );
    assert.match(schema, /deliveryId\s+String\s+@unique/);
    assert.match(schema, /@@index\(\[inningsId,\s*overNumber,\s*seq\]\)/);
    assert.match(schema, /@@index\(\[matchId,\s*moderationStatus,\s*createdAt\]\)/);
    assert.match(schema, /@@index\(\[matchId,\s*points\]\)/);
    assert.match(schema, /@@index\(\[matchId,\s*createdAt\]\)/);
  });

  it("keeps Prisma 7 datasource without legacy env url property", () => {
    const datasourceBlock = schema.match(/datasource\s+db\s*\{[\s\S]*?\}/);
    assert.ok(datasourceBlock, "Missing datasource db block");
    assert.match(datasourceBlock[0], /provider\s*=\s*"postgresql"/);
    assert.equal(datasourceBlock[0].includes("url ="), false);
  });
});
