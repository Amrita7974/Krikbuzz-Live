import assert from "node:assert/strict";
import http from "node:http";
import { after, before, describe, it } from "node:test";
import WebSocket from "ws";
import { DeliveryType } from "../src/generated/prisma/enums";
import {
  attachWebSocketServer,
  closeWebSocketServer,
  createBallEvent,
  createConnectionAck,
  getMatchClientCount,
  InMemoryMatchEventBus,
  parseAndValidateMatchQuery,
  WS_CLOSE_CODES,
  type WsBallEvent,
} from "../src/websocket";

function makeBall(matchId: string, seq: number): WsBallEvent {
  return createBallEvent({
    seq,
    matchId,
    inningsNumber: 1,
    overNumber: Math.floor((seq - 1) / 6) + 1,
    ballNumber: ((seq - 1) % 6) + 1,
    batter: "R. Sharma",
    nonStriker: "I. Kishan",
    bowler: "J. Hazlewood",
    runs: 1,
    extraRuns: 0,
    wickets: 0,
    deliveryType: DeliveryType.NORMAL,
    isLegal: true,
    wicketPlayer: null,
    dismissalType: null,
    timestamp: "2026-12-25T00:00:00.000Z",
  });
}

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

    const ball = makeBall("demo", 6);
    assert.equal(ball.type, "ball");
    assert.equal(ball.seq, 6);
    assert.equal(ball.matchId, "demo");
    assert.equal(ball.deliveryType, DeliveryType.NORMAL);
    assert.equal(ball.isLegal, true);
  });
});

describe("Native WebSocket server broadcast, replay & heartbeat", () => {
  const eventBus = new InMemoryMatchEventBus();
  let replayBehavior: (matchId: string, since: number) => Promise<WsBallEvent[]> =
    async () => [];
  let server: http.Server;
  let wsBaseUrl = "";

  before(async () => {
    server = http.createServer();
    attachWebSocketServer(server, {
      eventBus,
      heartbeatIntervalMs: 80,
      fetchMissedBalls: (matchId, since) => replayBehavior(matchId, since),
    });
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const address = server.address();
    assert.ok(address && typeof address === "object");
    wsBaseUrl = `ws://127.0.0.1:${address.port}/ws`;
  });

  after(async () => {
    await closeWebSocketServer();
    await eventBus.close();
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it("sends connection:ack and cleans up client on disconnect", async () => {
    replayBehavior = async () => [];
    const client = new WebSocket(`${wsBaseUrl}?matchId=demo&since=3`);

    const ackPayload = await new Promise<Record<string, unknown>>(
      (resolve, reject) => {
        client.once("message", (data) => {
          resolve(JSON.parse(data.toString()) as Record<string, unknown>);
        });
        client.once("error", reject);
      }
    );

    assert.equal(ackPayload.type, "connection:ack");
    assert.equal(ackPayload.matchId, "demo");
    assert.equal(ackPayload.since, 3);
    assert.equal(getMatchClientCount("demo"), 1);

    await new Promise<void>((resolve) => {
      client.once("close", () => resolve());
      client.close();
    });
    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.equal(getMatchClientCount("demo"), 0);
  });

  it("closes connections with 1008 for invalid matchId or since", async () => {
    const badMatch = new WebSocket(wsBaseUrl);
    const matchClose = await new Promise<{
      code: number;
      msg: Record<string, unknown>;
    }>((resolve, reject) => {
      let msg: Record<string, unknown> = {};
      badMatch.on("message", (data) => {
        msg = JSON.parse(data.toString()) as Record<string, unknown>;
      });
      badMatch.once("close", (code) => resolve({ code, msg }));
      badMatch.once("error", reject);
    });
    assert.equal(matchClose.code, WS_CLOSE_CODES.POLICY_VIOLATION);
    assert.equal(matchClose.msg.code, "INVALID_MATCH_ID");

    const badSince = new WebSocket(`${wsBaseUrl}?matchId=demo&since=-5`);
    const sinceClose = await new Promise<{
      code: number;
      msg: Record<string, unknown>;
    }>((resolve, reject) => {
      let msg: Record<string, unknown> = {};
      badSince.on("message", (data) => {
        msg = JSON.parse(data.toString()) as Record<string, unknown>;
      });
      badSince.once("close", (code) => resolve({ code, msg }));
      badSince.once("error", reject);
    });
    assert.equal(sinceClose.code, WS_CLOSE_CODES.POLICY_VIOLATION);
    assert.equal(sinceClose.msg.code, "INVALID_SINCE");
  });

  it("broadcasts live balls to multiple clients isolated by matchId", async () => {
    replayBehavior = async () => [];
    const c1 = new WebSocket(`${wsBaseUrl}?matchId=demo&since=0`);
    const c2 = new WebSocket(`${wsBaseUrl}?matchId=demo&since=0`);
    const other = new WebSocket(`${wsBaseUrl}?matchId=other&since=0`);

    const receivedC1: WsBallEvent[] = [];
    const receivedC2: WsBallEvent[] = [];
    const receivedOther: WsBallEvent[] = [];

    const waitAck = (ws: WebSocket, bucket: WsBallEvent[]) =>
      new Promise<void>((resolve) => {
        ws.on("message", (data) => {
          const parsed = JSON.parse(data.toString()) as { type: string };
          if (parsed.type === "connection:ack") resolve();
          if (parsed.type === "ball") bucket.push(parsed as WsBallEvent);
        });
      });

    await Promise.all([
      waitAck(c1, receivedC1),
      waitAck(c2, receivedC2),
      waitAck(other, receivedOther),
    ]);

    await eventBus.publish("demo", makeBall("demo", 1));
    await new Promise((resolve) => setTimeout(resolve, 40));

    assert.equal(receivedC1.length, 1);
    assert.equal(receivedC2.length, 1);
    assert.equal(receivedC1[0].seq, 1);
    assert.equal(receivedC2[0].seq, 1);
    assert.equal(receivedOther.length, 0);

    c1.close();
    c2.close();
    other.close();
    await new Promise((resolve) => setTimeout(resolve, 25));
  });

  it("replays missed balls and merges concurrent live balls without duplicates or gaps", async () => {
    let releaseReplay!: () => void;
    const replayStarted = new Promise<void>((resolve) => {
      releaseReplay = resolve;
    });

    replayBehavior = async (_matchId, since) => {
      assert.equal(since, 1);
      releaseReplay();
      // Simulate DB query latency while live balls 4 and 5 arrive concurrently.
      await new Promise((resolve) => setTimeout(resolve, 50));
      return [makeBall("demo", 2), makeBall("demo", 3), makeBall("demo", 4)];
    };

    const client = new WebSocket(`${wsBaseUrl}?matchId=demo&since=1`);
    const receivedSeqs: number[] = [];

    client.on("message", (data) => {
      const parsed = JSON.parse(data.toString()) as { type: string; seq?: number };
      if (parsed.type === "ball" && typeof parsed.seq === "number") {
        receivedSeqs.push(parsed.seq);
      }
    });

    await replayStarted;
    // Publish overlapping seq 4 and new seq 5 while replay DB query is still running.
    await eventBus.publish("demo", makeBall("demo", 4));
    await eventBus.publish("demo", makeBall("demo", 5));

    await new Promise((resolve) => setTimeout(resolve, 100));
    // Publish duplicate seq 5 and next live seq 6 after replay completes.
    await eventBus.publish("demo", makeBall("demo", 5));
    await eventBus.publish("demo", makeBall("demo", 6));

    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.deepEqual(receivedSeqs, [2, 3, 4, 5, 6]);

    client.close();
    await new Promise((resolve) => setTimeout(resolve, 25));
  });

  it("emits REPLAY_FAILED error and closes with 1011 when replay fetch fails", async () => {
    replayBehavior = async () => {
      throw new Error("DB unreachable");
    };

    const client = new WebSocket(`${wsBaseUrl}?matchId=demo&since=0`);
    const result = await new Promise<{
      code: number;
      events: Array<{ type: string; code?: string }>;
    }>((resolve, reject) => {
      const events: Array<{ type: string; code?: string }> = [];
      client.on("message", (data) => {
        events.push(JSON.parse(data.toString()) as { type: string; code?: string });
      });
      client.once("close", (code) => resolve({ code, events }));
      client.once("error", reject);
    });

    assert.equal(result.code, WS_CLOSE_CODES.INTERNAL_ERROR);
    assert.equal(
      result.events.some((e) => e.type === "error" && e.code === "REPLAY_FAILED"),
      true
    );
  });

  it("sends heartbeat ping frames to connected clients", async () => {
    replayBehavior = async () => [];
    const client = new WebSocket(`${wsBaseUrl}?matchId=demo&since=0`);

    const gotPing = await new Promise<boolean>((resolve, reject) => {
      const timeout = setTimeout(() => resolve(false), 500);
      client.once("ping", () => {
        clearTimeout(timeout);
        resolve(true);
      });
      client.once("error", (err) => {
        clearTimeout(timeout);
        reject(err);
      });
    });

    assert.equal(gotPing, true);
    client.close();
    await new Promise((resolve) => setTimeout(resolve, 25));
  });
});
