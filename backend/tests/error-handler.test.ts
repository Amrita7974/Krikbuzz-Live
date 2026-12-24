import assert from "node:assert/strict";
import http from "node:http";
import { after, before, describe, it } from "node:test";
import express from "express";
import { z } from "zod";

describe("Centralized error handling and Express 5 validation", () => {
  let server: http.Server;
  let baseUrl = "";

  before(async () => {
    process.env.NODE_ENV = "test";
    process.env.PORT = "5000";
    process.env.DATABASE_URL =
      "postgresql://postgres:postgres@localhost:5432/krikbuzz_test";
    process.env.JWT_SECRET = "test-secret-key-at-least-32-characters";
    process.env.FRONTEND_URL = "http://localhost:3000";

    const { errorMiddleware, notFoundMiddleware, validateRequest } =
      await import("../src/middlewares");
    const { AppError } = await import("../src/utils");

    const testApp = express();
    testApp.use(express.json());

    testApp.get(
      "/validated-query",
      validateRequest({
        query: z.object({ since: z.coerce.number().int().min(0) }),
      }),
      (_req, res) => {
        res.json({ since: res.locals.validatedQuery?.since });
      }
    );

    testApp.post(
      "/validated-body",
      validateRequest({
        body: z.object({ email: z.email() }),
      }),
      (req, res) => {
        res.json({ body: req.body });
      }
    );

    testApp.get("/prisma-unique", (_req, _res, next) => {
      next(
        Object.assign(new Error("Unique constraint failed on seq"), {
          name: "PrismaClientKnownRequestError",
          code: "P2002",
        })
      );
    });

    testApp.get("/prisma-fk", (_req, _res, next) => {
      next(
        Object.assign(new Error("Foreign key failed"), {
          name: "PrismaClientKnownRequestError",
          code: "P2003",
        })
      );
    });

    testApp.get("/prisma-init", (_req, _res, next) => {
      next(
        Object.assign(
          new Error("Can't reach database postgresql://secret@host/db"),
          { name: "PrismaClientInitializationError" }
        )
      );
    });

    testApp.get("/app-error", (_req, _res, next) => {
      next(new AppError(403, "Forbidden action", { code: "FORBIDDEN" }));
    });

    testApp.get("/unexpected", (_req, _res, next) => {
      next(new Error("SENSITIVE_STACK_OR_DB_DETAIL"));
    });

    testApp.use(notFoundMiddleware);
    testApp.use(errorMiddleware);

    server = http.createServer(testApp);
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const address = server.address();
    assert.ok(address && typeof address === "object");
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  after(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it("stores coerced query values in res.locals.validatedQuery under Express 5", async () => {
    const res = await fetch(`${baseUrl}/validated-query?since=12`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as { since: number };
    assert.strictEqual(body.since, 12);
  });

  it("returns 400 with structured details on Zod validation errors", async () => {
    const res = await fetch(`${baseUrl}/validated-body`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "not-an-email" }),
    });
    assert.equal(res.status, 400);
    const body = (await res.json()) as {
      success: boolean;
      code: string;
      details?: Record<string, string[]>;
    };
    assert.equal(body.success, false);
    assert.equal(body.code, "BAD_REQUEST");
    assert.ok(body.details?.email?.length);
  });

  it("returns 400 INVALID_JSON on malformed JSON payloads", async () => {
    const res = await fetch(`${baseUrl}/validated-body`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{bad json",
    });
    assert.equal(res.status, 400);
    const body = (await res.json()) as { code: string };
    assert.equal(body.code, "INVALID_JSON");
  });

  it("maps Prisma unique, FK, and connectivity errors without leaking internals", async () => {
    const uniqueRes = await fetch(`${baseUrl}/prisma-unique`);
    assert.equal(uniqueRes.status, 409);
    assert.equal(((await uniqueRes.json()) as { code: string }).code, "CONFLICT");

    const fkRes = await fetch(`${baseUrl}/prisma-fk`);
    assert.equal(fkRes.status, 400);

    const initRes = await fetch(`${baseUrl}/prisma-init`);
    assert.equal(initRes.status, 503);
    const initText = await initRes.text();
    assert.equal(initText.includes("secret"), false);
  });

  it("preserves AppError status codes and hides unexpected error internals", async () => {
    const appRes = await fetch(`${baseUrl}/app-error`);
    assert.equal(appRes.status, 403);

    const unknownRes = await fetch(`${baseUrl}/unexpected`);
    assert.equal(unknownRes.status, 500);
    const unknownText = await unknownRes.text();
    assert.equal(unknownText.includes("SENSITIVE_STACK_OR_DB_DETAIL"), false);
    assert.equal(unknownText.includes("stack"), false);
  });
});
