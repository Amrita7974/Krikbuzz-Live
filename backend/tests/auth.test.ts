import assert from "node:assert/strict";
import http from "node:http";
import { after, before, beforeEach, describe, it } from "node:test";
import bcrypt from "bcrypt";
import express from "express";
import jwt from "jsonwebtoken";
import type {
  AuthUserRecord,
  CreateFanUserInput,
  PublicUserRecord,
  UserRepository,
} from "../src/repositories/user.repository";

const TEST_JWT_SECRET = "isolated-auth-test-secret-at-least-32-chars!";
const TEST_BCRYPT_ROUNDS = 4;

class InMemoryUserRepository implements UserRepository {
  private readonly usersByEmail = new Map<string, AuthUserRecord>();
  private counter = 0;

  clear(): void {
    this.usersByEmail.clear();
    this.counter = 0;
  }

  getRawRecordByEmail(email: string): AuthUserRecord | undefined {
    return this.usersByEmail.get(email.trim().toLowerCase());
  }

  deleteByEmail(email: string): void {
    this.usersByEmail.delete(email.trim().toLowerCase());
  }

  seedAdmin(input: { name: string; email: string; passwordHash: string }): void {
    this.counter += 1;
    const normalized = input.email.trim().toLowerCase();
    this.usersByEmail.set(normalized, {
      id: `user-${this.counter}`,
      name: input.name,
      email: normalized,
      passwordHash: input.passwordHash,
      role: "ADMIN",
      createdAt: new Date("2026-12-24T00:00:00.000Z"),
    });
  }

  async findByEmailForAuth(email: string): Promise<AuthUserRecord | null> {
    return this.usersByEmail.get(email) ?? null;
  }

  async findByIdPublic(id: string): Promise<PublicUserRecord | null> {
    for (const user of this.usersByEmail.values()) {
      if (user.id === id) {
        return {
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role,
          createdAt: user.createdAt,
        };
      }
    }
    return null;
  }

  async createFanUser(input: CreateFanUserInput): Promise<PublicUserRecord> {
    if (this.usersByEmail.has(input.email)) {
      throw Object.assign(new Error("Unique constraint failed on email"), {
        name: "PrismaClientKnownRequestError",
        code: "P2002",
      });
    }
    this.counter += 1;
    const record: AuthUserRecord = {
      id: `user-${this.counter}`,
      name: input.name,
      email: input.email,
      passwordHash: input.passwordHash,
      role: "FAN",
      createdAt: new Date("2026-12-24T00:00:00.000Z"),
    };
    this.usersByEmail.set(input.email, record);
    return {
      id: record.id,
      name: record.name,
      email: record.email,
      role: record.role,
      createdAt: record.createdAt,
    };
  }
}

interface PublicUserJson {
  id: string;
  name: string;
  email: string;
  role: string;
  createdAt: string;
  passwordHash?: string;
}

interface AuthResponseBody {
  token: string;
  user: PublicUserJson;
}

describe("Phase 2 & 2.5 Authentication & Authorization", () => {
  const repo = new InMemoryUserRepository();
  let server: http.Server;
  let baseUrl = "";
  let defaultBcryptRounds = 0;

  before(async () => {
    process.env.NODE_ENV = "test";
    process.env.PORT = "5000";
    process.env.DATABASE_URL =
      "postgresql://postgres:postgres@localhost:5432/krikbuzz_test";
    process.env.JWT_SECRET = TEST_JWT_SECRET;
    process.env.JWT_EXPIRES_IN = "1h";
    process.env.FRONTEND_URL = "http://localhost:3000";

    const { createAuthController } = await import(
      "../src/controllers/auth.controller"
    );
    const {
      createAuthenticateMiddleware,
      createRateLimiter,
      errorMiddleware,
      notFoundMiddleware,
      requireAdmin,
      requireRole,
    } = await import("../src/middlewares");
    const { createAuthRouter } = await import("../src/routes/auth.routes");
    const { BCRYPT_ROUNDS, createAuthService } = await import(
      "../src/services/auth.service"
    );

    defaultBcryptRounds = BCRYPT_ROUNDS;

    const authService = createAuthService({
      userRepository: repo,
      jwtSecret: TEST_JWT_SECRET,
      jwtExpiresIn: "1h",
      bcryptRounds: TEST_BCRYPT_ROUNDS,
    });
    const controller = createAuthController(authService);
    const authenticate = createAuthenticateMiddleware(TEST_JWT_SECRET);

    const app = express();
    app.use(express.json({ limit: "1mb" }));

    app.use(
      "/api/auth",
      createAuthRouter(controller, {
        signupLimiter: createRateLimiter({
          windowMs: 60_000,
          maxRequests: 50,
          keyPrefix: "test:signup",
        }),
        loginLimiter: createRateLimiter({
          windowMs: 60_000,
          maxRequests: 50,
          keyPrefix: "test:login",
        }),
        authenticate,
      })
    );

    app.post(
      "/api/auth-limited",
      createRateLimiter({
        windowMs: 60_000,
        maxRequests: 2,
        keyPrefix: "test:limited",
      }),
      (_req, res) => {
        res.status(200).json({ ok: true });
      }
    );

    app.get("/api/protected/profile", authenticate, (req, res) => {
      res.status(200).json({ user: req.user });
    });

    app.get(
      "/api/protected/admin",
      authenticate,
      requireAdmin,
      (req, res) => {
        res.status(200).json({ user: req.user });
      }
    );

    app.get(
      "/api/protected/unauthenticated-role-check",
      requireRole("admin"),
      (_req, res) => {
        res.status(200).json({ ok: true });
      }
    );

    app.use(notFoundMiddleware);
    app.use(errorMiddleware);

    server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const address = server.address();
    assert.ok(address && typeof address === "object");
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  beforeEach(() => {
    repo.clear();
  });

  after(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it("uses a strong default bcrypt cost factor", () => {
    assert.ok(defaultBcryptRounds >= 10);
  });

  it("signs up a fan returning exact { token, user }, hashes password, and omits passwordHash", async () => {
    const res = await fetch(`${baseUrl}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "  Virat Fan  ",
        email: "  Fan.User@Example.COM ",
        password: "StrongPassword123!",
      }),
    });

    assert.equal(res.status, 201);
    const body = (await res.json()) as AuthResponseBody;
    assert.deepEqual(Object.keys(body).sort(), ["token", "user"]);
    assert.equal(typeof body.token, "string");
    assert.equal(body.user.name, "Virat Fan");
    assert.equal(body.user.email, "fan.user@example.com");
    assert.equal(body.user.role, "fan");
    assert.equal(typeof body.user.createdAt, "string");
    assert.equal("passwordHash" in body.user, false);

    const rawStored = repo.getRawRecordByEmail("fan.user@example.com");
    assert.ok(rawStored);
    assert.notEqual(rawStored.passwordHash, "StrongPassword123!");
    assert.match(rawStored.passwordHash, /^\$2[aby]\$/);
    assert.equal(
      await bcrypt.compare("StrongPassword123!", rawStored.passwordHash),
      true
    );

    const decoded = jwt.verify(body.token, TEST_JWT_SECRET, {
      algorithms: ["HS256"],
    }) as jwt.JwtPayload;
    assert.equal(decoded.sub, body.user.id);
    assert.equal(decoded.email, "fan.user@example.com");
    assert.equal(decoded.role, "fan");
  });

  it("prevents public signup from assigning ADMIN role", async () => {
    for (const attemptedRole of ["admin", "ADMIN"]) {
      repo.clear();
      const res = await fetch(`${baseUrl}/api/auth/signup`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Privilege Escalation Attempt",
          email: "attacker@example.com",
          password: "StrongPassword123!",
          role: attemptedRole,
        }),
      });

      assert.equal(res.status, 201);
      const body = (await res.json()) as AuthResponseBody;
      assert.equal(body.user.role, "fan");
      assert.equal(repo.getRawRecordByEmail("attacker@example.com")?.role, "FAN");

      const decoded = jwt.verify(body.token, TEST_JWT_SECRET, {
        algorithms: ["HS256"],
      }) as jwt.JwtPayload;
      assert.equal(decoded.role, "fan");
    }
  });

  it("rejects duplicate email registration case-insensitively with 409", async () => {
    const first = await fetch(`${baseUrl}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "First User",
        email: "dup@example.com",
        password: "StrongPassword123!",
      }),
    });
    assert.equal(first.status, 201);

    const second = await fetch(`${baseUrl}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Second User",
        email: "  DUP@Example.com ",
        password: "AnotherPassword123!",
      }),
    });
    assert.equal(second.status, 409);
    const body = (await second.json()) as { success: boolean; code: string };
    assert.equal(body.success, false);
    assert.equal(body.code, "CONFLICT");
  });

  it("validates signup inputs and rejects passwords over 72 UTF-8 bytes", async () => {
    const res = await fetch(`${baseUrl}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "A",
        email: "not-an-email",
        password: "x".repeat(73),
      }),
    });

    assert.equal(res.status, 400);
    const body = (await res.json()) as {
      code: string;
      details?: Record<string, string[]>;
    };
    assert.equal(body.code, "BAD_REQUEST");
    assert.ok(body.details?.name?.length);
    assert.ok(body.details?.email?.length);
    assert.ok(body.details?.password?.length);
  });

  it("logs in successfully returning exact { token, user }", async () => {
    await fetch(`${baseUrl}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "MS Fan",
        email: "ms@example.com",
        password: "StrongPassword123!",
      }),
    });

    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "  MS@Example.COM ",
        password: "StrongPassword123!",
      }),
    });

    assert.equal(loginRes.status, 200);
    const body = (await loginRes.json()) as AuthResponseBody;
    assert.deepEqual(Object.keys(body).sort(), ["token", "user"]);
    assert.equal(typeof body.token, "string");
    assert.equal(body.user.email, "ms@example.com");
    assert.equal(body.user.role, "fan");
    assert.equal("passwordHash" in body.user, false);
  });

  it("GET /api/auth/me returns current profile for valid token and 401 otherwise", async () => {
    const missing = await fetch(`${baseUrl}/api/auth/me`);
    assert.equal(missing.status, 401);

    const invalid = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: "Bearer invalid.jwt.token" },
    });
    assert.equal(invalid.status, 401);

    const signupRes = await fetch(`${baseUrl}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Me User",
        email: "me@example.com",
        password: "StrongPassword123!",
      }),
    });
    const auth = (await signupRes.json()) as AuthResponseBody;

    const meRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${auth.token}` },
    });
    assert.equal(meRes.status, 200);
    const meBody = (await meRes.json()) as { user: PublicUserJson };
    assert.deepEqual(Object.keys(meBody), ["user"]);
    assert.equal(meBody.user.id, auth.user.id);
    assert.equal(meBody.user.name, "Me User");
    assert.equal(meBody.user.email, "me@example.com");
    assert.equal(meBody.user.role, "fan");
    assert.equal("passwordHash" in meBody.user, false);

    // If user is deleted after token issuance, /me must reject with 401.
    repo.deleteByEmail("me@example.com");
    const deletedRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${auth.token}` },
    });
    assert.equal(deletedRes.status, 401);
  });

  it("returns identical generic 401 for wrong password and unknown email", async () => {
    await fetch(`${baseUrl}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Known User",
        email: "known@example.com",
        password: "CorrectPassword123!",
      }),
    });

    const wrongPwdRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "known@example.com",
        password: "WrongPassword123!",
      }),
    });
    const unknownEmailRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "nobody@example.com",
        password: "WrongPassword123!",
      }),
    });

    assert.equal(wrongPwdRes.status, 401);
    assert.equal(unknownEmailRes.status, 401);

    const wrongPwdBody = (await wrongPwdRes.json()) as { message: string; code: string };
    const unknownBody = (await unknownEmailRes.json()) as { message: string; code: string };
    assert.deepEqual(wrongPwdBody, unknownBody);
  });

  it("rejects missing, malformed, invalid, non-HS256, and expired Bearer tokens", async () => {
    const missing = await fetch(`${baseUrl}/api/protected/profile`);
    assert.equal(missing.status, 401);

    const malformed = await fetch(`${baseUrl}/api/protected/profile`, {
      headers: { Authorization: "Basic dXNlcjpwYXNz" },
    });
    assert.equal(malformed.status, 401);

    const extraParts = await fetch(`${baseUrl}/api/protected/profile`, {
      headers: { Authorization: "Bearer token extra" },
    });
    assert.equal(extraParts.status, 401);

    const wrongSecret = jwt.sign(
      { sub: "user-1", email: "a@example.com", role: "fan" },
      "different-secret-key-at-least-32-chars",
      { algorithm: "HS256", expiresIn: "1h" }
    );
    const badSig = await fetch(`${baseUrl}/api/protected/profile`, {
      headers: { Authorization: `Bearer ${wrongSecret}` },
    });
    assert.equal(badSig.status, 401);

    const wrongAlg = jwt.sign(
      { sub: "user-1", email: "a@example.com", role: "fan" },
      TEST_JWT_SECRET,
      { algorithm: "HS384", expiresIn: "1h" }
    );
    const badAlg = await fetch(`${baseUrl}/api/protected/profile`, {
      headers: { Authorization: `Bearer ${wrongAlg}` },
    });
    assert.equal(badAlg.status, 401);

    const expired = jwt.sign(
      { sub: "user-1", email: "a@example.com", role: "fan" },
      TEST_JWT_SECRET,
      { algorithm: "HS256", expiresIn: -10 }
    );
    const expiredRes = await fetch(`${baseUrl}/api/protected/profile`, {
      headers: { Authorization: `Bearer ${expired}` },
    });
    assert.equal(expiredRes.status, 401);
  });

  it("denies FAN from admin-only route (403) and allows DB-backed ADMIN (200)", async () => {
    const signupRes = await fetch(`${baseUrl}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Regular Fan",
        email: "fan@example.com",
        password: "StrongPassword123!",
      }),
    });
    const fanAuth = (await signupRes.json()) as AuthResponseBody;

    const fanDenied = await fetch(`${baseUrl}/api/protected/admin`, {
      headers: { Authorization: `Bearer ${fanAuth.token}` },
    });
    assert.equal(fanDenied.status, 403);

    const noUser = await fetch(
      `${baseUrl}/api/protected/unauthenticated-role-check`
    );
    assert.equal(noUser.status, 401);

    const adminPasswordHash = await bcrypt.hash(
      "AdminStrongPass123!",
      TEST_BCRYPT_ROUNDS
    );
    repo.seedAdmin({
      name: "Match Admin",
      email: "admin@example.com",
      passwordHash: adminPasswordHash,
    });

    const adminLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "admin@example.com",
        password: "AdminStrongPass123!",
      }),
    });
    assert.equal(adminLoginRes.status, 200);
    const adminAuth = (await adminLoginRes.json()) as AuthResponseBody;
    assert.equal(adminAuth.user.role, "admin");

    const adminAllowed = await fetch(`${baseUrl}/api/protected/admin`, {
      headers: { Authorization: `Bearer ${adminAuth.token}` },
    });
    assert.equal(adminAllowed.status, 200);
    const allowedBody = (await adminAllowed.json()) as {
      user: { id: string; email: string; role: string };
    };
    assert.equal(allowedBody.user.email, "admin@example.com");
    assert.equal(allowedBody.user.role, "admin");
  });

  it("enforces authentication rate limiting with 429 and Retry-After", async () => {
    const r1 = await fetch(`${baseUrl}/api/auth-limited`, { method: "POST" });
    const r2 = await fetch(`${baseUrl}/api/auth-limited`, { method: "POST" });
    const r3 = await fetch(`${baseUrl}/api/auth-limited`, { method: "POST" });

    assert.equal(r1.status, 200);
    assert.equal(r2.status, 200);
    assert.equal(r3.status, 429);
    assert.ok(r3.headers.get("retry-after"));
    assert.equal(r3.headers.get("x-ratelimit-remaining"), "0");
    const body = (await r3.json()) as { code: string };
    assert.equal(body.code, "RATE_LIMITED");
  });
});
