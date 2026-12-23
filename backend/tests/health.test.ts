import assert from "node:assert/strict";
import http from "node:http";
import { after, before, describe, it } from "node:test";

describe("GET /api/health", () => {
  let server: http.Server;
  let baseUrl = "";

  before(async () => {
    process.env.NODE_ENV = "test";
    process.env.PORT = "5000";
    process.env.DATABASE_URL =
      "postgresql://postgres:postgres@localhost:5432/krikbuzz_test";
    process.env.JWT_SECRET = "test-secret-key-at-least-16-chars";
    process.env.FRONTEND_URL = "http://localhost:3000";

    const { app } = await import("../src/app");
    server = http.createServer(app);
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

  it("returns 200 with status ok", async () => {
    const response = await fetch(`${baseUrl}/api/health`);
    assert.equal(response.status, 200);
    const body = (await response.json()) as { status: string };
    assert.deepEqual(body, { status: "ok" });
  });

  it("returns 404 for unknown routes", async () => {
    const response = await fetch(`${baseUrl}/api/does-not-exist`);
    assert.equal(response.status, 404);
  });
});
