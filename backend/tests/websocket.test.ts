import assert from "node:assert/strict";
import http from "node:http";
import { after, before, describe, it } from "node:test";
import WebSocket from "ws";
import {
  attachWebSocketServer,
  closeWebSocketServer,
  createBallEvent,
  createConnectionAck,
  getMatchClientCount,
  parseAndValidateMatchQuery,
  WS_CLOSE_CODES,
} from "../src/websocket";

describe("WebSocket protocol validation", () => {
  it("accepts valid matchId and defaults since to 0", () => {
    const result = parseAndValidateMatchQuery("/ws?matchId=demo");
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.deepEqual(result.value, { matchId: "demo", since: 0 });
    }
  });

  it("accepts valid matchId and positive integer since", () => {
    const result = parseAndValidateMatchQuery("/ws?matchId=ind-aus_01&since=42");
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.deepEqual(result.value, { matchId: "ind-aus_01", since: 42 });
    }
  });

  it("rejects missing or invalid matchId", () => {
    assert.equal(parseAndValidateMatchQuery("/ws").ok, false);
    assert.equal(parseAndValidateMatchQuery("/ws?matchId=").ok, false);
    assert.equal(parseAndValidateMatchQuery("/ws?matchId=bad%20id!").ok, false);
  });

  it("rejects negative, decimal, non-numeric, or unsafe since values", () => {
    assert.equal(parseAndValidateMatchQuery("/ws?matchId=demo&since=-1").ok, false);
    assert.equal(parseAndValidateMatchQuery("/ws?matchId=demo&since=1.5").ok, false);
    assert.equal(parseAndValidateMatchQuery("/ws?matchId=demo&since=abc").ok, false);
    assert.equal(
      parseAndValidateMatchQuery("/ws?matchId=demo&since=99999999999999999999").ok,
      false
    );
  });

  it("builds consistent connection:ack and ball JSON envelopes", () => {
    const ack = createConnectionAck("demo", 5);
    assert.equal(ack.type, "connection:ack");
    assert.equal(ack.matchId, "demo");
    assert.equal(ack.since, 5);
    assert.equal(typeof ack.connectedAt, "string");

    const ball = createBallEvent({
      seq: 6,
      matchId: "demo",
      timestamp: "2026-12-23T15:00:00.000Z",
    });
    assert.deepEqual(ball, {
      type: "ball",
      seq: 6,
      matchId: "demo",
      timestamp: "2026-12-23T15:00:00.000Z",
    });
  });
});

describe("Native WebSocket server integration", () => {
  let server: http.Server;
  let wsBaseUrl = "";

  before(async () => {
    server = http.createServer();
    attachWebSocketServer(server);
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const address = server.address();
    assert.ok(address && typeof address === "object");
    wsBaseUrl = `ws://127.0.0.1:${address.port}/ws`;
  });

  after(async () => {
    await closeWebSocketServer();
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it("sends connection:ack and cleans up client on disconnect", async () => {
    const client = new WebSocket(`${wsBaseUrl}?matchId=demo&since=3`);

    const ackPayload = await new Promise<Record<string, unknown>>(
      (resolve, reject) => {
        client.once("message", (data) => {
          try {
            resolve(JSON.parse(data.toString()) as Record<string, unknown>);
          } catch (err) {
            reject(err);
          }
        });
        client.once("error", reject);
      }
    );

    assert.equal(ackPayload.type, "connection:ack");
    assert.equal(ackPayload.matchId, "demo");
    assert.equal(ackPayload.since, 3);
    assert.equal(typeof ackPayload.connectedAt, "string");
    assert.equal(getMatchClientCount("demo"), 1);

    await new Promise<void>((resolve) => {
      client.once("close", () => resolve());
      client.close();
    });

    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.equal(getMatchClientCount("demo"), 0);
  });

  it("closes connections with 1008 when matchId is missing", async () => {
    const client = new WebSocket(wsBaseUrl);
    const messages: Record<string, unknown>[] = [];

    const closeCode = await new Promise<number>((resolve, reject) => {
      client.on("message", (data) => {
        messages.push(JSON.parse(data.toString()) as Record<string, unknown>);
      });
      client.once("close", (code) => resolve(code));
      client.once("error", reject);
    });

    assert.equal(closeCode, WS_CLOSE_CODES.POLICY_VIOLATION);
    assert.equal(messages[0]?.type, "error");
    assert.equal(messages[0]?.code, "INVALID_MATCH_ID");
  });

  it("closes connections with 1008 when since is invalid", async () => {
    const client = new WebSocket(`${wsBaseUrl}?matchId=demo&since=-5`);
    const messages: Record<string, unknown>[] = [];

    const closeCode = await new Promise<number>((resolve, reject) => {
      client.on("message", (data) => {
        messages.push(JSON.parse(data.toString()) as Record<string, unknown>);
      });
      client.once("close", (code) => resolve(code));
      client.once("error", reject);
    });

    assert.equal(closeCode, WS_CLOSE_CODES.POLICY_VIOLATION);
    assert.equal(messages[0]?.type, "error");
    assert.equal(messages[0]?.code, "INVALID_SINCE");
  });
});
